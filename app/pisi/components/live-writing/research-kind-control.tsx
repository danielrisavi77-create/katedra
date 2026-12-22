'use client'

import type { AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'

type Kind = 'empirijski' | 'teorijski'

const LABEL: Record<Kind, string> = { empirijski: 'Empirijski', teorijski: 'Teorijski ili pregledni' }
const EXPLAIN: Record<Kind, string> = {
  empirijski: 'rad ima vlastito istraživanje (anketa, intervjui, mjerenje, proračun ili analiza podataka), pa plan opisuje i metodu',
  teorijski: 'rad čita literaturu, propise i dokumente bez vlastitog prikupljanja podataka, pa plan ima odjeljak o pristupu i građi',
}

/** Upozorenje prije odobrenja: bez podataka empirijski rad ostaje nacrt. Isti uvjet kao na serveru (izvor vrste dataset). */
export function missingDataNote(research: NonNullable<AutopilotPlan['research']>, sources: ManuscriptV1['sources'] | undefined): string | null {
  if (!sources || sources.some((source) => source.type?.trim().toLowerCase() === 'dataset')) return null
  if (research.kind === 'teorijski') return null
  return 'Ovaj rad traži podatke koje imaš samo ti, a u radu ih još nema. Katedra ih nikad ne izmišlja: bez njih ćeš dobiti nacrt istraživanja, a na mjestu rezultata stajat će oznake [PODATAK: …] koje popunjavaš nakon prikupljanja (u tehničkom radu računski primjer s označenim ulaznim podacima). Ako podatke ne planiraš prikupiti, odaberi teorijski ili pregledni rad, ali prije toga provjeri s mentorom dopušta li ga fakultet.'
}

/**
 * Vrsta istraživanja uz plan: procjena servera s razlogom i izbor koji student potvrđuje ili mijenja prije pisanja.
 * Promjena vrste odmah odbacuje plan izgrađen za drugu vrstu (struktura se razlikuje) i gradi novi.
 */
export function ResearchKindControl({ research, sources, canChange, onChange, className }: {
  research: NonNullable<AutopilotPlan['research']>
  /** Izvori rada: bez skupa podataka empirijski rad dobiva upozorenje prije odobrenja plana. */
  sources?: ManuscriptV1['sources']
  canChange: boolean
  onChange?: (kind: Kind) => boolean
  className?: string
}) {
  const missing = canChange ? missingDataNote(research, sources) : null
  return (
    <fieldset className={className} data-research-kind={research.kind} disabled={!canChange || !onChange}>
      <legend><strong>Vrsta istraživanja.</strong> {LABEL[research.kind]}</legend>
      {research.basis && <p className="lws-meta">Procjena: {research.basis}.</p>}
      {missing && <p className="lws-note" role="note" data-testid="nedostaju-podaci">{missing}</p>}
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
