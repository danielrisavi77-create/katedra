/**
 * Završni pregled cijelog rada: tekst koji ne stane u jedan poziv čita se u dijelovima, bez rezanja, a zatim jednim
 * međupoglavnim pregledom sažetih tvrdnji. Ovdje je i odabir nalaza koje je dopušteno ciljano popraviti.
 *
 * Čisto (bez mreže i modela), dijele ga preglednik i testovi. Sadržaj i proces: forma dokumenta i mehanika citata
 * ostaju Lekti.
 */
import { AUDIT_JSON_CLOSE, AUDIT_JSON_OPEN, type AuditFinding, type BodyText } from './autopilot'

/**
 * Najviše teksta rada (s naslovima) u jednom pozivu pregleda. Uz fiksne upute stane pod granicu ulaza jednog zadatka,
 * pa server ništa ne reže (final-review.test.ts na serveru to provjerava).
 */
export const REVIEW_PART_CHARS = 40_000
/** Najviše ciljanih popravaka (poziva modela) u jednom pregledu. */
export const MAX_AUDIT_FIXES = 8

export const renderReviewPart = (items: readonly BodyText[]): string => items.map((item) => `### ${item.title}\n${item.text}`).join('\n\n')

/** Predug tekst na komade do `max`, na granici odlomka, retka ili rečenice; ništa se ne ispušta. */
function pieces(text: string, max: number): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    const head = rest.slice(0, max)
    const cut = [head.lastIndexOf('\n\n'), head.lastIndexOf('\n'), head.lastIndexOf('. ') + 1, head.lastIndexOf(' ')].find((at) => at > max / 2) ?? max
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) out.push(rest)
  return out
}

/** Poglavlja redom u dijelove do `max` znakova; dugo poglavlje nastavlja se u idućem dijelu. */
export function splitReviewParts(body: readonly BodyText[], max: number = REVIEW_PART_CHARS): BodyText[][] {
  const parts: BodyText[][] = []
  let current: BodyText[] = []
  for (const chapter of body) {
    const room = max - `### ${chapter.title} (nastavak)\n`.length
    pieces(chapter.text, room).forEach((text, index) => {
      const item = { title: index ? `${chapter.title} (nastavak)` : chapter.title, text }
      if (current.length && renderReviewPart([...current, item]).length > max) { parts.push(current); current = [] }
      current.push(item)
    })
  }
  if (current.length) parts.push(current)
  return parts
}

export interface ReviewClaims { chapter: string; points: string[] }

/** `claims` iz odgovora pregleda jednog dijela; bez njih vrijedi izvadak iz teksta (reviewDigest). */
export function parseReviewClaims(raw: string): ReviewClaims[] {
  const start = raw.indexOf(AUDIT_JSON_OPEN)
  const end = raw.indexOf(AUDIT_JSON_CLOSE)
  if (start < 0 || end < start) return []
  try {
    const data = JSON.parse(raw.slice(start + AUDIT_JSON_OPEN.length, end).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as { claims?: unknown }
    if (!Array.isArray(data.claims)) return []
    return data.claims.flatMap((item) => {
      const row = item as { chapter?: unknown; points?: unknown } | null
      const points = Array.isArray(row?.points) ? row.points.filter((point): point is string => typeof point === 'string' && point.trim() !== '') : []
      return typeof row?.chapter === 'string' && points.length ? [{ chapter: row.chapter, points }] : []
    })
  } catch { return [] }
}

/** Početak, kraj i rečenice s brojkom: zamjena kad model za poglavlje nije vratio tvrdnje. */
function extract(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/).map((item) => item.trim()).filter(Boolean)
  const picked = new Set([0, 1, sentences.length - 2, sentences.length - 1, ...sentences.flatMap((item, index) => (/\d/.test(item) ? [index] : [])).slice(0, 4)])
  return [...picked].sort((a, b) => a - b).flatMap((index) => (sentences[index] ? [sentences[index]] : []))
}

