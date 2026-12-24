// Validacija tijela zahtjeva za /api/sources/*. Klijentu se ne vjeruje nista osim teksta teme i odabira.
import { DISCIPLINE_IDS, type DisciplineId } from '../../academic/disciplines'
import type { LegacyWorkType } from '../../manuscript/types'
import { CONCEPT_FORM_CHARS, CONCEPT_PROPOSAL_MAX } from '../../manuscript/source-screening'
import { OPENALEX_WORK_ID } from './connectors/openalex'
import type { ProposedConcept } from './concepts'
import { cleanDoi } from './normalize'
import type { SourceType } from './types'
import { readWebHit, SOURCE_LINK_TOKEN, webUrlKey, WEB_HIT_LIMITS, type WebHit } from '../../manuscript/source-web'
import { linkTitle } from './source-link'

export const SOURCE_REQUEST_LIMITS = { topicMin: 3, topicMax: 300, researchQuestionMax: 500, queryMax: 160, extraQueries: 5, limitMax: 60, fetchMaxDois: 3, profileFieldMax: 300 } as const

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

export interface DiscoverRequest { projectId: string; topic: string; discipline: DisciplineId; workType: LegacyWorkType; extraQueries: string[]; limit: number; researchQuestion?: string; profileId?: string; unitId?: string; program?: string; concepts?: ProposedConcept[]; web?: WebHit[] }
/** PDF web pogotka bez DOI-ja. Adresa je nepouzdana (host provjerava web-pdf-policy.ts), a naslov sluzi provjeri pripada li tekst djelu. */
export interface FetchPdf { url: string; title: string; type?: SourceType }
/** `works`: OpenAlex ID-ovi djela bez DOI-ja; lokaciju daje registar, ne klijent. */
/** Poveznica iz naše pretrage s potpisom (source-link.ts); potpis provjerava ruta, ovdje je samo oblik. */
export interface FetchLink { url: string; title: string; token: string; type?: SourceType; doi: string | null; openalex: string | null }
export interface FetchRequest { projectId: string; dois: string[]; works: string[]; pdfs: FetchPdf[]; links: FetchLink[] }

const SOURCE_TYPES: ReadonlySet<string> = new Set<SourceType>(['article', 'preprint', 'book', 'chapter', 'conference', 'report', 'thesis', 'legal', 'dataset', 'other'])

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

function projectIdOf(body: Record<string, unknown>): string | null {
  const id = typeof body.projectId === 'string' ? body.projectId.trim() : ''
  return id && id.length <= 200 ? id : null
}

/** Neobavezan identifikator: nema ga (undefined, null, prazno) daje undefined, krivi tip ili predug tekst daje false. */
function optionalId(value: unknown): string | undefined | false {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return false
  const id = value.trim()
  if (id.length > SOURCE_REQUEST_LIMITS.profileFieldMax) return false
  return id || undefined
}

