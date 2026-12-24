'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  clearSyncConsent,
  clearSyncMeta,
  createCloudSyncClient,
  deviceId,
  isSyncableProjectKey,
  manuscriptHash,
  planSync,
  readSyncConsent,
  readSyncMeta,
  SyncUnavailableError,
  writeSyncConsent,
  writeSyncMeta,
  type CloudSyncClient,
  type RemoteManuscript,
  type RemoteSummary,
  type SyncConsent,
  type SyncMeta,
} from '../../../lib/manuscript/cloud-sync'
import { hasOwnWork, hasWrittenContent } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

export type CloudSyncState = 'unavailable' | 'off' | 'syncing' | 'synced' | 'conflict' | 'error'

type SyncUser = { id: string; is_anonymous?: boolean | null } | null | undefined
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'> | null

export type CloudSyncConflict = { remote: RemoteManuscript }

const PUSH_DELAY_MS = 4000
const KEEPALIVE_LIMIT = 60 * 1024
const EMPTY: RemoteSummary[] = []

export const CLOUD_SYNC_NOTICES = {
  limit: 'Na računu je već najveći broj spremljenih radova (50). Isključi spremanje za neki stari rad ili ga obriši s računa.',
  deletedElsewhere: 'Kopije s računa obrisane su s drugog uređaja, pa je spremanje na račun ovdje isključeno. Rukopis na ovom uređaju je sačuvan.',
  deleteFailed: 'Brisanje kopija s računa nije uspjelo. Spremanje je isključeno; pokušaj obrisati kopije ponovno.',
  archiveFailed: 'Verziju koja se zamjenjuje nije bilo moguće sačuvati na ovom uređaju, pa ništa nije promijenjeno. Preuzmi lokalni backup (.json) pa pokušaj ponovno.',
  changed: 'Tekst se upravo promijenio, pa ništa nije zamijenjeno. Odaberi ponovno.',
  empty: 'Rad je ovdje prazan, pa kopija na računu nije zamijenjena. Čim nešto napišeš, spremanje se nastavlja.',
  error: 'Spremanje na račun nije uspjelo. Pokušat ćemo ponovno pri sljedećoj izmjeni; tekst je i dalje spremljen u ovom pregledniku.',
} as const

/** Kopija ima ono čega ovdje više nema: tekst ili bilo kakav sadržaj. Takvu zamjenu smije odlučiti samo student. */
const wouldEmpty = (value: ManuscriptV1, copy: ManuscriptV1 | undefined): boolean => Boolean(copy && ((hasWrittenContent(copy) && !hasWrittenContent(value)) || (hasOwnWork(copy) && !hasOwnWork(value))))

/**
 * Opt-in sinkronizacija rukopisa za prijavljeni trajni račun.
 * - `ready`: radni prostor je učitan i rukopis je pravi (ne onboarding skica).
 * - `hasLocalWork`: na ovom uređaju postoji pravi lokalni rad za projekt (ne metapodaci s poslužitelja).
 * - `onRemote`: zamjena lokalnog rukopisa udaljenim.
 * - `archive`: spremanje verzije u lokalnu povijest verzija (prije zamjene ili prepisivanja). `asked`: student je upravo
 *   odabrao zamjenu, pa ga se smije pitati; pri otvaranju rada ne smije.
 * - `waiting`: rad s uređaja se još čita; otvaranje čeka, jer se dotad ne zna što je na uređaju.
 * - `savedLocally`: zadnji tekst potvrđeno zapisan na uređaju. Revizija računa pamti se tek uz njega: s novom revizijom i
 *   starim tekstom (puna pohrana) sljedeće bi otvaranje stari tekst poslalo preko novijeg. Bez parametra se ne čeka.
 */
