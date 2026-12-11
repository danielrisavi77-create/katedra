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
} from '../../../lib/manuscript/cloud-sync'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'

export type CloudSyncState = 'unavailable' | 'off' | 'syncing' | 'synced' | 'conflict' | 'error'

type SyncUser = { id: string; is_anonymous?: boolean | null } | null | undefined
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'> | null

export type CloudSyncConflict = { remote: RemoteManuscript }

const PUSH_DELAY_MS = 4000
const EMPTY: RemoteSummary[] = []
const KEEPALIVE_LIMIT = 60 * 1024

/**
 * Opt-in sinkronizacija rukopisa za prijavljeni trajni račun.
 * - `ready`: radni prostor je učitan i rukopis je pravi (ne onboarding skica).
 * - `hasLocalWork`: na ovom uređaju postoji spremljen rukopis za projekt.
 * - `onRemote`: zamjena lokalnog rukopisa udaljenim (pozivatelj prije toga sprema lokalnu verziju).
 */
export function useCloudSync({
  user,
  manuscript,
  ready,
  hasLocalWork,
  storage,
  onRemote,
  client: providedClient,
}: {
  user: SyncUser
  manuscript: ManuscriptV1 | null
  ready: boolean
  hasLocalWork: boolean
  storage: () => Storage
  onRemote: (remote: ManuscriptV1, reason: 'pull' | 'conflict-remote') => void
  client?: CloudSyncClient
}) {
  const clientRef = useRef<CloudSyncClient>(providedClient || createCloudSyncClient())
  const [server, setServer] = useState<{ userId: string; available: boolean | null; projects: RemoteSummary[] }>({ userId: '', available: null, projects: [] })
  const [, setConsentTick] = useState(0)
  const [state, setState] = useState<Exclude<CloudSyncState, 'unavailable' | 'off'>>('synced')
  const [conflict, setConflict] = useState<CloudSyncConflict | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState('')
  const manuscriptRef = useRef(manuscript)
  const storageRef = useRef(storage)
  const onRemoteRef = useRef(onRemote)
  const openedRef = useRef<string>('')
  const inFlightRef = useRef(false)
  const pendingRef = useRef<ManuscriptV1 | null>(null)
  const userId = user && !user.is_anonymous ? user.id : ''

  useEffect(() => { manuscriptRef.current = manuscript }, [manuscript])
  useEffect(() => { onRemoteRef.current = onRemote }, [onRemote])
  useEffect(() => { storageRef.current = storage }, [storage])
  const getStorage = useCallback(() => storageRef.current(), [])

  const available = server.userId === userId ? server.available : null
  const remoteProjects = server.userId === userId ? server.projects : EMPTY
  // consentTick osvježava pročitani pristanak nakon uključivanja ili isključivanja.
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

  const push = useCallback(async (value: ManuscriptV1, options: { baseRevision?: number; keepalive?: boolean } = {}) => {
    if (!userId || !consent || !isSyncableProjectKey(value.projectId)) return
    const store = getStorage()
    const hash = await manuscriptHash(value)
    const meta = readSyncMeta(store, value.projectId)
    if (options.baseRevision === undefined && meta?.hash === hash) { setState('synced'); return }
    inFlightRef.current = true
    setState('syncing')
    try {
      const baseRevision = options.baseRevision ?? meta?.revision ?? 0
      let result = await clientRef.current.put(value.projectId, { baseRevision, manuscript: value, deviceId: deviceId(store), consent }, { keepalive: options.keepalive })
      if (result.status === 'missing') {
        // Kopija je obrisana na drugom uređaju: počni ispočetka, bez prepisivanja tuđe verzije.
        clearSyncMeta(store, value.projectId)
        result = await clientRef.current.put(value.projectId, { baseRevision: 0, manuscript: value, deviceId: deviceId(store), consent })
      }
      if (result.status === 'conflict') {
        const remote = await clientRef.current.get(value.projectId)
        if (remote) { setConflict({ remote }); setState('conflict') } else setState('error')
        return
      }
      if (result.status === 'saved' || result.status === 'unchanged') {
        writeSyncMeta(store, value.projectId, { revision: result.revision, hash, syncedAt: result.updatedAt })
        setLastSyncedAt(result.updatedAt)
        setState('synced')
      }
    } catch {
      setState('error')
    } finally {
      inFlightRef.current = false
    }
  }, [consent, getStorage, userId])

  // Otvaranje projekta: povuci, preuzmi, pošalji ili prijavi konflikt.
  useEffect(() => {
    const value = manuscriptRef.current
    if (!enabled || !value || !isSyncableProjectKey(value.projectId)) return
    if (!ready && hasLocalWork) return
    const key = `${userId}:${value.projectId}`
    if (openedRef.current === key) return
    openedRef.current = key
    let cancelled = false
    const open = async () => {
      setState('syncing')
      try {
        const store = getStorage()
        const remote = await clientRef.current.get(value.projectId)
        if (cancelled) return
        const localHash = hasLocalWork ? await manuscriptHash(value) : null
        const plan = planSync({ localHash, hasLocalWork, meta: readSyncMeta(store, value.projectId), remote })
        if (plan.action === 'pull' && remote) {
          onRemoteRef.current(remote.manuscript, 'pull')
          writeSyncMeta(store, value.projectId, { revision: remote.revision, hash: remote.hash, syncedAt: remote.updatedAt })
          setLastSyncedAt(remote.updatedAt)
          setState('synced')
        } else if (plan.action === 'adopt') {
          writeSyncMeta(store, value.projectId, { revision: plan.revision, hash: plan.hash, syncedAt: remote?.updatedAt || '' })
          setState('synced')
        } else if (plan.action === 'push') {
          await push(value, { baseRevision: plan.baseRevision })
        } else if (plan.action === 'conflict' && remote) {
          setConflict({ remote })
          setState('conflict')
        } else {
          setState('synced')
        }
      } catch {
        if (!cancelled) setState('error')
      }
    }
    void open()
    return () => { cancelled = true }
  }, [enabled, hasLocalWork, manuscript?.projectId, push, ready, getStorage, userId])

  // Lokalne izmjene: odgođeno slanje dok nema konflikta.
  useEffect(() => {
    if (!enabled || !ready || !manuscript || conflict) return
    if (openedRef.current !== `${userId}:${manuscript.projectId}`) return
    pendingRef.current = manuscript
    const timer = setTimeout(() => {
      if (inFlightRef.current) return
      const value = pendingRef.current
      pendingRef.current = null
      if (value) void push(value)
    }, PUSH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [conflict, enabled, manuscript, push, ready, userId])

  useEffect(() => {
    if (!enabled) return
    const flush = () => {
      const value = pendingRef.current
      if (!value || inFlightRef.current) return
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
    openedRef.current = ''
  }, [getStorage, userId])

  const disable = useCallback(async ({ deleteRemote }: { deleteRemote: boolean }) => {
    if (!userId) return
    const store = getStorage()
    clearSyncConsent(store, userId)
    setConsentTick((value) => value + 1)
    setConflict(null)
    openedRef.current = ''
    if (!deleteRemote) return
    const keys = new Set(remoteProjects.map((item) => item.projectKey))
    if (manuscriptRef.current) keys.add(manuscriptRef.current.projectId)
    for (const key of keys) {
      if (!isSyncableProjectKey(key)) continue
      await clientRef.current.remove(key).catch(() => undefined)
      clearSyncMeta(store, key)
    }
    setServer((current) => ({ ...current, projects: [] }))
  }, [remoteProjects, getStorage, userId])

  const resolveConflict = useCallback(async (choice: 'remote' | 'local') => {
    const current = conflict
    if (!current) return
    setConflict(null)
    if (choice === 'remote') {
      onRemoteRef.current(current.remote.manuscript, 'conflict-remote')
      writeSyncMeta(getStorage(), current.remote.projectKey, { revision: current.remote.revision, hash: current.remote.hash, syncedAt: current.remote.updatedAt })
      setState('synced')
      return
    }
    const value = manuscriptRef.current
    if (value) await push(value, { baseRevision: current.remote.revision })
  }, [conflict, push, getStorage])

  const status: CloudSyncState = !userId || available !== true ? 'unavailable' : !consent ? 'off' : state
  return { status, available: available === true, enabled, conflict, remoteProjects, lastSyncedAt, enable, disable, resolveConflict }
}
