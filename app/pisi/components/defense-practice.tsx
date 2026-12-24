'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { DefenseQuestion } from '../../../lib/defense/defense-pack'
import { streamAiTask } from '../../../lib/manuscript/ai-task-client'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { ANSWER_CHARS, oralDefenseRequest } from '../../../lib/speech/oral-defense'
import { canSpeak, speak, stopSpeaking } from '../../../lib/speech/speech'
import { DictationButton } from './dictation-button'
import '../speech.css'

const subscribe = () => () => {}

/** Glasovna obrana: pitanje naglas, odgovor govorom ili tipkanjem, kratka povratna informacija prema radu. */
export function DefensePractice({ manuscript, questions }: { manuscript: ManuscriptV1; questions: readonly DefenseQuestion[] }) {
  const readable = useSyncExternalStore(subscribe, canSpeak, () => false)
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const question = questions[index % Math.max(1, questions.length)]

  useEffect(() => () => { controller.current?.abort(); stopSpeaking() }, [])

  if (!question) return null

  const next = () => {
    controller.current?.abort()
    stopSpeaking()
    const to = (index + 1) % questions.length
    setIndex(to)
    setAnswer(''); setFeedback(''); setError(''); setBusy(false)
    speak(questions[to].question)
  }

  const evaluate = async () => {
    const own = new AbortController()
    controller.current?.abort()
    controller.current = own
    setBusy(true); setError(''); setFeedback('')
    try {
      const request = oralDefenseRequest(manuscript, question.question, answer, question.answerIn)
      await streamAiTask({ manuscript, task: request.task, ledger: 'defense', context: { materials: request.materials }, signal: own.signal, onText: (text) => { if (controller.current === own) setFeedback(text) } })
    } catch (failure) {
      if (!own.signal.aborted) setError(failure instanceof Error ? failure.message : 'Povratna informacija nije uspjela.')
    } finally {
      if (controller.current === own) setBusy(false)
    }
  }

  return (
    <div className="pis-speech">
      <button type="button" aria-expanded={open} onClick={() => { if (open) stopSpeaking(); else speak(question.question); setOpen(!open) }}>Vježbaj obranu naglas</button>
      {open && (
        <section className="pis-speech-panel" aria-label="Vježba obrane">
          <p><small>Pitanje {index + 1} od {questions.length}</small></p>
          <p className="pis-speech-question" aria-live="polite">{question.question}</p>
          <div className="pis-speech-row">
            {readable && <button type="button" onClick={() => speak(question.question)}>Pročitaj pitanje</button>}
            <button type="button" onClick={next}>Sljedeće pitanje</button>
          </div>
          <DictationButton key={index} onText={(text) => setAnswer((current) => (current ? `${current} ${text}` : text))} />
          <label>Tvoj odgovor<textarea value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Govori ili tipkaj." /></label>
          {answer.length > ANSWER_CHARS && <p className="pis-boundary-note">Procjenjuje se prvih {ANSWER_CHARS.toLocaleString('hr-HR')} znakova.</p>}
          <button type="button" disabled={busy || !answer.trim()} onClick={() => void evaluate()}>{busy ? 'Čitam odgovor…' : 'Usporedi s radom'}</button>
          {feedback && <div className="pis-speech-feedback" aria-live="polite" aria-busy={busy}><p>{feedback}</p></div>}
          {error && <p role="alert">{error}</p>}
          <p className="pis-boundary-note">Ovo je vježba, ne predviđanje ocjene.</p>
        </section>
      )}
    </div>
  )
}
