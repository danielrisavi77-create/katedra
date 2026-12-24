'use client'

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'

import { useAuth } from '../../../lib/hooks/useAuth'
import { finishRemoval } from '../../../lib/manuscript/device-work'
import { getBrowserStorage } from '../../../lib/manuscript/browser-storage'
import { claimSyncedProjects } from '../../../lib/manuscript/legacy-owner'
import { activeProjectId, currentViewer, enterLocalWork, startAsGuest } from '../../../lib/manuscript/local-owner'

const requestedProject = () => new URLSearchParams(window.location.search).get('projectId')
const dropRequest = () => {
  const url = new URL(window.location.href)
  url.searchParams.delete('projectId')
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
}

const AFTER_CLOSE_MS = 2_000
type Entry = { status: 'open' | 'locked'; viewer: string | null; round: number }

/**
 * Radni prostor se otvara tek kad se zna smije li ovaj gledatelj vidjeti lokalni rad. Provjera ide pri svakoj promjeni
 * prijave (i iz druge kartice) i pri povratku na stranicu iz memorije preglednika.
 */
export function LocalWorkGate({ children }: { children: ReactNode }) {
  const { user } = useAuth() as { user: { id: string } | null; loading: boolean }
  const [entry, setEntry] = useState<Entry | null>(null)
  const entryRef = useRef<Entry | null>(null)
  const show = (next: Entry) => { entryRef.current = next; setEntry(next) }
  const userId = user?.id ?? null

  useEffect(() => {
    let live = true
    const look = async () => {
      const storage = getBrowserStorage()
      const viewer = currentViewer(userId ? { id: userId } : null)
      const current = entryRef.current
      // Isti gledatelj: ništa se ne otvara iznova, pa se napisano ne prekida.
      if (current && current.viewer === viewer) return
      // Otvoren radni prostor pri zatvaranju još jednom sprema tekst, pa se uklanjanje dovršava nakon njega, ne prije.
      if (!current && storage) { await finishRemoval(window.localStorage).catch(() => undefined); if (!live || entryRef.current) return }
      else if (storage) setTimeout(() => { if (entryRef.current?.status === 'locked') void finishRemoval(window.localStorage).catch(() => undefined) }, AFTER_CLOSE_MS)
      if (storage) claimSyncedProjects(window.localStorage)
      const before = activeProjectId(storage)
      const next = enterLocalWork(storage, viewer, requestedProject())
      const foreign = next.status === 'open' && next.foreignRequest
      if (foreign) dropRequest()
      // Gost koji se prijavio nastavlja u istom radu; sve ostalo otvara radni prostor iznova.
      const same = current?.status === 'open' && next.status === 'open' && !foreign && before === activeProjectId(storage)
      show({ status: next.status, viewer, round: (current?.round ?? 0) + (same ? 0 : 1) })
    }
    void look()
    const again = () => { if (document.visibilityState !== 'hidden') void look() }
    window.addEventListener('focus', again)
    window.addEventListener('pageshow', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      live = false
      window.removeEventListener('focus', again)
      window.removeEventListener('pageshow', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [userId])

  if (!entry) return <div className="pis-boot" role="status"><span className="pis-brand-mark">K</span><p>Otvaram Katedru…</p></div>
  if (entry.status === 'locked') return <LockedWork onStartNew={() => { const storage = getBrowserStorage(); startAsGuest(storage); dropRequest(); show({ status: enterLocalWork(storage, entry.viewer, null).status, viewer: entry.viewer, round: entry.round + 1 }) }} />
  return <Fragment key={entry.round}>{children}</Fragment>
}

function LockedWork({ onStartNew }: { onStartNew: () => void }) {
  return (
    <main id="main-content" className="pis-elsewhere">
      <h1>Rad na ovom uređaju pripada računu koji nije prijavljen.</h1>
      <p>Prijavi se istim računom i nastavi gdje si stao. Tekst je i dalje na ovom uređaju; dok se ne prijaviš, ne prikazujemo ga nikome.</p>
      <div className="pis-elsewhere-actions">
        <a className="pis-primary-button" href="/prijava?redirect=%2Fpisi">Prijavi se</a>
        <button type="button" className="pis-text-button" onClick={onStartNew}>Započni novi rad bez prijave</button>
      </div>
    </main>
  )
}
