'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import BrandMark from '../brand-mark'
import { useAuth } from '../../lib/hooks/useAuth'
import { MATERIAL_CONSENT_HEADER, MATERIAL_CONSENT_VERSION } from '../../lib/materials/consent'
import { getBrowserStorage } from '../../lib/manuscript/browser-storage'
import { claimSyncedProjects } from '../../lib/manuscript/legacy-owner'
import { currentViewer, localProjectsOf } from '../../lib/manuscript/local-owner'
import { createManuscriptStore } from '../../lib/manuscript/storage'
import { listShared, putShared, removeShared, SHARE_RULES, type SharedItem } from '../../lib/share/store'

type Work = { projectId: string; title: string }

const PROBLEMS: Record<string, string> = {
  vrsta: 'Primam samo PDF i DOCX datoteke.',
  prazno: 'Datoteka je prazna.',
  velicina: `Datoteka je veća od ${Math.round(SHARE_RULES.maxBytes / 1024 / 1024)} MB.`,
  vise: 'Podijeli jednu po jednu datoteku.',
  poveznica: 'U podijeljenom tekstu nema poveznice.',
  puno: 'Već čeka pet stavki. Dodaj ih ili odbaci pa podijeli ponovno.',
  izvor: 'Zahtjev s druge stranice je odbijen.',
  nespremljeno: 'Dijeljenje nije spremljeno. Datoteka je i dalje u izvornoj aplikaciji: podijeli je ponovno ili je odaberi ovdje.',
}

