// Tvrda gornja granica opsega (potpoglavlje, poglavlje, rad) i jedan ciljani prolaz skraćivanja.
//
// Problem: model piše 10 do 30 % iznad "oko N riječi", pa poglavlja i cijeli rad prelaze propisani raspon. Ovdje je
// deterministički dio: izvođenje granice iz plana i građe, preraspodjela kad raniji dijelovi prekorače, odluka treba
// li skraćivanje, uputa nalaza i prihvat skraćenog teksta. Model dobiva samo ono što je i inače dobivao (zahtjev
// `improve` s popisom nalaza); sve odluke su ovdje i isti ulaz daje isti izlaz.
//
// Mjerenje opsega: proza. Ne broje se naslovi (#), redci tablice (| ... |), natpisi i retci "Izvor:" ni popis RUČNO PROVJERI (njega je odvojio
// splitAnswerNotes prije mjerenja). Tablice se ne broje jer profil FPZG-a opseg mjeri u stranicama teksta i ne govori
// o tablicama (pa je nejasno); isključene su da ne bi tjerale skraćivanje proze zbog građe koja nije proza. Tekst fusnota
// ^[...] se također ne broji (profil prava traži fusnote, a opseg navodi u stranicama teksta; countDocumentWords rukopisa
// ih već izuzima): inače bi pravni rad skraćivao prozu zbog punih navoda izvora (test engina: 127 od 369 riječi).
//
// Čisto: bez modela, mreže i I/O (smije ga uvoziti i server i preglednik).
import { checkerCitationStyle } from '../academic/citation-style'
import { pagesToWords, planChapterFor, type AutopilotPlan } from '../manuscript/autopilot'
import type { ManuscriptSectionV1 } from '../manuscript/types'
import { isDisplayLine, withoutFootnoteBodies } from '../quality/style/text'
import { verifyRewrite, type RewriteReport } from '../quality/verify-rewrite'

/** Skraćivanje se traži tek kad dio prelazi granicu za više od ovog udjela (5 %). */
export const SHORTEN_TOLERANCE = 0.05
/** Građa ne smanjuje dio ispod ovog udjela planiranog opsega (inače rad ispada ispod raspona). */
export const MIN_EVIDENCE_SHARE = 0.6
/** Preraspodjela nikad ne spušta granicu dijela ispod ovog broja riječi (ili planiranog opsega ako je manji). */
export const MIN_PART_CEILING_WORDS = 150
/** Najmanji opseg proze potpoglavlja s tablicom (isti broj kao MIN_SUBCHAPTER_WORDS_TABLE u uputi plana). */
export const MIN_TABLE_PART_WORDS = 250
/** Prefiks nalaza koji server prepoznaje kao zahtjev za skraćivanje (zahtjev `improve` s fixFindings). */
export const SHORTEN_FINDING_PREFIX = 'SKRATI NA NAJVIŠE '

const WORD = /\S+/g
const TABLE_ROW = /^\s*\|.*\|\s*$/
const HEADING_LINE = /^\s*#{1,6}\s/

/** Riječi proze: bez naslova (#), redaka tablice, natpisa i izvora prikaza, zasebnih jednadžbi i teksta fusnota. Naslov potpoglavlja koji slaže stitchParts nije proza. */
export function proseWords(text: string): number {
  let total = 0
  for (const line of withoutFootnoteBodies(text.replace(/\r\n?/g, '\n')).split('\n')) {
    if (HEADING_LINE.test(line) || TABLE_ROW.test(line) || isDisplayLine(line)) continue
    total += (line.match(WORD) ?? []).length
  }
  return total
}

export const headingWords = (heading: string): number => (heading.match(WORD) ?? []).length

/** Presuda pokrivenosti u obliku koji granica treba (podskup CoverageInput). */
export interface CoverageLike { verdict: string; plannedWords: number | null; recommendedWords: number | null }

/**
 * Udio planiranog opsega koji građa nosi: 1 kad je presuda `dovoljno` ili preporuke nema, inače
 * preporučeno / planirano, ne ispod MIN_EVIDENCE_SHARE. `nije_izmjereno` i null ne smanjuju ništa.
 */
export function evidenceShare(coverage: CoverageLike | null | 'nije_izmjereno'): number {
  if (!coverage || coverage === 'nije_izmjereno' || coverage.verdict !== 'smanjen_opseg') return 1
  const { plannedWords, recommendedWords } = coverage
  if (!plannedWords || plannedWords <= 0 || recommendedWords === null || recommendedWords <= 0) return 1
  return Math.min(1, Math.max(MIN_EVIDENCE_SHARE, recommendedWords / plannedWords))
}

