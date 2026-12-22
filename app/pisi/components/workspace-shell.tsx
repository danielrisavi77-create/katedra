'use client'

import { useState, type ReactNode } from 'react'

import { countDocumentWords } from '../../../lib/manuscript/model'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import type { SyncStatus } from '../../../lib/manuscript/sync-status'
import type { ProjectMode } from '../../../lib/manuscript/project-mode'
import { MobileWorkspaceNav } from './mobile-workspace-nav'
import { ProjectNavigation, type ProjectNavItem } from './project-navigation'
import { WorkspaceNavigation, type SaveStatus } from './workspace-navigation'

export type MobileView = 'overview' | 'editor' | 'assistant'
export type WorkspaceView = 'home' | 'preparation' | 'dashboard' | 'intervention' | 'review' | 'writing'
export type { SaveStatus } from './workspace-navigation'

export function normalizeMobileView(value: unknown): MobileView {
  if (value === 'outline' || value === 'overview') return 'overview'
  if (value === 'assistant') return 'assistant'
  return 'editor'
}

export function normalizeWorkspaceResumeState({
  projectHome,
  mobileView,
}: {
  projectHome: boolean
  mobileView: unknown
}): { projectHome: boolean; mobileView: MobileView } {
  return {
    projectHome,
    mobileView: projectHome ? 'overview' : normalizeMobileView(mobileView),
  }
}

export function WorkspaceShell({
  manuscript,
  signedIn = false,
  saveStatus,
  syncStatus = 'local_only',
  activeMobileView,
  onMobileViewChange,
  onExport,
  onOpenTools,
  account,
  outline,
  editor,
  assistant,
  projectHome,
  view = 'writing',
  projectLocked = false,
  agenticContent,
  activeNavItem,
  onNavigate,
  workType,
  projectMode,
  focusMode,
}: {
  manuscript: ManuscriptV1
  signedIn?: boolean
  saveStatus: SaveStatus
  syncStatus?: SyncStatus
  activeMobileView: MobileView
  onMobileViewChange: (view: MobileView) => void
  onExport: () => void
  onOpenTools?: () => void
  account?: ReactNode
  outline: ReactNode
  editor: ReactNode
  assistant: ReactNode
  projectHome?: ReactNode
  view?: WorkspaceView
  onViewChange?: (view: WorkspaceView) => void
  projectLocked?: boolean
  activeAgentLabel?: string
  agenticContent?: ReactNode
  onOpenAgents?: () => void
  onCloseAgents?: () => void
  onOpenWriting?: () => void
  activeNavItem?: ProjectNavItem
  onNavigate?: (item: ProjectNavItem) => void
  workType?: 's' | 'z' | 'd' | 'p' | 'r'
  projectMode?: ProjectMode | null
  focusMode?: boolean
}) {
  const totalWords = manuscript.sections.reduce((sum, section) => sum + countDocumentWords(section.content), 0)
  const effectiveMobileView = normalizeWorkspaceResumeState({ projectHome: view === 'home', mobileView: activeMobileView }).mobileView
  // Mobitel: stupac sa sadržajem nije vidljiv, pa ga otvara gumb iznad teksta. Vezano uz aktivno poglavlje: promjena ga zatvara.
  const [outlineOpenFor, setOutlineOpenFor] = useState<string | null>(null)
  const outlineOpen = outlineOpenFor === manuscript.activeSectionId
  const activeIndex = manuscript.sections.findIndex((section) => section.id === manuscript.activeSectionId)

  return (
    <div className={`pis-workspace${focusMode ? ' is-focus' : ''}`} data-testid="pis-workspace-root" data-workspace-view={view} data-project-locked={projectLocked ? 'true' : 'false'}>
      <WorkspaceNavigation
        projectTitle={manuscript.title}
        saveStatus={saveStatus}
        syncStatus={syncStatus}
        totalWords={totalWords}
        account={account}
        signedIn={signedIn}
        onOpenTools={onOpenTools}
        onExport={onExport}
        activeNavItem={activeNavItem}
        projectMode={projectMode}
        onNavigate={onNavigate}
      />

      <div className="pis-workspace-frame">
        {projectMode !== 'autonomous' && activeNavItem && onNavigate && workType && <ProjectNavigation activeItem={activeNavItem} onNavigate={onNavigate} workType={workType} projectMode={projectMode} />}
        <div className="pis-workspace-content">
      {view === 'home' && projectHome
        ? <main id="main-content" className="pis-project-home-main" aria-label="Projektna početna">{projectHome}</main>
        : view !== 'writing' && agenticContent
        ? <main id="main-content" className="pis-agentic-main" aria-label="Agentički workspace">{agenticContent}</main>
        : <div className="pis-writing-frame" data-testid="pis-writing-frame">
          <div className="pis-columns" data-mobile-view={effectiveMobileView} data-outline-open={outlineOpen ? 'true' : 'false'}>
            <nav className="pis-outline-column" aria-label="Struktura rada" onClick={(event) => { if ((event.target as Element).closest('.pis-section-open')) setOutlineOpenFor(null) }}>
              {outlineOpen && <button type="button" className="pis-outline-close" onClick={() => setOutlineOpenFor(null)}>Zatvori sadržaj ×</button>}
              {outline}
            </nav>
            <main id="main-content" className="pis-editor-column">
              <button type="button" className="pis-outline-toggle" aria-expanded={outlineOpen} onClick={() => setOutlineOpenFor(manuscript.activeSectionId)}>
                <span>Sadržaj rada</span><span>Poglavlje {activeIndex + 1} od {manuscript.sections.length} ▾</span>
              </button>
              {editor}
            </main>
            <aside className="pis-assistant-column" aria-label="Katedra urednik">{assistant}</aside>
          </div>
        </div>}
        </div>
      </div>

      {projectMode !== 'autonomous' && <MobileWorkspaceNav activeMobileView={effectiveMobileView} onMobileViewChange={(next) => { setOutlineOpenFor(null); onMobileViewChange(next) }} />}
    </div>
  )
}
