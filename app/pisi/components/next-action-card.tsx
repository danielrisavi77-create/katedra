'use client'

import type { NextStep } from '../../../lib/manuscript/next-step'

export function NextActionCard({ action, onNavigate }: { action: NextStep; onNavigate: (destination: NextStep['destination'], sectionId?: string) => void }) {
  return (
    <section className="pis-next-action-card" aria-labelledby="next-action-title">
      <p className="pis-kicker">Tvoj sljedeći korak</p>
      <h2 id="next-action-title">{action.title}</h2>
      <p>{action.detail}</p>
      <button type="button" className="pis-primary-button" data-primary-action="true" onClick={() => onNavigate(action.destination, action.sectionId)}>{action.cta}</button>
    </section>
  )
}