/** Zaokruživanje i neznatno odstupanje: zbroj do ovog udjela iznad ili ispod granice ne mijenja planirane brojke (plan 400 ostaje 400, ne 401). */
export const ROUNDING_SLACK = 0.02
/** Korak kojim se raspodjeljuje skalirana granica (plan piše 400 i 450, ne 401 i 449). */
const CEILING_STEP = 10

/** Najmanja granica dijela: MIN_PART_CEILING_WORDS, ili planirani opseg ako je manji (plan sam navodi kraće potpoglavlje). */
const partFloor = (planned: number, minimum = MIN_PART_CEILING_WORDS): number => Math.min(planned, minimum)

/** Najveći ostatak nad cijelim koracima: zbroj je točno `total` (ili najbliži višekratnik koraka ispod njega). */
function distribute(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0 || total <= 0) return weights.map(() => 0)
  const units = Math.floor(total / CEILING_STEP)
  const raw = weights.map((weight) => (weight * units) / sum)
  const out = raw.map((value) => Math.floor(value))
  let left = units - out.reduce((a, b) => a + b, 0)
  const order = raw.map((value, index) => ({ index, frac: value - Math.floor(value) })).filter((item) => weights[item.index] > 0).sort((x, y) => y.frac - x.frac || x.index - y.index)
  for (let i = 0; left > 0 && order.length; i = (i + 1) % order.length) { out[order[i].index] += 1; left -= 1 }
  return out.map((value) => value * CEILING_STEP)
}

/**
 * Početne granice dijelova: planirani opseg x udio građe, zatim sveden da zbroj stane u gornju granicu poglavlja.
 * Svođenje nikad ne spušta dio ispod MIN_PART_CEILING_WORDS (ili planiranog opsega ako je manji): skalira se samo
 * višak iznad tog poda, u koracima od 10 riječi s točnim zbrojem. Zbroj unutar ROUNDING_SLACK iznad granice ostaje
 * kakav je plan (inače plan 400 i 450 postaje 401 i 449). Ako ni podovi ne stanu, ostaju podovi: tada je plan
 * pretrpan potpoglavljima i spaja ih plan, ne skraćivanje ispod najmanjeg opsega.
 */
export function initialCeilings(planned: readonly number[], share: number, chapterMax: number | null, minimums: readonly number[] = []): number[] {
  const base = planned.map((words, index) => (words > 0 ? Math.max(partFloor(words, minimums[index]), Math.round(words * share)) : 0))
  const sum = base.reduce((a, b) => a + b, 0)
  if (chapterMax === null || chapterMax <= 0 || sum <= chapterMax * (1 + ROUNDING_SLACK)) return base
  const floors = planned.map((words, index) => (words > 0 ? partFloor(words, minimums[index]) : 0))
  const fixed = floors.reduce((a, b) => a + b, 0)
  if (chapterMax <= fixed) return floors
  const extra = distribute(base.map((words, index) => words - floors[index]), chapterMax - fixed)
  return floors.map((floor, index) => floor + extra[index])
}

/** Dio specifikacije koji određuje donju granicu tvrde granice opsega (podskup PaperSpecSection). */
export interface SpecWordsLike { wordTarget: number; wordMin: number; wordMax: number }

/**
 * Donja granica tvrde granice poglavlja iz specifikacije: cilj (wordTarget), nikad ispod wordMin, najviše wordMax i
 * gornja granica rada `cap`. Specifikacija vrijedi ispred opsega iz plana, a isti zahtjev navodi njezin cilj i raspon:
 * granica iz građe ne smije biti ispod toga, inače prompt sam sebi proturječi ("najviše 300" uz "cilj oko 350, raspon
 * 300 do 400"). Smanjen opseg zbog građe i dalje ide u izvješće pokrivenosti kao SIGNAL. Bez specifikacije 0.
 */
export function specFloor(match: SpecWordsLike | null | undefined, cap: number | null): number {
  if (!match || !(match.wordTarget > 0 || match.wordMin > 0)) return 0
  let floor = Math.max(match.wordMin, match.wordTarget)
  if (match.wordMax > 0) floor = Math.min(floor, match.wordMax)
  if (cap !== null && cap > 0) floor = Math.min(floor, cap)
  return Math.max(0, floor)
}

