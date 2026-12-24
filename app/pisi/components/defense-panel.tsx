'use client'

import { useMemo, useState } from 'react'

import { buildDefensePack, defensePackMarkdown } from '../../../lib/defense/defense-pack'
import type { MentorTaskV1 } from '../../../lib/manuscript/mentor-feedback'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { DefensePractice } from './defense-practice'
import { DefenseScriptPanel } from './defense-script-panel'
import { PaperReviewPanel } from './paper-review-panel'

/** Priprema obrane iz teksta rada (Val 10): kostur prezentacije, ključne brojke i vjerojatna pitanja. */
export function DefensePanel({ manuscript, openMentorTasks, mentorTasks = [] }: { manuscript: ManuscriptV1; openMentorTasks: number; mentorTasks?: readonly MentorTaskV1[] }) {
  const pack = useMemo(() => buildDefensePack(manuscript), [manuscript])
  const [status, setStatus] = useState('')

  const download = () => {
    const blob = new Blob([defensePackMarkdown(pack)], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'obrana-kostur.md'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(defensePackMarkdown(pack))
      setStatus('Kostur je kopiran.')
    } catch {
      setStatus('Kopiranje nije uspjelo. Preuzmi kostur kao datoteku.')
    }
  }

  return (
    <section>
      <h3>Priprema obrane</h3>
      <p className="pis-boundary-note">Sve ispod je izvučeno iz teksta rada, uz poglavlje iz kojeg dolazi. Katedra ne dopisuje tvrdnje i ne procjenjuje ishod obrane.</p>
      <dl className="pis-project-facts">
        <div><dt>Rok projekta</dt><dd>{manuscript.meta.deadline ? new Date(`${manuscript.meta.deadline}T12:00:00`).toLocaleDateString('hr-HR') : 'Nije postavljen'}</dd></div>
        <div><dt>Mentorovi zadaci</dt><dd>{openMentorTasks} otvoreno</dd></div>
        <div><dt>Sekcije rukopisa</dt><dd>{manuscript.sections.length}</dd></div>
      </dl>
      <div className="pis-inline-actions">
        <button type="button" onClick={download}>Preuzmi kostur (.md)</button>
        <button type="button" onClick={() => void copy()}>Kopiraj kostur</button>
      </div>
      {status && <p role="status">{status}</p>}

      <DefensePractice manuscript={manuscript} questions={pack.questions} />

      <DefenseScriptPanel key={manuscript.projectId} manuscript={manuscript} questions={pack.questions} />

      <h4>Kostur prezentacije</h4>
      <ol className="pis-defense-slides">
        {pack.slides.map((slide) => (
          <li key={slide.title}>
            <b>{slide.title}</b>
            {slide.points.length > 0 && <ul>{slide.points.map((point) => <li key={point.text}>{point.text} <small>({point.sectionTitle})</small></li>)}</ul>}
            {slide.missing && <p className="pis-boundary-note">{slide.missing}</p>}
          </li>
        ))}
      </ol>

      <h4>Ključne brojke</h4>
      {pack.numbers.length
        ? <ul className="pis-tool-list">{pack.numbers.map((number) => <li key={number.sentence}><div><span>{number.sentence}</span><small>{number.sectionTitle} · {number.cited ? 's izvorom' : 'bez izvora u rečenici'}</small></div></li>)}</ul>
        : <p className="pis-boundary-note">Rad nema istaknutih brojki.</p>}

      <h4>Vjerojatna pitanja povjerenstva</h4>
      <ul className="pis-tool-list">
        {pack.questions.map((question) => <li key={question.question}><div><span>{question.question}</span><small>{question.answerIn ? `Odgovor u radu: ${question.answerIn}` : 'Rad nema izravan odgovor. Pripremi ga.'}</small></div></li>)}
      </ul>

      <h4>Slabe točke</h4>
      <PaperReviewPanel manuscript={manuscript} mentorTasks={mentorTasks} weakPoints />
    </section>
  )
}
