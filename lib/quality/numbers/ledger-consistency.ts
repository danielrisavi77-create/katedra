// Port `katedra-lite/scripts/consistency_check.py`: deterministicki cross-chapter consistency nad claim ledgerom.
// Nije semanticki sudac: gradi graf poglavlja preko normaliziranih claim anchora i prijavljuje samo dokazive signale
// (razlicite brojke za isti anchor, obrnuta eksplicitna negacija). Paketova ozbiljnost je "blocking", pa su ti nalazi HARD
// (jedini HARD u ovom paketu uz p-vrijednost izvan [0, 1]); pokrivenost manja od dva poglavlja je "insufficient", ne zeleno.

import { py } from '../style/text'
import { asciiFold, cmp, sortedStrings, type QualityFinding } from './common'

const NUM_RE = /(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)*\s*%?(?![\p{L}\p{N}_])/gu

const NEG_EXPANSIONS: Record<string, string> = {
  nije: 'ne je', nisu: 'ne su', nisam: 'ne sam', nismo: 'ne smo', niste: 'ne ste', necu: 'ne cu', neces: 'ne ces', nece: 'ne ce', necemo: 'ne cemo',
  necete: 'ne cete', nemam: 'ne imam', nemas: 'ne imas', nemamo: 'ne imamo', nemate: 'ne imate', nemaju: 'ne imaju', nema: 'ne ima',
}
const NEG_EXPAND_RE = py(String.raw`\b(${Object.keys(NEG_EXPANSIONS).sort((a, b) => b.length - a.length).join('|')})\b`, 'g')
const NEG_RE = py(String.raw`\bne\b`, 'g')
const AUX_RE = py(String.raw`\b(?:je|su|sam|smo|ste|ce|cu|ces|cemo|cete)\b`, 'g')

export interface LedgerClaim {
  claim_id: string
  text: string
  location: { chapter: string }
}

function normalized(text: string): string {
  return asciiFold((text ?? '').toLowerCase()).replace(NEG_EXPAND_RE, (m) => NEG_EXPANSIONS[m])
}

/** Hrvatska pravila pisanja brojeva: zarez je decimalni, tocka je grupni razdjelnik samo u "1.234.567". */
export function canonicalNumber(raw: string): string {
  let token = (raw ?? '').replace(/\s+/gu, '')
  const postotak = token.endsWith('%')
  if (postotak) token = token.slice(0, -1)
  if (token.includes(',')) token = token.replaceAll('.', '').replaceAll(',', '.')
  else if (/^\d{1,3}(?:\.\d{3})+$/u.test(token)) token = token.replaceAll('.', '')
  if (!/^\d+(?:\.\d+)?$/u.test(token)) return (raw ?? '').replace(/\s+/gu, '')
  let out = token.replace(/^0+(?=\d)/u, '')
  if (out.includes('.')) out = out.replace(/0+$/u, '').replace(/\.+$/u, '')
  return out + (postotak ? '%' : '')
}

function numbers(text: string): string[] {
  return Array.from((text ?? '').matchAll(NUM_RE), (m) => canonicalNumber(m[0]))
}

function polarity(text: string): number {
  return new RegExp(NEG_RE.source, 'u').test(normalized(text)) ? -1 : 1
}

export function claimAnchor(text: string): string {
  let s = normalized(text)
  s = s.replace(NUM_RE, ' ')
  s = s.replace(NEG_RE, ' ')
  s = s.replace(AUX_RE, ' ')
  s = s.replace(/[^a-z0-9]+/gu, ' ')
  return s.replace(/\s+/gu, ' ').trim()
}

export interface LedgerFinding {
  type: 'numeric_conflict' | 'polarity_conflict'
  severity: 'blocking'
  anchor: string
  chapters: string[]
  claim_ids: string[]
  details: string
}

export interface LedgerReport {
  schema_version: 1
  check_kind: 'deterministic_claim_consistency'
  read_only: true
  coverage_status: 'sufficient' | 'insufficient'
  graph: {
    nodes: Array<{ chapter: string; claims: number }>
    edges: Array<{ kind: 'shared_claim_anchor'; anchor: string; chapters: string[]; claim_ids: string[] }>
  }
  findings: LedgerFinding[]
  summary: { chapters: number; edges: number; findings: number; blocking: number }
  qualityFindings: QualityFinding[]
}

