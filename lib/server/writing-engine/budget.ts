// Proračun konteksta: sastavljene poruke zadatka moraju stati pod gornju granicu ulaza koju
// /api/chat provjerava prije rezervacije (AI_COST_LIMITS.maxInputChars broji sve što model dobije kao tekst:
// poruke i najdulji system, MAX_SYSTEM_PROMPT_CHARS). Granice se ne mijenjaju ovdje; stroj prilagođava kontekst granici.
//
// Redoslijed rezanja određuje pozivatelj (najniži prioritet prvi). Za rad nad sekcijom (RP3,
// katedra-pkg pisanje.md §1.1 i rad-orchestrator: svaki korak čita stanje prethodnog): materijali,
// odlomci izvora izvan najboljih, kratki retci izvora bez građe, zatim prethodno poglavlje, plan i
// outline do rezerviranog minimuma, izvaci sažetaka, pa tek onda ostatak rezerve i najbolji odlomci.
// Tekst aktivne sekcije (ili označeni tekst) i studentova uputa se nikad ne režu: ako ni bez
// ostalog konteksta ne stanu, zadatak se odbija jasnom porukom (400), ne s 413.
import { AI_COST_LIMITS } from '../../ai/cost-policy'
import { WRITING_TASK_LIMITS } from '../../manuscript/ai-task-contract'
import { MAX_SYSTEM_PROMPT_CHARS } from './system-boundary'

/** Granica poruka zadatka: granica ulaza umanjena za najdulji system, pa poruke uz system nikad ne dobiju 413. */
export const TASK_INPUT_CAP: number = AI_COST_LIMITS.maxInputChars - MAX_SYSTEM_PROMPT_CHARS

/**
 * Koliko najboljih odlomaka izvora ostaje dok se ne potroši sve ostalo. Uz granicu od 60.000 znakova (odluka vlasnika
 * 2026-12-12) šest: najbolji odlomak svakog od prvih šest izvora (lib/evidence/snapshot.ts stavlja ih naprijed).
 */
export const EVIDENCE_TOP = 6

export interface ContextLimits {
  /** Cijeli blok priloženih materijala (zaglavlja, upozorenja i sadržaj). */
  materialsChars: number
  /** Broj odlomaka izvora iza EVIDENCE_TOP najboljih. */
  evidenceExtra: number
  /** Broj najboljih odlomaka (0..EVIDENCE_TOP). */
  evidenceTop: number
  /** Kraj prethodnog poglavlja (chapter_draft). */
  previousChars: number
  /** Rezultati, tablice i odluke iz ranijih poglavlja (carry-over.ts; chapter_draft i sažetak). */
  carriedChars: number
  /** Popis poglavlja iz plana i planirani prikazi (chapter_draft). */
  planChars: number
  /** Outline rukopisa (naslovi ostalih sekcija). */
  outlineChars: number
  /** Popis izvora: retci izvora s građom i izvaci sažetaka (source-context.ts). */
  sourcesChars: number
  /** Cijeli sažeci izvora koje plan dodjeljuje dijelu, iznad izvadaka (source-context.ts). */
  plannedAbstractsChars: number
  /** Cijeli sažeci ostalih izvora: pune samo mjesto koje bi ostalo prazno. */
  otherAbstractsChars: number
  /** Kratki retci izvora bez građe ("samo metapodaci"), buildSourceParts().metadataOnly. */
  metadataOnlyChars: number
  /** Skraćeni prikaz poglavlja za sažetak i završni pregled. */
  bodyChars: number
  /** Prethodni plan kod promjene plana. */
  previousPlanChars: number
}

export type LimitKey = keyof ContextLimits

/**
 * Polazne vrijednosti: ništa ne smije biti veće od same granice, a odlomaka je najviše koliko ih zahtjev smije nositi
 * (WRITING_TASK_LIMITS.evidencePassages). Kraj prethodnog poglavlja je ×3 uz granicu ×3 (1.400 -> 4.200 znakova).
 */
export const FULL_LIMITS: Readonly<ContextLimits> = {
  materialsChars: TASK_INPUT_CAP,
  evidenceExtra: WRITING_TASK_LIMITS.evidencePassages,
  evidenceTop: EVIDENCE_TOP,
  previousChars: 4_200,
  carriedChars: 8_000,
  planChars: TASK_INPUT_CAP,
  outlineChars: TASK_INPUT_CAP,
  sourcesChars: TASK_INPUT_CAP,
  plannedAbstractsChars: TASK_INPUT_CAP,
  otherAbstractsChars: TASK_INPUT_CAP,
  metadataOnlyChars: TASK_INPUT_CAP,
  bodyChars: TASK_INPUT_CAP,
  previousPlanChars: TASK_INPUT_CAP,
}