export function parseDiscoverRequest(body: unknown): Parsed<DiscoverRequest> {
  if (!isObject(body)) return fail('Neispravan zahtjev.')
  const projectId = projectIdOf(body)
  if (!projectId) return fail('Nedostaje ID projekta.')
  const topic = typeof body.topic === 'string' ? body.topic.replace(/\s+/g, ' ').trim() : ''
  if (topic.length < SOURCE_REQUEST_LIMITS.topicMin || topic.length > SOURCE_REQUEST_LIMITS.topicMax) return fail('Tema mora imati između 3 i 300 znakova.')
  if (typeof body.discipline !== 'string' || !(DISCIPLINE_IDS as string[]).includes(body.discipline)) return fail('Nepoznata struka.')
  if (body.workType !== 's' && body.workType !== 'z' && body.workType !== 'd' && body.workType !== 'p' && body.workType !== 'r') return fail('Nepoznata vrsta rada.')
  const extraRaw = body.extraQueries === undefined ? [] : body.extraQueries
  if (!Array.isArray(extraRaw) || extraRaw.length > SOURCE_REQUEST_LIMITS.extraQueries) return fail('Previše dodatnih upita.')
  const extraQueries: string[] = []
  for (const q of extraRaw) {
    if (typeof q !== 'string') return fail('Neispravan dodatni upit.')
    const t = q.replace(/\s+/g, ' ').trim()
    if (t.length > SOURCE_REQUEST_LIMITS.queryMax) return fail('Dodatni upit je predug.')
    if (t) extraQueries.push(t)
  }
  const rqRaw = body.researchQuestion === undefined || body.researchQuestion === null ? '' : body.researchQuestion
  if (typeof rqRaw !== 'string') return fail('Neispravno istraživačko pitanje.')
  const researchQuestion = rqRaw.replace(/\s+/g, ' ').trim()
  if (researchQuestion.length > SOURCE_REQUEST_LIMITS.researchQuestionMax) return fail('Istraživačko pitanje je predugo.')
  // Pojmovi koje je predlozio model (korak pojmova kroz /api/chat): ovdje samo oblik; sadrzaj provjerava concepts.ts.
  const conceptsRaw = body.concepts === undefined || body.concepts === null ? [] : body.concepts
  if (!Array.isArray(conceptsRaw) || conceptsRaw.length > CONCEPT_PROPOSAL_MAX) return fail('Neispravni pojmovi teme.')
  const concepts: ProposedConcept[] = []
  for (const c of conceptsRaw) {
    if (!isObject(c) || typeof c.hr !== 'string' || typeof c.en !== 'string' || (c.strong !== undefined && typeof c.strong !== 'boolean')) return fail('Neispravni pojmovi teme.')
    const hr = c.hr.replace(/\s+/g, ' ').trim()
    const en = c.en.replace(/\s+/g, ' ').trim()
    if (!hr || !en || hr.length > CONCEPT_FORM_CHARS || en.length > CONCEPT_FORM_CHARS) return fail('Neispravni pojmovi teme.')
    concepts.push({ hr, en, strong: c.strong === true })
  }
  // Pogoci web pretrage modelom (odgovor /api/chat source_web_search, koji je poveznice vec provjerio prema rezultatima
  // alata). Ovdje samo oblik: http(s) poveznica, ogranicena polja, bez duplikata. Kandidat iz njih i dalje prolazi
  // potvrdu u registru, filtar relevantnosti i probir; student koji ih sam posalje ne dobiva vise nego rucnim unosom.
  const webRaw = body.web === undefined || body.web === null ? [] : body.web
  if (!Array.isArray(webRaw) || webRaw.length > WEB_HIT_LIMITS.hits) return fail('Neispravni pogoci web pretrage.')
  const web: WebHit[] = []
  const seenWeb = new Set<string>()
  for (const raw of webRaw) {
    const hit = readWebHit(raw)
    const key = hit ? webUrlKey(hit.url) : null
    if (!hit || !key) return fail('Neispravni pogoci web pretrage.')
    if (seenWeb.has(key)) continue
    seenWeb.add(key)
    web.push(hit)
  }
  // Profil fakulteta (opcionalno): samo oblik i duljina; nepoznat profil server tretira kao da ga nema.
  const profileId = optionalId(body.profileId)
  const unitId = optionalId(body.unitId)
  const program = optionalId(body.program)
  if (profileId === false || unitId === false || program === false) return fail('Neispravan profil fakulteta.')
  const limit = body.limit === undefined ? 30 : body.limit
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > SOURCE_REQUEST_LIMITS.limitMax) return fail('Neispravno ograničenje broja izvora.')
  return { ok: true, value: { projectId, topic, discipline: body.discipline as DisciplineId, workType: body.workType, extraQueries, limit, ...(researchQuestion ? { researchQuestion } : {}), ...(profileId ? { profileId } : {}), ...(unitId ? { unitId } : {}), ...(program ? { program } : {}), ...(concepts.length ? { concepts } : {}), ...(web.length ? { web } : {}) } }
}

