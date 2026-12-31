// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLiveSession, liveReducer, type LiveSession } from '../../../../lib/manuscript/live-writing'
import { fixAuditFindings, reviewWholePaper } from '../../../../lib/writing/final-review-step'
import { AuditCard } from './studio-reviews'

afterEach(cleanup)

const block = (value: unknown) => `<!-- PREGLED:JSON -->${JSON.stringify(value)}<!-- /PREGLED:JSON -->`
const long = (mark: string) => Array.from({ length: 700 }, (_, i) => `Rečenica ${mark} broj ${i} o temi rada.`).join(' ')
const QUOTE = 'Turizam je rastao u svim promatranim godinama bez iznimke.'

function sessionWith(text: string): LiveSession {
  let session = liveReducer(createLiveSession(), { type: 'init', source: 'chat', tasks: [{ id: 'c', kind: 'chapter', title: 'Analiza', status: 'pending', sectionId: 's' }] })
  session = liveReducer(session, { type: 'set_text', taskId: 'c', text })
  return liveReducer(session, { type: 'set_audit', audit: { status: 'done', findings: [] } })
}

describe('pregled cijelog rada', () => {
  it('dugi rad čita u dijelovima pa međusobno, a sav tekst stigne modelu', async () => {
    const body = ['A', 'B', 'C'].map((mark) => ({ title: `Poglavlje ${mark}`, text: long(mark) }))
    const stream = vi.fn(async (_task: unknown, context: { reviewScope?: string }) => block({ summary: context.reviewScope === 'medjusobni' ? 'Ukupno.' : 'Dio.', findings: [{ severity: 'sitno', note: `Nalaz ${context.reviewScope}`, quote: QUOTE, fix: 'mehanicki' }] }))
    const result = await reviewWholePaper({ body, plan: null, proposed: {}, stream, onActivity: () => {} })
    const scopes = stream.mock.calls.map((call) => call[1].reviewScope)
    expect(scopes.at(-1)).toBe('medjusobni')
    expect(scopes.filter((scope) => scope === 'dio').length).toBeGreaterThan(1)
    const sent = stream.mock.calls.map((call) => (call[1] as { chapterText?: string }).chapterText ?? '').join('')
    for (const mark of ['A', 'B', 'C']) expect(sent).toContain(`Rečenica ${mark} broj 350 `)
    expect(result.summary).toBe('Ukupno.')
    expect(result.findings.find((item) => item.note === 'Nalaz medjusobni')?.fix).toBe('treba_autora')
  })

  it('kratak rad ostaje jedan poziv', async () => {
    const stream = vi.fn(async () => block({ findings: [] }))
    await reviewWholePaper({ body: [{ title: 'Uvod', text: 'Kratko.' }], plan: null, proposed: {}, stream, onActivity: () => {} })
    expect(stream).toHaveBeenCalledTimes(1)
  })

  const findings = [{ severity: 'vazno' as const, place: '', quote: QUOTE, note: 'Pretjerano.', fix: 'mehanicki' as const }]
  const run = async (answer: string, during?: (session: LiveSession) => LiveSession) => {
    let session = sessionWith(`2.1. Rast\n\n${QUOTE}`)
    const result = await fixAuditFindings({
      findings, session: () => session, signal: new AbortController().signal, onActivity: () => {},
      stream: async () => { if (during) session = during(session); return answer },
      apply: (action) => { session = liveReducer(session, action) },
    })
    return { session, result }
  }

  it('primjenjuje popravak na potpoglavlje i student ga može vratiti', async () => {
    const { session, result } = await run('Turizam je rastao u svim promatranim godinama.')
    expect(result).toEqual({ applied: 1, skipped: 0 })
    expect(session.chapters.c.text).toBe('2.1. Rast\n\nTurizam je rastao u svim promatranim godinama.')
    const onRestore = vi.fn()
    render(<AuditCard session={session} onRestore={onRestore} />)
    fireEvent.click(screen.getByRole('button', { name: 'Vrati tekst prije popravka' }))
    expect(onRestore).toHaveBeenCalledWith('c', `2.1. Rast\n\n${QUOTE}`)
  })

  it('ne prepisuje tekst koji je student uredio dok je odgovor stizao', async () => {
    const { session, result } = await run('Turizam je rastao u svim promatranim godinama.', (current) => liveReducer(current, { type: 'edit', taskId: 'c', text: 'Moja verzija.' }))
    expect(result.applied).toBe(0)
    expect(session.chapters.c.text).toBe('Moja verzija.')
  })

  it('odbija popravak koji dodaje brojku', async () => {
    const { result } = await run('Turizam je rastao 45 % u svim promatranim godinama.')
    expect(result).toEqual({ applied: 0, skipped: 1 })
  })
})
