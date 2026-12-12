// Sučelje za LLM suca kvalitete. Sudac je zamjenjiva funkcija (nije vezan uz davatelja) i ocjenjuje
// samo dimenzije rubrike. Ocjena bez doslovnog citata iz rukopisa se odbija: sud bez dokaza nije sud.
// Informativno: sudac ne provjerava formu dokumenta (to radi samo Lekta) i nije deterministička provjera.
import { criteriaDefinitionLines, isJudgeCriterion, judgeCorpus, type JudgeCriterion } from './judge-criteria'
import { RUBRIC_DIMENSIONS, type QualityManuscript } from './rubric'

export interface JudgeEvidence {
  /** Doslovni citat iz rukopisa (razmaci se normaliziraju). */
  quote: string
  sectionTitle?: string
}

export interface JudgeScore {
  dimension: JudgeCriterion
  /** 0 do 1. */
  score: number
  rationale: string
  evidence: JudgeEvidence[]
}

export interface JudgeRequest {
  dimensions: readonly JudgeCriterion[]
  manuscript: QualityManuscript
  /** Upute sucu; sastavlja ih buildJudgeInstruction. */
  instruction: string
}

/** Zamjenjiva funkcija: pozivatelj je veže uz davatelja. Vraća neprovjereni izlaz (objekt ili JSON tekst). */
export type JudgeFn = (request: JudgeRequest) => Promise<unknown>

export const MIN_QUOTE_CHARS = 12

export function buildJudgeInstruction(dimensions: readonly JudgeCriterion[]): string {
  return [
    'Ocijeni rukopis po navedenim dimenzijama rubrike. Za svaku vrati score od 0 do 1, kratko obrazloženje (rationale) i evidence.',
    `Svaka ocjena MORA imati barem jedan DOSLOVNI citat iz rukopisa (najmanje ${MIN_QUOTE_CHARS} znakova, prepisan bez izmjene). Ocjena bez citata se odbacuje.`,
    'Ne prepravljaj tekst, ne piši nove rečenice i ne ocjenjuj formu dokumenta (margine, fontovi, polja); to radi samo Lekta.',
    'Svaku dimenziju ocjenjuj samo po njezinoj definiciji ispod; ne pogađaj značenje imena.',
    `Dimenzije: ${dimensions.join(', ')}.`,
    'Definicije (što se gleda i što je bolje):',
    ...criteriaDefinitionLines(dimensions),
    'Izlaz je JSON: { "scores": [ { "dimension": string, "score": number, "rationale": string, "evidence": [ { "quote": string, "sectionTitle"?: string } ] } ] }.',
  ].join('\n')
}

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** Korpus za doslovne citate: naslovi dijelova ("## Naslov") i tekst, kako ih sudac vidi. */
export function manuscriptCorpus(manuscript: QualityManuscript): string {
  return judgeCorpus(manuscript)
}

export interface JudgeValidation {
  ok: boolean
  scores: JudgeScore[]
  errors: string[]
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Provjerava izlaz suca: sve tražene dimenzije, raspon, obrazloženje i citate koji doslovno postoje u rukopisu. */
export function validateJudgeOutput(raw: unknown, manuscript: QualityManuscript, dimensions: readonly JudgeCriterion[] = RUBRIC_DIMENSIONS): JudgeValidation {
  const errors: string[] = []
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw) } catch { return { ok: false, scores: [], errors: ['Izlaz suca nije valjan JSON.'] } }
  }
  const root = asObject(parsed)
  const list = Array.isArray(parsed) ? parsed : root && Array.isArray(root.scores) ? root.scores : null
  if (!list) return { ok: false, scores: [], errors: ['Izlaz suca nema popis "scores".'] }

  const corpus = manuscriptCorpus(manuscript)
  const accepted = new Map<JudgeCriterion, JudgeScore>()
  list.forEach((item, index) => {
    const entry = asObject(item)
    const label = `scores[${index}]`
    if (!entry) { errors.push(`${label}: nije objekt.`); return }
    const dimension = entry.dimension
    if (!isJudgeCriterion(dimension)) { errors.push(`${label}: nepoznata dimenzija.`); return }
    const dim = dimension as JudgeCriterion
    if (!dimensions.includes(dim)) { errors.push(`${label}: dimenzija ${dim} nije tražena.`); return }
    if (accepted.has(dim)) { errors.push(`${label}: dimenzija ${dim} je ocijenjena dvaput.`); return }
    const score = entry.score
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) { errors.push(`${label} (${dim}): score mora biti broj od 0 do 1.`); return }
    const rationale = typeof entry.rationale === 'string' ? entry.rationale.trim() : ''
    if (!rationale) { errors.push(`${label} (${dim}): nedostaje obrazloženje.`); return }
    const evidenceRaw = Array.isArray(entry.evidence) ? entry.evidence : []
    const evidence: JudgeEvidence[] = []
    for (const piece of evidenceRaw) {
      const obj = asObject(piece)
      const quote = typeof obj?.quote === 'string' ? obj.quote : ''
      if (squash(quote).length < MIN_QUOTE_CHARS) { errors.push(`${label} (${dim}): citat je prekratak ili ga nema.`); continue }
      if (!corpus.includes(squash(quote))) { errors.push(`${label} (${dim}): citat se ne nalazi doslovno u rukopisu.`); continue }
      evidence.push({ quote: quote.trim(), sectionTitle: typeof obj?.sectionTitle === 'string' ? obj.sectionTitle : undefined })
    }
    if (!evidence.length) { errors.push(`${label} (${dim}): ocjena bez valjanog citata se odbija.`); return }
    accepted.set(dim, { dimension: dim, score, rationale, evidence })
  })
  for (const dim of dimensions) if (!accepted.has(dim)) errors.push(`Nedostaje valjana ocjena za dimenziju ${dim}.`)
  return { ok: errors.length === 0, scores: [...accepted.values()], errors }
}

/** Pozove suca i provjeri izlaz. Ne ponavlja pokušaje i ne popravlja ocjene: neispravan izlaz je neuspjeh mjerenja. */
export async function runJudge(judge: JudgeFn, manuscript: QualityManuscript, dimensions: readonly JudgeCriterion[] = RUBRIC_DIMENSIONS): Promise<JudgeValidation> {
  const raw = await judge({ dimensions, manuscript, instruction: buildJudgeInstruction(dimensions) })
  return validateJudgeOutput(raw, manuscript, dimensions)
}
