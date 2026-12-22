'use client'

import { useEffect, useRef, useState } from 'react'

import { isPreselected, isUnread, MENTOR_PHOTO_LIMITS, MentorPhotoError, remarkToFeedback, UNREADABLE, type PhotoRemark, type ReadingConfidence } from '../../../lib/manuscript/mentor-photo'
import { preparePhoto, readPhotoRemarks, type PreparedPhoto } from '../../../lib/manuscript/mentor-photo-client'
import { ChatStreamError } from '../../../lib/manuscript/chat-stream'
import type { MentorFeedbackItem } from '../../../lib/manuscript/mentor-feedback'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import './mentor-photo-import.css'

type Draft = PhotoRemark & { id: string; selected: boolean }
type Page = { id: number; photo: PreparedPhoto; url: string; error?: string; read?: { drafts: Draft[]; more: boolean } }

const CONFIDENCE: Record<ReadingConfidence, string> = { visoka: 'AI je siguran u čitanje', srednja: 'AI nije posve siguran, provjeri', niska: 'Nesigurno čitanje' }

/** Fotografirane stranice s mentorovim rukopisom: AI pročita, student ispravi, tek tada primjedbe idu na popis. */
export function MentorPhotoImport({ manuscript, onImport, prepare = preparePhoto, read = readPhotoRemarks }: {
  manuscript: ManuscriptV1
  /** Vraća broj stvarno dodanih zadataka. */
  onImport: (items: MentorFeedbackItem[]) => number
  prepare?: typeof preparePhoto
  read?: typeof readPhotoRemarks
}) {
  const [pages, setPages] = useState<Page[]>([])
  const [busy, setBusy] = useState<'prepare' | 'read' | null>(null)
  const [status, setStatus] = useState('')
  const camera = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const urls = useRef(new Set<string>())
  const nextId = useRef(1)
  const mounted = useRef(true)

  useEffect(() => {
    const open = urls.current
    mounted.current = true
    return () => {
      mounted.current = false
      abort.current?.abort()
      open.forEach((url) => URL.revokeObjectURL(url))
      open.clear()
    }
  }, [])

  const release = (url: string) => { URL.revokeObjectURL(url); urls.current.delete(url) }
  const patchPage = (id: number, change: Partial<Page>) => setPages((current) => current.map((page) => (page.id === id ? { ...page, ...change } : page)))
  const patchDraft = (pageId: number, draftId: string, change: Partial<Draft>) => setPages((current) => current.map((page) => (page.id === pageId && page.read
    ? { ...page, read: { ...page.read, drafts: page.read.drafts.map((draft) => (draft.id === draftId ? { ...draft, ...change } : draft)) } }
    : page)))

  const addFiles = async (picked: File[]) => {
    if (!picked.length) return
    const room = MENTOR_PHOTO_LIMITS.photos - pages.length
    const problems = picked.length > room ? [`Odjednom ide najviše ${MENTOR_PHOTO_LIMITS.photos} slika.`] : []
    setBusy('prepare')
    setStatus('Pripremam slike…')
    for (const file of picked.slice(0, Math.max(0, room))) {
      try {
        const photo = await prepare(file)
        if (!mounted.current) return
        const url = URL.createObjectURL(photo.blob)
        urls.current.add(url)
        const id = nextId.current++
        setPages((current) => [...current, { id, photo, url }])
      } catch (error) {
        if (!mounted.current) return
        problems.push(`${file.name}: ${error instanceof MentorPhotoError ? error.message : 'Sliku nije bilo moguće pripremiti.'}`)
      }
    }
    setBusy(null)
    setStatus(problems.join(' '))
  }

  const pending = pages.filter((page) => !page.read)

  const readPages = async () => {
    const controller = new AbortController()
    abort.current = controller
    setBusy('read')
    let failed = 0
    let found = 0
    for (const [index, page] of pending.entries()) {
      setStatus(`Čitam sliku ${index + 1} od ${pending.length}…`)
      patchPage(page.id, { error: undefined })
      try {
        const result = await read({ manuscript, photo: page.photo, signal: controller.signal })
        if (!mounted.current) return
        found += result.remarks.length
        patchPage(page.id, { read: { more: result.more, drafts: result.remarks.map((remark, at) => ({ ...remark, id: `${page.id}-${at}`, selected: isPreselected(remark) })) } })
      } catch (error) {
        if (!mounted.current) return
        if (controller.signal.aborted) break
        failed += 1
        patchPage(page.id, { error: error instanceof MentorPhotoError || error instanceof ChatStreamError ? error.message : 'Sliku nije bilo moguće pročitati. Pokušaj ponovno.' })
        // Prijava, Pass, budžet ili ograničenje vrijede i za ostale slike: ne šalji ih uzalud.
        if (error instanceof ChatStreamError && [401, 402, 403, 429, 503].includes(error.status)) break
      }
    }
    abort.current = null
    setBusy(null)
    if (controller.signal.aborted) setStatus('Čitanje je prekinuto.')
    else setStatus([found ? `Pronađeno primjedbi: ${found}. Pregledaj ih prije dodavanja.` : failed ? '' : 'Nisam pronašla rukom pisane primjedbe.', failed ? 'Neke slike nisu pročitane.' : ''].filter(Boolean).join(' '))
  }

  const removePage = (page: Page) => {
    release(page.url)
    setPages((current) => current.filter((item) => item.id !== page.id))
    setStatus('Slika je uklonjena.')
  }

  const ready = (draft: Draft) => draft.selected && !isUnread(draft.text)
  const chosen = pages.flatMap((page) => page.read?.drafts.filter(ready) ?? [])

  const save = () => {
    const added = onImport(chosen.map((draft) => remarkToFeedback(draft, manuscript)))
    const skipped = chosen.length - added
    const saved = new Set(chosen.map((draft) => draft.id))
    // Neodabrane primjedbe ostaju uz svoju sliku dok ih student ne doda ili ne ukloni sliku.
    const next = pages.map((page) => (page.read ? { ...page, read: { ...page.read, drafts: page.read.drafts.filter((draft) => !saved.has(draft.id)) } } : page))
    const left = next.reduce((sum, page) => sum + (page.read?.drafts.length ?? 0), 0)
    next.filter((page) => page.read && !page.read.drafts.length).forEach((page) => release(page.url))
    setPages(next.filter((page) => !page.read || page.read.drafts.length))
    setStatus([`Dodano zadataka: ${added}.`, skipped ? `Preskočeno: ${skipped} (već na popisu ili je popis pun).` : '', left ? `Za pregled je ostalo: ${left}.` : ''].filter(Boolean).join(' '))
  }

  const input = (ref: typeof camera, capture: boolean) => (
    <input ref={ref} hidden type="file" accept="image/jpeg,image/png,image/webp" {...(capture ? { capture: 'environment' as const } : { multiple: true })}
      onChange={(event) => { const picked = Array.from(event.target.files ?? []); event.target.value = ''; void addFiles(picked) }} />
  )

  return (
    <details className="pis-mentor-photo">
      <summary>Slikaj primjedbe mentora</summary>
      <p className="pis-mentor-photo-note" id="pis-mentor-photo-note">Slika se šalje vanjskom AI pružatelju, koji čita rukopis. Prije slanja je smanjimo i maknemo lokaciju i podatke o uređaju. Katedra je ne sprema. Ne slikaj tuđe osobne podatke. Svaka slika je jedan AI zahtjev.</p>
      <div className="pis-mentor-photo-actions">
        <button type="button" className="pis-secondary-button" disabled={busy !== null} onClick={() => camera.current?.click()}>Slikaj stranicu</button>
        <button type="button" className="pis-secondary-button" disabled={busy !== null} onClick={() => files.current?.click()}>Odaberi slike</button>
        {input(camera, true)}{input(files, false)}
      </div>

      {pages.map((page, index) => (
        <section key={page.id} className="pis-mentor-photo-page" aria-label={`Slika ${index + 1}`}>
          <header><b>Slika {index + 1}</b><button type="button" className="pis-mentor-photo-remove" disabled={busy !== null} onClick={() => removePage(page)} aria-label={`Ukloni sliku ${index + 1}`}>Ukloni</button></header>
          {/* eslint-disable-next-line @next/next/no-img-element -- lokalni blob, ne ide kroz optimizaciju slika */}
          <img src={page.url} alt={`Stranica s primjedbama, slika ${index + 1}`} className={page.read ? 'is-large' : undefined} />
          {page.error && <p className="pis-mentor-photo-error" role="alert">{page.error}</p>}
          {page.read && !page.read.drafts.length && <p>Na ovoj slici nema pročitanih primjedbi.</p>}
          {page.read?.more && <p className="pis-mentor-photo-error">Na slici ima još primjedbi. Slikaj ostatak stranice posebno.</p>}
          {page.read?.drafts.map((draft, at) => {
            const unread = isUnread(draft.text)
            return (
              <fieldset key={draft.id}>
                <legend>Primjedba {at + 1}</legend>
                <p className={draft.confidence === 'visoka' ? 'pis-mentor-photo-ok' : 'pis-mentor-photo-error'}>{CONFIDENCE[draft.confidence]}{draft.text.includes(UNREADABLE) ? '. Upiši nečitki dio prema slici.' : ''}</p>
                <label>Što piše<textarea rows={2} value={draft.text} onChange={(event) => patchDraft(page.id, draft.id, { text: event.target.value })} /></label>
                {draft.printed && <small>Uz tekst: „{draft.printed}”</small>}
                <label>Dio rada<select value={draft.sectionId} onChange={(event) => patchDraft(page.id, draft.id, { sectionId: event.target.value })}>
                  <option value="">Nije određeno</option>
                  {manuscript.sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                </select></label>
                <label>Predloženi zadatak<textarea rows={2} maxLength={MENTOR_PHOTO_LIMITS.suggestionChars} value={draft.suggestion} onChange={(event) => patchDraft(page.id, draft.id, { suggestion: event.target.value })} /></label>
                <label className="pis-mentor-photo-check"><input type="checkbox" checked={draft.selected && !unread} disabled={unread} onChange={(event) => patchDraft(page.id, draft.id, { selected: event.target.checked })} />Točno je, dodaj na popis</label>
              </fieldset>
            )
          })}
        </section>
      ))}

      <p role="status" className="pis-mentor-photo-status">{status}</p>
      <div className="pis-mentor-photo-actions">
        {busy === 'read' && <button type="button" className="pis-secondary-button" onClick={() => abort.current?.abort()}>Prekini</button>}
        {pending.length > 0 && busy !== 'read' && <button type="button" className="pis-primary-button" disabled={busy !== null} aria-describedby="pis-mentor-photo-note" onClick={() => void readPages()}>Pošalji AI-ju i pročitaj ({pending.length})</button>}
        {pages.some((page) => page.read?.drafts.length) && busy !== 'read' && <button type="button" className="pis-primary-button" disabled={busy !== null || !chosen.length} onClick={save}>Dodaj na popis ({chosen.length})</button>}
      </div>
    </details>
  )
}