export default function ShareClient({ navigate = (url: string) => window.location.assign(url) }: { navigate?: (url: string) => void }) {
  const { user, loading } = useAuth() as { user: { id: string } | null; loading: boolean }
  const viewer = currentViewer(user)
  const [items, setItems] = useState<SharedItem[] | null>(null)
  const [works, setWorks] = useState<Work[]>([])
  const [chosen, setChosen] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [addedTo, setAddedTo] = useState('')
  const [link, setLink] = useState('')

  const reload = useCallback(async () => {
    try {
      setItems((await listShared(viewer)).filter((item) => !item.confirmedProjectId))
    } catch {
      setItems([])
      setError('Pohrana na uređaju nije dostupna (privatni način?). Dodaj izvor izravno u radu.')
    }
  }, [viewer])

  useEffect(() => {
    // Popis tuđih radova se ne smije ni na tren prikazati: čeka se tko je prijavljen.
    if (loading) return
    const start = async () => {
      const problem = new URLSearchParams(window.location.search).get('greska')
      if (problem) setError(PROBLEMS[problem] ?? PROBLEMS.nespremljeno)
      await reload()
      const store = createManuscriptStore()
      try {
        if (getBrowserStorage()) claimSyncedProjects(window.localStorage)
        setWorks(localProjectsOf(getBrowserStorage(), viewer, await store.list()))
      } catch { /* bez popisa radova ostaje poveznica na Katedru */ } finally { store.close() }
    }
    void start()
  }, [loading, reload, viewer])

  const item = items?.[0]
  const projectId = works.some((work) => work.projectId === chosen) ? chosen : works[0]?.projectId ?? ''

  const addManual = async (next: SharedItem) => {
    setError('')
    setAddedTo('')
    try {
      await putShared(next)
      await reload()
    } catch { setError('Spremanje na uređaju nije uspjelo.') }
  }

  const submitLink = (event: FormEvent) => {
    event.preventDefault()
    const parsed = SHARE_RULES.readLink(link, '', '')
    if (!parsed) { setError('Zalijepi poveznicu koja počinje s http ili https.'); return }
    setLink('')
    void addManual({ id: crypto.randomUUID(), createdAt: Date.now(), kind: 'link', ...parsed })
  }

  const pickFile = async (file: File) => {
    const bytes = await file.arrayBuffer()
    const problem = SHARE_RULES.checkFile(file.name, file.type, file.size, new Uint8Array(bytes.slice(0, 4)))
    if (problem) { setError(PROBLEMS[problem]); return }
    await addManual({ id: crypto.randomUUID(), createdAt: Date.now(), kind: 'file', name: file.name, type: file.type, size: file.size, bytes })
  }

  const discard = async (id: string) => {
    setError('')
    await removeShared(id)
    await reload()
  }

  const confirm = async () => {
    if (!item || !projectId || busy) return
    setBusy(true)
    setError('')
    try {
      if (item.kind === 'link') {
        // Poveznica ulazi u literaturu kroz isti put kao ručni unos, u otvorenom radu (SharedSourceInbox).
        await putShared({ ...item, confirmedProjectId: projectId })
        navigate(`/pisi?projectId=${encodeURIComponent(projectId)}`)
        return
      }
      const form = new FormData()
      form.set('projectId', projectId)
      form.set('kind', 'source')
      form.set('file', new File([item.bytes], item.name, { type: item.type || (item.name.toLowerCase().endsWith('.pdf') ? SHARE_RULES.PDF : SHARE_RULES.DOCX) }))
      const response = await fetch('/api/materials', { method: 'POST', headers: { [MATERIAL_CONSENT_HEADER]: MATERIAL_CONSENT_VERSION }, body: form }).catch(() => null)
      if (!response) throw new Error('Nema veze. Datoteka ostaje na uređaju, pokušaj ponovno.')
      const body = await response.json().catch(() => ({})) as { error?: unknown }
      if (!response.ok) throw new Error(`${typeof body.error === 'string' ? body.error : 'Datoteka nije dodana.'} Datoteka ostaje na ovom uređaju 24 sata.`)
      await removeShared(item.id)
      setAddedTo(projectId)
      setConsent(false)
      await reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Nije uspjelo. Pokušaj ponovno.')
    } finally { setBusy(false) }
  }

  const needsLogin = item?.kind === 'file' && !loading && !user

  return (
    <main id="main-content" className="pod-page">
      <header className="pod-head"><BrandMark size="sm" /><Link href="/pisi">Katedra</Link></header>
      <h1>Dodaj u rad</h1>
      {error && <p className="pod-error" role="alert">{error}</p>}
      {addedTo && <p role="status">Dodano u građu rada. <Link href={`/pisi?projectId=${encodeURIComponent(addedTo)}`}>Otvori rad</Link></p>}
      {items === null && <p role="status">Učitavam…</p>}

      {item && (
        <section className="pod-card" aria-labelledby="pod-item">
          <h2 id="pod-item">{item.kind === 'file' ? item.name : item.title}</h2>
          <p className="pod-muted">{item.kind === 'file' ? `${Math.max(1, Math.round(item.size / 1024))} KB · na ovom uređaju, još nije poslano` : item.url}</p>
          {works.length === 0 ? (
            <p>Na ovom uređaju nema rada. <Link href="/pisi">Otvori Katedru</Link> i započni ga, pa se vrati ovamo.</p>
          ) : (
            <label>Rad
              <select value={projectId} onChange={(event) => setChosen(event.target.value)}>
                {works.map((work) => <option key={work.projectId} value={work.projectId}>{work.title}</option>)}
              </select>
            </label>
          )}
          {needsLogin && <p>Za datoteku se prijavi. Ostaje na uređaju i čeka te. <Link href="/prijava?redirect=/podijeli">Prijava</Link></p>}
          {item.kind === 'file' && !needsLogin && (
            <>
              <label className="pod-check"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />Pristajem na slanje datoteke radi čitanja sadržaja i privatnu pohranu najviše 72 sata. Mogu je obrisati.</label>
              <p className="pod-muted">Datoteke u građi traže aktivan Pass za rad.</p>
            </>
          )}
          <div className="pod-actions">
            <button type="button" className="pod-primary" onClick={() => void confirm()} disabled={busy || !projectId || (item.kind === 'file' && (!consent || !user))}>
              {busy ? 'Dodajem…' : item.kind === 'file' ? 'Dodaj u građu' : 'Dodaj u literaturu'}
            </button>
            <button type="button" onClick={() => void discard(item.id)} disabled={busy}>Odbaci</button>
          </div>
          {items && items.length > 1 && <p className="pod-muted">Čeka još: {items.length - 1}</p>}
        </section>
      )}

      <section aria-labelledby="pod-manual">
        <h2 id="pod-manual">{item ? 'Dodaj drugo' : 'Zalijepi poveznicu ili odaberi datoteku'}</h2>
        <form className="pod-row" onSubmit={submitLink} noValidate>
          <input type="url" inputMode="url" aria-label="Poveznica" placeholder="https://" value={link} onChange={(event) => setLink(event.target.value)} />
          <button type="submit">Dalje</button>
        </form>
        <label>Datoteka (PDF ili DOCX)
          <input type="file" accept=".pdf,.docx" onChange={(event) => { const file = event.target.files?.[0]; if (file) void pickFile(file); event.currentTarget.value = '' }} />
        </label>
        <p className="pod-muted">Android: instaliraj Katedru (izbornik preglednika, Instaliraj aplikaciju) pa je odaberi pod Dijeli. iPhone i iPad to ne podržavaju za web aplikacije: kopiraj poveznicu i zalijepi je ovdje ili odaberi datoteku.</p>
      </section>
    </main>
  )
}
