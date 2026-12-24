import { createHash } from 'node:crypto'
import { canonicalJson, isSyncableProjectKey, MANUSCRIPT_SYNC_CONSENT_VERSION, MANUSCRIPT_SYNC_MAX_BYTES } from './cloud-sync'
import { validateStoredManuscript } from './runtime-validation'

/**
 * Poslužiteljska strana opt-in sinkronizacije rukopisa. Rute su tanke; ovdje je cijela logika
 * da bi se mogla testirati bez Next.js runtimea. Supabase klijent nosi korisnikovu sesiju, pa
 * RLS iz Lekta migracije 0213 vrijedi za svaki upit; upis ide isključivo kroz RPC.
 */

export function manuscriptSyncEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.KATEDRA_MANUSCRIPT_SYNC_ENABLED === 'true'
}

type Json = Record<string, unknown>
type SyncUser = { id: string; is_anonymous?: boolean | null }
type QueryResult = { data: unknown; error: unknown }
type SupabaseLike = {
  from: (table: string) => any
  rpc: (fn: string, args: Json) => PromiseLike<QueryResult>
}

export type SyncResponse = { status: number; body: Json }

const TABLE = 'katedra_manuscript_sync'
const SUMMARY_COLUMNS = 'project_key, title, revision, content_sha256, content_bytes, updated_at'

function summary(row: any) {
  return {
    projectKey: row.project_key,
    title: typeof row.title === 'string' ? row.title : '',
    revision: Number(row.revision),
    hash: row.content_sha256,
    bytes: Number(row.content_bytes),
    updatedAt: row.updated_at,
  }
}

/** Provjera zastavice i računa prije čitanja tijela zahtjeva (rute je zovu prije readJsonBody). */
export function syncAccessError(user: SyncUser | null, enabled = manuscriptSyncEnabled()): SyncResponse | null {
  return guard(user, enabled)
}

function guard(user: SyncUser | null, enabled: boolean): SyncResponse | null {
  if (!enabled) return { status: 404, body: { code: 'disabled', error: 'Sinkronizacija rukopisa nije uključena.' } }
  if (!user) return { status: 401, body: { error: 'Prijavi se.' } }
  if (user.is_anonymous) return { status: 403, body: { error: 'Sinkronizacija je dostupna samo trajnom računu.' } }
  return null
}

export async function listSyncedManuscripts(supabase: SupabaseLike, user: SyncUser | null, enabled = manuscriptSyncEnabled()): Promise<SyncResponse> {
  const blocked = guard(user, enabled)
  if (blocked) return blocked
  const { data, error } = await supabase.from(TABLE).select(SUMMARY_COLUMNS).eq('user_id', user!.id).order('updated_at', { ascending: false }).limit(100)
  if (error) return { status: 503, body: { error: 'Popis sinkroniziranih radova trenutačno nije dostupan.' } }
  return { status: 200, body: { manuscripts: (Array.isArray(data) ? data : []).map(summary) } }
}

export async function readSyncedManuscript(supabase: SupabaseLike, user: SyncUser | null, projectKey: string, enabled = manuscriptSyncEnabled()): Promise<SyncResponse> {
  const blocked = guard(user, enabled)
  if (blocked) return blocked
  if (!isSyncableProjectKey(projectKey)) return { status: 400, body: { error: 'Neispravan projekt.' } }
  const { data, error } = await supabase.from(TABLE).select(`${SUMMARY_COLUMNS}, manuscript`).eq('user_id', user!.id).eq('project_key', projectKey).maybeSingle()
  if (error) return { status: 503, body: { error: 'Sinkronizirani rukopis trenutačno nije dostupan.' } }
  if (!data) return { status: 404, body: { code: 'not_found', error: 'Za ovaj projekt nema sinkronizirane kopije.' } }
  const manuscript = validateStoredManuscript((data as any).manuscript, projectKey)
  if (!manuscript) return { status: 422, body: { error: 'Sinkronizirana kopija nije valjan rukopis.' } }
  return { status: 200, body: { ...summary(data), manuscript } }
}

