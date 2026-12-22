'use client'

import { useEffect, useId, useState } from 'react'

import { explainLength, formatCount, normalizeRequestedLength, type RequestedLength, type RequestedLengthUnit } from '../../../lib/academic/requested-length'
import type { DoctrineProfileHint } from '../../../lib/academic/profile-hint'
import { loadProfileHint } from '../../../lib/academic/profile-hint-client'
import './requested-length-field.css'

const toText = (value: number | undefined) => (value === undefined ? '' : String(value))
const toNumber = (text: string) => (text.trim() === '' ? undefined : Number(text.trim()))

/** Neobavezan opseg koji traži mentor ili fakultet. Sprema samo valjan unos; prazna polja brišu zahtjev. */
export function RequestedLengthField({ value, profileId, onChange }: { value?: RequestedLength; profileId?: string; onChange: (value: RequestedLength | undefined) => void }) {
  const saved = normalizeRequestedLength(value)
  const [min, setMin] = useState(toText(saved?.min))
  const [max, setMax] = useState(toText(saved?.max))
  const [unit, setUnit] = useState<RequestedLengthUnit>(saved?.unit ?? 'stranice')
  const [loaded, setLoaded] = useState<{ id: string; hint: DoctrineProfileHint | null } | null>(null)
  const titleId = useId()
  const profile = loaded && loaded.id === profileId ? loaded.hint : null
  const loading = Boolean(profileId) && loaded?.id !== profileId

  useEffect(() => {
    if (!profileId) return
    let live = true
    loadProfileHint(profileId).then((hint) => { if (live) setLoaded({ id: profileId, hint }) }).catch(() => { if (live) setLoaded({ id: profileId, hint: null }) })
    return () => { live = false }
  }, [profileId])

  const empty = !min.trim() && !max.trim()
  const draft = normalizeRequestedLength({ min: toNumber(min), max: toNumber(max), unit })
  const commit = (nextMin: string, nextMax: string, nextUnit: RequestedLengthUnit) => {
    if (!nextMin.trim() && !nextMax.trim()) { onChange(undefined); return }
    // Nedovršen ili nevaljan unos ne ostavlja stariji broj na snazi.
    onChange(normalizeRequestedLength({ min: toNumber(nextMin), max: toNumber(nextMax), unit: nextUnit }))
  }
  const explanation = explainLength(draft, profile)

  return (
    <div className="pis-length" role="group" aria-labelledby={titleId}>
      <p className="pis-length-title" id={titleId}>Opseg koji traži mentor ili fakultet (neobavezno)</p>
      <div className="pis-length-row">
        <label>Od<input type="number" inputMode="numeric" min={1} value={min} onChange={(event) => { setMin(event.target.value); commit(event.target.value, max, unit) }} /></label>
        <label>Do<input type="number" inputMode="numeric" min={1} value={max} onChange={(event) => { setMax(event.target.value); commit(min, event.target.value, unit) }} /></label>
        <label>Jedinica<select value={unit} onChange={(event) => { const next = event.target.value as RequestedLengthUnit; setUnit(next); commit(min, max, next) }}>
          <option value="stranice">stranice</option>
          <option value="rijeci">riječi</option>
        </select></label>
      </div>
      {!loading && <p className="pis-length-note">{profileId ? explanation.source : 'Fakultet ili studij nije odabran s popisa, pa opseg iz profila nije poznat. Ako polje ostane prazno, Katedra cilja uobičajen opseg za vrstu rada i struku.'}</p>}
      {!empty && !draft && <p className="pis-length-warning" role="alert">Unos nije valjan i ne primjenjuje se: upiši cijele pozitivne brojeve, s &quot;od&quot; koji nije veći od &quot;do&quot;.</p>}
      {explanation.conflict && <p className="pis-length-warning" role="status">{explanation.conflict}</p>}
      {explanation.applied && <p className="pis-length-note">Katedra će ciljati {formatCount(explanation.applied.min)} do {formatCount(explanation.applied.max)} riječi (1 stranica = 300 riječi). Vrijedi za plan koji nastane nakon unosa.</p>}
    </div>
  )
}
