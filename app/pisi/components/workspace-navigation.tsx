'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'

import { ThemeToggle } from '../../theme-toggle'
import type { SyncStatus } from '../../../lib/manuscript/sync-status'
import { primaryNavItems, type ProjectNavItem } from './project-navigation'
import type { ProjectMode } from '../../../lib/manuscript/project-mode'

/** Gdje je tekst koji student upravo vidi. `account`: isti tekst je potvrđen na računu. */
export type SaveStatus = 'saving' | 'saved' | 'account' | 'error'

const SAVE_LABELS: Record<SaveStatus, string> = {
  saving: 'Sprema se…',
  saved: 'Spremljeno na ovom uređaju',
  account: 'Spremljeno na računu',
  error: 'Nije spremljeno',
}

const SAVE_SHORT_LABELS: Record<SaveStatus, string> = {
  saving: 'Sprema se…',
  saved: 'Na uređaju',
  account: 'Na računu',
  error: 'Nije spremljeno',
}

const SAVE_DETAILS: Record<SaveStatus, string> = {
  saving: 'Zadnje izmjene još nisu spremljene.',
  saved: 'Zadnji tekst je u ovom pregledniku, a na računu još nije potvrđen.',
  account: 'Zadnji tekst je na tvom računu i možeš ga otvoriti na drugom uređaju.',
  error: 'Zadnje izmjene nisu spremljene. Ne zatvaraj karticu dok se ne spreme ili dok ne preuzmeš rad.',
}

/**
 * Oznaka vrijedi za točno onaj tekst koji je otvoren: potvrda za stariji tekst nije potvrda za noviji, a neuspjeh stoji
 * dok novo spremanje stvarno ne uspije.
 */
export function saveStatusOf<T>(current: T, last: { status: 'saved' | 'error'; value: T } | null, onAccount: boolean): SaveStatus {
  if (onAccount) return 'account'
  if (last?.status === 'error') return 'error'
  return last && last.value === current ? 'saved' : 'saving'
}

const EXPORT_EMPTY_HINT = 'Izvoz je dostupan čim napišeš prve riječi.'

const SYNC_LABELS: Record<SyncStatus, string> = {
  local_only: 'Samo na ovom uređaju',
  syncing: 'Sinkronizacija metapodataka…',
  synced: 'Metapodaci sinkronizirani',
  failed: 'Sinkronizacija nije uspjela',
}

function WorkspaceBrand({ projectTitle }: { projectTitle: string }) {
  return (
    <Link className="pis-brand" href="/" aria-label="Katedra početna">
      <span className="pis-brand-mark" aria-hidden="true">K</span>
      <span>
        <b>Katedra</b>
        <small>{projectTitle || 'Rad bez naslova'}</small>
      </span>
    </Link>
  )
}

function WorkspaceOverflowMenu({ account, signedIn, onOpenTools, onExport, exportDisabled, activeNavItem, projectMode, onNavigate }: Pick<WorkspaceNavigationProps, 'account' | 'signedIn' | 'onOpenTools' | 'onExport' | 'exportDisabled' | 'activeNavItem' | 'projectMode' | 'onNavigate'>) {
  const [open, setOpen] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false)
    }

    document.addEventListener('keydown', closeOnEscape)
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
    }
  }, [open])

  return (
    <div className="pis-mobile-overflow" ref={wrapperRef}>
      <button
        type="button"
        className="pis-overflow-trigger"
        aria-label="Dodatne radnje"
        title="Alati i dodatne radnje"
        aria-expanded={open}
        aria-controls="pis-mobile-overflow-menu"
        onClick={() => setOpen((current) => !current)}
      >
        <span aria-hidden="true">•••</span>
      </button>
      {open && (
        <div className="pis-overflow-menu" id="pis-mobile-overflow-menu" role="menu" aria-label="Dodatne radnje">
          <div className="pis-overflow-account">{account}</div>
          {onNavigate && projectMode !== 'autonomous' && (
            <div className="pis-overflow-primary" role="group" aria-label="Projekt">
              {primaryNavItems(projectMode).map(([item, label]) => (
                <button key={item} type="button" role="menuitem" aria-current={activeNavItem === item ? 'page' : undefined} onClick={() => { setOpen(false); onNavigate(item) }}>{label}</button>
              ))}
            </div>
          )}
          {onOpenTools && <button type="button" role="menuitem" onClick={() => { setOpen(false); onOpenTools() }}>Alati <small>Pravila, povijest, backup, pomoć</small></button>}
          <button type="button" role="menuitem" disabled={exportDisabled} title={exportDisabled ? EXPORT_EMPTY_HINT : undefined} onClick={() => { setOpen(false); onExport() }}>Izvezi DOCX <span aria-hidden="true">↓</span></button>
          {signedIn && <a role="menuitem" className="pis-overflow-link" href="/racun?odjava=1#odjava">Odjava</a>}
        </div>
      )}
    </div>
  )
}

