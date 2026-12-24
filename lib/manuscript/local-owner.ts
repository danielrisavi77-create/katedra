import type { ManuscriptV1, TiptapNode } from './types'

/**
 * Čiji je rad na ovom uređaju. Rukopisi, pisanje uživo, kopije, PDF-ovi i slike žive u pregledniku po projektu, bez
 * računa: tko god otvori Katedru na istom uređaju vidio bi zadnji rad. Ovdje se projekt veže uz račun koji ga je otvorio,
 * a prikaz (LocalWorkGate, /podijeli, odjava) pita prije nego što išta učita.
 *
 * Projekt bez vlasnika je rad gosta: vidi ga i gost i račun koji se zatim prijavi, i tada postaje njegov. Zapis je zaštita
 * prikaza, ne šifriranje; zato odjava nudi uklanjanje s uređaja.
 */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type SweepStore = Store & Pick<Storage, 'length' | 'key'>

const OWNERS_KEY = 'katedra_local_owner_v1'
const STASH_PREFIX = 'katedra_local_active_v1:'
const REMOVED_KEY = 'katedra_local_removed_v1'
const READY_PREFIX = 'katedra_manuscript_ready:'
const TEXT_ELSEWHERE_PREFIX = 'katedra_text_elsewhere_v1:'
/** Zapisi bez projekta u imenu koji ipak govore o zadnjem radu (tema, faza, zadnja demonstracija). */
const ACTIVE_KEYS = ['rp_manifest', 'rp_state', 'rp_onb', 'katedra_demo_last_project'] as const

function read<T>(storage: Store | null, key: string): T | null {
  try { return JSON.parse(storage?.getItem(key) || 'null') as T | null } catch { return null }
}
function write(storage: Store | null, key: string, value: unknown): boolean {
  try { storage?.setItem(key, JSON.stringify(value)); return Boolean(storage) } catch { return false }
}

const owners = (storage: Store | null): Record<string, string> => {
  const value = read<Record<string, unknown>>(storage, OWNERS_KEY)
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, string> : {}
}

export function ownerOf(storage: Store | null, projectId: string): string | null {
  const all = owners(storage)
  return Object.hasOwn(all, projectId) ? all[projectId] : null
}

/** Veže rad bez vlasnika uz račun. Tuđi rad se nikad ne preuzima. */
export function claimProject(storage: Store | null, projectId: string, userId: string): boolean {
  const all = owners(storage)
  const known = Object.hasOwn(all, projectId)
  if (known && all[projectId] !== userId) return false
  // Vlasnik ga ponovno koristi: nedovršeno uklanjanje ne smije pri sljedećem otvaranju obrisati novi tekst.
  const removed = removedProjects(storage)
  if (removed.includes(projectId)) write(storage, REMOVED_KEY, removed.filter((id) => id !== projectId))
  return known || write(storage, OWNERS_KEY, { ...all, [projectId]: userId })
}

export function activeProjectId(storage: Store | null): string | null {
  const id = read<{ projectId?: unknown }>(storage, 'rp_manifest')?.projectId
  return typeof id === 'string' && id.trim() ? id.trim() : null
}

export const canView = (storage: Store | null, projectId: string, viewer: string | null): boolean => {
  const owner = ownerOf(storage, projectId)
  return owner === null || owner === viewer
}

/** Radovi koje gledatelj smije vidjeti na popisu: njegovi i otvoreni rad gosta. Ostali bez vlasnika mogu biti bilo čiji. */
export function localProjectsOf<T extends { projectId: string }>(storage: Store | null, viewer: string | null, projects: readonly T[]): T[] {
  const active = activeProjectId(storage)
  return projects.filter(({ projectId }) => {
    const owner = ownerOf(storage, projectId)
    return owner === null ? projectId === active : owner === viewer
  })
}

/**
 * Zapamti otvoreni rad i skloni ga s puta; vraća se kad se isti račun opet prijavi. `account` vrijedi samo za rad bez
 * vlasnika: tuđi otvoreni rad uvijek ide pod svog vlasnika, i kad se odjavljuje netko drugi.
 */
