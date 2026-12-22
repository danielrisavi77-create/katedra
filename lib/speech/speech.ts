/**
 * Govor preko mogućnosti preglednika (hr-HR): prepoznavanje (SpeechRecognition) i čitanje (speechSynthesis).
 * Ničega nema na poslužitelju i Katedra ne sprema zvuk. Kad preglednik nešto ne podržava, pozivatelj nudi tipkanje.
 */

export const SPEECH_LANG = 'hr-HR'

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
export interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionConstructor = new () => Recognition

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

export const canDictate = (): boolean => recognitionConstructor() !== null

export const canSpeak = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.speechSynthesis) && typeof window.SpeechSynthesisUtterance === 'function'

const DICTATION_ERRORS: Record<string, string> = {
  'not-allowed': 'Mikrofon nije dopušten. Dopusti ga u pregledniku ili upiši tekstom.',
  'service-not-allowed': 'Preglednik ne dopušta prepoznavanje govora. Upiši tekstom.',
  'audio-capture': 'Mikrofon nije pronađen. Upiši tekstom.',
  network: 'Prepoznavanje govora trenutačno nema vezu. Upiši tekstom.',
  'language-not-supported': 'Preglednik ne prepoznaje hrvatski govor. Upiši tekstom.',
  'no-speech': 'Ništa se nije čulo. Pokušaj ponovno.',
}

export interface Dictation { stop(): void; cancel(): void }

/** Jedno snimanje. `onFinal` dobiva svaki prepoznati komad točno jednom; `onInterim` ono što se još prepoznaje. */
export function startDictation(handlers: { onFinal: (text: string) => void; onInterim?: (text: string) => void; onError: (message: string) => void; onEnd: () => void }): Dictation | null {
  const Constructor = recognitionConstructor()
  if (!Constructor) return null
  stopSpeaking() // inače mikrofon prepisuje ono što Katedra čita
  const recognition = new Constructor()
  recognition.lang = SPEECH_LANG
  recognition.continuous = true
  recognition.interimResults = true
  let next = 0
  recognition.onresult = (event) => {
    let interim = ''
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index]
      const text = result[0].transcript.trim()
      if (!result.isFinal) interim += ` ${text}`
      else if (index >= next) { next = index + 1; if (text) handlers.onFinal(text) }
    }
    handlers.onInterim?.(interim.trim())
  }
  recognition.onerror = (event) => {
    if (event.error !== 'aborted') handlers.onError(DICTATION_ERRORS[event.error] ?? 'Prepoznavanje govora nije uspjelo. Upiši tekstom.')
  }
  recognition.onend = () => handlers.onEnd()
  try {
    recognition.start()
  } catch {
    return null
  }
  return {
    stop: () => recognition.stop(),
    cancel: () => { recognition.onresult = null; recognition.onerror = null; recognition.onend = null; recognition.abort() },
  }
}

/** Trenutačno čitanje; novo čitanje ili prekid javlja prethodnom pozivatelju da je prekinut. */
let speaking: { interrupted?: () => void } | null = null

export function stopSpeaking(): void {
  const previous = speaking
  speaking = null
  if (canSpeak()) window.speechSynthesis.cancel()
  previous?.interrupted?.()
}

export function speak(text: string, options: { rate?: number; onEnd?: () => void; onError?: () => void; onInterrupted?: () => void } = {}): boolean {
  if (!canSpeak() || !text.trim()) return false
  stopSpeaking()
  const utterance = new window.SpeechSynthesisUtterance(text)
  utterance.lang = SPEECH_LANG
  utterance.rate = options.rate ?? 1
  const voice = window.speechSynthesis.getVoices().find((item) => item.lang.toLowerCase().startsWith('hr'))
  if (voice) utterance.voice = voice
  const own = { interrupted: options.onInterrupted }
  speaking = own
  // Prekinuta izreka i dalje javlja end/error: vrijedi samo događaj trenutačne.
  utterance.onend = () => { if (speaking !== own) return; speaking = null; options.onEnd?.() }
  utterance.onerror = () => { if (speaking !== own) return; speaking = null; options.onError?.() }
  window.speechSynthesis.speak(utterance)
  return true
}

/** True samo kad preglednik ima popis glasova i među njima nema hrvatskog. */
export const lacksCroatianVoice = (): boolean => {
  if (!canSpeak()) return false
  const voices = window.speechSynthesis.getVoices()
  return voices.length > 0 && !voices.some((item) => item.lang.toLowerCase().startsWith('hr'))
}
