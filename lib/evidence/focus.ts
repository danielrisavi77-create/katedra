// Rangiranje odlomaka za jedno potpoglavlje: naslov, sadržaj i vlastita imena iz plana, neosjetljivo na dijakritike.
// Neutralno (bez uputa modelu): isti poredak koriste preglednik pri izboru i server pri slaganju upute.
import { glossaryEnglish } from '../server/sources/queries'
import { rankPassages, type ScoredPassage } from './rank'
import { foldDiacritics, tokenize } from './text'
import { isJudgment, type LegalSourceLike } from '../academic/legal-source'
import { familyNames } from '../academic/source-names'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { DocumentPart } from './document-parts'
import type { EvidencePassage } from './types'

export interface PassageFocus {
  /** Naslov dijela koji se piše. */
  title?: string
  /** Što plan stavlja u dio. */
  text?: string
  /** Uloga poglavlja (metodologija traži opis postupka, ostali dijelovi nalaz i zaključak). */
  role?: string
  /** Naslovi planiranih izvora: vežu hrvatski plan i strani izvor kad rječnik nema pojam. */
  sourceTitles?: string
  /** Širi okvir (poglavlje, tema rada, pitanje, upiti): samo razrješava izjednačene. */
  context?: string
}

const NAME_WEIGHT = 5
const TITLE_WEIGHT = 3
const TEXT_WEIGHT = 2
const CONTEXT_WEIGHT = 0.5
const SOURCE_TITLE_WEIGHT = 0.5
/** Srodna riječ drugog jezika ("komunikacija", "communication") vrijedi manje od iste riječi. */
const COGNATE_WEIGHT = 0.6
/** Prijevod pojma iz rječnika: hrvatski plan i strani izvor inače nemaju zajedničkih riječi. */
const TRANSLATION_WEIGHT = 0.8

/** Riječi plana koje opisuju dio rada, a ne njegovu temu ("Predmet ...", "Nacrt prikaza ..."). */
const PLAN_WORDS = new Set('nacrt nacrta prikaz prikaza prikazi pregled predmet predmeta predmeti pojam pojmovi potpoglavlje poglavlje poglavlja struktura strukture rad rada radu izvori izvora opis kratak dio dijelovi implikacije implikacija implikacijama ocekivane ocekivanih teza teze tezu tezom ishod ishodi ishoda sinteza doprinos smjernice daljnji uvjetno'.split(' '))

/** Metodološki rječnik (hrvatska osnova, engleski i francuski oblik); stručni pojmovi dolaze iz rječnika pretrage izvora. */
const METHOD_TERMS: ReadonlyArray<readonly [string, string]> = [
  ['uzor', 'sample sampling échantillon'], ['upitnik', 'questionnaire'], ['anket', 'survey enquête'], ['ispitanik', 'respondents participants'],
  ['pouzdan', 'reliability fiabilité'], ['valjan', 'validity validité'], ['ogranicen', 'limitations limites'], ['pristan', 'consent consentement'],
  ['ljestvic', 'scale échelle'], ['ucestal', 'frequency fréquence'], ['istrazivack', 'research recherche'], ['mjer', 'measure mesure'],
  ['ucin', 'effect effet'], ['privol', 'consent consentement'],
  ['transverzal', 'cross-sectional'], ['presjecn', 'cross-sectional'], ['posredov', 'mediation mediating'], ['medijac', 'mediation mediating'], ['uzrocn', 'causal causality'],
  // Opći stručni pojmovi kojih rječnik pretrage nema: bez njih se hrvatski plan i strani izvor ne susreću.
  ['odrzavanj', 'maintenance'], ['strategij', 'strategy strategies'], ['lezaj', 'bearing bearings'], ['ostecen', 'damage fault defect'], ['kvar', 'fault failure'],
  ['otkaz', 'failure dismissal'], ['stroj', 'machine machinery'], ['brzin', 'speed'], ['ovojnic', 'envelope'], ['trosk', 'cost costs'],
  ['pritis', 'pressure'], ['dekubit', 'pressure ulcer injury'], ['okretanj', 'repositioning turning position'], ['polozaj', 'position repositioning'], ['podlog', 'surface surfaces mattress'],
  ['njeg', 'care nursing'], ['skrb', 'care nursing'], ['prehran', 'nutrition nutritional'], ['bolesni', 'patient patients'], ['pacijent', 'patient patients'], ['sestrin', 'nurse nursing'], ['rizik', 'risk'], ['procjen', 'assessment'],
  ['ishod', 'outcome outcomes'], ['ucenj', 'learning'], ['uspjeh', 'performance achievement'], ['odgadanj', 'procrastination delay'], ['nadzor', 'monitoring surveillance'], ['privatn', 'privacy private'], ['poslodav', 'employer'], ['radnik', 'employee worker'], ['zaposlen', 'employee'],
  ['razmjern', 'proportionality'], ['mjeril', 'criteria factors'], ['kriterij', 'criteria factors'], ['nacel', 'principles'], ['presud', 'judgment'], ['praks', 'practice case-law'], ['odluk', 'decision'], ['obavijes', 'notified informed notice'], ['pravn', 'legal'], ['osnov', 'basis ground grounds'], ['obrad', 'processing'],
]

