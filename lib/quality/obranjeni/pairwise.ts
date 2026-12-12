// Slijepa parna usporedba Katedra naspram izvornika. Sudac vidi samo "A" i "B"; svaki kriterij se ocjenjuje
// dvaput sa zamijenjenim polozajima (otklanja pristranost polozaja). Neslaganje dvaju prolaza je nerijeseno.
import { MIN_QUOTE_CHARS } from '../judge'
import { criteriaDefinitionLines, JUDGE_CRITERIA, judgeCorpus, type JudgeCriterion } from '../judge-criteria'
import type { QualityManuscript } from '../rubric'

export type Side = 'A' | 'B'
export type Winner = Side | 'tie'
export type Who = 'katedra' | 'original' | 'tie'

export interface PairwiseRequest {
  criteria: readonly JudgeCriterion[]
  a: QualityManuscript
  b: QualityManuscript
  instruction: string
}
/** Zamjenjiva funkcija suca; vraca neprovjereni izlaz. Davatelj suca mora biti razlicit od davatelja pisca. */
export type PairwiseJudgeFn = (request: PairwiseRequest) => Promise<unknown>

export interface PairwiseVerdict { criterion: JudgeCriterion; winner: Winner; rationale: string; evidence: Array<{ side: Side; quote: string }> }
export interface PairwiseValidation { ok: boolean; verdicts: PairwiseVerdict[]; errors: string[] }

export function buildPairwiseInstruction(criteria: readonly JudgeCriterion[]): string {
  return [
    'Usporedi dva rukopisa, A i B, istog zadatka. Ne znas tko ih je napisao. Za svaki kriterij odredi bolji (winner: "A", "B" ili "tie" kad nema jasne razlike).',
    `Svaka ocjena MORA imati evidence: barem jedan DOSLOVNI citat (najmanje ${MIN_QUOTE_CHARS} znakova) iz rukopisa koji navodis uz oznaku strane (side "A" ili "B"). Ocjena bez citata se odbacuje.`,
    'Ne prepravljaj tekst, ne piši nove rečenice i ne ocjenjuj formu dokumenta (margine, fontovi, polja); to radi samo Lekta.',
    'Svaki kriterij ocjenjuj samo po njegovoj definiciji ispod; ne pogađaj značenje imena i ne prenosi ocjenu jednog kriterija na drugi.',
    `Kriteriji: ${criteria.join(', ')}.`,
    'Definicije kriterija (što se gleda i što je bolje):',
    ...criteriaDefinitionLines(criteria),
    'Izlaz je JSON: { "verdicts": [ { "criterion": string, "winner": "A"|"B"|"tie", "rationale": string, "evidence": [ { "side": "A"|"B", "quote": string } ] } ] }.',
  ].join('\n')
}

const squash = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()
// Sudac vidi naslove dijela ("## Naslov"), pa je i naslov doslovni citat (prvi živi test: "## 2. Teorijski okvir").
const corpus = judgeCorpus
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

export function validatePairwiseOutput(raw: unknown, a: QualityManuscript, b: QualityManuscript, criteria: readonly JudgeCriterion[] = JUDGE_CRITERIA): PairwiseValidation {
  const errors: string[] = []
  let parsed: unknown = raw
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) } catch { return { ok: false, verdicts: [], errors: ['Izlaz suca nije valjan JSON.'] } } }
  const root = obj(parsed)
  const list = Array.isArray(parsed) ? parsed : root && Array.isArray(root.verdicts) ? root.verdicts : null
  if (!list) return { ok: false, verdicts: [], errors: ['Izlaz suca nema popis "verdicts".'] }
  const text: Record<Side, string> = { A: corpus(a), B: corpus(b) }
  const accepted = new Map<JudgeCriterion, PairwiseVerdict>()
  list.forEach((item, index) => {
    const e = obj(item)
    const label = `verdicts[${index}]`
    if (!e) { errors.push(`${label}: nije objekt.`); return }
    const c = e.criterion
    if (typeof c !== 'string' || !criteria.includes(c as JudgeCriterion)) { errors.push(`${label}: nepoznat ili netrazen kriterij.`); return }
    const criterion = c as JudgeCriterion
    if (accepted.has(criterion)) { errors.push(`${label}: kriterij ${criterion} je ocijenjen dvaput.`); return }
    if (e.winner !== 'A' && e.winner !== 'B' && e.winner !== 'tie') { errors.push(`${label} (${criterion}): winner mora biti "A", "B" ili "tie".`); return }
    const rationale = typeof e.rationale === 'string' ? e.rationale.trim() : ''
    if (!rationale) { errors.push(`${label} (${criterion}): nedostaje obrazlozenje.`); return }
    const evidence: PairwiseVerdict['evidence'] = []
    for (const piece of Array.isArray(e.evidence) ? e.evidence : []) {
      const p = obj(piece)
      const side = p?.side
      const quote = typeof p?.quote === 'string' ? p.quote : ''
      if (side !== 'A' && side !== 'B') { errors.push(`${label} (${criterion}): citat bez strane A ili B.`); continue }
      if (squash(quote).length < MIN_QUOTE_CHARS) { errors.push(`${label} (${criterion}): citat je prekratak.`); continue }
      if (!text[side].includes(squash(quote))) { errors.push(`${label} (${criterion}): citat se ne nalazi doslovno u rukopisu ${side}.`); continue }
      evidence.push({ side, quote: quote.trim() })
    }
    if (!evidence.length) { errors.push(`${label} (${criterion}): ocjena bez valjanog citata se odbija.`); return }
    accepted.set(criterion, { criterion, winner: e.winner, rationale, evidence })
  })
  for (const c of criteria) if (!accepted.has(c)) errors.push(`Nedostaje valjana ocjena za kriterij ${c}.`)
  return { ok: errors.length === 0, verdicts: [...accepted.values()], errors }
}