export function stashActive(storage: Store | null, account: string): void {
  if (!storage) return
  const active = activeProjectId(storage)
  const owner = (active && ownerOf(storage, active)) || account
  const kept: Record<string, string> = {}
  for (const key of ACTIVE_KEYS) {
    try { const value = storage.getItem(key); if (value !== null) kept[key] = value } catch { /* nečitljiv zapis se samo uklanja */ }
  }
  // Prvo se oslobađa mjesto: u punoj pohrani druga kopija istih podataka ne bi stala. Ne stane li ni tada, ostaje barem
  // pokazivač na rad, a ako ni on ne uspije, sve se vraća kako je bilo.
  for (const key of ACTIVE_KEYS) { try { storage.removeItem(key) } catch { /* blokirana pohrana */ } }
  if (!Object.keys(kept).length || write(storage, STASH_PREFIX + owner, kept)) return
  if (active && write(storage, STASH_PREFIX + owner, { rp_manifest: JSON.stringify({ projectId: active }) })) return
  for (const [key, value] of Object.entries(kept)) { try { storage.setItem(key, value) } catch { /* sljedeći */ } }
}

function restoreActive(storage: Store | null, viewer: string): boolean {
  const kept = read<Record<string, unknown>>(storage, STASH_PREFIX + viewer)
  if (!storage || !kept) return false
  let projectId: unknown = null
  try { projectId = (JSON.parse(String(kept.rp_manifest)) as { projectId?: unknown } | null)?.projectId } catch { /* bez projekta */ }
  if (typeof projectId === 'string' && !canView(storage, projectId, viewer)) return false
  for (const key of ACTIVE_KEYS) { if (typeof kept[key] === 'string') { try { storage.setItem(key, kept[key] as string) } catch { return false } } }
  try { storage.removeItem(STASH_PREFIX + viewer) } catch { /* ostaje, bez štete */ }
  return true
}

export type LocalEntry = { status: 'open'; foreignRequest: boolean } | { status: 'locked' }

/**
 * Prije otvaranja radnog prostora: smije li gledatelj vidjeti rad koji bi se otvorio. Odjavljen gledatelj tuđi rad ne
 * dira (vlasniku je možda samo istekla prijava); prijavljen drugi račun dobiva svoj zadnji rad ili prazan početak.
 */
export function enterLocalWork(storage: Store | null, viewer: string | null, requestedProjectId: string | null): LocalEntry {
  if (!storage) return { status: 'open', foreignRequest: false }
  const foreignRequest = Boolean(requestedProjectId && !canView(storage, requestedProjectId, viewer))
  const active = activeProjectId(storage)
  const activeOwner = active ? ownerOf(storage, active) : null
  if (viewer === null) return foreignRequest || activeOwner ? { status: 'locked' } : { status: 'open', foreignRequest: false }
  if (activeOwner && activeOwner !== viewer) stashActive(storage, activeOwner)
  // Rad gosta s tekstom ima prednost pred zadnjim radom računa; tek otvoren prazan početak nema.
  const current = activeProjectId(storage)
  // Sklanjanje nije uspjelo (blokirana ili puna pohrana): tuđi rad se ne otvara.
  if (current && !canView(storage, current, viewer)) return { status: 'locked' }
  if (!current || (ownerOf(storage, current) === null && storage.getItem(READY_PREFIX + current) !== '1')) restoreActive(storage, viewer)
  return { status: 'open', foreignRequest }
}

/** Gost na zaključanom uređaju počinje svoj rad: vlasnikov se sklanja, ne briše. */
export function startAsGuest(storage: Store | null): void {
  const active = activeProjectId(storage)
  const owner = active ? ownerOf(storage, active) : null
  if (owner) stashActive(storage, owner)
}

// ---------- uklanjanje s uređaja ----------

/** Druga kartica istog rada može pri odjavi još jednom spremiti tekst, pa se uklanjanje ponavlja pri sljedećem otvaranju. */
export function markRemoved(storage: Store | null, projectIds: readonly string[]): void {
  write(storage, REMOVED_KEY, [...new Set([...removedProjects(storage), ...projectIds])])
}
export function removedProjects(storage: Store | null): string[] {
  const value = read<unknown[]>(storage, REMOVED_KEY)
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
}
export function clearRemoved(storage: Store | null): void {
  try { storage?.removeItem(REMOVED_KEY) } catch { /* ponovit će se, bez štete */ }
}

