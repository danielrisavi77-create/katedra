// OAI-PMH (oai_dc) za automatski odabir obranjenih radova: parsiranje stranice, preslikavanje u profile Lekte i
// izrada slucaja (samo metapodaci). Bez mreze: dohvat radi skripta, ovdje je cista logika nad XML-om.
import type { ObranjeniCase } from './case'
import type { PackProfile } from './matrix'

export interface OaiRecord {
  identifier: string
  datestamp: string
  deleted: boolean
  title: string
  creators: string[]
  publishers: string[]
  contributors: string[]
  dates: string[]
  types: string[]
  languages: string[]
  rights: string[]
  identifiers: string[]
  subjects: string[]
  relations: string[]
}

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const all = (block: string, tag: string): string[] => [...block.matchAll(new RegExp(`<(?:dc:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:dc:)?${tag}>`, 'g'))].map((m) => decode(m[1])).filter(Boolean)

export function parseOaiPage(xml: string): { records: OaiRecord[]; resumptionToken: string | null; error: string | null } {
  const err = xml.match(/<error\s+code="([^"]+)"[^>]*>([\s\S]*?)<\/error>/)
  const records: OaiRecord[] = []
  for (const m of xml.matchAll(/<record>([\s\S]*?)<\/record>/g)) {
    const rec = m[1]
    const header = rec.match(/<header([^>]*)>([\s\S]*?)<\/header>/)
    const metadata = rec.match(/<metadata>([\s\S]*?)<\/metadata>/)
    const deleted = /status="deleted"/.test(header?.[1] ?? '')
    if (!header) continue
    records.push({
      identifier: all(header[2], 'identifier')[0] ?? '', datestamp: all(header[2], 'datestamp')[0] ?? '', deleted,
      title: all(metadata?.[1] ?? '', 'title')[0] ?? '', creators: all(metadata?.[1] ?? '', 'creator'), publishers: all(metadata?.[1] ?? '', 'publisher'),
      contributors: all(metadata?.[1] ?? '', 'contributor'), dates: all(metadata?.[1] ?? '', 'date'), types: all(metadata?.[1] ?? '', 'type'),
      languages: all(metadata?.[1] ?? '', 'language'), rights: all(metadata?.[1] ?? '', 'rights'), identifiers: all(metadata?.[1] ?? '', 'identifier'),
      subjects: all(metadata?.[1] ?? '', 'subject'), relations: all(metadata?.[1] ?? '', 'relation'),
    })
  }
  const token = xml.match(/<resumptionToken[^>]*>([\s\S]*?)<\/resumptionToken>/)
  return { records, resumptionToken: token ? decode(token[1]) || null : null, error: err ? `${err[1]}: ${decode(err[2])}` : null }
}

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')

