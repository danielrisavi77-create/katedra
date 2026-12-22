'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { ManuscriptSectionV1 } from '../../../lib/manuscript/types'
import { readingSentences } from '../../../lib/speech/reading'
import { canSpeak, lacksCroatianVoice, speak, stopSpeaking } from '../../../lib/speech/speech'
import '../speech.css'

const RATES = [0.75, 1, 1.25, 1.5]
const subscribe = () => () => {}

/**
 * Slušaj rad: čita poglavlje rečenicu po rečenicu i ističe onu koja se čita. Pauza je prekid izreke i nastavak od
 * početka iste rečenice (speechSynthesis.pause nije pouzdan na mobitelima).
 */
export function ListenPanel({ section }: { section: Pick<ManuscriptSectionV1, 'title' | 'content'> }) {
  const supported = useSyncExternalStore(subscribe, canSpeak, () => true)
  const [open, setOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [index, setIndex] = useState(0)
  const [rate, setRate] = useState(1)
  const [skipCitations, setSkipCitations] = useState(true)
  const [error, setError] = useState('')
  const sentences = useMemo(() => (open ? readingSentences(section.content, { skipCitations }) : []), [open, section.content, skipCitations])
  const at = Math.min(index, Math.max(0, sentences.length - 1))
  const currentRef = useRef<HTMLLIElement | null>(null)
  const activeRef = useRef(false)

  useEffect(() => () => { if (activeRef.current) stopSpeaking() }, [])
  useEffect(() => { currentRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [at, open])

  const halt = () => {
    if (activeRef.current) { activeRef.current = false; stopSpeaking() }
    setPlaying(false)
  }

  const read = (from: number, speed: number = rate, list: string[] = sentences) => {
    if (from >= list.length) { activeRef.current = false; setPlaying(false); setIndex(0); return }
    setIndex(from)
    setError('')
    const started = speak(list[from], {
      rate: speed,
      onEnd: () => read(from + 1, speed, list),
      onError: () => { activeRef.current = false; setPlaying(false); setError('Čitanje nije uspjelo. Pokušaj ponovno.') },
      onInterrupted: () => { activeRef.current = false; setPlaying(false) },
    })
    activeRef.current = started
    setPlaying(started)
  }

  const step = (offset: number) => {
    const to = Math.min(Math.max(0, at + offset), sentences.length - 1)
    if (playing) read(to)
    else setIndex(to)
  }

  return (
    <div className="pis-speech pis-speech-listen">
      <button type="button" aria-expanded={open} onClick={() => { if (open) halt(); setOpen(!open) }}>Slušaj rad</button>
      {open && (
        <section className="pis-speech-panel" aria-label={`Slušanje poglavlja ${section.title}`}>
          {!supported ? <p>Ovaj preglednik ne može čitati naglas.</p> : !sentences.length ? <p>Poglavlje još nema teksta.</p> : <>
            <div className="pis-speech-row">
              <button type="button" onClick={() => (playing ? halt() : read(at))}>{playing ? 'Pauza' : 'Čitaj'}</button>
              <button type="button" onClick={() => { halt(); setIndex(0) }}>Od početka</button>
              <button type="button" aria-label="Prethodna rečenica" disabled={at === 0} onClick={() => step(-1)}>‹</button>
              <button type="button" aria-label="Sljedeća rečenica" disabled={at >= sentences.length - 1} onClick={() => step(1)}>›</button>
              <label>Brzina <select value={rate} onChange={(event) => { const speed = Number(event.target.value); setRate(speed); if (playing) read(at, speed) }}>
                {RATES.map((value) => <option key={value} value={value}>{value.toLocaleString('hr-HR')}×</option>)}
              </select></label>
              <label><input type="checkbox" checked={skipCitations} onChange={(event) => { halt(); setSkipCitations(event.target.checked) }} /> Preskoči citate u zagradi</label>
            </div>
            {lacksCroatianVoice() && <p className="pis-boundary-note">Uređaj nema hrvatski glas, izgovor može biti loš.</p>}
            <ol className="pis-speech-sentences">
              {sentences.map((sentence, position) => <li key={`${position}-${sentence.slice(0, 24)}`} ref={position === at ? currentRef : undefined} aria-current={position === at ? 'true' : undefined}>{sentence}</li>)}
            </ol>
          </>}
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </div>
  )
}
