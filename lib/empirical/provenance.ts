import { hostInPolicy, type SourcePolicyId, type SourcePolicyRow } from './source-policy'

/**
 * Podrijetlo i arhiv (WP-A3, docs/product/EMPIRIJSKI_MODUL.md, E2). Za svaku dohvaćenu stavku nastaje
 * zapis podrijetla: kanonski URL, vrijeme preuzimanja, SHA-256 sirovih bajtova, referenca arhivske kopije,
 * licenca iz registra i stanje robots.txt. Ovdje nema mreže: dohvat radi konektor (WP-C1, WP-C2) kroz
 * safe-fetch i robots.ts, a ovaj modul samo bilježi što je dobiveno.
 *
 * Hash se računa nad sirovim bajtovima, bez ikakve normalizacije (ni CR, ni kodne stranice), pa ista
 * datoteka uvijek daje isti hash. Neuspjeli dohvat nema zapis podrijetla; on je redak u dnevniku s razlogom.
 */

export type ProvenanceRobotsState = 'allowed' | 'not_found'

export interface ProvenanceArchive {
  /** `local`: sirovi bajtovi u studentovu lokalnom spremniku; `wayback`: postojeća snimka Internet Archivea. */
  kind: 'local' | 'wayback'
  ref: string
}

export interface ProvenanceRecord {
  /** Stabilan: sha256(kanonski URL + "\n" + hash sadržaja). */
  itemId: string
  /** Redak registra s uvjetima i datumom provjere. */
  sourcePolicyId: SourcePolicyId
  /** Datum provjere uvjeta retka registra koji je vrijedio pri dohvatu. */
  policyVerifiedAt: string
  url: string
  /** ISO 8601, UTC. */
  retrievedAt: string
  httpStatus: number
  contentType: string
  /** Hash sirovih bajtova odgovora (heks, mala slova). */
  sha256: string
  bytes: number
  archive: ProvenanceArchive | null
  /** Iz registra, nikad iz odgovora izvora. */
  licence: string
  robots: ProvenanceRobotsState
}

export interface ProvenanceInput {
  policy: SourcePolicyRow
  url: string
  retrievedAt: Date | string
  httpStatus: number
  contentType: string
  body: Uint8Array
  archive: ProvenanceArchive | null
  robots: ProvenanceRobotsState
}

const HEX64 = /^[0-9a-f]{64}$/
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
// RFC 9110 media type: token "/" token, uz neobavezne parametre. Ništa drugo ne ulazi u manifest (CSV).
const MEDIA_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;\s*[a-z0-9!#$&^_.+-]+=(?:[a-z0-9!#$&^_.+-]+|"[^"\r\n]*"))*$/i
const WAYBACK_PREFIX = 'https://web.archive.org/web/'
const LOCAL_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/
const FORMULA_START = /^[=+\-@\t\r]/

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** SHA-256 sirovih bajtova (WebCrypto, isto u pregledniku i na serveru). */
export async function sha256Hex(bytes: Uint8Array, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return toHex(await subtle.digest('SHA-256', copy.buffer))
}

/**
 * Kanonski URL: shema i host malim slovima (to radi parser), bez završne točke hosta, bez zadanog porta,
 * bez fragmenta, parametri upita poredani po imenu pa vrijednosti. Dopušten je samo http(s) bez korisničkih
 * podataka.
 */
export function canonicalUrl(raw: string): string {
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Podrijetlo prihvaća samo http(s) URL.')
  if (url.username || url.password) throw new Error('URL s korisničkim podacima nije dopušten u podrijetlu.')
  url.hostname = url.hostname.replace(/\.+$/, '')
  url.hash = ''
  const params = [...url.searchParams.entries()].sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
  url.search = ''
  for (const [key, value] of params) url.searchParams.append(key, value)
  return url.toString()
}

export async function provenanceItemId(url: string, contentSha256: string, subtle?: SubtleCrypto): Promise<string> {
  if (!HEX64.test(contentSha256)) throw new Error('Hash sadržaja mora biti SHA-256 u heksu.')
  return sha256Hex(new TextEncoder().encode(`${canonicalUrl(url)}\n${contentSha256}`), subtle)
}

function isoUtc(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(date.getTime())) throw new Error('Vrijeme preuzimanja nije valjano.')
  if (typeof value === 'string' && !ISO_UTC.test(value)) throw new Error('Vrijeme preuzimanja mora biti ISO 8601 u UTC-u (sufiks Z).')
  return date.toISOString()
}