export async function writeSyncedManuscript(supabase: SupabaseLike, user: SyncUser | null, projectKey: string, body: unknown, enabled = manuscriptSyncEnabled()): Promise<SyncResponse> {
  const blocked = guard(user, enabled)
  if (blocked) return blocked
  if (!isSyncableProjectKey(projectKey)) return { status: 400, body: { error: 'Neispravan projekt.' } }
  const input = (body && typeof body === 'object' ? body : {}) as Json
  const consent = (input.consent && typeof input.consent === 'object' ? input.consent : {}) as Json
  const baseRevision = input.baseRevision
  const consentAt = typeof consent.at === 'string' ? consent.at : ''
  if (consent.version !== MANUSCRIPT_SYNC_CONSENT_VERSION || !consentAt || Number.isNaN(Date.parse(consentAt))) {
    return { status: 400, body: { error: 'Za sinkronizaciju je potreban tvoj pristanak.' } }
  }
  if (!Number.isInteger(baseRevision) || (baseRevision as number) < 0) return { status: 400, body: { error: 'Neispravna revizija.' } }
  const manuscript = validateStoredManuscript(input.manuscript, projectKey)
  if (!manuscript) return { status: 400, body: { error: 'Rukopis nije valjan ili ne pripada ovom projektu.' } }
  const canonical = canonicalJson(manuscript)
  if (Buffer.byteLength(canonical, 'utf8') > MANUSCRIPT_SYNC_MAX_BYTES) return { status: 413, body: { error: 'Rukopis je prevelik za sinkronizaciju.' } }
  const device = typeof input.deviceId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(input.deviceId) ? input.deviceId : null

  const { data, error } = await supabase.rpc('katedra_put_manuscript', {
    p_project_key: projectKey,
    p_base_revision: baseRevision as number,
    p_manuscript: manuscript as unknown as Json,
    // Hash računa poslužitelj; klijentu se ne vjeruje.
    p_content_sha256: createHash('sha256').update(canonical, 'utf8').digest('hex'),
    p_title: manuscript.title.slice(0, 300),
    p_device_id: device,
    p_consent_version: MANUSCRIPT_SYNC_CONSENT_VERSION,
    p_consent_at: consentAt,
  })
  if (error) return { status: 503, body: { error: 'Spremanje na račun trenutačno nije uspjelo.' } }
  const result = (data && typeof data === 'object' ? data : {}) as Json
  if (!['saved', 'unchanged', 'conflict', 'missing', 'limit', 'opted_out'].includes(String(result.status))) {
    return { status: 502, body: { error: 'Neočekivan odgovor sinkronizacije.' } }
  }
  return { status: 200, body: result }
}

export async function deleteSyncedManuscript(supabase: SupabaseLike, user: SyncUser | null, projectKey: string, enabled = manuscriptSyncEnabled()): Promise<SyncResponse> {
  const blocked = guard(user, enabled)
  if (blocked) return blocked
  if (!isSyncableProjectKey(projectKey)) return { status: 400, body: { error: 'Neispravan projekt.' } }
  const { error } = await supabase.from(TABLE).delete().eq('user_id', user!.id).eq('project_key', projectKey)
  if (error) return { status: 503, body: { error: 'Brisanje kopije s računa trenutačno nije uspjelo.' } }
  return { status: 200, body: { status: 'deleted' } }
}

/** Isključivanje uz brisanje: briše SVE korisnikove kopije na poslužitelju (ne samo poznati popis). */
export async function deleteAllSyncedManuscripts(supabase: SupabaseLike, user: SyncUser | null, enabled = manuscriptSyncEnabled()): Promise<SyncResponse> {
  const blocked = guard(user, enabled)
  if (blocked) return blocked
  // RPC atomski briše sve kopije i bilježi odjavu, pa uređaji sa starijim pristankom ne vraćaju kopije.
  const { error } = await supabase.rpc('katedra_delete_all_manuscripts', {})
  if (error) return { status: 503, body: { error: 'Brisanje kopija s računa trenutačno nije uspjelo.' } }
  return { status: 200, body: { status: 'deleted' } }
}