/**
 * Korak rezanja: ključ ide na nulu, ili samo do `floor` (rezervirani minimum). Isti ključ smije se
 * pojaviti dvaput: prvo do minimuma, kasnije (iza važnijeg konteksta) na nulu.
 */
export type CutStep = LimitKey | { key: LimitKey; floor: number }

/**
 * Rezervirani minimum za outline (naslovi dijelova), plan poglavlja i kraj prethodnog poglavlja; razmjerno granici
 * (×3 uz 20.000 -> 60.000 znakova).
 */
export const OUTLINE_FLOOR = 1_800
export const PLAN_FLOOR = 1_200
export const PREVIOUS_FLOOR = 2_100
/** Glavne tablice i izračuni ranijih poglavlja stanu u ovoliko; ispod toga zaključak opet ostaje bez brojki. */
export const CARRIED_FLOOR = 2_500

/** Isto brojanje kao countChatInputChars za poruke s tekstualnim sadržajem. */
export function messagesChars(messages: ReadonlyArray<{ content: string }>): number {
  return messages.reduce((total, message) => total + message.content.length, 0)
}

export class ContextTooLargeError extends Error {}

/**
 * Sastavi poruke tako da stanu pod granicu. Najprije puni kontekst; ako ne stane, svaka stavka
 * redom (najniži prioritet prvi) ide na nulu ili na svoj rezervirani minimum, a prva s kojom
 * poruke stanu dobiva najveću vrijednost koja još stane (binarna pretraga). Ako ne stane ni bez
 * svih stavki, baca ContextTooLargeError: preostali su samo tekst sekcije, uputa i fiksne upute.
 */
export function fitToCap<M extends { content: string }>(
  build: (limits: Readonly<ContextLimits>) => M[],
  order: readonly CutStep[],
  cap: number = TASK_INPUT_CAP,
): M[] {
  // Bez valjane granice usporedbe tiho prolaze (x <= undefined je false na oba mjesta): glasno pad.
  if (!Number.isFinite(cap) || cap <= 0) throw new Error('writing-engine: neispravna granica ulaza')
  let limits: ContextLimits = { ...FULL_LIMITS }
  let messages = build(limits)
  if (messagesChars(messages) <= cap) return messages
  for (const step of order) {
    const key = typeof step === 'string' ? step : step.key
    const floor = typeof step === 'string' ? 0 : Math.max(0, step.floor)
    const full = limits[key]
    if (full <= floor) continue
    limits = { ...limits, [key]: floor }
    messages = build(limits)
    if (messagesChars(messages) > cap) continue
    let lo = floor
    let hi = full
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      const candidate = build({ ...limits, [key]: mid })
      if (messagesChars(candidate) <= cap) { lo = mid; messages = candidate } else hi = mid - 1
    }
    limits = { ...limits, [key]: lo }
    const fitted = build(limits)
    return messagesChars(fitted) <= cap ? fitted : messages
  }
  throw new ContextTooLargeError('context too large')
}

/** Skrati tekst na najviše `max` znakova s oznakom izostavljanja. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  if (max <= 1) return ''
  return `${text.slice(0, max - 1).trimEnd()}…`
}

/**
 * Kao `clip`, ali rez pada na granici rijeci (po mogucnosti kraj recenice), nikad usred rijeci: izvadak sazetka koji
 * zavrsava na "raison d'" gubi i smisao i pouzdanost. Rez ide unazad najvise do 40% granice; ako nema razmaka, tvrdi rez.
 */
export function clipAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  if (max <= 1) return ''
  const head = text.slice(0, max - 1)
  // Rijec je cijela samo ako rez pada na razmak ili odmah iza njega; inace se vraca na zadnji razmak.
  const atBoundary = /\s/.test(text[max - 1] ?? '')
  const floor = Math.floor(max * 0.6)
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '), head.lastIndexOf('; '))
  if (sentence >= floor) return `${head.slice(0, sentence + 1).trimEnd()}…`
  const space = atBoundary ? head.length : head.search(/\s\S*$/)
  if (space >= floor) return `${head.slice(0, space).trimEnd()}…`
  return `${head.trimEnd()}…`
}

/**
 * Redci redom dok stanu u `budget` (s prijelomima), uz zadnji redak koji kaže koliko ih je
 * izostavljeno. Taj redak se računa u proračun kad stane; uz proračun 0 ostaje samo on.
 */
