'use client'

import { useState } from 'react'

import type { StorageIssue } from '../../../lib/manuscript/storage'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import type { RecoveredWriting } from './live-writing/use-live-session-keeper'
import { FocusTrap } from './focus-trap'
import '../cloud-sync.css'
import '../local-safety.css'

const ISSUE_COPY: Record<StorageIssue, { title: string; body: string }> = {
  full: { title: 'Pohrana preglednika je puna, pa se izmjene ne spremaju.', body: 'Preuzmi rad sada, prije zatvaranja kartice. Zatim oslobodi mjesto na uređaju ili obriši podatke stranica koje ne koristiš i pokušaj ponovno.' },
  unavailable: { title: 'Preglednik ne dopušta spremanje na ovom uređaju.', body: 'To se događa u privatnom prozoru i kad su podaci stranica blokirani. Rad traje samo dok je ova kartica otvorena: preuzmi ga prije zatvaranja ili nastavi u običnom prozoru.' },
  failed: { title: 'Zadnje izmjene nisu spremljene.', body: 'Preglednik je javio grešku pri spremanju. Ne zatvaraj karticu dok ne uspije novi pokušaj ili dok ne preuzmeš rad.' },
}

function time(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('hr-HR', { dateStyle: 'short', timeStyle: 'short' })
}

export const chaptersLabel = (count: number) => {
  const few = count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)
  return `${count} ${few ? 'poglavlja' : count % 10 === 1 && count % 100 !== 11 ? 'poglavlje' : 'poglavlja'}`
}

/** Spremanje ne radi: što se dogodilo i kako rad izvesti prije zatvaranja kartice. */
export function StorageIssueNotice({ issue, onExportDocx, onDownload, onRetry }: { issue: StorageIssue; onExportDocx: () => void; onDownload: () => void; onRetry: () => void }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) return <button type="button" className="pis-safety pis-safety-small" onClick={() => setHidden(false)}>Izmjene se ne spremaju</button>
  return (
    <section className="pis-safety" role="alert" aria-labelledby="pis-safety-title">
      <h2 id="pis-safety-title">{ISSUE_COPY[issue].title}</h2>
      <p>{ISSUE_COPY[issue].body}</p>
      <div className="pis-cloud-actions">
        <button type="button" className="pis-cloud-primary" onClick={onExportDocx}>Preuzmi Word</button>
        <button type="button" onClick={onDownload}>Preuzmi sigurnosnu kopiju</button>
        <button type="button" onClick={onRetry}>Pokušaj spremiti</button>
        <button type="button" onClick={() => setHidden(true)}>Smanji</button>
      </div>
    </section>
  )
}

/** Isti rad je mijenjan u dvije kartice. Ništa se ne briše bez izbora, a verzija koja gubi ostaje u povijesti. */
export function LocalConflictDialog({ stored, mine, notice, onResolve, onDownload }: { stored: ManuscriptV1; mine: ManuscriptV1; notice: string; onResolve: (choice: 'other' | 'mine') => void; onDownload: () => void }) {
  return (
    <FocusTrap>
      <div className="pis-cloud-backdrop pis-safety-backdrop">
        <div className="pis-cloud-modal" role="alertdialog" aria-modal="true" aria-labelledby="pis-local-conflict-title" aria-describedby="pis-local-conflict-body">
          <h2 id="pis-local-conflict-title">Ovaj rad si mijenjao i u drugoj kartici.</h2>
          <p id="pis-local-conflict-body">
            Na uređaju je verzija iz druge kartice{time(stored.updatedAt) ? ` (${time(stored.updatedAt)})` : ''}, a ovdje imaš izmjene kojih ondje nema{time(mine.updatedAt) ? ` (${time(mine.updatedAt)})` : ''}. Odaberi s kojom nastavljaš. Druga ostaje u Povijesti, gdje je možeš pregledati i vratiti.
          </p>
          {notice && <p className="pis-cloud-notice" role="alert">{notice}</p>}
          <div className="pis-cloud-actions">
            <button type="button" className="pis-cloud-primary" onClick={() => onResolve('mine')}>Nastavi s ovom verzijom</button>
            <button type="button" onClick={() => onResolve('other')}>Učitaj verziju iz druge kartice</button>
            <button type="button" onClick={onDownload}>Preuzmi ovu verziju</button>
          </div>
        </div>
      </div>
    </FocusTrap>
  )
}

/** Pisanje uživo vraćeno nakon osvježavanja: što je sačuvano i izričit nastavak. */
export function RecoveredWritingNotice({ recovered, canContinue, onContinue, onOpen, onDiscard }: { recovered: RecoveredWriting; canContinue: boolean; onContinue: () => void; onOpen: () => void; onDiscard: () => void }) {
  const kept = [recovered.hasPlan ? 'plan' : '', recovered.written ? chaptersLabel(recovered.written) : ''].filter(Boolean).join(' i ')
  return (
    <section className="pis-safety" role="status" aria-labelledby="pis-recovered-title">
      <h2 id="pis-recovered-title">{recovered.unfinished ? 'Pisanje je prekinuto, ali ništa nije izgubljeno.' : 'Napisana poglavlja čekaju tvoju odluku.'}</h2>
      <p>
        {kept ? `Sačuvano: ${kept}. ` : ''}
        {recovered.interrupted ? `Prekinuto usred pisanja: ${chaptersLabel(recovered.interrupted)}; označeno je na radnoj ploči. ` : ''}
        {recovered.unfinished ? 'Dovršeni dijelovi ne pišu se ni ne naplaćuju ponovno. Nanovo se piše samo prekinuti dio, i ono što traži promjena tvojih podataka ili citatnog stila.' : ''}
      </p>
      <div className="pis-cloud-actions">
        {recovered.unfinished && canContinue && <button type="button" className="pis-cloud-primary" onClick={onContinue}>Nastavi pisanje</button>}
        <button type="button" className={recovered.unfinished && canContinue ? undefined : 'pis-cloud-primary'} onClick={onOpen}>Pregledaj napisano</button>
        <button type="button" onClick={onDiscard}>Odbaci</button>
      </div>
    </section>
  )
}

export function SafetyMessage({ children, onClose }: { children: string; onClose?: () => void }) {
  return <div className="pis-safety pis-safety-line" role="status"><p>{children}</p>{onClose && <button type="button" onClick={onClose} aria-label="Zatvori obavijest">×</button>}</div>
}