/** Koliko bajtova rukopisa ide u samu datoteku izvoza računa; ostali se preuzimaju po radu (granica odgovora funkcije je oko 6 MB). */
export const MANUSCRIPT_EXPORT_INLINE_BYTES = 4 * 1024 * 1024

/** Najviše redaka koje PostgREST vraća odjednom; pun popis znači da ih može biti još, pa izvoz to mora reći. */
export const MANUSCRIPT_EXPORT_MAX = 1_000

export type ExportedManuscript = ReturnType<typeof summary> & { manuscript: unknown }

/**
 * Izvoz podataka (GDPR): sve korisnikove kopije na računu. Sadržaj se ne validira i ne mijenja, jer je to studentov podatak i
 * kad ga aplikacija više ne bi prihvatila. Ne ovisi o zastavici sinkronizacije: kopije spremljene ranije i dalje su njegove.
 * `ok: false` znači da se stanje ne zna, pa pozivatelj ne smije tvrditi da rukopisa nema.
 */
export async function exportSyncedManuscripts(supabase: SupabaseLike, userId: string, enabled = manuscriptSyncEnabled()): Promise<{ ok: false } | { ok: true; manuscripts: ExportedManuscript[]; contentFailed: boolean; truncated: boolean }> {
  const { data, error } = await supabase.from(TABLE).select(SUMMARY_COLUMNS).eq('user_id', userId).order('updated_at', { ascending: false }).limit(MANUSCRIPT_EXPORT_MAX)
  if (error) return !enabled && isMissingTable(error) ? { ok: true, manuscripts: [], contentFailed: false, truncated: false } : { ok: false }
  const rows = (Array.isArray(data) ? data : []).map(summary)
  let left = MANUSCRIPT_EXPORT_INLINE_BYTES
  // Najviše 100 ključeva u jednom upitu (duljina adrese); ostali radovi dobivaju poveznicu kao i veliki.
  const inline = rows.slice(0, 100).filter((row) => {
    const fits = row.bytes <= left
    if (fits) left -= row.bytes
    return fits
  }).map((row) => row.projectKey)
  const content = inline.length
    ? await supabase.from(TABLE).select('project_key, manuscript').eq('user_id', userId).in('project_key', inline)
    : { data: [], error: null }
  const byKey = new Map(((content.error ? [] : content.data) as any[]).map((row) => [row.project_key, row.manuscript]))
  return { ok: true, manuscripts: rows.map((row) => ({ ...row, manuscript: byKey.get(row.projectKey) ?? null })), contentFailed: Boolean(content.error), truncated: rows.length >= MANUSCRIPT_EXPORT_MAX }
}

/** Jedan vlastiti rukopis s računa, bez izmjena (isti oblik kao lokalni backup, pa se može vratiti u aplikaciju). */
export async function readExportedManuscript(supabase: SupabaseLike, userId: string, projectKey: string): Promise<SyncResponse> {
  if (!isSyncableProjectKey(projectKey)) return { status: 400, body: { error: 'Neispravan projekt.' } }
  const { data, error } = await supabase.from(TABLE).select('manuscript').eq('user_id', userId).eq('project_key', projectKey).maybeSingle()
  if (error) return { status: 503, body: { error: 'Rukopis trenutačno nije moguće preuzeti. Pokušaj ponovno.' } }
  if (!data) return { status: 404, body: { code: 'not_found', error: 'Na tvom računu nema spremljenog rukopisa za ovaj rad.' } }
  return { status: 200, body: (data as any).manuscript as Json }
}

function isMissingTable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === '42P01' || code === 'PGRST205'
}