function translations(text: string): string {
  const out: string[] = []
  for (const word of foldDiacritics(text).split(/[^a-z0-9]+/)) {
    if (word.length < 4) continue
    const english = glossaryEnglish(word)
    if (english) out.push(english)
    const method = METHOD_TERMS.find(([root]) => word.startsWith(root))
    if (method) out.push(method[1])
  }
  return out.join(' ')
}

const withoutPlanWords = (text: string): string => text.split(/\s+/).filter((word) => !PLAN_WORDS.has(foldDiacritics(word).replace(/[^a-z]/g, ''))).join(' ')

const WORD = /\p{L}[\p{L}'’-]*/gu

/**
 * Vlastita imena (stranke presuda, akti, autori): riječ velikim slovom usred rečenice, ili na početku kad je iza nje
 * "i", "protiv" ili "v." i drugo ime ("Antović i Mirković").
 */
export function properNames(text: string): string[] {
  const out = new Set<string>()
  for (const sentence of text.split(/[.!?:;]\s+|\n/)) {
    const words = [...sentence.matchAll(WORD)].map((match) => match[0])
    const capital = (word: string | undefined) => Boolean(word && word.length >= 3 && /^\p{Lu}/u.test(word))
    words.forEach((word, index) => {
      if (!capital(word)) return
      const paired = /^(?:i|and|et|protiv|v|vs|c)$/.test(words[1] ?? '') && capital(words[2])
      if ((index > 0 || paired) && !PLAN_WORDS.has(foldDiacritics(word))) out.add(word)
    })
  }
  return [...out]
}

/** Zajednički zapis srodnica hrvatskog, engleskog i francuskog: "regresija"/"regression", "algoritamski"/"algorithmic". */
function cognate(word: string): string | null {
  if (word.length < 6 || /\d/.test(word)) return null
  const key = word.replace(/cij|cion/g, 'tio').replace(/ph/g, 'f').replace(/th/g, 't').replace(/ck|ch|[cq]/g, 'k').replace(/x/g, 'ks').replace(/[yj]/g, 'i').replace(/w/g, 'v').replace(/z/g, 's').replace(/(.)\1/g, '$1')
  return key.length >= 5 ? `~${key.slice(0, 5)}` : null
}

const cognates = (text: string): string[] => foldDiacritics(text).split(/[^a-z0-9]+/).map(cognate).filter((key): key is string => key !== null)

/** Tokeni odlomka ili upita: osnove riječi i srodnice. */
export const focusTokens = (text: string): string[] => [...tokenize(text), ...cognates(text)]

/** Isti odlomak rangira se za svako potpoglavlje: tokeni se računaju jednom. */
const tokenCache = new WeakMap<EvidencePassage, string[]>()
function passageTokens(passage: EvidencePassage): string[] {
  const known = tokenCache.get(passage)
  if (known) return known
  const tokens = focusTokens(passage.text)
  tokenCache.set(passage, tokens)
  return tokens
}

/** Težina svakog pojma upita: najveća među poljima u kojima se javlja (ponavljanje u planu ne diže težinu). */
export function focusWeights(focus: PassageFocus): Map<string, number> {
  const weights = new Map<string, number>()
  const add = (text: string | undefined, weight: number) => {
    if (!text) return
    for (const token of tokenize(text)) weights.set(token, Math.max(weights.get(token) ?? 0, weight))
    for (const token of tokenize(translations(text))) weights.set(token, Math.max(weights.get(token) ?? 0, weight * TRANSLATION_WEIGHT))
    for (const token of cognates(text)) weights.set(token, Math.max(weights.get(token) ?? 0, weight * COGNATE_WEIGHT))
  }
  add(focus.context, CONTEXT_WEIGHT)
  add(focus.sourceTitles, SOURCE_TITLE_WEIGHT)
  add(withoutPlanWords(focus.text ?? ''), TEXT_WEIGHT)
  add(withoutPlanWords(focus.title ?? ''), TITLE_WEIGHT)
  add([...properNames(focus.title ?? ''), ...properNames(focus.text ?? '')].join(' '), NAME_WEIGHT)
  return weights
}

/** Udio ocjene prethodnog odlomka: opis presude ili postupka nastavlja se bez ponavljanja imena. */
const CONTINUATION_SHARE = 0.35
/** Najveći razmak rednih brojeva na istoj stranici da odlomak bude nastavak (spojeni retci preskaču brojeve). */
const CONTINUATION_GAP = 10

/**
 * Dio dokumenta mijenja ocjenu: nalaz i zaključak izvora nose tvrdnju, opis postupka i prilog je nose samo u metodologiji,
 * a u sudskoj odluci obrazloženje većine ide ispred navoda stranaka i izdvojenog mišljenja.
 */
const PART_WEIGHT: Partial<Record<DocumentPart, number>> = { zakljucak: 1.25, sazetak: 0.8, rezultati: 1.1, rasprava: 1.1, metoda: 0.65, prilog: 0.5, obrazlozenje: 1.4, cinjenice: 0.7, stranke: 0.55, izdvojeno: 0.3 }
const METHOD_PART_WEIGHT: Partial<Record<DocumentPart, number>> = { ...PART_WEIGHT, zakljucak: 1, sazetak: 1, rezultati: 1, rasprava: 1, uvod: 0.8, metoda: 1.5, prilog: 1 }
/** Mjerila koja izvor sam nabraja ("the following factors", "sljedeća mjerila"): na njih se tvrdnja poglavlja poziva. */
const KEY_STATEMENT = /\bfollowing (?:factors|criteria|principles|conditions|requirements)\b|(?<!\p{L})sljedeć\p{L}+ (?:kriterij|mjeril|čimbeni|uvjet|načel)/iu
const KEY_STATEMENT_WEIGHT = 1.4

function partWeight(passage: Pick<EvidencePassage, 'part' | 'text'>, role: string | undefined): number {
  const weight = (passage.part && (role === 'metodologija' ? METHOD_PART_WEIGHT : PART_WEIGHT)[passage.part]) ?? 1
  return passage.part !== 'izdvojeno' && passage.part !== 'stranke' && KEY_STATEMENT.test(passage.text) ? weight * KEY_STATEMENT_WEIGHT : weight
}

/** Dijelovi iz kojih se bira vodeći odlomak izvora: ono što izvor nalazi ili zaključuje (sažetak uputa nosi zasebno). */
const CONCLUSIVE: ReadonlySet<DocumentPart> = new Set<DocumentPart>(['zakljucak', 'rezultati', 'rasprava', 'obrazlozenje'])
/** Najmanji udio ocjene najboljeg odlomka izvora uz koji nalaz ili zaključak ide ispred njega; sinteza (uvod, zaključak) traži manje. */
const CONCLUSIVE_SHARE = 0.6
const SYNTHESIS_SHARE = 0.4

/**
 * Vodeći odlomci izvora iz rangiranog popisa: zaključak ili nalaz kad je dovoljno blizu teme, i uz njega uvijek najbolje
 * rangirani odlomak (zaključak ne smije istisnuti odlomak koji izravno govori o potpoglavlju). Bez ijednog rangiranog
 * odlomka (hrvatski plan, strani izvor) vodi zaključak ili sažetak izvora iz `all`: planirani izvor ne smije ostati bez
 * građe samo zato što nema zajedničkih riječi.
 */
export function leadPassages(ranked: readonly ScoredPassage[], all: readonly EvidencePassage[], sourceId: string, role?: string): EvidencePassage[] {
  const own = ranked.filter(({ passage }) => passage.sourceId === sourceId)
  if (!own.length) {
    const rest = all.filter((passage) => passage.sourceId === sourceId)
    const lead = rest.find((passage) => passage.part === 'zakljucak') ?? rest.find((passage) => passage.part === 'sazetak') ?? rest[0]
    return lead ? [lead] : []
  }
  const best = own[0].passage
  if (role === 'metodologija') return [best]
  const floor = own[0].score * (role === 'uvod' || role === 'zakljucak' ? SYNTHESIS_SHARE : CONCLUSIVE_SHARE)
  const conclusive = own.find(({ passage, score }) => passage.part && CONCLUSIVE.has(passage.part) && score >= floor)?.passage
  return conclusive && conclusive !== best ? [conclusive, best] : [best]
}

function rankWithContinuation(weights: ReadonlyMap<string, number>, passages: EvidencePassage[], role?: string): ScoredPassage[] {
  const scores = new Map(rankPassages(weights, passages, passageTokens).map(({ passage, score }) => [passage, score * partWeight(passage, role)]))
  const pages = new Map<string, EvidencePassage[]>()
  for (const passage of passages) {
    const key = `${passage.sourceId}\n${passage.pageLabel ?? ''}`
    const page = pages.get(key)
    if (page) page.push(passage)
    else pages.set(key, [passage])
  }
  const out = new Map(scores)
  for (const page of pages.values()) {
    page.sort((a, b) => a.passage - b.passage)
    page.forEach((passage, index) => {
      const before = page[index - 1]
      const carried = before && passage.passage - before.passage <= CONTINUATION_GAP ? (scores.get(before) ?? 0) * CONTINUATION_SHARE : 0
      if (carried > 0) out.set(passage, (scores.get(passage) ?? 0) + carried)
    })
  }
  return [...out].map(([passage, score]) => ({ passage, score })).sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id))
}