function WorkspaceActions({ saveStatus, syncStatus, totalWords, account, signedIn, onOpenTools, onExport, activeNavItem, projectMode, onNavigate }: Pick<WorkspaceNavigationProps, 'saveStatus' | 'syncStatus' | 'totalWords' | 'account' | 'signedIn' | 'onOpenTools' | 'onExport' | 'activeNavItem' | 'projectMode' | 'onNavigate'>) {
  const exportDisabled = totalWords === 0
  return (
    <div className="pis-topbar-actions">
      <div className="pis-save-state" data-state={saveStatus} role="status" aria-live="polite" title={SAVE_DETAILS[saveStatus]}>
        <i aria-hidden="true" />
        <span className="pis-save-label">{SAVE_LABELS[saveStatus]}</span>
        <span className="pis-save-short" aria-hidden="true">{SAVE_SHORT_LABELS[saveStatus]}</span>
      </div>
      {syncStatus !== 'local_only' && (
        <div className="pis-sync-state" data-state={syncStatus} title="Ova oznaka govori samo o metapodacima projekta, ne o tekstu rukopisa.">
          <i aria-hidden="true" />
          <span className="pis-sync-label">{SYNC_LABELS[syncStatus]}</span>
        </div>
      )}
      <span className="pis-word-total">{totalWords.toLocaleString('hr-HR')} riječi</span>
      <div className="pis-desktop-account">{account}</div>
      <ThemeToggle />
      <button type="button" className="pis-export-button" disabled={exportDisabled} title={exportDisabled ? EXPORT_EMPTY_HINT : 'Izvezi rukopis kao DOCX'} onClick={onExport}>Izvezi DOCX <span aria-hidden="true">↓</span></button>
      <WorkspaceOverflowMenu account={account} signedIn={signedIn} onOpenTools={onOpenTools} onExport={onExport} exportDisabled={exportDisabled} activeNavItem={activeNavItem} projectMode={projectMode} onNavigate={onNavigate} />
    </div>
  )
}

export type WorkspaceNavigationProps = {
  projectTitle: string
  saveStatus: SaveStatus
  syncStatus: SyncStatus
  totalWords: number
  account?: ReactNode
  onOpenTools?: () => void
  onExport: () => void
  activeNavItem?: ProjectNavItem
  projectMode?: ProjectMode | null
  onNavigate?: (item: ProjectNavItem) => void
  exportDisabled?: boolean
  signedIn?: boolean
}

export function WorkspaceNavigation({ projectTitle, saveStatus, syncStatus, totalWords, account, signedIn, onOpenTools, onExport, activeNavItem, projectMode, onNavigate }: WorkspaceNavigationProps) {
  return (
    <header className="pis-topbar">
      <WorkspaceBrand projectTitle={projectTitle} />
      <WorkspaceActions saveStatus={saveStatus} syncStatus={syncStatus} totalWords={totalWords} account={account} signedIn={signedIn} onOpenTools={onOpenTools} onExport={onExport} activeNavItem={activeNavItem} projectMode={projectMode} onNavigate={onNavigate} />
    </header>
  )
}