export type ThesisType = 'z' | 'd'
export function thesisTypeOf(types: readonly string[]): ThesisType | null {
  const t = fold(types.join(' | '))
  if (/bachelorthesis|zavrsni|undergraduate|bachelor/.test(t)) return 'z'
  if (/masterthesis|diplomski|master'?s|graduate thesis|master thesis/.test(t)) return 'd'
  return null
}
export const isOpenAccess = (r: OaiRecord): boolean => r.rights.some((x) => /info:eu-repo\/semantics\/openaccess|otvoren|open access/i.test(x))
export const languageOf = (r: OaiRecord): 'hr' | 'en' | null => {
  const l = fold(r.languages.join(' '))
  if (/\bhr\b|hrv|croat|hrvatski/.test(l)) return 'hr'
  if (/\ben\b|eng|engleski/.test(l)) return 'en'
  return null
}
export const yearOf = (r: OaiRecord): number | null => { const y = r.dates.join(' ').match(/\b(19|20)\d{2}\b/); return y ? Number(y[0]) : null }

export interface PackUnit { id: string; name: string; inst?: string; profiles?: string[] }

/** Profil po ustanovi (izdavac/ustanova u metapodacima) i vrsti rada. Dvosmislenost ostaje nepreslikana. */
export function mapToProfile(record: OaiRecord, units: readonly PackUnit[], profiles: readonly PackProfile[]): { profile: PackProfile; unit: PackUnit } | null {
  const type = thesisTypeOf(record.types)
  if (!type) return null
  const wanted = type === 'z' ? 'final' : 'graduate'
  const inst = fold([...record.publishers, ...record.contributors, ...record.relations].join(' | '))
  const hits = units.filter((u) => inst.includes(fold(u.name)))
  if (!hits.length) return null
  const unit = hits.sort((a, b) => b.name.length - a.name.length)[0]
  const options = profiles.filter((p) => p.unitId === unit.id && (p.workTypes ?? []).includes(wanted))
  if (!options.length) return null
  if (options.length === 1) return { profile: options[0], unit }
  const hay = fold([...record.subjects, ...record.publishers, ...record.contributors].join(' | '))
  const scored = options.map((p) => ({ p, hit: fold(programmeOf(p)).split(/\s+/).filter((w) => w.length > 4 && hay.includes(w)).length })).sort((a, b) => b.hit - a.hit)
  if (scored[0].hit > 0 && scored[0].hit > (scored[1]?.hit ?? 0)) return { profile: scored[0].p, unit }
  return null
}

/** Program iz oznake profila: dijelovi izmedju ustanove i vrste rada ('FPZG · diplomska Politologija · diplomski rad'). */
export const programmeOf = (p: PackProfile): string => { const parts = p.label.split(' · '); return (parts.length > 2 ? parts.slice(1, -1) : parts.slice(1)).join(' · ') }

const slug = (s: string) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

export interface Selection { cases: ObranjeniCase[]; unmapped: number; skipped: { notOpenAccess: number; noPdfLink: number; noType: number; deleted: number }; perProfile: Record<string, number> }

/** Najnoviji otvoreni radovi po profilu, do `perCell`. Slucaj ima samo metapodatke i oznaku needsReview. */
export function selectCases(records: readonly OaiRecord[], units: readonly PackUnit[], profiles: readonly PackProfile[], options: { perCell?: number; repositoryName?: string } = {}): Selection {
  const perCell = options.perCell ?? 5
  const skipped = { notOpenAccess: 0, noPdfLink: 0, noType: 0, deleted: 0 }
  let unmapped = 0
  const byProfile = new Map<string, Array<{ r: OaiRecord; p: PackProfile; unit: PackUnit; year: number; url: string }>>()
  for (const r of records) {
    if (r.deleted) { skipped.deleted += 1; continue }
    if (!thesisTypeOf(r.types)) { skipped.noType += 1; continue }
    if (!isOpenAccess(r)) { skipped.notOpenAccess += 1; continue }
    const url = r.identifiers.find((i) => /^https?:\/\//i.test(i))
    if (!url) { skipped.noPdfLink += 1; continue }
    const mapped = mapToProfile(r, units, profiles)
    const year = yearOf(r)
    if (!mapped || !year || !r.title || !r.creators.length) { unmapped += 1; continue }
    const list = byProfile.get(mapped.profile.id) ?? []
    list.push({ r, p: mapped.profile, unit: mapped.unit, year, url })
    byProfile.set(mapped.profile.id, list)
  }
  const cases: ObranjeniCase[] = []
  const perProfile: Record<string, number> = {}
  for (const [id, list] of [...byProfile].sort(([a], [b]) => a.localeCompare(b))) {
    const seen = new Set<string>()
    const chosen = list.sort((a, b) => b.year - a.year || a.r.identifier.localeCompare(b.r.identifier)).filter((x) => { const k = fold(x.r.title); if (seen.has(k)) return false; seen.add(k); return true }).slice(0, perCell)
    perProfile[id] = chosen.length
    chosen.forEach((x, i) => {
      const type = thesisTypeOf(x.r.types)!
      const handle = x.r.identifiers.find((v) => /hdl\.handle\.net|^hdl:/i.test(v))
      const urn = x.r.identifiers.find((v) => /^urn:nbn/i.test(v))
      cases.push({
        id: `${id}-${i + 1}-${slug(x.r.title).slice(0, 24) || 'rad'}`,
        repository: { name: options.repositoryName ?? 'Dabar', url: x.url, ...(handle ? { handle } : {}), ...(urn ? { urn } : {}) },
        faculty: x.unit.name, profileId: id, programme: programmeOf(x.p) || x.p.label, workType: type, discipline: 'drustvene',
        title: x.r.title.slice(0, 300), year: x.year, topic: x.r.title.slice(0, 300), researchQuestion: `Koja su ključna pitanja teme: ${x.r.title.slice(0, 240)}?`,
        language: languageOf(x.r) ?? 'hr', wordCount: type === 'z' ? { min: 8000, max: 16000 } : { min: 15000, max: 30000 },
        exclusion: { titles: [x.r.title.slice(0, 300)], authors: x.r.creators.map((c) => c.slice(0, 120)), identifiers: [handle, urn].filter((v): v is string => Boolean(v)), repositoryUrls: [x.url] },
        needsReview: true, notes: 'Automatski odabir iz OAI-PMH metapodataka. Tema i pitanje izvedeni iz naslova; prepisati vlastitim rijecima. Raspon rijeci je procjena.',
      })
    })
  }
  return { cases, unmapped, skipped, perProfile }
}
