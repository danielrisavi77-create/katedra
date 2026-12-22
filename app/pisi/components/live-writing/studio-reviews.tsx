'use client'

import { citationSummaryLine, PROBLEM_LABEL, SEVERITY_LABEL } from '../../../../lib/manuscript/citation-check'
import type { LiveChapter, LiveSession } from '../../../../lib/manuscript/live-writing'

export function CitationPanel({ chapter }: { chapter: LiveChapter }) {
  const check = chapter.citations
  if (!check) return null
  const summary = citationSummaryLine({ status: check.status, counts: check.counts, aiFailed: check.aiFailed })
  const open = check.status === 'failed' || Boolean(check.stale)
  const noFindings = check.status !== 'running' && check.findings.length === 0
  return (
    <section className="lws-cite" data-status={check.status} data-clean={noFindings && !check.aiFailed && !check.stale || undefined} aria-label="Provjera citata" aria-busy={check.status === 'running'}>
      <header className="lws-cite-head">
        <h4>Provjera citata</h4>
        <p className="lws-cite-summary" aria-live="polite">{summary}</p>
      </header>
      <p className="lws-cite-scope">Sadržajna potpora tvrdnji. Oblik citata i popis literature provjerava Lekta.</p>
      {check.status === 'running' && <p className="lws-note">Provjeravam citate…</p>}
      {check.aiFailed && <p className="lws-note is-error">AI provjera nije uspjela{check.message ? `: ${check.message.replace(/^AI provjera nije uspjela\.?:?\s*/, '')}` : ''}. Prikazani su samo nalazi lokalnog skeniranja, pa tekst nije potpuno provjeren.</p>}
      {check.stale && <p className="lws-note">Tekst je uređen nakon provjere, nalazi su možda zastarjeli.</p>}
      {noFindings && !check.aiFailed && <p className="lws-note">Nema nalaza. To nije potvrda da su citati točni, samo da provjera nije našla problem.</p>}
      {check.findings.length > 0 && (
        <details open={open}>
          <summary>Svi nalazi ({check.findings.length})</summary>
        <ul className="lws-cite-list">
          {check.findings.map((finding) => (
            <li key={finding.id} className="lws-cite-item" data-severity={finding.severity}>
              <div className="lws-cite-tags">
                <span className="lws-chip" data-severity={finding.severity}>{SEVERITY_LABEL[finding.severity]}</span>
                <span className="lws-cite-problem">{PROBLEM_LABEL[finding.problem]}</span>
              </div>
              <blockquote className="lws-cite-quote">{finding.quote}</blockquote>
              <p className="lws-cite-note">{finding.note}</p>
            </li>
          ))}
        </ul>
        </details>
      )}
      {check.uncitedSources.length > 0 && check.status !== 'running' && (
        <details className="lws-cite-uncited">
          <summary>Izvori s popisa koje ovo poglavlje ne citira ({check.uncitedSources.length})</summary>
          <ul>{check.uncitedSources.map((label) => <li key={label}>{label}</li>)}</ul>
        </details>
      )}
    </section>
  )
}

const AUDIT_SEVERITY: Record<string, string> = { kriticno: 'Kritično', vazno: 'Važno', sitno: 'Sitno' }

export function AuditCard({ session, lektaHref }: { session: LiveSession; lektaHref?: string }) {
  const audit = session.audit
  if (!audit) return null
  const groups = (['kriticno', 'vazno', 'sitno'] as const).map((severity) => ({ severity, items: audit.findings.filter((item) => item.severity === severity) })).filter((group) => group.items.length)
  return (
    <section className="lws-audit" id="lws-card-audit" aria-label="Završni pregled" aria-busy={audit.status === 'running'}>
      <header className="lws-card-head"><h3>Završni pregled</h3></header>
      <p className="lws-cite-scope">Sadržajni pregled (teza, dokazi, proturječja). Ne tvrdi ništa o formi dokumenta: nju provjerava samo Lekta.</p>
      {audit.status === 'running' && <p className="lws-note">Čitam rad kao mentor…</p>}
      {audit.status === 'failed' && <p className="lws-note is-error">{audit.message || 'Pregled nije uspio.'}</p>}
      {audit.status === 'done' && audit.summary && <p className="lws-plan-line">{audit.summary}</p>}
      {audit.status === 'done' && audit.findings.length === 0 && <p className="lws-note">Nema nalaza. To nije potvrda da je rad dobar, samo da pregled nije našao problem.</p>}
      {groups.map((group) => (
        <div key={group.severity} className="lws-audit-group" data-severity={group.severity}>
          <h4>{AUDIT_SEVERITY[group.severity]} ({group.items.length})</h4>
          <ul className="lws-cite-list">
            {group.items.map((item, index) => (
              <li key={index} className="lws-cite-item" data-severity={item.severity}>
                <div className="lws-cite-tags"><span className="lws-chip" data-severity={item.severity}>{AUDIT_SEVERITY[item.severity]}</span>{item.place && <span className="lws-cite-problem">{item.place}</span>}<span className="lws-cite-problem">{item.fix === 'mehanicki' ? 'može se popraviti automatski' : 'treba autora'}</span></div>
                {item.quote && <blockquote className="lws-cite-quote">{item.quote}</blockquote>}
                <p className="lws-cite-note">{item.note}</p>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {audit.status === 'done' && (
        <p className="lws-audit-cta">{lektaHref ? <a className="lws-btn is-primary" href={lektaHref} target="_blank" rel="noopener">Provjeri formu u Lekti</a> : 'Formu dokumenta (margine, fontove, polja, popis literature) provjeri u Lekti.'}</p>
      )}
    </section>
  )
}
