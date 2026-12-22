'use client'

// RP7: ishod sadržajnih provjera nacrta uz poglavlje. Razdvaja "isporučeno" od "provjereno" i pokazuje RUČNO PROVJERI.
// Ovo nisu provjere forme dokumenta (to radi samo Lekta), pa tekst nikad ne kaže da je rad formalno ispravan.
import type { AutopilotChecksV1 } from '../../../../lib/agents/autopilot-checks'
import { neutralNote } from './studio-model'

const MAX_SHOWN = 8

export function checksHeadline(checks: AutopilotChecksV1, stale = false): string {
  // Nakon studentove izmjene nalazi vrijede za izvorni nacrt; uredeni tekst nitko nije provjerio.
  if (stale) return 'Tekst je uređen nakon provjera: nalazi ispod odnose se na izvorni nacrt, a uređeni tekst nije provjeren.'
  if (checks.status === 'treba_autora') return 'Poglavlje čeka tvoju odluku.'
  if (checks.status === 'mehanicko' || checks.status === 'strukturno') return 'Isporučeno s blokirajućim nalazom koji automatski popravak nije riješio.'
  if (checks.verified) return 'Sadržajne provjere (stil, brojke, argument, oznake, plan, pokrivenost izvorima) nisu našle blokirajući nalaz. To nije potvrda forme rada; formu provjerava Lekta.'
  const why = [
    checks.coverage.verdict === 'smanjen_opseg' ? 'izvori su dostupni samo kao sažetak' : '',
    checks.coverage.verdict === 'nije_izmjereno' ? 'pokrivenost izvorima ovdje nije izmjerena' : '',
    checks.failed.length ? 'neka provjera nije uspjela' : '',
    checks.notRun.length && checks.coverage.verdict !== 'nije_izmjereno' ? 'neka provjera nije izvedena' : '',
  ].filter(Boolean)
  return `Isporučeno, ali nije provjereno${why.length ? `: ${why.join('; ')}` : ''}.`
}

export function ChapterChecks({ checks, stale = false, className = 'lws-note' }: { checks: AutopilotChecksV1 | undefined; stale?: boolean; className?: string }) {
  if (!checks) return null
  const manual = checks.manual.slice(0, MAX_SHOWN)
  return (
    <div className={className} role="note" data-checks-status={stale ? 'zastarjelo' : checks.status}>
      <p>{checksHeadline(checks, stale)}</p>
      {checks.questions.length > 0 && (
        <ul aria-label="Pitanja za autora">{checks.questions.map((question) => <li key={question}>{question}</li>)}</ul>
      )}
      {checks.hard.length > 0 && (
        <ul aria-label="Blokirajući nalazi">{checks.hard.slice(0, MAX_SHOWN).map((finding, index) => <li key={`${finding.id}-${index}`}>{finding.message}</li>)}</ul>
      )}
      {manual.length > 0 && (
        <details>
          <summary>Otvorena mjesta ({checks.manual.length})</summary>
          <ul>{manual.map((finding, index) => <li key={`${finding.id}-${index}`}>{finding.message}{finding.advice && neutralNote(finding.advice) === finding.advice ? `. ${finding.advice}` : ''}</li>)}</ul>
        </details>
      )}
      {checks.fix?.attempted && !checks.fix.applied && checks.fix.reasons.length > 0 && (
        <p>Automatski popravak nije primijenjen jer bi izgubio sadržaj: {checks.fix.reasons.join('; ')}.</p>
      )}
    </div>
  )
}

/**
 * Napomene nakon teksta koje je model dao uz poglavlje (popis RUČNO PROVJERI s oznakama i razlozima). Odvojene su od
 * teksta rada (lib/academic/answer-notes): ne idu u rukopis, izvoz u Word, opseg ni provjere, nego ovdje studentu.
 */
export function ChapterNotes({ notes, className = 'lws-note' }: { notes: readonly string[] | undefined; className?: string }) {
  if (!notes?.length) return null
  return (
    <div className={className} role="note" data-chapter-notes="">
      <details>
        <summary>Napomene uz tekst ({notes.length})</summary>
        <ul>{notes.map((note, index) => <li key={`${index}-${note.slice(0, 24)}`}>{note}</li>)}</ul>
      </details>
    </div>
  )
}