export function fitLines(lines: readonly string[], budget: number, omitted: (count: number) => string): string {
  const out: string[] = []
  let used = 0
  for (let index = 0; index < lines.length; index += 1) {
    const cost = lines[index].length + (out.length ? 1 : 0)
    const note = index + 1 < lines.length ? omitted(lines.length - index - 1).length + 1 : 0
    if (used + cost + note > budget) {
      out.push(omitted(lines.length - index))
      return out.join('\n')
    }
    out.push(lines[index])
    used += cost
  }
  return out.join('\n')
}

/**
 * Outline oko aktivne sekcije: ako svi naslovi ne stanu, ostaje aktivna sekcija i njezini
 * najbliži susjedi, a praznine se označe s "…".
 */
export function outlineAround(titles: readonly string[], activeIndex: number, budget: number, roles?: readonly (string | undefined)[]): string {
  const lines = outlineLabels(titles, roles)
  const all = lines.join('\n')
  if (all.length <= budget) return all
  const center = activeIndex >= 0 && activeIndex < lines.length ? activeIndex : 0
  const order = lines.map((_, index) => index).sort((a, b) => Math.abs(a - center) - Math.abs(b - center) || a - b)
  const kept = new Set<number>()
  let used = 2 // dvije moguće oznake praznine na krajevima
  for (const index of order) {
    const cost = lines[index].length + 3 // redak, prijelom i moguća oznaka praznine
    if (used + cost > budget) break
    kept.add(index)
    used += cost
  }
  const out: string[] = []
  let gap = false
  lines.forEach((line, index) => {
    if (kept.has(index)) { out.push(line); gap = false } else if (!gap) { out.push('…'); gap = true }
  })
  const text = out.join('\n')
  return text.length <= budget ? text : ''
}

/** Dijelovi bez broja u outlineu (kao u plan-gate.ts): sažetak, summary, literatura i prilozi. */
const UNNUMBERED_OUTLINE_ROLES: ReadonlySet<string> = new Set(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])
const OWN_NUMBER = /^\s*(\d+)(?:\.\d+)*\.?\s+/

/**
 * Retci outlinea s jednom numeracijom: Uvod je 1, poglavlja redom bez rupa, a sažetak, summary, literatura i prilozi bez broja.
 * Naslov koji već nosi broj poglavlja zadržava ga (brojač se poravna s njim); broj uz nenumerirani dio se skida.
 */
export function outlineLabels(titles: readonly string[], roles?: readonly (string | undefined)[]): string[] {
  let counter = 0
  return titles.map((title, index) => {
    const own = OWN_NUMBER.exec(title)
    if (roles?.[index] && UNNUMBERED_OUTLINE_ROLES.has(roles[index] as string)) return title.replace(OWN_NUMBER, '').trim()
    if (own) { counter = Number(own[1]); return title.trim() }
    counter += 1
    return `${counter}. ${title}`
  })
}

/**
 * Poglavlja u zadani proračun: kratka poglavlja ostaju cijela, ostatak se dijeli na duža
 * (početak i kraj poglavlja, sredina izostavljena). Rezultat nikad nije dulji od proračuna.
 */
export function fitBody(body: ReadonlyArray<{ title: string; text: string }>, budget: number): string {
  if (!body.length || budget <= 0) return ''
  const heads = body.map((item) => `### ${item.title}\n`)
  const fixed = heads.reduce((total, head) => total + head.length, 0) + 2 * (body.length - 1)
  if (fixed > budget) {
    return fitLines(body.map((item) => `### ${item.title}`), budget, (count) => `(još ${count} poglavlja)`)
  }
  let room = budget - fixed
  const allowance = new Array<number>(body.length).fill(0)
  const pending = body.map((_, index) => index).sort((a, b) => body[a].text.length - body[b].text.length)
  for (let position = 0; position < pending.length; position += 1) {
    const index = pending[position]
    const share = Math.floor(room / (pending.length - position))
    allowance[index] = Math.min(body[index].text.length, share)
    room -= allowance[index]
  }
  const marker = ' [...] '
  return body.map((item, index) => {
    const max = allowance[index]
    let text = item.text
    if (text.length > max) {
      const keep = Math.max(0, max - marker.length)
      text = keep < 40 ? '' : `${item.text.slice(0, Math.floor(keep * 0.7))}${marker}${item.text.slice(item.text.length - (keep - Math.floor(keep * 0.7)))}`
    }
    return `${heads[index]}${text}`
  }).join('\n\n')
}
