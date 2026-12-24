import { describe, expect, it } from 'vitest'

import type { AiLedgerEntry, AiLedgerSnapshot, LedgerAction } from './ai-ledger'
import { acceptedRecords, buildAiStatement, emptyStatementInput, ERF_CLOSING, ERF_UNUSED, FPZG_UNUSED, FPZG_USED, ledgerRecordText, parseStatementInput, type AiStatementInput } from './ai-statement'
import { createManuscript } from './model'

const base = createManuscript({ projectId: 'p1', title: 'Izmišljeni rad', workType: 'd' })
const chapters = base.sections.filter((section) => section.kind === 'chapter' || section.kind === 'conclusion')
const at = (unitId?: string) => ({ ...base, meta: { ...base.meta, ...(unitId ? { unitId } : {}) } })
let next = 0
const entry = (action: LedgerAction, more: Partial<AiLedgerEntry> = {}): AiLedgerEntry => ({
  projectId: 'p1', proposalId: `r${next += 1}`, sectionId: chapters[0].id, action, requestedAt: '2026-12-01T10:00:00.000Z', finishedAt: '2026-12-01T10:01:00.000Z', outcome: 'completed', decision: 'none', model: 'model-x',
  userInitiated: true, mode: 'manual', sourceBacked: 'unknown', policy: 'unknown', billing: 'unknown', ...more,
})
const ledger = (entries: AiLedgerEntry[], more: Partial<AiLedgerSnapshot> = {}): AiLedgerSnapshot => ({ schemaVersion: 1, projectId: 'p1', status: 'available', entries, ...more })
const build = (unit: string | undefined, entries: AiLedgerEntry[], input: Partial<AiStatementInput> = {}, more: Partial<AiLedgerSnapshot> = {}) =>
  buildAiStatement({ manuscript: at(unit), ledger: ledger(entries, more), input: { ...emptyStatementInput(), ...input } })
const tool = { id: 't', name: 'ChatGPT', version: '', purpose: 'jezik' as const, detail: '', phase: '', transcript: '' }

describe('izjava iz zapisa: FPZG čl. 9 i 15', () => {
  it('lists tool, purpose, phase and says honestly that there is no transcript', () => {
    const result = build('fpzg', [entry('draft', { decision: 'accepted' }), entry('plan', { sectionId: 'rad', model: undefined })])
    expect(result.text).toContain(FPZG_USED)
    expect(result.text).toContain('Alat: Katedra (model model-x)\nSvrha: nacrt ili prerada teksta\nFaza rada: pisanje i dorada teksta')
    expect(result.text).toContain('Alat: Katedra (model nije poznat)\nSvrha: prijedlog plana i strukture rada\nFaza rada: planiranje rada\nDio rada: cijeli rad')
    expect(result.text).toContain('Ispis razgovora\nKatedra: puni upiti i odgovori nisu sačuvani.')
    // Čl. 8. st. 4. navodi generiranje dijelova rada kao neprimjereno; savjeti bez pisanja teksta to upozorenje nemaju.
    expect(result.warnings.join(' ')).toContain('čl. 8. st. 4.')
    expect(build('fpzg', [entry('question')]).warnings.join(' ')).not.toContain('čl. 8. st. 4.')
  })

  it('uses the official text for no use, but never when the record shows use', () => {
    expect(build('fpzg', [], { unused: true })).toMatchObject({ state: 'nije korišteno', unusedBlocked: null })
    expect(build('fpzg', [], { unused: true }).text).toContain(FPZG_UNUSED)
    for (const result of [build('fpzg', [entry('question')], { unused: true }), build('fpzg', [], { unused: true, external: [tool] }), build('fpzg', [], { unused: true }, { gaps: { lost: 3, failedWrites: false, legacy: false } })]) {
      expect(result.unusedBlocked).toBeTruthy()
      expect(result.text).not.toContain(FPZG_UNUSED)
    }
    // Zahtjev koji nije dao odgovor nije korištenje, a prekinut zahtjev jest moguće korištenje.
    expect(build('fpzg', [entry('draft', { outcome: 'failed', model: undefined })], { unused: true }).unusedBlocked).toBeNull()
    expect(build('fpzg', [entry('draft', { outcome: 'cancelled', model: undefined })], { unused: true }).unusedBlocked).toBeTruthy()
  })
})

