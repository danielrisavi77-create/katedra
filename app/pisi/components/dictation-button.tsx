'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { getBrowserStorage, readStorage, writeStorage } from '../../../lib/manuscript/browser-storage'
import { canDictate, startDictation, type Dictation } from '../../../lib/speech/speech'
import '../speech.css'

const NOTICE_KEY = 'katedra_speech_notice_v1'
const subscribe = () => () => {}

/** Gumb za snimanje; prepoznati tekst dodaje se preko `onText`. Bez podrške preglednika ostaje tipkanje. */
export function DictationButton({ onText, disabled = false }: { onText: (text: string) => void; disabled?: boolean }) {
  const supported = useSyncExternalStore(subscribe, canDictate, () => true)
  const [recording, setRecording] = useState(false)
  const [notice, setNotice] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const dictation = useRef<Dictation | null>(null)

  useEffect(() => () => { dictation.current?.cancel(); dictation.current = null }, [])

  const record = () => {
    setError('')
    const started = startDictation({
      onFinal: onText,
      onInterim: setInterim,
      onError: setError,
      onEnd: () => { dictation.current = null; setRecording(false); setInterim('') },
    })
    if (!started) { setError('Snimanje nije krenulo. Upiši tekstom.'); return }
    dictation.current = started
    setRecording(true)
  }

  const toggle = () => {
    if (recording) { dictation.current?.stop(); return }
    if (!readStorage(getBrowserStorage(), NOTICE_KEY)) { setNotice(true); return }
    record()
  }

  if (!supported) return <p className="pis-boundary-note">Glasovni unos nije dostupan u ovom pregledniku. Upiši tekstom.</p>
  return (
    <div className="pis-speech-dictation">
      {notice ? (
        <div role="group" aria-label="Prije snimanja">
          <p>Prepoznavanje govora radi preglednik i pritom može slati zvuk svom proizvođaču (npr. Googleu ili Appleu). Katedra zvuk ne sprema.</p>
          <div className="pis-speech-row">
            <button type="button" onClick={() => { writeStorage(getBrowserStorage(), NOTICE_KEY, '1'); setNotice(false); record() }}>U redu, snimaj</button>
            <button type="button" onClick={() => setNotice(false)}>Odustani</button>
          </div>
        </div>
      ) : (
        <button type="button" aria-pressed={recording} disabled={disabled && !recording} onClick={toggle}>{recording ? 'Zaustavi snimanje' : 'Govori'}</button>
      )}
      {recording && <p role="status">Snimam.</p>}
      {interim && <p className="pis-speech-interim" aria-hidden="true">{interim}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