const chapterOf = (row: LedgerClaim): string => String(row.location?.chapter ?? '').trim()

export function evaluateClaims(claims: LedgerClaim[]): LedgerReport {
  const seen = new Set<string>()
  for (const row of claims) {
    const cid = String(row.claim_id ?? '').trim()
    const text = String(row.text ?? '').trim()
    if (!cid || !text || !chapterOf(row)) throw new Error('svaki claim treba neprazne claim_id, text i location.chapter')
    if (seen.has(cid)) throw new Error(`duplikat claim_id: ${cid}`)
    seen.add(cid)
  }
  const grouped = new Map<string, LedgerClaim[]>()
  const chapterCounts = new Map<string, number>()
  for (const row of claims) {
    const chapter = chapterOf(row)
    chapterCounts.set(chapter, (chapterCounts.get(chapter) ?? 0) + 1)
    const anchor = claimAnchor(String(row.text ?? ''))
    if (anchor) grouped.set(anchor, [...(grouped.get(anchor) ?? []), row])
  }
  const nodes = sortedStrings(chapterCounts.keys()).map((chapter) => ({ chapter, claims: chapterCounts.get(chapter)! }))
  const edges: LedgerReport['graph']['edges'] = []
  const findings: LedgerFinding[] = []
  for (const anchor of sortedStrings(grouped.keys())) {
    const rows = grouped.get(anchor)!
    const chapters = sortedStrings(new Set(rows.map(chapterOf)))
    if (chapters.length < 2) continue
    const claim_ids = sortedStrings(rows.map((r) => String(r.claim_id)))
    edges.push({ kind: 'shared_claim_anchor', anchor, chapters, claim_ids })
    const numericSets = new Set(rows.map((r) => JSON.stringify(numbers(String(r.text ?? '')))))
    const nonEmpty = Array.from(numericSets).filter((x) => x !== '[]')
    if (nonEmpty.length > 1) {
      findings.push({ type: 'numeric_conflict', severity: 'blocking', anchor, chapters, claim_ids, details: 'isti claim-anchor kroz poglavlja koristi različite brojčane vrijednosti' })
    }
    const polarities = new Set(rows.map((r) => polarity(String(r.text ?? ''))))
    if (polarities.size > 1) {
      findings.push({ type: 'polarity_conflict', severity: 'blocking', anchor, chapters, claim_ids, details: 'isti claim-anchor pojavljuje se s eksplicitno obrnutom negacijom' })
    }
  }
  findings.sort((a, b) => cmp(a.type, b.type) || cmp(a.anchor, b.anchor))
  const blocking = findings.filter((f) => f.severity === 'blocking').length
  const coverage_status = nodes.length >= 2 && edges.length > 0 ? 'sufficient' : 'insufficient'
  const qualityFindings: QualityFinding[] = findings.map((f) => ({
    id: f.type === 'numeric_conflict' ? 'ledger-brojke-proturjece' : 'ledger-negacija-proturjeci',
    check: 'consistency_check',
    level: 'HARD',
    severity: 'greska',
    message: `${f.details} (${f.chapters.join(', ')})`,
    excerpt: f.anchor,
  }))
  if (coverage_status === 'insufficient') {
    qualityFindings.push({
      id: 'ledger-pokrivenost-nedovoljna',
      check: 'consistency_check',
      level: 'SIGNAL',
      severity: 'upozorenje',
      message: 'claim ledger pokriva manje od dva poglavlja ili nema zajednickih anchora: provjera dosljednosti nije izvedena, to nije zeleno',
      advice: 'Dopuni claim ledger tvrdnjama iz barem jos jednog poglavlja pa ponovi provjeru.',
    })
  }
  return {
    schema_version: 1,
    check_kind: 'deterministic_claim_consistency',
    read_only: true,
    coverage_status,
    graph: { nodes, edges },
    findings,
    summary: { chapters: nodes.length, edges: edges.length, findings: findings.length, blocking },
    qualityFindings,
  }
}