export function rankForFocus(focus: PassageFocus, passages: EvidencePassage[]): ScoredPassage[] {
  return rankWithContinuation(focusWeights(focus), passages, focus.role)
}

/** Poredak već izabranih odlomaka (isti zapis kao u zahtjevu); odlomak bez zajedničkog pojma ostaje iza rangiranih, starim redom, a uz `strict` slabi i nevezani otpadaju. */
function rankSnapshots(weights: ReadonlyMap<string, number>, snapshots: readonly EvidenceSnapshot[], strict = false, role?: string): EvidenceSnapshot[] {
  const documents = snapshots.map((item, index) => ({ ...item, pageKind: 'none' as const, id: String(index).padStart(6, '0'), charStart: 0, charEnd: 0 }))
  const scored = rankWithContinuation(weights, documents, role)
  const ranked = (strict ? relevantOnly(scored) : scored).map(({ passage }) => snapshots[Number(passage.id)])
  if (strict && ranked.length) return ranked
  const seen = new Set(ranked)
  return [...ranked, ...snapshots.filter((item) => !seen.has(item))]
}

/**
 * Odlomak ispod ovog udjela najbolje ocjene dijeli s potpoglavljem samo općenite riječi (UNIZD: program protiv
 * nepismenosti u implikacijama rada o anglicizmima). Vodeći odlomak planiranog izvora ostaje i ispod toga.
 */
