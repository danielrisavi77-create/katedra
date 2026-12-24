'use client'

import { useState } from 'react'

import { createEvidenceStore, type EvidenceStore } from '../../../lib/evidence/store'
import type { MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { reviewPaper, reviewPaperInSteps, type PaperReview, type ReviewIssue, type ReviewLensStatus } from '../../../lib/quality/review'
import type { PlaceJump } from '../../../lib/quality/review/blocks'
import { reviewInputOf, textReviewInputOf } from '../../../lib/quality/review/manuscript'
import './paper-review-panel.css'

const STATUS: Record<ReviewLensStatus, string> = { rizik: 'ima važnih pitanja', pogledaj: 'pogledaj', bez_nalaza: 'bez nalaza', nije_provjereno: 'nije provjereno' }

function Question({ issue, onOpenPlace }: { issue: ReviewIssue; onOpenPlace?: (place: PlaceJump) => void }) {
  return (
    <li>
      <div>
        <b>{issue.question}</b>
        {issue.advice && <span>{issue.advice}</span>}
        {issue.places.map((place, index) => {
          const { jump } = place
          const where = `${place.section}${place.paragraph ? `, odlomak ${place.paragraph}` : ''}`
          return (
            <div key={`${index}:${place.text}`}>
              <small>{where}: „{place.text}”</small>
              {jump && onOpenPlace && <button type="button" aria-label={`Otvori mjesto: ${where}`} onClick={() => onOpenPlace(jump)}>Otvori mjesto</button>}
            </div>
          )
        })}
      </div>
    </li>
  )
}

/**
 * Pregled cijelog rada pitanjima koja bi postavio recenzent (lib/quality/review). Pokreće se na zahtjev, u pregledniku, bez modela.
 * Uz pitanja recenzenta provjerava i studentov tekst: doslovne navode, fusnote, tablice i statistiku.
 * `weakPoints`: u pripremi obrane prikazuju se samo pitanja, kao slabe točke koje student iznosi sam.
 */
export function PaperReviewPanel({ manuscript, mentorTasks = [], weakPoints = false, onOpenPlace, store }: {
  manuscript: Pick<ManuscriptV1, 'projectId' | 'sections' | 'sources' | 'workType' | 'meta'>
  mentorTasks?: readonly MentorTaskV1[]
  weakPoints?: boolean
  onOpenPlace?: (place: PlaceJump) => void
  /** Zamjenjivo radi testova; zadano IndexedDB uz memorijski fallback. */
  store?: EvidenceStore
}) {
  const [result, setResult] = useState<{ review: PaperReview; of: typeof manuscript } | null>(null)
  const [busy, setBusy] = useState(false)
  const review = result?.review
  const run = async () => {
    if (weakPoints) { setResult({ review: reviewPaper(reviewInputOf(manuscript, mentorTasks)), of: manuscript }); return }
    setBusy(true)
    try {
      const records = await (store ?? createEvidenceStore()).list(manuscript.projectId).catch(() => null)
      // Poruka o pregledu mora se iscrtati prije računanja nad velikim radom.
      await new Promise((resolve) => { setTimeout(resolve, 0) })
      setResult({ review: await reviewPaperInSteps(textReviewInputOf(manuscript, mentorTasks, records)), of: manuscript })
    } finally { setBusy(false) }
  }
  const stale = Boolean(result && result.of.sections !== manuscript.sections)
  const high = review?.questions.filter((issue) => issue.priority === 'visok') ?? []
  const other = review?.questions.filter((issue) => issue.priority !== 'visok') ?? []
  return (
    <div className="pis-review" data-paper-review>
      <p>{weakPoints ? 'Mjesta koja bi povjerenstvo moglo otvoriti. Priznata granica je jača od slabosti koju nađu sami: za svako pripremi dvije rečenice odgovora.' : 'Katedra čita cijeli rad i izdvaja pitanja koja bi mentor ili povjerenstvo mogli postaviti. Provjerava i navode, fusnote, tablice i statistiku. Sve se radi na ovom uređaju, bez AI modela. To nije ocjena rada ni zamjena za mentora.'}</p>
      <button type="button" className="pis-primary-button" disabled={busy} onClick={() => void run()}>{busy ? 'Pregledavam…' : review ? 'Pregledaj ponovno' : weakPoints ? 'Pronađi slabe točke' : 'Pregledaj rad'}</button>
      {stale && <p role="status">Rad se od pregleda promijenio.</p>}
      {review && (
        <>
          <p role="status">{review.questions.length ? 'Pregled je gotov. Važnija pitanja su prva.' : 'Provjere koje su izvedene nisu otvorile nijedno pitanje.'}</p>
          {high.length > 0 && <><h4>Najprije riješi</h4><ul className="pis-tool-list">{high.map((issue, index) => <Question key={`${index}:${issue.code}`} issue={issue} onOpenPlace={onOpenPlace} />)}</ul></>}
          {other.length > 0 && <><h4>Pogledaj</h4><ul className="pis-tool-list">{other.map((issue, index) => <Question key={`${index}:${issue.code}`} issue={issue} onOpenPlace={onOpenPlace} />)}</ul></>}
          {!weakPoints && <><h4>Što je pregledano</h4><ul className="pis-tool-list">{review.lenses.map((lens) => <li key={lens.id} data-lens={lens.id} data-status={lens.status}><div><b>{lens.label}</b><small>{STATUS[lens.status]}{lens.note ? `. ${lens.note}` : ''}</small></div></li>)}</ul></>}
          <p className="pis-boundary-note">Pregled traži znakove u tekstu i može pogriješiti; odluka je tvoja i mentorova. Izgled dokumenta, citatnu mehaniku i popis literature provjerava samo Lekta.</p>
        </>
      )}
    </div>
  )
}
