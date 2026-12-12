'use client'

import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'

type Kind = 'empirijski' | 'teorijski'

const LABEL: Record<Kind, string> = { empirijski: 'Empirijski', teorijski: 'Teorijski' }
const EXPLAIN: Record<Kind, string> = {
  empirijski: 'rad ima vlastito istraživanje (anketa, intervjui, analiza sadržaja ili podataka), pa plan ima poglavlje Metodologija',
  teorijski: 'rad čita literaturu, propise i dokumente bez vlastitog prikupljanja podataka, pa plan ima odjeljak Pristup i građa u Uvodu',
}

/**
 * Vrsta istraživanja uz plan: procjena servera s razlogom i izbor koji student potvrđuje ili mijenja prije pisanja.
 * Promjena vrste odmah odbacuje plan izgrađen za drugu vrstu (struktura se razlikuje) i gradi novi.
 */
export function ResearchKindControl({ research, canChange, onChange, className }: {
  research: NonNullable<AutopilotPlan['research']>
  canChange: boolean
  onChange?: (kind: Kind) => boolean
  className?: string
}) {
  return (
    <fieldset className={className} data-research-kind={research.kind} disabled={!canChange || !onChange}>
      <legend><strong>Vrsta istraživanja.</strong> {LABEL[research.kind]}</legend>
      {research.basis && <p className="lws-meta">Procjena: {research.basis}.</p>}
      {(['empirijski', 'teorijski'] as const).map((kind) => (
        <label key={kind} style={{ display: 'block' }}>
          <input type="radio" name="research-kind" value={kind} checked={research.kind === kind} onChange={() => { onChange?.(kind) }} />
          {' '}{LABEL[kind]}: {EXPLAIN[kind]}.
        </label>
      ))}
      {canChange && onChange && <p className="lws-meta">Ako promijeniš vrstu, plan se izrađuje ponovno jer se struktura razlikuje. Odobravanjem plana potvrđuješ i vrstu istraživanja.</p>}
    </fieldset>
  )
}