/** Podiže granice dijelova razmjerno tako da njihov zbroj nije ispod `floor`, u koracima od 10 riječi; zbroj je točno `floor`. */
export function raiseToFloor(ceilings: readonly number[], floor: number): number[] {
  const sum = ceilings.reduce((a, b) => a + b, 0)
  if (floor <= 0 || sum <= 0 || sum >= floor * (1 - ROUNDING_SLACK)) return [...ceilings]
  const out = distribute(ceilings, floor)
  // Donja granica koja nije višekratnik koraka: ostatak ide najvećem dijelu, pa je zbroj točno `floor`.
  out[out.indexOf(Math.max(...out))] += floor - out.reduce((a, b) => a + b, 0)
  return out
}

/**
 * Granice potpoglavlja jednog poglavlja iz jednog cilja: planirani opseg x udio građe, ne ispod donje granice
 * specifikacije (`floor`), do gornje granice poglavlja (`cap`). Prije se plan najprije smanjio na udio građe, a zatim
 * razmjerno podigao do specifikacije, pa je plan 400 i 450 izlazio kao 401 i 449 (FPZG), a 150 kao 144 (EFOS). Kad je
 * cilj jednak planu, plan ostaje netaknut; inače se dijeli samo višak iznad najmanjeg opsega potpoglavlja
 * (`minimums`, npr. 250 za potpoglavlje s tablicom).
 */
export function partCeilings(planned: readonly number[], share: number, cap: number | null, floor: number, minimums: readonly number[] = []): number[] {
  const sum = planned.reduce((a, b) => a + b, 0)
  const wanted = Math.max(Math.round(sum * share), floor)
  const target = cap !== null && cap > 0 ? Math.min(wanted, cap) : wanted
  return target < sum ? initialCeilings(planned, 1, target, minimums) : raiseToFloor(planned, target)
}

/** Granica poglavlja pisanog u cjelini: planirano x udio građe, do gornje granice rada, ali ne ispod donje iz specifikacije. */
export function wholeChapterCeiling(planned: number, share: number, cap: number | null, floor: number): number {
  if (!(planned > 0)) return 0
  return Math.max(Math.min(Math.round(planned * share), cap ?? Infinity), floor)
}

/**
 * Granica sljedećeg dijela uz preraspodjelu: `used` su stvarne riječi dosad napisanih dijelova (naslov i proza), a
 * poglavlje smije imati najviše `chapterMax` (null: zbroj početnih granica). Kad raniji dijelovi prekorače, ostatak
 * proračuna dijeli se na preostale dijelove razmjerno njihovim početnim granicama, u koracima od 10 riječi. Granica
 * nikad ne raste iznad početne ni ne pada ispod najmanjeg opsega dijela (`minimum`, ili početne ako je manja).
 * Prekoračenje koje stane u raspon poglavlja ne skraćuje sljedeći dio (pravo: Uvod 300 postajao je 225).
 */
export function nextCeiling(initial: readonly number[], used: readonly number[], index: number, chapterMax: number | null, minimum = MIN_PART_CEILING_WORDS): number {
  const own = initial[index] ?? 0
  if (own <= 0) return 0
  const cap = chapterMax !== null && chapterMax > 0 ? chapterMax : initial.reduce((a, b) => a + b, 0)
  const spent = used.slice(0, index).reduce((a, b) => a + b, 0)
  const rest = initial.slice(index).reduce((a, b) => a + b, 0)
  if (rest <= 0) return own
  const left = cap - spent
  // Neznatan manjak (zaokruživanje, riječi naslova) ne mijenja planiranu brojku (plan 850 ostaje 850, ne 848).
  if (left >= rest * (1 - ROUNDING_SLACK)) return own
  return Math.max(partFloor(own, minimum), Math.floor((own * Math.max(0, left)) / rest / CEILING_STEP) * CEILING_STEP)
}

/**
 * Gornja granica poglavlja u radu: manji od raspona dijela i onoga što ostaje u ukupnom rasponu rada kad se od njega
 * oduzmu riječi napisanih poglavlja i najmanji opsezi poglavlja koja tek slijede, ali nikad ispod najmanjeg opsega samog dijela.
 */
export function chapterCap(input: { sectionMin?: number; sectionMax: number | null; paperMax: number | null; writtenBefore: number; laterMin: number }): number | null {
  const fromPaper = input.paperMax !== null && input.paperMax > 0 ? Math.max(0, input.paperMax - input.writtenBefore - input.laterMin) : null
  const caps = [input.sectionMax && input.sectionMax > 0 ? input.sectionMax : null, fromPaper].filter((value): value is number => value !== null)
  if (!caps.length) return null
  // Raspon dijela stoji u istoj uputi: granica ispod njegova minimuma traži nemoguće (test engina: 770 uz raspon 850 do 950).
  return Math.max(Math.min(...caps), Math.min(input.sectionMin ?? 0, input.sectionMax && input.sectionMax > 0 ? input.sectionMax : Number.POSITIVE_INFINITY))
}

