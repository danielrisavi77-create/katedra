'use client'

import { useState } from 'react'

import type { MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { reviewPaper, type PaperReview, type ReviewIssue, type ReviewLensStatus } from '../../../lib/quality/review'
import { reviewInputOf } from '../../../lib/quality/review/manuscript'
import './paper-review-panel.css'

const STATUS: Record<ReviewLensStatus, string> = { rizik: 'ima važnih pitanja', pogledaj: 'pogledaj', bez_nalaza: 'bez nalaza', nije_provjereno: 'nije provjereno' }

function Question({ issue }: { issue: ReviewIssue }) {
  return (
    <li>
      <div>
        <b>{issue.question}</b>
        {issue.advice && <span>{issue.advice}</span>}
        {issue.places.map((place, index) => <small key={`${index}:${place.text}`}>{place.section}: „{place.text}”</small>)}
      </div>
    </li>
  )
}

/**
 * Pregled cijelog rada pitanjima koja bi postavio recenzent (lib/quality/review). Pokreće se na zahtjev, u pregledniku, bez modela.
 * `weakPoints`: u pripremi obrane prikazuju se samo pitanja, kao slabe točke koje student iznosi sam.
 */
export function PaperReviewPanel({ manuscript, mentorTasks = [], weakPoints = false }: { manuscript: Pick<ManuscriptV1, 'sections' | 'workType' | 'meta'>; mentorTasks?: readonly MentorTaskV1[]; weakPoints?: boolean }) {
  const [result, setResult] = useState<{ review: PaperReview; of: typeof manuscript } | null>(null)
  const review = result?.review
  const stale = Boolean(result && result.of.sections !== manuscript.sections)
  const high = review?.questions.filter((issue) => issue.priority === 'visok') ?? []
  const other = review?.questions.filter((issue) => issue.priority !== 'visok') ?? []
  return (
    <div className="pis-review" data-paper-review>
      <p>{weakPoints ? 'Mjesta koja bi povjerenstvo moglo otvoriti. Priznata granica je jača od slabosti koju nađu sami: za svako pripremi dvije rečenice odgovora.' : 'Katedra čita cijeli rad i izdvaja pitanja koja bi mentor ili povjerenstvo mogli postaviti. To nije ocjena rada ni zamjena za mentora.'}</p>
      <button type="button" className="pis-primary-button" onClick={() => setResult({ review: reviewPaper(reviewInputOf(manuscript, mentorTasks)), of: manuscript })}>{review ? 'Pregledaj ponovno' : weakPoints ? 'Pronađi slabe točke' : 'Pregledaj rad'}</button>
      {stale && <p role="status">Rad se od pregleda promijenio.</p>}
      {review && (
        <>
          <p role="status">{review.questions.length ? `Pitanja: ${review.questions.length}, od toga važnih ${review.high}.` : 'Provjere koje su izvedene nisu otvorile nijedno pitanje.'}</p>
          {high.length > 0 && <><h4>Najprije riješi</h4><ul className="pis-tool-list">{high.map((issue, index) => <Question key={`${index}:${issue.code}`} issue={issue} />)}</ul></>}
          {other.length > 0 && <><h4>Pogledaj</h4><ul className="pis-tool-list">{other.map((issue, index) => <Question key={`${index}:${issue.code}`} issue={issue} />)}</ul></>}
          {!weakPoints && <><h4>Što je pregledano</h4><ul className="pis-tool-list">{review.lenses.map((lens) => <li key={lens.id} data-lens={lens.id} data-status={lens.status}><div><b>{lens.label}</b><small>{STATUS[lens.status]}{lens.note ? `. ${lens.note}` : ''}</small></div></li>)}</ul></>}
          <p className="pis-boundary-note">Pregled traži znakove u tekstu i može pogriješiti; odluka je tvoja i mentorova. Izgled dokumenta, citatnu mehaniku i popis literature provjerava samo Lekta.</p>
        </>
      )}
    </div>
  )
}
