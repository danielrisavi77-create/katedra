'use client'

import type { ProjectMode } from '../../../lib/manuscript/project-mode'

export type ProjectNavItem =
  | 'home'
  | 'plan'
  | 'sources'
  | 'studio'
  | 'writing'
  | 'mentor'
  | 'review'
  | 'lekta'
  | 'defense'
  | 'history'

const PRIMARY_ITEMS: Array<[ProjectNavItem, string]> = [
  ['home', 'Početna'],
  ['writing', 'Pisanje'],
  ['sources', 'Literatura'],
  ['mentor', 'Mentor'],
  ['studio', 'Radionica'],
  ['lekta', 'Predaja'],
]

/**
 * The one primary navigation. Secondary tools (Pravila, Pomoć, Povijest, Obrana,
 * backup) live in the single "Alati" drawer and never repeat these items.
 */
export function primaryNavItems(projectMode?: ProjectMode | null): Array<[ProjectNavItem, string]> {
  return projectMode === 'manual' ? PRIMARY_ITEMS.filter(([item]) => item !== 'studio') : PRIMARY_ITEMS
}

export function ProjectNavigation({ activeItem, projectMode, onNavigate }: {
  activeItem: ProjectNavItem
  workType?: 's' | 'z' | 'd' | 'p' | 'r'
  projectMode?: ProjectMode | null
  onNavigate: (item: ProjectNavItem) => void
}) {
  return (
    <nav className="pis-project-nav" aria-label="Projekt">
      <div className="pis-project-nav-list">
        {primaryNavItems(projectMode).map(([item, label]) => (
          <button key={item} type="button" aria-current={activeItem === item ? 'page' : undefined} onClick={() => onNavigate(item)}>
            {label}
          </button>
        ))}
      </div>
    </nav>
  )
}
