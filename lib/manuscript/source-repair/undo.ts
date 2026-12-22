// Vraćanje rečenice kakva je bila prije popravka. Mjesto ostaje otvoreno: Katedra ga više ne popravlja sama.
import type { CitationFinding } from '../citation-check'
import { replaceSentence, sentenceSpans, spanForQuote } from './sentences'
import type { SourceRepair } from './types'

/** Tekst s vraćenom rečenicom; null kad popravljena rečenica (ili susjed uklonjene) više ne stoji u tekstu kakva je bila. */
export function undoRepair(text: string, repair: Pick<SourceRepair, 'before' | 'after' | 'beside' | 'undone'>): string | null {
  if (repair.undone || repair.before === repair.after) return null
  if (repair.after) return replaceSentence(text, repair.after, repair.before)
  const { beside } = repair
  if (!beside) return null
  const hits = sentenceSpans(text).filter((span) => span.text === beside.sentence)
  if (hits.length !== 1) return null
  const [{ start, end }] = hits
  return beside.at === 'iza' ? `${text.slice(0, end)} ${repair.before}${text.slice(end)}` : `${text.slice(0, start)}${repair.before} ${text.slice(start)}`
}

/** Nalazi nakon vraćanja: nalaz stare rečenice opet stoji, a nalaz popravljene više nema na što upućivati. */
export function findingsAfterUndo(findings: readonly CitationFinding[], repair: Pick<SourceRepair, 'id' | 'before' | 'after' | 'problem'>): CitationFinding[] {
  const about = [{ start: 0, end: repair.after.length, text: repair.after }]
  return [
    ...findings.filter((finding) => !repair.after || !spanForQuote(about, finding.quote)),
    { id: `vraceno-${repair.id}`, quote: repair.before, problem: repair.problem, note: 'Izvorna rečenica je vraćena na tvoj zahtjev, pa nalaz o njoj opet stoji.', severity: 'vazno', origin: 'ai', located: true },
  ]
}