function checkArchive(archive: ProvenanceArchive | null): void {
  if (archive === null) return
  if (archive.kind !== 'local' && archive.kind !== 'wayback') throw new Error('Nepoznata vrsta arhive.')
  if (typeof archive.ref !== 'string' || !archive.ref.trim() || /[\r\n]/.test(archive.ref)) throw new Error('Arhivska referenca je prazna ili nije jednoredna.')
  if (archive.kind === 'local' && !LOCAL_REF.test(archive.ref)) throw new Error('Lokalna referenca smije imati samo slova, brojke i znakove . _ : / - (počinje slovom ili brojkom).')
  // Samo postojeća snimka; traženje nove (Save Page Now) je odluka vlasnika 14.5 i ne radi se ovdje.
  if (archive.kind === 'wayback' && !archive.ref.startsWith(WAYBACK_PREFIX)) throw new Error('Wayback referenca mora biti URL snimke na web.archive.org/web/.')
}

/** Zapis podrijetla za uspješno dohvaćenu stavku. Baca grešku na svaki nepotpun ili sumnjiv ulaz. */
export async function createProvenanceRecord(input: ProvenanceInput, subtle?: SubtleCrypto): Promise<ProvenanceRecord> {
  const { policy } = input
  if (!policy?.licence?.trim() || !policy.verifiedAt) throw new Error('Podrijetlo traži redak registra s licencom i datumom provjere.')
  // Samo 200: 202 (npr. izazov zaštite od botova s praznim tijelom), 204 i 206 nisu cijeli sadržaj izvora.
  if (input.httpStatus !== 200) {
    throw new Error('Zapis podrijetla nastaje samo za odgovor 200 s cijelim sadržajem; pad dohvata ide u dnevnik.')
  }
  if (!MEDIA_TYPE.test(input.contentType)) throw new Error('Vrsta sadržaja nije valjan media type.')
  if (input.robots !== 'allowed' && input.robots !== 'not_found') throw new Error('Stanje robots.txt mora biti "allowed" ili "not_found".')
  if (!(input.body instanceof Uint8Array)) throw new Error('Sadržaj mora biti sirovi bajtovi (Uint8Array).')
  if (input.body.byteLength === 0) throw new Error('Prazan odgovor nije dohvaćena stavka; pad dohvata ide u dnevnik.')
  checkArchive(input.archive)
  const url = canonicalUrl(input.url)
  // Registar dopušta samo https; http URL znači preusmjeravanje na nižu razinu koje je promaknulo provjeri.
  if (!url.startsWith('https://')) throw new Error('Podrijetlo dohvaćene stavke traži https URL.')
  // Licenca se prenosi iz retka, pa URL mora pripadati domeni tog retka; inače bi stavka dobila tuđu licencu.
  if (!hostInPolicy(policy, new URL(url).hostname)) throw new Error('URL ne pripada domeni retka registra; licenca se ne može prenijeti.')
  const sha256 = await sha256Hex(input.body, subtle)
  return {
    itemId: await provenanceItemId(url, sha256, subtle),
    sourcePolicyId: policy.id,
    policyVerifiedAt: policy.verifiedAt,
    url,
    retrievedAt: isoUtc(input.retrievedAt),
    httpStatus: input.httpStatus,
    contentType: input.contentType,
    sha256,
    bytes: input.body.byteLength,
    archive: input.archive ? { kind: input.archive.kind, ref: input.archive.ref } : null,
    licence: policy.licence,
    robots: input.robots,
  }
}

/** Je li zapis potpun (vrata E2: 100 posto stavki ima potpun zapis). Vraća popis nedostataka. */
export function provenanceProblems(record: ProvenanceRecord): string[] {
  const problems: string[] = []
  if (!HEX64.test(record.itemId)) problems.push('itemId')
  if (!record.sourcePolicyId) problems.push('sourcePolicyId')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.policyVerifiedAt ?? '')) problems.push('policyVerifiedAt')
  try { if (canonicalUrl(record.url) !== record.url || !record.url.startsWith('https://')) problems.push('url') } catch { problems.push('url') }
  if (!ISO_UTC.test(record.retrievedAt ?? '')) problems.push('retrievedAt')
  if (record.httpStatus !== 200) problems.push('httpStatus')
  if (!MEDIA_TYPE.test(record.contentType ?? '')) problems.push('contentType')
  if (!HEX64.test(record.sha256)) problems.push('sha256')
  if (!Number.isInteger(record.bytes) || record.bytes < 1) problems.push('bytes')
  try { checkArchive(record.archive) } catch { problems.push('archive') }
  if (!record.licence?.trim()) problems.push('licence')
  if (record.robots !== 'allowed' && record.robots !== 'not_found') problems.push('robots')
  return problems
}

