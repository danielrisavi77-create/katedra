'use client'

import { useMemo, useState } from 'react'

import { evaluatePlanGate, GRILL_NOTE, GRILL_QUESTIONS, planEvidenceEstimate } from '../../../../lib/academic/plan-gate'
import { pagesToWords, planEvidenceNote, planTotalPages, type AutopilotPlan } from '../../../../lib/manuscript/autopilot'
import type { LegacyWorkType, ManuscriptV1 } from '../../../../lib/manuscript/types'
import { ResearchKindControl } from './research-kind-control'

function planBadge(plan: AutopilotPlan, streaming: boolean, awaiting: boolean): string {
  if (streaming) return 'Nastaje'
  if (plan.approval) return 'Odobren'
  if (awaiting) return 'Čeka tvoje odobrenje'
  return plan.origin === 'fallback' ? 'Kanonska struktura' : 'Prijedlog'
}

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const sourcesLine = (sources: readonly string[] = [], extra: readonly string[] = []) => [
  sources.length ? `izvori ${sources.join(', ')}` : '',
  extra.length ? `tek naći ili prikupiti: ${extra.join('; ')}` : '',
].filter(Boolean).join('; ')

export function PlanCard({ plan, sources, meta, onAddData, streaming, canRevise, compact, onRevise, workType, awaiting, onApprove, onChangeResearchKind, approveElsewhere = false }: { plan: AutopilotPlan; sources?: ManuscriptV1['sources']; meta?: ManuscriptV1['meta']; /** Otvara "Imaš li podatke?" dok plan čeka odobrenje. */ onAddData?: () => void; streaming: boolean; canRevise: boolean; compact: boolean; onRevise?: (request: string) => void; workType?: LegacyWorkType; awaiting: boolean; onApprove?: () => boolean; onChangeResearchKind?: (kind: 'empirijski' | 'teorijski') => boolean; /** Gumb odobrenja stoji u traci na dnu (mobitel), pa ga kartica ne ponavlja. */ approveElsewhere?: boolean }) {
  const [open, setOpen] = useState(false)
  const [request, setRequest] = useState('')
  const pages = planTotalPages(plan)
  const decide = awaiting && !streaming && !plan.approval && Boolean(workType)
  // PLAN GATE (plan_gate.py): razlozi su vidljivi studentu, a plan koji ne prolazi ne može se odobriti.
  const gate = useMemo(() => decide && workType ? evaluatePlanGate(plan, workType) : null, [decide, plan, workType])
  // Procjena građe naspram opsega plana: savjetodavna poruka, ne blokira odobrenje.
  const evidenceNote = useMemo(() => !streaming && sources ? planEvidenceNote(planEvidenceEstimate(plan, sources)) : null, [streaming, plan, sources])
  return (
    <section className="lws-plan" id="lws-card-plan" aria-label="Plan rada" aria-busy={streaming} data-origin={plan.origin} data-approved={plan.approval ? true : undefined}>
      <header className="lws-card-head">
        <h3>Plan rada</h3>
        <span className="lws-card-head-side">
          {canRevise && onRevise && !open && <button type="button" className="lws-btn" onClick={() => setOpen(true)}>Promijeni plan</button>}
          <span className="lws-badge" data-status={streaming ? 'running' : decide ? 'needs_decision' : 'done'}>{planBadge(plan, streaming, awaiting)}</span>
        </span>
      </header>
      {plan.note && <p className="lws-note">{plan.note}</p>}
      {plan.thesis && <p className="lws-plan-line"><strong>Teza.</strong> {plan.thesis}</p>}
      {plan.question && <p className="lws-plan-line"><strong>Istraživačko pitanje.</strong> {plan.question}</p>}
      {plan.research && !streaming && <ResearchKindControl className="lws-plan-line" research={plan.research} sources={sources} meta={meta} onAddData={onAddData} canChange={decide} onChange={onChangeResearchKind} />}
      {plan.perspectives.length > 0 && <p className="lws-plan-line"><strong>Perspektive.</strong> {plan.perspectives.map((item) => item.why ? `${item.label} (${item.why})` : item.label).join('; ')}</p>}
      {plan.chapters.length > 0 && (
        <details className="lws-plan-details" open={!compact}>
          <summary>Poglavlja plana ({plan.chapters.length})</summary>
        <ol className="lws-plan-chapters" aria-label="Poglavlja plana">
          {plan.chapters.map((chapter, index) => (
            <li key={`${index}-${chapter.title}`}>
              <span className="lws-plan-title">{chapter.title}</span>
              {chapter.pages > 0 && chapter.role !== 'literatura' && <span className="lws-plan-pages"> · oko {chapter.pages} str. ({pagesToWords(chapter.pages)} riječi)</span>}
              {chapter.content && <span className="lws-plan-content">{chapter.content}</span>}
              {sourcesLine(chapter.sources, chapter.additionalSources) && <span className="lws-plan-content">{upperFirst(sourcesLine(chapter.sources, chapter.additionalSources))}</span>}
              {chapter.subchapters && chapter.subchapters.length > 0 && (
                <ol className="lws-plan-subchapters" aria-label={`Potpoglavlja: ${chapter.title}`}>
                  {chapter.subchapters.map((sub, subIndex) => (
                    <li key={`${subIndex}-${sub.title}`}>
                      <span className="lws-plan-title">{sub.title}</span>
                      {sub.words > 0 && <span className="lws-plan-pages"> · oko {sub.words} riječi</span>}
                      {sub.content && <span className="lws-plan-content">{sub.content}</span>}
                      {sourcesLine(sub.sources, sub.additionalSources) && <span className="lws-plan-content">{upperFirst(sourcesLine(sub.sources, sub.additionalSources))}</span>}
                    </li>
                  ))}
                </ol>
              )}
              {chapter.visuals.length > 0 && <span className="lws-plan-content">Prikazi: {chapter.visuals.join('; ')}</span>}
            </li>
          ))}
        </ol>
              </details>
      )}
      {!streaming && pages > 0 && <p className="lws-meta">Ukupno oko {pages} stranica.</p>}
      {plan.methodWarnings && plan.methodWarnings.length > 0 && (
        <details className="lws-plan-details">
          <summary>Metodološka upozorenja ({plan.methodWarnings.length})</summary>
          <ul>{plan.methodWarnings.map((item, index) => <li key={index}>{item.claim}{item.procedure ? `: ${item.procedure}` : ''}</li>)}</ul>
        </details>
      )}
      {plan.taskComponents && plan.taskComponents.length > 0 && <p className="lws-plan-line"><strong>Što uputa traži.</strong> {plan.taskComponents.map((item) => item.name).join('; ')}</p>}
      {evidenceNote && <p className="lws-note" data-testid="procjena-gradje">{evidenceNote}</p>}
      {gate && !gate.passed && (
        <div className="lws-note" role="alert">
          <p><strong>Plan još ne može biti odobren.</strong> Promijeni ga tako da riješiš ovo:</p>
          <ul aria-label="Razlozi provjere plana">{gate.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </div>
      )}
      {decide && workType && (
        <details className="lws-plan-details">
          <summary>Pitanja za provjeru plana prije odobrenja</summary>
          <p className="lws-meta">{GRILL_NOTE[workType]} Pitanja su savjetodavna i ne blokiraju odobrenje.</p>
          <ol>{GRILL_QUESTIONS.map((item) => <li key={item.question}><strong>{item.category}.</strong> {item.question}</li>)}</ol>
        </details>
      )}
      {decide && onApprove && !open && !approveElsewhere && (
        <div className="lws-actions">
          <button type="button" className="lws-btn is-primary" disabled={!gate?.passed} onClick={() => { onApprove() }}>Odobri plan i počni pisati</button>
          <p className="lws-meta">Nijedno poglavlje se ne piše dok ne odobriš plan.</p>
        </div>
      )}
      {canRevise && onRevise && open && (
        <div className="lws-edit">
          <label htmlFor="lws-plan-change">Što želiš promijeniti u planu?</label>
          <textarea id="lws-plan-change" value={request} rows={3} onChange={(event) => setRequest(event.target.value)} />
          <div className="lws-actions">
            <button type="button" className="lws-btn is-primary" disabled={!request.trim()} onClick={() => { onRevise(request.trim()); setRequest(''); setOpen(false) }}>Primijeni i ponovno planiraj</button>
            <button type="button" className="lws-btn" onClick={() => setOpen(false)}>Odustani</button>
          </div>
        </div>
      )}
    </section>
  )
}