export interface CriterionResult {
  criterion: JudgeCriterion
  /** Presuda prolaza 1 (Katedra je A) i prolaza 2 (Katedra je B), preracunate na tko je bolji. */
  run1: Who
  run2: Who
  final: Who
  /** Dva prolaza se ne slazu (pristranost polozaja): ishod je tie. */
  positionBiased: boolean
  evidence: Array<{ who: Who | 'katedra' | 'original'; quote: string; run: 1 | 2 }>
  rationale: string[]
}

export interface PairwiseResult {
  ok: boolean
  errors: string[]
  criteria: CriterionResult[]
  tally: { win: number; tie: number; loss: number }
  positionBiased: number
}

const whoOf = (winner: Winner, katedraSide: Side): Who => (winner === 'tie' ? 'tie' : winner === katedraSide ? 'katedra' : 'original')

/** Spaja dva prolaza. Slaganje daje ishod; neslaganje je tie. Neispravan prolaz obara cijelo mjerenje. */
export function aggregatePairwise(run1: PairwiseValidation, run2: PairwiseValidation, criteria: readonly JudgeCriterion[] = JUDGE_CRITERIA): PairwiseResult {
  const errors = [...run1.errors.map((e) => `prolaz 1: ${e}`), ...run2.errors.map((e) => `prolaz 2: ${e}`)]
  const rows: CriterionResult[] = []
  const tally = { win: 0, tie: 0, loss: 0 }
  let biased = 0
  if (!errors.length) {
    for (const criterion of criteria) {
      const v1 = run1.verdicts.find((v) => v.criterion === criterion)!
      const v2 = run2.verdicts.find((v) => v.criterion === criterion)!
      const r1 = whoOf(v1.winner, 'A')
      const r2 = whoOf(v2.winner, 'B')
      const positionBiased = r1 !== r2
      const final: Who = positionBiased ? 'tie' : r1
      if (positionBiased) biased += 1
      if (final === 'katedra') tally.win += 1
      else if (final === 'original') tally.loss += 1
      else tally.tie += 1
      const tag = (side: Side, katedraSide: Side): Who => (side === katedraSide ? 'katedra' : 'original')
      rows.push({
        criterion, run1: r1, run2: r2, final, positionBiased,
        evidence: [...v1.evidence.map((e) => ({ who: tag(e.side, 'A'), quote: e.quote, run: 1 as const })), ...v2.evidence.map((e) => ({ who: tag(e.side, 'B'), quote: e.quote, run: 2 as const }))],
        rationale: [v1.rationale, v2.rationale],
      })
    }
  }
  return { ok: !errors.length, errors, criteria: rows, tally, positionBiased: biased }
}

/** Dva prolaza sa zamijenjenim polozajima. Sudac ne dobiva nikakvu oznaku koji je rukopis Katedrin. */
export async function runPairwise(judge: PairwiseJudgeFn, katedra: QualityManuscript, original: QualityManuscript, criteria: readonly JudgeCriterion[] = JUDGE_CRITERIA): Promise<PairwiseResult> {
  const instruction = buildPairwiseInstruction(criteria)
  const [raw1, raw2] = await Promise.all([
    judge({ criteria, a: katedra, b: original, instruction }),
    judge({ criteria, a: original, b: katedra, instruction }),
  ])
  return pairwiseFromRaw(raw1, raw2, katedra, original, criteria)
}

/** Obrada dvaju sirovih sudačkih izlaza (prolaz 1: Katedra je A; prolaz 2: Katedra je B). Koristi je i način s datotekama. */
export function pairwiseFromRaw(raw1: unknown, raw2: unknown, katedra: QualityManuscript, original: QualityManuscript, criteria: readonly JudgeCriterion[] = JUDGE_CRITERIA): PairwiseResult {
  return aggregatePairwise(validatePairwiseOutput(raw1, katedra, original, criteria), validatePairwiseOutput(raw2, original, katedra, criteria), criteria)
}