/** Provjerava da itemId odgovara URL-u i hashu (zapis nije ručno mijenjan). */
export async function provenanceIdMatches(record: ProvenanceRecord, subtle?: SubtleCrypto): Promise<boolean> {
  return (await provenanceItemId(record.url, record.sha256, subtle)) === record.itemId
}

export interface ProvenanceManifest {
  version: 1
  /** Poredano po itemId; svaki itemId jednom. */
  records: readonly ProvenanceRecord[]
}

export const EMPTY_MANIFEST: ProvenanceManifest = { version: 1, records: [] }

/**
 * Dodaje zapise u manifest. Isti itemId (isti URL i isti bajtovi) ostaje uz prvo preuzimanje, pa je
 * drugi prolaz s istim zapisima no-op. Nepotpun zapis ruši dodavanje, ne ispušta se tiho.
 */
export function addToManifest(manifest: ProvenanceManifest, records: readonly ProvenanceRecord[]): ProvenanceManifest {
  const byId = new Map<string, ProvenanceRecord>()
  for (const record of manifest.records) byId.set(record.itemId, record)
  for (const record of records) {
    const problems = provenanceProblems(record)
    if (problems.length) throw new Error(`Nepotpun zapis podrijetla (${problems.join(', ')}).`)
    if (!byId.has(record.itemId)) byId.set(record.itemId, record)
  }
  const sorted = [...byId.values()].sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0))
  return { version: 1, records: sorted }
}

const CSV_COLUMNS = [
  'itemId', 'sourcePolicyId', 'policyVerifiedAt', 'url', 'retrievedAt', 'httpStatus', 'contentType', 'sha256', 'bytes',
  'archiveKind', 'archiveRef', 'licence', 'robots',
] as const

function csvCell(value: string): string {
  // Obrana u dubinu: ćelija koja bi u tabličnom programu postala formula ne smije nastati.
  if (FORMULA_START.test(value)) throw new Error('Ćelija manifesta počinje znakom formule.')
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Manifest kao JSON (UTF-8, ključevi stabilnim redoslijedom, završni prijelom retka). */
export function manifestToJson(manifest: ProvenanceManifest): string {
  const records = manifest.records.map((r) => ({
    itemId: r.itemId, sourcePolicyId: r.sourcePolicyId, policyVerifiedAt: r.policyVerifiedAt, url: r.url,
    retrievedAt: r.retrievedAt, httpStatus: r.httpStatus, contentType: r.contentType, sha256: r.sha256, bytes: r.bytes,
    archive: r.archive ? { kind: r.archive.kind, ref: r.archive.ref } : null, licence: r.licence, robots: r.robots,
  }))
  return `${JSON.stringify({ version: manifest.version, records }, null, 2)}\n`
}

/**
 * Manifest kao CSV (UTF-8, zarez, RFC 4180 navodnici, LF). Vrijednosti dolaze iz registra, heksa,
 * kanonskog URL-a, provjerenog media typea i provjerene lokalne reference; ćelija koja počinje znakom
 * formule ("=", "+", "-", "@") ruši izvoz umjesto da tiho uđe u tablicu.
 */
export function manifestToCsv(manifest: ProvenanceManifest): string {
  const lines = [CSV_COLUMNS.join(',')]
  for (const r of manifest.records) {
    const row: Record<(typeof CSV_COLUMNS)[number], string> = {
      itemId: r.itemId, sourcePolicyId: r.sourcePolicyId, policyVerifiedAt: r.policyVerifiedAt, url: r.url,
      retrievedAt: r.retrievedAt, httpStatus: String(r.httpStatus), contentType: r.contentType, sha256: r.sha256,
      bytes: String(r.bytes), archiveKind: r.archive?.kind ?? '', archiveRef: r.archive?.ref ?? '', licence: r.licence,
      robots: r.robots,
    }
    lines.push(CSV_COLUMNS.map((c) => csvCell(row[c])).join(','))
  }
  return `${lines.join('\n')}\n`
}
