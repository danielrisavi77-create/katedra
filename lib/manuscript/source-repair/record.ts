// Zapis popravka koji putuje uz poglavlje sa servera: strogo čitanje i provjera citata zapisana istim oblikom koji studio čita.
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, RELATION_LABEL, type CitationFinding, type CitationProblem } from '../citation-check'
import type { RepairAction, RepairStop, SourceRepairLog } from './types'

const ACTIONS: ReadonlySet<string> = new Set<RepairAction>(['stranica_potvrdena', 'stranica_ispravljena', 'stranica_uklonjena', 'odlomak', 'drugi_izvor', 'citat_dodan', 'novi_izvor', 'ublazeno', 'uklonjeno'])
const STOPS: ReadonlySet<string> = new Set<RepairStop>(['granica', 'proracun', 'greska', 'prekid'])
const PROBLEMS: ReadonlySet<string> = new Set<CitationProblem>(['bez_izvora', 'izvor_ne_podupire', 'brojka_nije_u_izvoru', 'provjeri_stranicu', 'izvor_nije_na_popisu', 'oznaka', 'brojka_bez_izvora', 'brojka_iz_drugog_izvora', 'brojka_nije_u_gradi'])
const LIMITS = { entries: 200, sentence: 4_000, text: 1_000 } as const

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
const count = (value: unknown): boolean => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000

function isRepair(value: unknown): boolean {
  if (!record(value)) return false
  const { source, beside } = value
  return text(value.id, 40) && ACTIONS.has(String(value.action)) && PROBLEMS.has(String(value.problem)) && text(value.before, LIMITS.sentence) && value.before.length > 0
    && text(value.after, LIMITS.sentence) && text(value.reason, LIMITS.text) && typeof value.model === 'boolean' && (value.undone === undefined || value.undone === true)
    && (source === undefined || (record(source) && text(source.id, 200) && text(source.title, LIMITS.text) && (source.page === undefined || text(source.page, 40)) && (source.passage === undefined || text(source.passage, LIMITS.sentence))))
    && (beside === undefined || (record(beside) && text(beside.sentence, LIMITS.sentence) && (beside.at === 'iza' || beside.at === 'ispred')))
}

export function isSourceRepairLog(value: unknown): value is SourceRepairLog {
  return record(value) && Array.isArray(value.repairs) && value.repairs.length <= LIMITS.entries && value.repairs.every(isRepair)
    && Array.isArray(value.open) && value.open.length <= LIMITS.entries && value.open.every((item) => record(item) && text(item.quote, LIMITS.sentence) && PROBLEMS.has(String(item.problem)) && text(item.why, LIMITS.text))
    && count(value.calls) && count(value.searches) && (value.stoppedBy === undefined || STOPS.has(String(value.stoppedBy)))
}

/** Zapis unutar granica pohrane; dulji popis otvorenih mjesta se skraćuje, a nalazi ionako stoje u provjeri citata. */
export const boundedLog = (log: SourceRepairLog): SourceRepairLog => ({ ...log, open: log.open.filter((item) => item.quote.length <= LIMITS.sentence).slice(0, LIMITS.entries) })

/** Nalazi AI provjere kao CITATI:JSON blok; lokalne nalaze studio računa sam nad istim tekstom. */
export function citationCheckOutput(findings: readonly CitationFinding[]): string {
  const rows = findings.filter((finding) => finding.origin !== 'local').map((finding) => {
    // Parser odnos ponovno ispisuje ispred bilješke, pa se ovdje skida da ne stoji dvaput.
    const lead = finding.relation ? `${RELATION_LABEL[finding.relation]}${finding.sourceKey ? ` (${finding.sourceKey})` : ''}. ` : ''
    return {
      quote: finding.quote.replace(/…$/, ''), problem: finding.problem, severity: finding.severity, note: lead && finding.note.startsWith(lead) ? finding.note.slice(lead.length) : finding.note,
      ...(finding.relation ? { relation: finding.relation } : {}), ...(finding.sourceKey ? { source: finding.sourceKey } : {}),
      ...(finding.supportKey ? { oslonac: finding.supportKey } : {}),
    }
  })
  return `${CITATION_JSON_OPEN}${JSON.stringify({ findings: rows })}${CITATION_JSON_CLOSE}`
}