/** Treba li skraćivanje: riječi iznad granice za više od tolerancije. Bez granice (0) nikad. */
export function exceedsCeiling(words: number, ceiling: number, tolerance = SHORTEN_TOLERANCE): boolean {
  return ceiling > 0 && words > ceiling * (1 + tolerance)
}

/** Nalaz za zahtjev skraćivanja (jedini podatak koji ide modelu uz tekst). */
export function shortenFinding(words: number, ceiling: number): string {
  return `${SHORTEN_FINDING_PREFIX}${ceiling} RIJEČI (sada ${words})`
}

/** Granica iz nalaza skraćivanja ili null kad popis nije zahtjev skraćivanja. */
export function parseShortenFinding(findings: readonly string[] | undefined): { ceiling: number; words: number } | null {
  const first = findings?.[0]
  if (!first || !first.startsWith(SHORTEN_FINDING_PREFIX) || findings.length !== 1) return null
  const match = /^SKRATI NA NAJVIŠE (\d{1,6}) RIJEČI \(sada (\d{1,6})\)$/.exec(first)
  return match ? { ceiling: Number(match[1]), words: Number(match[2]) } : null
}

export interface ShortenVerdict { safe: boolean; reasons: string[]; words: number }

/**
 * Prihvat skraćenog teksta: citati (autor, godina, stranica), brojke i oznake moraju ostati (verify-rewrite, kao kod
 * mehaničkog popravka), tekst mora biti kraći od izvornog i ne prazan. Skraćeni tekst koji je i dalje iznad granice
 * ostaje prihvaćen (kraći je), ali pozivatelj bilježi upozorenje.
 */
export function acceptShortened(before: string, after: string, options: { citationStyle?: string; headings?: readonly string[] }): ShortenVerdict {
  const words = proseWords(after)
  if (!after.trim() || words === 0) return { safe: false, reasons: ['skraćivanje nije vratilo tekst'], words }
  if (words >= proseWords(before)) return { safe: false, reasons: ['skraćeni tekst nije kraći od izvornog'], words }
  const report: RewriteReport = verifyRewrite(before, after, { mode: 'stil', citationStyle: checkerCitationStyle(options.citationStyle), headings: options.headings })
  if (!report.safe) return { safe: false, reasons: report.findings.filter((item) => item.level === 'x').map((item) => item.message).slice(0, 8), words }
  return { safe: true, reasons: [], words }
}

/** Trag jednog dijela za izvješće (AutopilotChecksV1.length). */
export interface LengthTrace {
  /** Redni broj potpoglavlja; 0 kad je poglavlje pisano cijelo. */
  part: number
  ceiling: number
  before: number
  after: number | null
  shortened: boolean
  warning?: string
}

export function lengthWarning(trace: LengthTrace, title: string): string | null {
  const final = trace.after ?? trace.before
  if (!exceedsCeiling(final, trace.ceiling)) return null
  return `${title}: ${final} riječi, granica ${trace.ceiling}${trace.shortened ? ' (i nakon skraćivanja)' : trace.warning ? `; skraćivanje nije prihvaćeno: ${trace.warning}` : ''}`
}

/**
 * Kopija plana s granicama u polju `words` potpoglavlja (a za poglavlje bez potpoglavlja u `pages`), da upute modelu
 * navedu granicu. Samo za kontekst zahtjeva: odobreni plan i njegov otisak se ne diraju.
 */
export function budgetedPlan(plan: AutopilotPlan, section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>, ceilings: ReadonlyMap<number, number>, chapterCeiling?: number): AutopilotPlan {
  const target = planChapterFor(plan, section)
  if (!target) return plan
  return {
    ...plan,
    chapters: plan.chapters.map((chapter) => {
      if (chapter !== target) return chapter
      if (chapter.subchapters?.length) {
        return { ...chapter, subchapters: chapter.subchapters.map((sub, position) => { const ceiling = ceilings.get(position + 1); return ceiling && ceiling > 0 ? { ...sub, words: ceiling } : sub }) }
      }
      return chapterCeiling && chapterCeiling > 0 ? { ...chapter, pages: chapterCeiling / pagesToWords(1) } : chapter
    }),
  }
}