const MIN_SCORE_SHARE = 0.1

export function relevantOnly(ranked: readonly ScoredPassage[]): ScoredPassage[] {
  const floor = (ranked[0]?.score ?? 0) * MIN_SCORE_SHARE
  return ranked.filter(({ score }) => score >= floor)
}

/** Najviše odlomaka jednog izvora za jedno potpoglavlje: planirani izvor nosi dio, ostali ga dopunjuju. */
export const PART_PER_PLANNED_SOURCE = 8
export const PART_PER_OTHER_SOURCE = 2

/** Granica po izvoru za potpoglavlje, redom ranga; bez planiranih izvora s odlomcima svi su izvori ravnopravni (`fallback`). */
export function capPerSource<T extends { sourceId: string }>(ranked: readonly T[], planned: ReadonlySet<string>, fallback: number): T[] {
  const count = new Map<string, number>()
  const carried = ranked.some((item) => planned.has(item.sourceId))
  return ranked.filter((item) => {
    const n = (count.get(item.sourceId) ?? 0) + 1
    count.set(item.sourceId, n)
    return n <= (!carried ? fallback : planned.has(item.sourceId) ? PART_PER_PLANNED_SOURCE : PART_PER_OTHER_SOURCE)
  })
}

/** Odlomci poglavlja redom važnosti za jedno njegovo potpoglavlje, uz granicu po izvoru (capPerSource). */
export function orderForFocus(focus: PassageFocus, snapshots: readonly EvidenceSnapshot[], planned: ReadonlySet<string>, fallback: number): EvidenceSnapshot[] {
  const ranked = rankSnapshots(focusWeights(focus), snapshots, true, focus.role)
  // Vodeći odlomak planiranog izvora ostaje i kad mu je ocjena slaba: plan ga dodjeljuje ovom dijelu.
  const leads = [...planned].filter((id) => !ranked.some((item) => item.sourceId === id)).flatMap((id) => snapshots.find((item) => item.sourceId === id) ?? [])
  return capPerSource([...ranked, ...leads], planned, fallback)
}

