import { describe, expect, it } from 'vitest'

import { auditFixTargets, parseReviewClaims, reviewDigest, splitReviewParts, renderReviewPart, subchapterUnits, REVIEW_PART_CHARS } from './final-review'
import { createLiveSession, liveReducer, type LiveSession } from './live-writing'
import type { AuditFinding } from './autopilot'
import { buildTaskMessages, parseWritingTaskRequest, TASK_INPUT_CAP } from '../server/writing-engine'

const chapter = (n: number, chars: number) => ({ title: `${n}. Poglavlje ${n}`, text: Array.from({ length: Math.ceil(chars / 100) }, (_, i) => `Odlomak ${n}-${i} ${'x'.repeat(80)}.`).join('\n\n') })
const finding = (quote: string, fix: AuditFinding['fix'] = 'mehanicki'): AuditFinding => ({ severity: 'vazno', place: '', quote, note: 'Ponavljanje.', fix })

describe('dijelovi pregleda', () => {
  it('pokrivaju sav tekst dugog rada, bez rezanja sredine, i svaki stane u granicu', () => {
    const body = [chapter(1, 12_000), chapter(2, 90_000), chapter(3, 30_000)]
    const parts = splitReviewParts(body)
    expect(parts.length).toBeGreaterThan(3)
    for (const part of parts) expect(renderReviewPart(part).length).toBeLessThanOrEqual(REVIEW_PART_CHARS)
    const squash = (text: string) => text.replace(/\s/g, '')
    expect(squash(parts.flat().map((item) => item.text).join(''))).toBe(squash(body.map((item) => item.text).join('')))
  })

  it('server gradi prolaz pregleda s cijelim dijelom pod granicom ulaza', () => {
    const [part] = splitReviewParts([chapter(1, 45_000)])
    const sections = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, title: `${i + 1}. Naslov poglavlja broj ${i + 1}`, kind: 'chapter', text: '' }))
    const parsed = parseWritingTaskRequest({ projectId: 'p', task: { kind: 'final_review' }, context: { manuscript: { title: 'Rad', workType: 'd', sections, sources: [], meta: {} }, reviewScope: 'dio', chapterText: renderReviewPart(part) } })
    if (parsed.ok === false) throw new Error(parsed.error)
    const { projectId: _id, task, ...context } = parsed.value
    const [message] = buildTaskMessages(task, { ...context, profile: null, overlay: null })
    expect(message.content).toContain(part.at(-1)!.text.slice(-200))
    expect(message.content).not.toContain('[...]')
    expect(message.content.length).toBeLessThanOrEqual(TASK_INPUT_CAP)
    expect(TASK_INPUT_CAP - message.content.length).toBeGreaterThan(5_000)
  })

  it('sažete tvrdnje nose svako poglavlje: iz odgovora modela ili iz teksta', () => {
    const claims = parseReviewClaims('<!-- PREGLED:JSON -->{"findings":[],"claims":[{"chapter":"Poglavlje 1","points":["Rast je 12 %."]}]}<!-- /PREGLED:JSON -->')
    const digest = reviewDigest([chapter(1, 500), chapter(2, 500)], claims)
    expect(digest).toContain('- Rast je 12 %.')
    expect(digest).toContain('- Odlomak 2-0')
  })
})

describe('ciljani popravci', () => {
  const text = '2.1. Prvi dio\n\nOva se rečenica ponavlja bez potrebe u prvom dijelu.\n\n2.2. Drugi dio\n\nDruga rečenica stoji samo u drugom dijelu rada.'

  it('cilja samo potpoglavlje s nalazom, i samo u otvorenom nacrtu', () => {
    const quote = 'Druga rečenica stoji samo u drugom dijelu'
    const draft = { taskId: 'c', title: 'Analiza', text, open: true }
    expect(auditFixTargets([finding(quote)], [draft])).toMatchObject([{ taskId: 'c', heading: '2.2. Drugi dio', unit: 'Druga rečenica stoji samo u drugom dijelu rada.' }])
    expect(auditFixTargets([finding(quote)], [{ ...draft, open: false }])).toEqual([])
    expect(auditFixTargets([finding(quote, 'treba_autora')], [draft])).toEqual([])
    expect(auditFixTargets([finding(quote)], [draft, { ...draft, taskId: 'd', open: false }])).toEqual([])
    expect(subchapterUnits('Bez naslova.')).toEqual([{ heading: undefined, unit: 'Bez naslova.' }])
  })

  it('popravak ne prepisuje uređeno ni odlučeno poglavlje', () => {
    let session: LiveSession = liveReducer(createLiveSession(), { type: 'init', source: 'chat', tasks: [{ id: 'c', kind: 'chapter', title: 'Uvod', status: 'pending', sectionId: 's' }] })
    session = liveReducer(session, { type: 'set_text', taskId: 'c', text: 'Staro.' })
    session = liveReducer(session, { type: 'set_audit', audit: { status: 'done', findings: [] } })
    const fix = { type: 'audit_fix_done' as const, taskId: 'c', base: 'Staro.', text: 'Novo.' }
    const applied = liveReducer(session, fix)
    expect(applied.chapters.c.text).toBe('Novo.')
    expect(applied.audit?.fixes).toEqual([{ taskId: 'c', before: 'Staro.', after: 'Novo.' }])
    const edited = liveReducer(session, { type: 'edit', taskId: 'c', text: 'Moje.' })
    expect(liveReducer(edited, fix).chapters.c.text).toBe('Moje.')
    expect(liveReducer(edited, { ...fix, base: 'Moje.' }).chapters.c.text).toBe('Moje.')
  })
})