describe('izjava iz zapisa: ERF Prilog 1', () => {
  it('proposes level 3 for a drafted chapter, 4 for most chapters, 2 without text, and never decides alone', () => {
    const one = build('erf', [entry('draft')])
    expect(one.level).toMatchObject({ proposed: 3, min: 3 })
    expect(one.text).toContain('[DOPUNI: razina, prijedlog iz zapisa: Razina 3')
    expect(build('erf', chapters.map((section) => entry('draft', { sectionId: section.id }))).level).toMatchObject({ proposed: 4, min: 3 })
    expect(build('erf', [entry('plan')]).level).toMatchObject({ proposed: 2, min: 2 })
    expect(build('erf', [], { external: [tool] }).level).toMatchObject({ proposed: 1, min: 1 })
  })

  it('refuses language support as a level for drafted text', () => {
    const result = build('erf', [entry('draft')], { level: 1 })
    expect(result.text).not.toContain('isključivo za jezičnu')
    expect(result.warnings.join(' ')).toContain('niža')
    expect(build('erf', [], { external: [tool], level: 1 }).text).toContain('isključivo za jezičnu i tehničku podršku (pravopis, gramatika, oblikovanje), bez utjecaja na sadržaj, u skladu s Razinom 1.')
  })

  it('leaves approval and personal claims visibly open until the student fills them in', () => {
    const open = build('erf', [entry('draft')], { level: 3 })
    expect(open.text).toContain('odobrenjem mentora/ice [DOPUNI: ime]')
    expect(open.text).toContain('[POTVRDI: U alat nisu uneseni osobni podaci')
    const filled = build('erf', [entry('draft')], { level: 3, claims: ['podaci'], approval: { name: 'prof. Izmišljena', date: '1. 12. 2026.', purpose: 'nacrt', level: '3', where: 'prijavi teme' } })
    expect(filled.text).toContain('odobrenjem mentora/ice prof. Izmišljena evidentiranim u prijavi teme 1. 12. 2026.')
    expect(filled.text).toContain(' U alat nisu uneseni osobni podaci')
    expect(filled.text).not.toContain('[POTVRDI: U alat')
  })

  it('does not offer "not used for conclusions" when a conclusion was drafted', () => {
    const conclusion = chapters.find((section) => section.kind === 'conclusion')
    expect(conclusion).toBeTruthy()
    const result = build('erf', [entry('draft', { sectionId: conclusion?.id })], { level: 3 })
    expect(result.claims.map((claim) => claim.id)).not.toContain('zakljucci')
    expect(result.text).toContain('interpretaciju ili zaključke: ')
    expect(build('erf', [entry('draft')], { level: 3 }).claims.map((claim) => claim.id)).toContain('zakljucci')
  })

  it('uses the level 0 sentence for no use', () => {
    expect(build('erf', [], { unused: true }).text).toContain(ERF_UNUSED)
  })
})

describe('izjava iz zapisa: opći oblik, praznine i potvrda', () => {
  it('does not cite another faculty', () => {
    expect(build(undefined, [entry('draft')]).text).not.toMatch(/FPZG|ERF|Smjernic|Razin[aeiuo]m? \d/)
    expect(build('pravo-zg', []).text).toContain('[DOPUNI: u zapisu nema korištenja')
  })

  it('says in the text when the record is incomplete', () => {
    expect(build(undefined, [entry('draft')], {}, { gaps: { lost: 1, failedWrites: true, legacy: false } }).text).toContain('Zapis nije potpun\n- Dio zapisa nije sačuvan')
    expect(build(undefined, [entry('draft')]).text).not.toContain('Zapis nije potpun')
  })

  it('binds the confirmation to the exact text', () => {
    const entries = [entry('draft')]
    const draft = build(undefined, entries)
    expect(draft.text).toContain(`[POTVRDI: ${ERF_CLOSING}]`)
    const input = { confirmed: draft.fingerprint }
    expect(build(undefined, entries, input)).toMatchObject({ confirmed: true })
    expect(build(undefined, [...entries, entry('plan')], input).confirmed).toBe(false)
  })

  it('counts accepted text known only from the project history', () => {
    const values = new Map([['katedra_manuscript_log:p1', JSON.stringify([
      { kind: 'ai_proposal_accepted', action: 'Verificirani agenticni rezultat', sectionId: chapters[0].id, occurredAt: '2026-11-01T00:00:00Z' },
      { kind: 'ai_proposal_accepted', action: 'Podaci studenta: N = 20', sectionId: chapters[0].id, occurredAt: '2026-11-01T00:00:00Z' },
    ])]])
    const accepted = acceptedRecords({ getItem: (key) => values.get(key) ?? null, setItem: () => {} }, 'p1')
    expect(accepted).toHaveLength(1)
    const result = buildAiStatement({ manuscript: at(), ledger: ledger([]), accepted, input: { ...emptyStatementInput(), unused: true } })
    expect(result).toMatchObject({ state: 'korišteno' })
    expect(result.unusedBlocked).toBeTruthy()
  })

  it('exports the steps without calling them a transcript and reads only valid input', () => {
    expect(ledgerRecordText(at(), ledger([entry('draft', { decision: 'rejected' })]))).toMatch(/Ovo nije ispis razgovora[\s\S]*Nacrt teksta[\s\S]*odbijeno/)
    expect(parseStatementInput({ schemaVersion: 1, level: 9, claims: ['podaci', 'x'], external: [{ id: 'a', purpose: 'constructor' }, { ...tool }] })).toMatchObject({ level: null, claims: ['podaci'], external: [{ name: 'ChatGPT' }] })
    expect(parseStatementInput('x')).toBeNull()
  })
})