export function useCloudSync({
  user,
  manuscript,
  ready,
  hasLocalWork,
  storage,
  onRemote,
  archive,
  paused = false,
  waiting = false,
  localStanding,
  savedLocally,
  client: providedClient,
}: {
  user: SyncUser
  manuscript: ManuscriptV1 | null
  ready: boolean
  hasLocalWork: boolean
  storage: () => Storage
  onRemote: (remote: ManuscriptV1, reason: 'pull' | 'conflict-remote') => void
  archive?: (value: ManuscriptV1, label: string, asked: boolean) => boolean | Promise<boolean>
  /** Student još odlučuje između dvije kartice istog rada: do odluke se ništa ne šalje na račun. */
  paused?: boolean
  waiting?: boolean
  /**
   * Je li ova kartica u koraku s verzijom na uređaju. Kartice dijele zapis o sinkronizaciji (localStorage), pa bi bez
   * ove provjere zastarjela kartica poslala svoj tekst uz tuđu reviziju i server bi ga primio preko novijeg.
   */
  localStanding?: (value: ManuscriptV1) => Promise<'current' | 'behind' | 'unknown'>
  savedLocally?: ManuscriptV1 | null
  client?: CloudSyncClient
}) {
  const clientRef = useRef<CloudSyncClient>(providedClient || createCloudSyncClient())
  const [server, setServer] = useState<{ userId: string; available: boolean | null; projects: RemoteSummary[] }>({ userId: '', available: null, projects: [] })
  const [, setConsentTick] = useState(0)
  const [state, setState] = useState<Exclude<CloudSyncState, 'unavailable' | 'off'>>('synced')
  const [notice, setNotice] = useState('')
  const [conflict, setConflict] = useState<CloudSyncConflict | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState('')
  /** Tekst za koji je račun potvrdio da ga ima. `state` ostaje 'synced' i dok nove izmjene čekaju slanje, pa sam ne govori ništa o njima. */
  const [confirmed, setConfirmed] = useState<{ userId: string; value: ManuscriptV1 } | null>(null)
  const manuscriptRef = useRef(manuscript)
  const storageRef = useRef(storage)
  const onRemoteRef = useRef(onRemote)
  const archiveRef = useRef(archive)
  const openedRef = useRef<string>('')
  const inFlightRef = useRef(false)
  const pendingRef = useRef<ManuscriptV1 | null>(null)
  const userId = user && !user.is_anonymous ? user.id : ''
  const pausedRef = useRef(paused)
  const localStandingRef = useRef(localStanding)
  /** Zadnja revizija računa na koju se nadovezuje tekst ove kartice; druga kartica je ne može pomaknuti. */
  const seenMetaRef = useRef(new Map<string, SyncMeta | null>())

  /** Redoslijed kojim su tekstovi nastali u ovoj kartici: zapis starijeg teksta ne potvrđuje noviji. */
  const orderRef = useRef(new WeakMap<ManuscriptV1, number>())
  const nextOrderRef = useRef(0)
  const orderOf = useCallback((value: ManuscriptV1) => {
    const known = orderRef.current.get(value)
    if (known !== undefined) return known
    nextOrderRef.current += 1
    orderRef.current.set(value, nextOrderRef.current)
    return nextOrderRef.current
  }, [])
  const tracked = savedLocally !== undefined
  const savedOrderRef = useRef(new Map<string, number>())
  /** Zadnja kopija na računu koju je ova kartica vidjela ili poslala. */
  const copyRef = useRef<ManuscriptV1 | undefined>(undefined)
  /** Revizije koje čekaju da njihov tekst bude zapisan na uređaju. */
  const waitingRef = useRef(new Map<string, { meta: SyncMeta; order: number }>())

  useEffect(() => { manuscriptRef.current = manuscript; if (manuscript) orderOf(manuscript) }, [manuscript, orderOf])
  useEffect(() => { onRemoteRef.current = onRemote }, [onRemote])
  useEffect(() => { archiveRef.current = archive }, [archive])
  useEffect(() => { pausedRef.current = paused }, [paused])
  useEffect(() => { localStandingRef.current = localStanding }, [localStanding])
  useEffect(() => { storageRef.current = storage }, [storage])
  const getStorage = useCallback(() => storageRef.current(), [])
  // Meta (revizija i hash) je po računu: isti lokalni projekt na dva računa ne dijeli reviziju.
  const metaKey = useCallback((projectKey: string) => `${userId}.${projectKey}`, [userId])
  /** `value`: tekst na koji se revizija odnosi. */
  const rememberMeta = useCallback((value: ManuscriptV1, meta: SyncMeta) => {
    const key = metaKey(value.projectId)
    const order = orderOf(value)
    seenMetaRef.current.set(key, meta)
    if (tracked && (savedOrderRef.current.get(value.projectId) ?? 0) < order) { waitingRef.current.set(key, { meta, order }); return }
    waitingRef.current.delete(key)
    writeSyncMeta(getStorage(), key, meta)
  }, [getStorage, metaKey, orderOf, tracked])
  useEffect(() => {
    if (!savedLocally) return
    const { projectId } = savedLocally
    const order = orderOf(savedLocally)
    savedOrderRef.current.set(projectId, Math.max(order, savedOrderRef.current.get(projectId) ?? 0))
    const waiting = waitingRef.current.get(metaKey(projectId))
    if (!waiting || order < waiting.order) return
    waitingRef.current.delete(metaKey(projectId))
    writeSyncMeta(getStorage(), metaKey(projectId), waiting.meta)
  }, [getStorage, metaKey, orderOf, savedLocally])
  const forgetMeta = useCallback((projectKey: string) => {
    seenMetaRef.current.delete(metaKey(projectKey))
    waitingRef.current.delete(metaKey(projectKey))
    clearSyncMeta(getStorage(), metaKey(projectKey))
  }, [getStorage, metaKey])
  /** `fresh`: tekst ove kartice potvrđeno nastavlja verziju s uređaja, pa smije preuzeti i zajednički zapis. */
  const metaFor = useCallback((projectKey: string, fresh: boolean): SyncMeta | null => {
    const key = metaKey(projectKey)
    const waiting = waitingRef.current.get(key)
    if (waiting) return waiting.meta
    if (fresh || !seenMetaRef.current.has(key)) seenMetaRef.current.set(key, readSyncMeta(getStorage(), key))
    return seenMetaRef.current.get(key) ?? null
  }, [getStorage, metaKey])

  const available = server.userId === userId ? server.available : null
  const remoteProjects = server.userId === userId ? server.projects : EMPTY
  // Pristanak se čita pri svakom renderu (setConsentTick ga osvježava), a memoizira po sadržaju,
  // pa nestabilna referenca `storage` ne mijenja identitet i ne ponavlja efekte.
  const consentKey = userId ? JSON.stringify(readSyncConsent(storage(), userId)) : 'null'
  const consent = useMemo<SyncConsent | null>(() => JSON.parse(consentKey) as SyncConsent | null, [consentKey])

  // Dostupnost (zastavica na poslužitelju) i popis sinkroniziranih radova.
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    clientRef.current.list()
      .then((projects) => { if (!cancelled) setServer({ userId, available: true, projects }) })
      .catch((error) => {
        if (cancelled) return
        const unavailable = error instanceof SyncUnavailableError && (error.status === 404 || error.status === 401 || error.status === 403)
        setServer({ userId, available: unavailable ? false : null, projects: [] })
      })
    return () => { cancelled = true }
  }, [userId])

  const enabled = Boolean(userId && available && consent)

  const turnOff = useCallback((message: string) => {
    if (!userId) return
    clearSyncConsent(getStorage(), userId)
    setConsentTick((value) => value + 1)
    setConflict(null)
    setNotice(message)
    openedRef.current = ''
  }, [getStorage, userId])

  const pushOnce = useCallback(async (value: ManuscriptV1, options: { baseRevision?: number; keepalive?: boolean; asked?: boolean } = {}): Promise<boolean> => {
    if (!userId || !consent || !isSyncableProjectKey(value.projectId)) return false
    if (!options.asked && copyRef.current?.projectId === value.projectId && wouldEmpty(value, copyRef.current)) {
      setNotice(CLOUD_SYNC_NOTICES.empty)
      setState('synced')
      return true
    }
    const store = getStorage()
    inFlightRef.current = true
    try {
      // Kod zatvaranja stranice nema vremena za provjeru: vrijedi zadnja revizija koju je ova kartica vidjela.
      const standing = options.keepalive || !localStandingRef.current ? 'unknown' : await localStandingRef.current(value)
      if (standing === 'behind') { setState('conflict'); return false }
      const meta = metaFor(value.projectId, standing === 'current')
      // Kod zatvaranja stranice nema vremena za hash: zahtjev mora krenuti odmah.
      const hash = options.keepalive ? null : await manuscriptHash(value)
      if (hash && options.baseRevision === undefined && meta?.hash === hash) { setConfirmed({ userId, value }); setState('synced'); return true }
      setState('syncing')
      const baseRevision = options.baseRevision ?? meta?.revision ?? 0
      const result = await clientRef.current.put(value.projectId, { baseRevision, manuscript: value, deviceId: deviceId(store), consent }, { keepalive: options.keepalive })
      if (result.status === 'opted_out') {
        forgetMeta(value.projectId)
        turnOff(CLOUD_SYNC_NOTICES.deletedElsewhere)
        return false
      }
      if (result.status === 'missing') {
        // Kopija je obrisana (isključivanje s brisanjem na drugom uređaju): ne vraćaj je sam.
        forgetMeta(value.projectId)
        turnOff(CLOUD_SYNC_NOTICES.deletedElsewhere)
        return false
      }
      if (result.status === 'limit') { setNotice(CLOUD_SYNC_NOTICES.limit); setState('error'); return false }
      if (result.status === 'conflict') {
        const remote = await clientRef.current.get(value.projectId)
        if (remote) { setConflict({ remote }); setState('conflict') } else setState('error')
        return false
      }
      if (hash) rememberMeta(value, { revision: result.revision, hash, syncedAt: result.updatedAt })
      copyRef.current = value
      setLastSyncedAt(result.updatedAt)
      setConfirmed({ userId, value })
      setNotice('')
      setState('synced')
      return true
    } catch {
      setNotice(CLOUD_SYNC_NOTICES.error)
      setState('error')
      return false
    } finally {
      inFlightRef.current = false
    }
  }, [consent, forgetMeta, getStorage, metaFor, rememberMeta, turnOff, userId])

  const push = useCallback(async (value: ManuscriptV1, options: { baseRevision?: number; keepalive?: boolean; asked?: boolean } = {}): Promise<void> => {
    let ok = await pushOnce(value, options)
    if (options.keepalive) return
    // Izmjena napravljena dok je zahtjev trajao šalje se odmah nakon njega (ne nakon konflikta ili greške).
    while (ok && pendingRef.current) {
      const pending = pendingRef.current
      pendingRef.current = null
      ok = await pushOnce(pending)
    }
  }, [pushOnce])

  // Otvaranje projekta: povuci, preuzmi, pošalji ili prijavi konflikt.
  // Ključ se pamti tek kad otvaranje završi; prekinuto otvaranje ponavlja se.
  useEffect(() => {
    const value = manuscriptRef.current
    if (!enabled || waiting || !value || !isSyncableProjectKey(value.projectId)) return
    if (!ready && hasLocalWork) return
    const key = `${userId}:${value.projectId}`
    if (openedRef.current === key) return
    let cancelled = false
    const open = async () => {
      setState('syncing')
      try {
        const remote = await clientRef.current.get(value.projectId)
        if (cancelled) return
        const current = manuscriptRef.current || value
        // Napisano dok se rad s uređaja još čitao: nije zapisano kao lokalni rad, ali je studentovo.
        const unsaved = !hasLocalWork && hasOwnWork(current)
        const localHash = hasLocalWork || unsaved ? await manuscriptHash(current) : null
        if (cancelled) return
        openedRef.current = key
        copyRef.current = remote?.manuscript
        if (unsaved && remote && localHash !== remote.hash) {
          // Stara revizija ovdje ne vrijedi ni za slanje: uvijek odlučuje student, nakon što riješi sukob na uređaju.
          if (pausedRef.current) { openedRef.current = ''; setState('synced'); return }
          setConflict({ remote })
          setState('conflict')
          return
        }
        const plan = planSync({ localHash: hasLocalWork ? localHash : null, hasLocalWork, meta: metaFor(value.projectId, true), remote })
        if (plan.action === 'pull' && remote && manuscriptRef.current !== current) {
          // Korisnik je u međuvremenu mijenjao tekst: ništa se ne zamjenjuje bez odluke.
          setConflict({ remote })
          setState('conflict')
        } else if (plan.action === 'pull' && remote) {
          // Tekst koji se zamjenjuje na računu više ne postoji: ako ga nije moguće sačuvati, ostaje otvoren.
          const kept = !hasLocalWork || !archiveRef.current || await archiveRef.current(current, 'Prije učitavanja verzije s računa', false)
          // Otvaranje je već zabilježeno, pa ga novi prolaz efekta ne ponavlja: prekida ga samo drugi rad ili račun.
          if (openedRef.current !== key || manuscriptRef.current?.projectId !== value.projectId) return
          if (!kept) { setNotice(CLOUD_SYNC_NOTICES.archiveFailed); setState('error'); return }
          if (manuscriptRef.current !== current) { setConflict({ remote }); setState('conflict'); return }
          onRemoteRef.current(remote.manuscript, 'pull')
          rememberMeta(remote.manuscript, { revision: remote.revision, hash: remote.hash, syncedAt: remote.updatedAt })
          setLastSyncedAt(remote.updatedAt)
          setConfirmed({ userId, value: remote.manuscript })
          setState('synced')
        } else if (plan.action === 'adopt') {
          rememberMeta(current, { revision: plan.revision, hash: plan.hash, syncedAt: remote?.updatedAt || '' })
          setConfirmed({ userId, value: current })
          setState('synced')
        } else if (plan.action === 'push' && remote && wouldEmpty(current, remote.manuscript)) {
          setConflict({ remote })
          setState('conflict')
        } else if (plan.action === 'push' && pausedRef.current) {
          // Student još odlučuje ili tekst nije na ovom uređaju: otvaranje se ponavlja kad se slanje smije nastaviti.
          openedRef.current = ''
          setState('synced')
        } else if (plan.action === 'push') {
          await push(current, { baseRevision: plan.baseRevision })
        } else if (plan.action === 'conflict' && remote) {
          setConflict({ remote })
          setState('conflict')
        } else {
          // Bez kopije na računu nema ni potvrde.
          if (remote) setConfirmed({ userId, value: current })
          setState('synced')
        }
      } catch {
        if (!cancelled) { openedRef.current = key; setNotice(CLOUD_SYNC_NOTICES.error); setState('error') }
      }
    }
    void open()
    return () => { cancelled = true }
  }, [enabled, hasLocalWork, manuscript?.projectId, metaFor, paused, push, ready, rememberMeta, userId, waiting])

  // Lokalne izmjene: odgođeno slanje dok nema konflikta.
  useEffect(() => {
    if (!enabled || !ready || !manuscript || conflict || paused) return
    if (openedRef.current !== `${userId}:${manuscript.projectId}`) return
    pendingRef.current = manuscript
    const timer = setTimeout(() => {
      if (inFlightRef.current) return
      const value = pendingRef.current
      pendingRef.current = null
      if (value) void push(value)
    }, PUSH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [conflict, enabled, manuscript, paused, push, ready, userId])

  useEffect(() => {
    if (!enabled) return
    const flush = () => {
      const value = pendingRef.current
      if (!value || inFlightRef.current || pausedRef.current) return
      if (new TextEncoder().encode(JSON.stringify(value)).length > KEEPALIVE_LIMIT) return
      pendingRef.current = null
      void push(value, { keepalive: true })
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [enabled, push])

  const enable = useCallback(() => {
    if (!userId) return
    writeSyncConsent(getStorage(), userId)
    setConsentTick((value) => value + 1)
    setNotice('')
    openedRef.current = ''
  }, [getStorage, userId])

  /** Vraća false kad brisanje s računa nije uspjelo (spremanje je svejedno isključeno). */
  const disable = useCallback(async ({ deleteRemote }: { deleteRemote: boolean }): Promise<boolean> => {
    if (!userId) return true
    turnOff('')
    if (!deleteRemote) return true
    try {
      await clientRef.current.removeAll()
    } catch {
      setNotice(CLOUD_SYNC_NOTICES.deleteFailed)
      return false
    }
    for (const item of remoteProjects) forgetMeta(item.projectKey)
    if (manuscriptRef.current) forgetMeta(manuscriptRef.current.projectId)
    setServer((current) => ({ ...current, projects: [] }))
    return true
  }, [forgetMeta, remoteProjects, turnOff, userId])

  const resolveConflict = useCallback(async (choice: 'remote' | 'local') => {
    const current = conflict
    if (!current) return
    const local = manuscriptRef.current
    // Verzija koja gubi mora biti sačuvana na ovom uređaju; ako to ne uspije, ništa se ne prepisuje.
    const loser = choice === 'remote' ? local : current.remote.manuscript
    const label = choice === 'remote' ? 'Prije učitavanja verzije s računa' : 'Verzija s računa (zamijenjena verzijom s ovog uređaja)'
    if (loser && archiveRef.current && !(await archiveRef.current(loser, label, true))) {
      setNotice(CLOUD_SYNC_NOTICES.archiveFailed)
      return
    }
    // Kopija je tekst od prije zapisa: ono što je nastalo dok se spremala ne smije nestati sa zamjenom.
    if (choice === 'remote' && manuscriptRef.current !== local) { setNotice(CLOUD_SYNC_NOTICES.changed); return }
    setConflict(null)
    if (choice === 'remote') {
      copyRef.current = current.remote.manuscript
      onRemoteRef.current(current.remote.manuscript, 'conflict-remote')
      rememberMeta(current.remote.manuscript, { revision: current.remote.revision, hash: current.remote.hash, syncedAt: current.remote.updatedAt })
      setConfirmed({ userId, value: current.remote.manuscript })
      setState('synced')
      return
    }
    if (local) await push(local, { baseRevision: current.remote.revision, asked: true })
  }, [conflict, push, rememberMeta, userId])

  const status: CloudSyncState = !userId || available !== true ? 'unavailable' : !consent ? 'off' : state
  const onAccount = status === 'synced' && confirmed !== null && confirmed.userId === userId && confirmed.value === manuscript
  return { status, onAccount, available: available === true, enabled, conflict, remoteProjects, lastSyncedAt, notice, enable, disable, resolveConflict }
}