/** Svi zapisi projekta ili računa: ključ nosi id, pa novi zapis ne može biti zaboravljen na popisu. */
export function sweepStorage(storage: SweepStore | null, ids: readonly string[]): void {
  const wanted = ids.filter((id) => id.length >= 8)
  if (!storage || !wanted.length) return
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) { const key = storage.key(index); if (key) keys.push(key) }
  for (const key of keys) if (wanted.some((id) => key.includes(id))) { try { storage.removeItem(key) } catch { /* sljedeći */ } }
  const active = activeProjectId(storage)
  if (active && wanted.includes(active)) for (const key of ACTIVE_KEYS) storage.removeItem(key)
  // Vlasnik ostaje zapisan: kartica koja uklonjeni rad još jednom spremi ne smije ga pokazati sljedećem korisniku.
}

/** Slike su spremljene po svom id-u, pa se čitaju iz rukopisa i njegovih kopija. */
export function figureIds(manuscripts: readonly Pick<ManuscriptV1, 'sections'>[]): string[] {
  const found = new Set<string>()
  const visit = (node: TiptapNode | undefined) => {
    if (!node) return
    if (typeof node.attrs?.imageId === 'string') found.add(node.attrs.imageId)
    node.content?.forEach(visit)
  }
  for (const manuscript of manuscripts) manuscript.sections?.forEach((section) => visit(section?.content))
  return [...found]
}

// ---------- tekst na drugom uređaju ----------

/**
 * Rad otvoren iz podataka računa, a teksta na ovom uređaju nema. Oznaka preživi osvježavanje: prazan rad se inače spremi
 * kao lokalni pa bi "0 riječi" izgledalo kao da tekst nije napisan.
 */
export const markTextElsewhere = (storage: Store | null, projectId: string): void => { write(storage, TEXT_ELSEWHERE_PREFIX + projectId, 1) }
export const isTextElsewhere = (storage: Store | null, projectId: string): boolean => read(storage, TEXT_ELSEWHERE_PREFIX + projectId) === 1
export const clearTextElsewhere = (storage: Store | null, projectId: string): void => { try { storage?.removeItem(TEXT_ELSEWHERE_PREFIX + projectId) } catch { /* ostaje */ } }

// ---------- tko gleda ----------

const AUTH_COOKIE = /^sb-.+-auth-token(?:\.(\d+))?$/

const fromBase64Url = (value: string): string => {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
}

/**
 * Račun iz kolačića prijave. Bez mreže (istekao token) Supabase vrati "nema sesije" iako student nije odjavljen; tada ga
 * vlastiti rad ne smije zaključati. Potpis se ne provjerava: ovo odlučuje samo o prikazu lokalnih podataka.
 */
export function viewerFromCookie(cookie: string): string | null {
  const parts = cookie.split(';').map((item) => item.trim()).flatMap((item) => {
    const at = item.indexOf('=')
    const match = AUTH_COOKIE.exec(item.slice(0, at))
    return match ? [{ order: Number(match[1] ?? 0), value: item.slice(at + 1) }] : []
  }).sort((a, b) => a.order - b.order)
  if (!parts.length) return null
  try {
    const joined = decodeURIComponent(parts.map((part) => part.value).join(''))
    const session = JSON.parse(joined.startsWith('base64-') ? fromBase64Url(joined.slice(7)) : joined) as { user?: { id?: unknown }; access_token?: unknown }
    if (typeof session.user?.id === 'string') return session.user.id
    const payload = typeof session.access_token === 'string' ? JSON.parse(fromBase64Url(session.access_token.split('.')[1])) as { sub?: unknown } : null
    return typeof payload?.sub === 'string' ? payload.sub : null
  } catch { return null }
}

/** Tko gleda ovu stranicu: kolačić prijave (vrijedi i bez mreže), inače korisnik koji je već potvrđen. */
export function currentViewer(user: { id: string } | null | undefined): string | null {
  return (typeof document === 'undefined' ? null : viewerFromCookie(document.cookie)) ?? user?.id ?? null
}