export function parseFetchRequest(body: unknown): Parsed<FetchRequest> {
  if (!isObject(body)) return fail('Neispravan zahtjev.')
  const projectId = projectIdOf(body)
  if (!projectId) return fail('Nedostaje ID projekta.')
  const pdfsRaw = body.pdfs === undefined ? [] : body.pdfs
  const worksRaw = body.works === undefined ? [] : body.works
  const linksRaw = body.links === undefined ? [] : body.links
  if (!Array.isArray(pdfsRaw) || !Array.isArray(worksRaw) || !Array.isArray(linksRaw)) return fail('Neispravan zahtjev.')
  const doisRaw = body.dois === undefined && pdfsRaw.length + worksRaw.length + linksRaw.length ? [] : body.dois
  // Granica je zajednicka: PDF, poveznica i OpenAlex ID zauzimaju isto mjesto kao DOI.
  const total = Array.isArray(doisRaw) ? doisRaw.length + worksRaw.length + pdfsRaw.length + linksRaw.length : 0
  if (!Array.isArray(doisRaw) || !total || total > SOURCE_REQUEST_LIMITS.fetchMaxDois) return fail(`Pošalji 1 do ${SOURCE_REQUEST_LIMITS.fetchMaxDois} DOI-ja, OpenAlex ID-ova ili PDF adresa.`)
  const dois: string[] = []
  for (const raw of doisRaw) {
    const doi = typeof raw === 'string' && raw.length <= 200 ? cleanDoi(raw) : null
    if (!doi) return fail('Neispravan DOI.')
    if (!dois.includes(doi)) dois.push(doi)
  }
  const works: string[] = []
  for (const raw of worksRaw) {
    if (typeof raw !== 'string' || !OPENALEX_WORK_ID.test(raw)) return fail('Neispravan OpenAlex ID.')
    if (!works.includes(raw)) works.push(raw)
  }
  const pdfs: FetchPdf[] = []
  for (const raw of pdfsRaw) {
    const url = isObject(raw) && typeof raw.url === 'string' && raw.url.length <= WEB_HIT_LIMITS.urlChars ? raw.url : ''
    const title = isObject(raw) && typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim().slice(0, WEB_HIT_LIMITS.titleChars) : ''
    if (!url || !title) return fail('Neispravna PDF adresa ili naslov.')
    const type = (raw as Record<string, unknown>).type
    if (!pdfs.some((pdf) => pdf.url === url)) pdfs.push({ url, title, ...(typeof type === 'string' && SOURCE_TYPES.has(type) ? { type: type as SourceType } : {}) })
  }
  const links: FetchLink[] = []
  for (const raw of linksRaw) {
    const item = isObject(raw) ? raw : {}
    const url = typeof item.url === 'string' && item.url.length <= WEB_HIT_LIMITS.urlChars ? item.url : ''
    const title = typeof item.title === 'string' ? linkTitle(item.title) : ''
    const doi = item.doi === undefined || item.doi === null ? null : typeof item.doi === 'string' && item.doi.length <= 200 ? cleanDoi(item.doi) : ''
    const openalex = item.openalex === undefined || item.openalex === null ? null : typeof item.openalex === 'string' && OPENALEX_WORK_ID.test(item.openalex) ? item.openalex : ''
    if (!url || !title || doi === '' || openalex === '' || (item.doi && !doi) || typeof item.token !== 'string' || !SOURCE_LINK_TOKEN.test(item.token)) return fail('Neispravna poveznica izvora.')
    const type = typeof item.type === 'string' && SOURCE_TYPES.has(item.type) ? { type: item.type as SourceType } : {}
    if (!links.some((link) => link.url === url)) links.push({ url, title, token: item.token, ...type, doi, openalex })
  }
  return { ok: true, value: { projectId, dois, works, pdfs, links } }
}
