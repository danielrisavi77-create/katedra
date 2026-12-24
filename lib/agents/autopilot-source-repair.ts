// Popravak izvora u autopilotu na serveru: isti tijek i iste granice kao u pregledniku (lib/manuscript/source-repair), nad
// odlomcima zamrznutima uz run. Bez ciljane pretrage: worker nema novog mrežnog izlaza, pa tvrdnja bez potpore ostaje
// otvorena, sužava se ili uklanja. Pozivi modela dolaze izvana, svaki sa svojim ključem naplate i oporavkom.
import type { CitationStyleChoice } from '../academic/citation-style'
import { ownNumbers } from '../empirical/data/check'
import { citationEvidence } from '../evidence/citation-evidence'
import type { EvidenceSourceRecord } from '../evidence/types'
import type { EvidenceSnapshot, WritingTask, WritingTaskContext } from '../manuscript/ai-task-contract'
import { mergeFindings, parseCitationCheckResponse, scanChapterCitations } from '../manuscript/citation-check'
import { protectionFor } from '../manuscript/source-repair/policy'
import { boundedLog, citationCheckOutput } from '../manuscript/source-repair/record'
import { repairSources } from '../manuscript/source-repair/run'
import type { SourceRepairLog } from '../manuscript/source-repair/types'
import type { ManuscriptV1 } from '../manuscript/types'

/** Zamrznuti odlomci runa kao zapisi izvora; brojevi stranica i odlomaka ostaju oni iz zapisa. */
export function recordsFromEvidence(evidence: readonly EvidenceSnapshot[]): EvidenceSourceRecord[] {
  const out = new Map<string, EvidenceSourceRecord>()
  for (const item of evidence) {
    if (item.pageKind !== 'printed' && item.pageKind !== 'physical' && item.pageKind !== 'none') continue
    const known = out.get(item.sourceId) ?? { sourceId: item.sourceId, fileName: '', pageCount: 0, pageKind: item.pageKind, hints: {}, passages: [], textChars: 0, ingestedAt: '' }
    if (!known.passages.some((passage) => passage.pageLabel === item.pageLabel && passage.passage === item.passage && passage.text === item.text)) {
      known.passages.push({
        id: `${item.sourceId}#${known.passages.length}`, sourceId: item.sourceId, pageLabel: item.pageLabel, pageKind: item.pageKind, passage: item.passage, text: item.text,
        ...(item.part ? { part: item.part } : {}), ...(item.webSection !== undefined ? { webSection: item.webSection } : {}), charStart: known.textChars, charEnd: known.textChars + item.text.length,
      })
      known.textChars += item.text.length
    }
    out.set(item.sourceId, known)
  }
  return [...out.values()]
}

export interface ServerRepairInput {
  manuscript: ManuscriptV1
  sectionId: string
  text: string
  /** Sirovi odgovor provjere citata istog koraka. */
  checkOutput: string
  /** Odlomci poglavlja i svi odlomci runa. */
  own: readonly EvidenceSnapshot[]
  all: readonly EvidenceSnapshot[]
  style: CitationStyleChoice
  /** Pozivi koje su popravci ranijih poglavlja ovog runa već potrošili (iz spremljenih rezultata, pa isti pri oporavku). */
  spent: number
  call: (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>, index: number) => Promise<string>
}

export interface ServerRepair { text: string; checkOutput: string; log: SourceRepairLog }

/** Null kad nema što popraviti; greška poziva nikad ne izlazi van, a tekst tada ostaje kakav je bio. */
export async function repairServerChapter(input: ServerRepairInput): Promise<ServerRepair | null> {
  const { manuscript, text, sectionId, style } = input
  const { sources } = manuscript
  const parsed = parseCitationCheckResponse(input.checkOutput, text)
  if (!parsed.ok) return null
  const records = recordsFromEvidence(input.all)
  const evidence = citationEvidence(text, input.own, input.all, sources)
  const findings = mergeFindings(scanChapterCitations(text, sources, evidence, ownNumbers(manuscript)).findings, parsed.findings)
  if (!findings.length) return null
  let index = 0
  const ask = (task: WritingTask, context: Omit<WritingTaskContext, 'manuscript'>) => { index += 1; return input.call(task, context, index) }
  const result = await repairSources({
    text, findings, material: { sources, records, abstractFirstPage: manuscript.meta?.unitId === 'fpzg' }, evidence,
    style: { key: style.key, pages: style.pages, footnotes: style.footnotes, numeric: style.numeric },
    protection: protectionFor(manuscript), ...ownNumbers(manuscript), budget: { calls: input.spent, searches: 0 }, signal: new AbortController().signal,
    ports: {
      propose: (repairItems, passages) => ask({ kind: 'source_repair', sectionId }, { repairItems, ...(passages.length ? { evidence: passages } : {}) }),
      check: (chapterText, passages) => ask({ kind: 'citation_check', sectionId }, { chapterText, ...(passages.length ? { evidence: passages } : {}), ...(records.length ? { fullTextIds: records.map((record) => record.sourceId) } : {}) }),
      current: () => true, isBudgetError: () => false,
    },
  })
  return result.log.repairs.length || result.log.open.length ? { text: result.text, checkOutput: citationCheckOutput(result.findings), log: boundedLog(result.log) } : null
}