/** Ime po kojem rečenica citira izvor: prezime prvog autora, a kod presude prva riječ naslova (stranka). */
export function citingNames(sources: ReadonlyArray<LegalSourceLike & { id: string }>): Map<string, string> {
  return new Map(sources.map((source) => [source.id, familyNames(source.authors)[0] ?? (isJudgment(source) ? source.title.trim().split(/\s+/)[0] : '')]))
}

/** Najviše rečenica po izvoru koje zasebno biraju svoje odlomke. */
const CITING_SENTENCES_MAX = 40

/**
 * Odlomci za provjeru citata: svaka rečenica koja izvor citira (prezime prvog autora) bira svoj najbliži odlomak,
 * naizmjence, pa jedan primjer iz jedne rečenice ne nestane među općim riječima poglavlja; izvor bez prepoznatog imena
 * mjeri se prema cijelom tekstu. Ništa se ne izostavlja.
 */
export function orderForClaims(text: string, snapshots: readonly EvidenceSnapshot[], names: ReadonlyMap<string, string>): EvidenceSnapshot[] {
  const sentences = text.split(/(?<=[.!?…\]])\s+(?=[\p{Lu}„"“])|\n+/u)
  const out: EvidenceSnapshot[] = []
  for (const id of new Set(snapshots.map((item) => item.sourceId))) {
    const own = snapshots.filter((item) => item.sourceId === id)
    const name = foldDiacritics(names.get(id) ?? '').trim()
    const citing = name.length >= 3 ? sentences.filter((sentence) => foldDiacritics(sentence).includes(name)).slice(0, CITING_SENTENCES_MAX) : []
    const rankings = (citing.length ? citing : [text]).map((claim) => rankSnapshots(focusWeights({ text: claim }), own))
    const chosen = new Set<EvidenceSnapshot>()
    for (let round = 0; round < own.length && chosen.size < own.length; round += 1) for (const ranking of rankings) if (ranking[round]) chosen.add(ranking[round])
    out.push(...chosen)
  }
  return out
}

/** Vlastita imena iz naslova kad građa ne spominje nijedno od njih; inače prazno (dio ima o čemu pisati). */
export function focusMissing(title: string, material: readonly string[]): string[] {
  const names = properNames(title)
  if (!names.length) return []
  const known = new Set(material.flatMap(focusTokens))
  return names.some((name) => focusTokens(name).some((token) => known.has(token))) ? [] : names
}