const bare = (title: string) => title.replace(/ \(nastavak\)$/, '').replace(/^\s*\d+(?:\.\d+)*\.?\s+/, '').trim().toLowerCase()

/** Sažete tvrdnje svih poglavlja, svakom jednak udio, ukupno do `max` znakova. */
export function reviewDigest(body: readonly BodyText[], claims: readonly ReviewClaims[], max: number = REVIEW_PART_CHARS): string {
  const share = Math.floor(max / Math.max(1, body.length)) - 2
  return body.map((chapter) => {
    const own = claims.filter((item) => bare(item.chapter) === bare(chapter.title)).flatMap((item) => item.points)
    const block = `### ${chapter.title}\n${(own.length ? own : extract(chapter.text)).map((point) => `- ${point}`).join('\n')}`
    return block.slice(0, share)
  }).join('\n\n').slice(0, max)
}

const normal = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
const RANK = { kriticno: 0, vazno: 1, sitno: 2 } as const

/** Nalazi svih prolaza bez ponavljanja, najteži prvi. */
export function mergeReviewFindings(lists: ReadonlyArray<readonly AuditFinding[]>): AuditFinding[] {
  const seen = new Set<string>()
  return lists.flat().filter((item) => {
    const key = `${normal(item.quote)}|${normal(item.note)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((a, b) => RANK[a.severity] - RANK[b.severity])
}

export interface ReviewDraft { taskId: string; title: string; text: string; /** Smije li se mijenjati: neodlučen, neuređen i cijeli nacrt. */ open: boolean }
export interface AuditFixTarget { taskId: string; title: string; heading?: string; unit: string; findings: string[] }

const HEADING = /^(?:#{2,6}\s+\S|\d+(?:\.\d+)+\.?\s+\S).{0,200}$/

/** Potpoglavlja (tekst ispod naslova, bez naslova); bez naslova je cijelo poglavlje jedna cjelina. */
export function subchapterUnits(text: string): Array<{ heading?: string; unit: string }> {
  const out: Array<{ heading?: string; unit: string }> = []
  let heading: string | undefined
  let lines: string[] = []
  const flush = () => {
    const unit = lines.join('\n').trim()
    if (unit) out.push({ heading, unit })
    lines = []
  }
  for (const line of text.split('\n')) {
    if (HEADING.test(line.trim())) { flush(); heading = line.trim() } else lines.push(line)
  }
  flush()
  return out
}

/**
 * Popravljivo je samo ono što je pregled označio kao mehanički nalaz i čiji se citat nalazi na točno jednom mjestu u
 * radu, i to u nacrtu koji student nije ni odlučio ni uredio. Sve ostalo ostaje studentu kao nalaz.
 */
export function auditFixTargets(findings: readonly AuditFinding[], drafts: readonly ReviewDraft[]): AuditFixTarget[] {
  const units = drafts.flatMap((draft) => subchapterUnits(draft.text).map((unit) => ({ draft, ...unit, plain: normal(unit.unit) })))
  const targets = new Map<string, AuditFixTarget>()
  for (const finding of findings) {
    const quote = normal(finding.quote.replace(/(?:…|\.\.\.)$/, ''))
    if (finding.fix !== 'mehanicki' || quote.length < 20) continue
    const hits = units.filter((item) => item.plain.includes(quote))
    if (hits.length !== 1 || !hits[0].draft.open || hits[0].plain.indexOf(quote) !== hits[0].plain.lastIndexOf(quote)) continue
    const { draft, heading, unit } = hits[0]
    const key = `${draft.taskId}\u0000${unit}`
    const target = targets.get(key) ?? { taskId: draft.taskId, title: draft.title, ...(heading ? { heading } : {}), unit, findings: [] }
    target.findings.push(`${finding.note} Mjesto: "${finding.quote}"`.slice(0, 500))
    targets.set(key, target)
  }
  return [...targets.values()].slice(0, MAX_AUDIT_FIXES)
}
