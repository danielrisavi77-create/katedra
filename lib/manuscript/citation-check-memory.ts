// Ishod provjere citata po poglavlju, zapamćen na ovom uređaju. Nalazi inače žive samo dok je studio otvoren, a ploča
// citata ih treba i kasnije. Pamte se nalazi i otisci rečenica koje je provjera stvarno pročitala: izmijenjena rečenica
// nije provjerena, a rečenica bez nalaza nije "potvrđena" nego samo bez prijave.
import { stableHash } from '../evidence/text'
import { readStorage, writeStorage } from './browser-storage'
import { citedSourceOrder, PROBLEM_LABEL, RELATION_LABEL, type CitationFinding, type CitationOrigin, type CitationProblem, type CitationRelation } from './citation-check'
import { ATOM, lensSentences } from './citation-lens'
import { inlineFootnote } from './footnotes'
import type { ManuscriptSourceV1 } from './types'

type StorageLike = Parameters<typeof writeStorage>[0]

export interface RememberedFinding { quote: string; problem: CitationProblem; relation?: CitationRelation; origin: CitationOrigin; note: string; sourceId?: string }
export interface RememberedCheck { at: string; sentences: string[]; findings: RememberedFinding[] }

const MAX_SENTENCES = 800
const MAX_FINDINGS = 200
export const checkMemoryKey = (projectId: string): string => `katedra_citation_checks_v1:${projectId}`

const NOTE = /\^\[[^[\]\n]+\]/g
const plain = (text: string): string => text.replace(/[*_#>`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const withoutNotes = (text: string): string => plain(text.replace(NOTE, ''))
export const sentenceHash = (sentence: string): string => stableHash(plain(sentence))

/** Rečenice teksta poglavlja istim rezom kao u ploči, sa zapisom bilješki. */
function chapterSentences(text: string): string[] {
  return text.split('\n').flatMap((line) => {
    const notes: string[] = []
    const masked = line.replace(NOTE, (match) => { notes.push(match.slice(2, -1)); return ATOM })
    let next = 0
    return lensSentences(masked).map((sentence) => sentence.replace(new RegExp(ATOM, 'g'), () => inlineFootnote(notes[next++] ?? '')))
  })
}

/** `sources` je popis koji je provjera vidjela: ključ I3 je treći izvor tog popisa. */
export function rememberedCheck(input: { text: string; findings: readonly CitationFinding[]; sources: readonly ManuscriptSourceV1[]; at: string }): RememberedCheck {
  return {
    at: input.at,
    sentences: [...new Set(chapterSentences(input.text).map(sentenceHash))].slice(0, MAX_SENTENCES),
    findings: input.findings.slice(0, MAX_FINDINGS).map((finding) => {
      const key = /^I(\d+)$/.exec(finding.sourceKey ?? '')
      const source = key ? input.sources[Number(key[1]) - 1] : undefined
      // Ključ koji ne odgovara izvoru iz same rečenice ne smije pripisati nalaz krivom izvoru.
      const cited = citedSourceOrder(finding.quote, input.sources).map((index) => input.sources[index].id)
      const sourceId = source && (!cited.length || cited.includes(source.id)) ? source.id : undefined
      return { quote: finding.quote, problem: finding.problem, origin: finding.origin, note: finding.note, ...(finding.relation ? { relation: finding.relation } : {}), ...(sourceId ? { sourceId } : {}) }
    }),
  }
}

function readAll(storage: StorageLike, projectId: string): Record<string, RememberedCheck> {
  try {
    const value: unknown = JSON.parse(readStorage(storage, checkMemoryKey(projectId)) || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, RememberedCheck> : {}
  } catch { return {} }
}

export function readCheck(storage: StorageLike, projectId: string, sectionId: string): RememberedCheck | null {
  const check = readAll(storage, projectId)[sectionId]
  return check && typeof check.at === 'string' && Array.isArray(check.sentences) && Array.isArray(check.findings) ? check : null
}

export function writeCheck(storage: StorageLike, projectId: string, sectionId: string, check: RememberedCheck): boolean {
  return writeStorage(storage, checkMemoryKey(projectId), JSON.stringify({ ...readAll(storage, projectId), [sectionId]: check }))
}

export type SentenceCheck = { state: 'nije_provjereno' } | { state: 'provjereno'; at: string; findings: RememberedFinding[] }

/** Što je ranija provjera rekla o rečenici (`parts` iz sentenceOf). Izmijenjena rečenica nije provjerena. */
export function checkForSentence(check: RememberedCheck | null, parts: readonly string[]): SentenceCheck {
  if (!check || !parts.length || !parts.every((part) => check.sentences.includes(sentenceHash(part)))) return { state: 'nije_provjereno' }
  const own = parts.map(withoutNotes)
  const findings = check.findings.filter((finding) => {
    const quote = withoutNotes(finding.quote).replace(/…$/, '').trim()
    return quote.length > 0 && own.some((part) => part.includes(quote) || (part.length >= 20 && quote.includes(part)))
  })
  return { state: 'provjereno', at: check.at, findings }
}

/** Presuda nalaza riječima. "Ne podupire" stoji samo kad je model imao građu izvora. */
export function findingVerdict(finding: Pick<RememberedFinding, 'problem' | 'relation'>): string {
  if (finding.relation === 'unknown') return 'Potpora nije procijenjena: provjera nije imala građu ovog izvora'
  if (finding.relation === 'supports') return `${RELATION_LABEL.supports}, stranica nije potvrđena`
  if (finding.relation) return RELATION_LABEL[finding.relation]
  return PROBLEM_LABEL[finding.problem] ?? 'Nalaz provjere'
}
