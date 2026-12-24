'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { RemoteSummary } from '../../../lib/manuscript/cloud-sync'
import type { CloudSyncConflict, CloudSyncState } from './use-cloud-sync'
import '../cloud-sync.css'

const LABELS: Record<CloudSyncState, string> = {
  unavailable: 'Samo na ovom uređaju',
  off: 'Samo na ovom uređaju',
  syncing: 'Spremam na račun…',
  // Je li baš zadnji tekst na računu govori oznaka spremanja (workspace-navigation.tsx); ovo je postavka.
  synced: 'Spremanje na račun uključeno',
  conflict: 'Dvije različite verzije',
  error: 'Spremanje na račun nije uspjelo',
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('hr-HR', { dateStyle: 'short', timeStyle: 'short' })
}

/** Status sinkronizacije s izbornikom za uključivanje (uz pristanak) i isključivanje. */
export function CloudSyncControl({ status, lastSyncedAt, notice = '', loggedIn, onEnable, onDisable }: {
  status: CloudSyncState
  lastSyncedAt: string
  notice?: string
  loggedIn: boolean
  onEnable: () => void
  onDisable: (options: { deleteRemote: boolean }) => boolean | void | Promise<boolean | void>
}) {
  const [open, setOpen] = useState(false)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = LABELS[status]
  const time = status === 'synced' && lastSyncedAt ? formatTime(lastSyncedAt) : ''

  return (
    <div className="pis-cloud">
      <button type="button" className="pis-cloud-status" data-state={status} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
        <span className="pis-cloud-dot" aria-hidden="true" />
        <span>{label}</span>
      </button>
      {open && (
        <div className="pis-cloud-panel" role="dialog" aria-label="Spremanje rukopisa">
          {notice && <p className="pis-cloud-notice" role="status">{notice}</p>}
          {status === 'unavailable' && !loggedIn && (
            <>
              <p className="pis-cloud-title">Rukopis je spremljen samo u ovom pregledniku.</p>
              <p>Prijavi se ako želiš nastaviti rad na drugom računalu i ne izgubiti tekst kad obrišeš podatke preglednika.</p>
              <Link className="pis-cloud-primary" href="/prijava?redirect=%2Fpisi">Prijavi se</Link>
            </>
          )}
          {status === 'unavailable' && loggedIn && (
            <>
              <p className="pis-cloud-title">Rukopis je spremljen samo u ovom pregledniku.</p>
              <p>Spremanje na račun trenutačno nije dostupno. Za svaki slučaj povremeno izvezi DOCX ili lokalni backup.</p>
            </>
          )}
          {status === 'off' && (
            <>
              <p className="pis-cloud-title">Spremaj rukopis na račun</p>
              <p>Tekst rada, poglavlja, izvori i postavke projekta spremaju se na tvoj Katedra račun, pa rad možeš otvoriti na bilo kojem uređaju na kojem si prijavljen. Čuvamo samo zadnju verziju svakog rada, šifrirano na poslužitelju u EU i dostupno samo tvom računu.</p>
              <p>Isključivanjem možeš obrisati sve kopije s računa; brisanjem računa brišu se automatski. Detalji su u <Link href="/privatnost#s5a">Politici privatnosti</Link>.</p>
              <label className="pis-cloud-consent"><input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} /> Slažem se da se moj rukopis sprema na moj račun.</label>
              <button type="button" className="pis-cloud-primary" disabled={!agree} onClick={() => { onEnable(); setOpen(false) }}>Uključi spremanje na račun</button>
            </>
          )}
          {(status === 'synced' || status === 'syncing' || status === 'error' || status === 'conflict') && (
            <>
              <p className="pis-cloud-title">{label}</p>
              {time && <p>Zadnje spremanje: {time}</p>}
              <div className="pis-cloud-actions">
                <button type="button" disabled={busy} onClick={async () => { setBusy(true); await onDisable({ deleteRemote: false }); setBusy(false); setOpen(false) }}>Isključi spremanje</button>
                <button type="button" disabled={busy} className="pis-cloud-danger" onClick={async () => {
                  if (!window.confirm('Isključiti spremanje i obrisati sve kopije rukopisa s računa? Rukopis na ovom uređaju ostaje.')) return
                  setBusy(true); const ok = await onDisable({ deleteRemote: true }); setBusy(false); if (ok !== false) setOpen(false)
                }}>Isključi i obriši s računa</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Odluka kad su na dva uređaja nastale različite verzije. Ništa se ne briše bez izbora. */
export function CloudSyncConflictDialog({ conflict, notice = '', onResolve }: {
  conflict: CloudSyncConflict | null
  notice?: string
  onResolve: (choice: 'remote' | 'local') => void
}) {
  if (!conflict) return null
  const when = formatTime(conflict.remote.updatedAt)
  return (
    <div className="pis-cloud-backdrop">
      <div className="pis-cloud-modal" role="alertdialog" aria-modal="true" aria-labelledby="pis-cloud-conflict-title">
        <h2 id="pis-cloud-conflict-title">Ovaj rad je mijenjan i na drugom uređaju.</h2>
        <p>Na računu je verzija{when ? ` spremljena ${when}` : ''}, a ovdje imaš izmjene koje tamo nisu. Odaberi koju verziju nastavljaš. Druga se sprema u lokalnu povijest verzija na ovom uređaju, pa se ništa ne gubi.</p>
        {notice && <p className="pis-cloud-notice" role="alert">{notice}</p>}
        <div className="pis-cloud-actions">
          <button type="button" className="pis-cloud-primary" onClick={() => onResolve('remote')}>Učitaj verziju s računa</button>
          <button type="button" onClick={() => onResolve('local')}>Zadrži verziju s ovog uređaja</button>
        </div>
      </div>
    </div>
  )
}

/** Radovi spremljeni na računu koji na ovom uređaju još nisu otvoreni. */
export function RemoteProjectsList({ projects, localProjectIds = [] }: { projects: RemoteSummary[]; localProjectIds?: readonly (string | undefined)[] }) {
  return <ProjectLinks id="pis-cloud-remote-title" title="Nastavi rad s drugog uređaja" items={projects.filter((item) => !localProjectIds.includes(item.projectKey)).map((item) => ({ projectId: item.projectKey, title: item.title, note: formatTime(item.updatedAt) }))} />
}

/** Ostali radovi istog računa na ovom uređaju: otvoreni rad (na primjer rad gosta) ih inače zaklanja. */
export function LocalProjectsList({ projects }: { projects: readonly { projectId: string; title: string }[] }) {
  return <ProjectLinks id="pis-local-projects-title" title="Ostali radovi na ovom uređaju" items={projects} />
}

function ProjectLinks({ id, title, items }: { id: string; title: string; items: readonly { projectId: string; title: string; note?: string }[] }) {
  if (!items.length) return null
  return (
    <section className="pis-cloud-remote" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <ul>
        {items.map((item) => (
          <li key={item.projectId}>
            <a href={`/pisi?projectId=${encodeURIComponent(item.projectId)}`}>
              <span>{item.title || 'Rad bez naslova'}</span>
              {item.note && <small>{item.note}</small>}
              <span aria-hidden="true">→</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
