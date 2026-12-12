import { describe, expect, it } from 'vitest'

import { batchUnits, parseArbitrationResponse, parseCodebookResponse, parseCodingResponse, parseExtractResponse, type CodingParseResult } from './parse'
import { parseStrictJson } from './strict-json'
import { codebook, rawCodebook, SOURCES, VERSION } from './test-fixtures'

const BATCH = batchUnits([
  { unitId: 'unit-1', text: 'Korumpirana elita nas je izdala, ali narod će pobijediti!' },
  { unitId: 'unit-2', text: 'Vlada je u utorak donijela proračun za iduću godinu.' },
])
const CONTEXT = { batch: BATCH, codebook: codebook(), codebookVersion: VERSION, coder: 'A' as const, model: 'claude-haiku-5-5', provider: 'anthropic' }

const VALID = {
  codes: [
    { unit: 'u1', variable: 'antielitizam', value: 'prisutno', quote: 'Korumpirana elita nas je izdala' },
    { unit: 'u1', variable: 'intenzitet', value: 'visok', quote: 'narod će pobijediti!' },
    { unit: 'u2', variable: 'antielitizam', value: 'odsutno', quote: 'Vlada je u utorak donijela proračun' },
    { unit: 'u2', variable: 'intenzitet', value: 'ne_moze_se_odrediti', quote: null },
  ],
}

function cells(result: CodingParseResult): Record<string, string> {
  const out: Record<string, string> = {}
  for (const unit of result.units) for (const [variable, cell] of Object.entries(unit.cells)) out[`${unit.unitId}.${variable}`] = cell.status === 'coded' ? cell.value : `uncoded:${cell.reason}`
  return out
}

function withEntry(index: number, patch: Record<string, unknown>) {
  return JSON.stringify({ codes: VALID.codes.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)) })
}

describe('strict JSON', () => {
  it('accepts bare JSON and a single fenced block only', () => {
    expect(parseStrictJson(JSON.stringify(VALID)).ok).toBe(true)
    expect(parseStrictJson('```json\r\n' + JSON.stringify(VALID) + '\r\n```').ok).toBe(true)
    expect(parseStrictJson('Evo kodova:\n```json\n{"codes":[]}\n```')).toEqual({ ok: false, reason: 'prose_around_json' })
    expect(parseStrictJson('{"codes":[]} hvala')).toEqual({ ok: false, reason: 'prose_around_json' })
    expect(parseStrictJson('```json\n{"codes":[]}\n```\n```json\n{"codes":[]}\n```')).toEqual({ ok: false, reason: 'multiple_fences' })
    expect(parseStrictJson('{"codes":[],}')).toEqual({ ok: false, reason: 'invalid_json' })
    expect(parseStrictJson('[]')).toEqual({ ok: false, reason: 'not_object' })
    expect(parseStrictJson('{"a":1,"\\u0061":2}')).toEqual({ ok: false, reason: 'duplicate_key' })
    expect(parseStrictJson('{"a":{"b":1},"c":{"b":2}}').ok).toBe(true)
  })
})

describe('coder response parsing (E5)', () => {
  it('accepts codes from the codebook with verbatim quotes stored as archive slices', () => {
    const result = parseCodingResponse('```json\n' + JSON.stringify(VALID) + '\n```', CONTEXT)
    expect(result.fatal).toBeNull()
    expect(result.rejected).toEqual([])
    expect(cells(result)).toEqual({ 'unit-1.antielitizam': 'prisutno', 'unit-1.intenzitet': 'visok', 'unit-2.antielitizam': 'odsutno', 'unit-2.intenzitet': 'ne_moze_se_odrediti' })
    expect(result.units.every((unit) => unit.model === 'claude-haiku-5-5' && unit.codebookVersion === VERSION)).toBe(true)
  })

  it('negative control: a code outside the codebook is rejected and the cell is uncoded', () => {
    const result = parseCodingResponse(withEntry(0, { value: 'jako_prisutno' }), CONTEXT)
    expect(result.rejected).toEqual([{ index: 0, unitRef: 'u1', variable: 'antielitizam', reason: 'unknown_code' }])
    expect(cells(result)['unit-1.antielitizam']).toBe('uncoded:unknown_code')
  })

  it('negative control: a non-verbatim quote invalidates the code', () => {
    const result = parseCodingResponse(withEntry(0, { quote: 'Pokvarena elita nas je izdala' }), CONTEXT)
    expect(cells(result)['unit-1.antielitizam']).toBe('uncoded:quote_not_verbatim')
    const missing = parseCodingResponse(withEntry(0, { quote: null }), CONTEXT)
    expect(cells(missing)['unit-1.antielitizam']).toBe('uncoded:quote_missing')
  })

  it('rejects units outside the batch, unknown variables, extra keys and duplicate assignments', () => {
    const extra = JSON.stringify({ codes: [...VALID.codes, { unit: 'u9', variable: 'antielitizam', value: 'prisutno', quote: 'Korumpirana elita' }, { unit: 'u1', variable: 'nova', value: 'x', quote: null }] })
    const result = parseCodingResponse(extra, CONTEXT)
    expect(result.rejected.map((item) => item.reason)).toEqual(['unknown_unit', 'unknown_variable'])
    expect(Object.values(cells(result)).filter((cell) => cell.startsWith('uncoded'))).toEqual([])
    const keys = parseCodingResponse(withEntry(1, { confidence: 0.9 }), CONTEXT)
    expect(cells(keys)['unit-1.intenzitet']).toBe('uncoded:invalid_entry')
    const dup = JSON.stringify({ codes: [...VALID.codes, { unit: 'u1', variable: 'antielitizam', value: 'odsutno', quote: 'Korumpirana elita' }] })
    expect(cells(parseCodingResponse(dup, CONTEXT))['unit-1.antielitizam']).toBe('uncoded:duplicate_assignment')
  })

  it('every cell of the batch ends coded or uncoded with a reason; a broken response codes nothing', () => {
    const partial = parseCodingResponse(JSON.stringify({ codes: VALID.codes.slice(0, 1) }), CONTEXT)
    expect(cells(partial)).toEqual({ 'unit-1.antielitizam': 'prisutno', 'unit-1.intenzitet': 'uncoded:missing', 'unit-2.antielitizam': 'uncoded:missing', 'unit-2.intenzitet': 'uncoded:missing' })
    const broken = parseCodingResponse('Kodovi su: prisutno, odsutno.', CONTEXT)
    expect(broken.fatal).toBe('invalid_json')
    expect(new Set(Object.values(cells(broken)))).toEqual(new Set(['uncoded:parse_error']))
    expect(parseCodingResponse(JSON.stringify({ codes: VALID.codes, note: 'x' }), CONTEXT).fatal).toBe('schema')
  })
})

describe('arbitration, extraction and codebook responses', () => {
  const items = [{ ref: 'd1', unitId: 'unit-1', variable: 'antielitizam', unitText: BATCH[0].text, a: { value: 'prisutno', quote: 'Korumpirana elita' }, b: { value: 'odsutno', quote: 'narod će pobijediti' } }]

  it('arbiter may only pick coder A, coder B or undetermined, with a verbatim quote', () => {
    const ok = parseArbitrationResponse('{"decisions":[{"item":"d1","value":"prisutno","quote":"Korumpirana elita nas"}]}', { items, codebook: codebook() })
    expect(ok.decisions.map((item) => item.value)).toEqual(['prisutno'])
    const fabricated = parseArbitrationResponse('{"decisions":[{"item":"d1","value":"prisutno","quote":"Elita je kriva"}]}', { items, codebook: codebook() })
    expect(fabricated.unresolved).toEqual([{ ref: 'd1', reason: 'quote_not_verbatim' }])
    const third = parseArbitrationResponse('{"decisions":[{"item":"d1","value":"djelomicno","quote":"Korumpirana elita"}]}', { items, codebook: codebook() })
    expect(third.unresolved).toEqual([{ ref: 'd1', reason: 'unknown_code' }])
    expect(parseArbitrationResponse('nije json', { items, codebook: codebook() }).unresolved).toEqual([{ ref: 'd1', reason: 'parse_error' }])
  })

  it('extraction keeps only {quote, offset} entries', () => {
    const result = parseExtractResponse('{"units":[{"quote":"a b c","offset":3},{"quote":"x","offset":-1},{"quote":"y","offset":null,"speaker":"Vođa"}]}')
    expect(result.proposals).toEqual([{ quote: 'a b c', offset: 3 }])
    expect(result.invalid).toEqual([1, 2])
  })

  it('codebook response goes through strict JSON and validation', () => {
    expect(parseCodebookResponse('```json\n' + JSON.stringify(rawCodebook()) + '\n```', { knownSourceIds: SOURCES }).ok).toBe(true)
    expect(parseCodebookResponse('Prijedlog: ' + JSON.stringify(rawCodebook()), { knownSourceIds: SOURCES }).ok).toBe(false)
    expect(parseCodebookResponse(JSON.stringify(rawCodebook()), { knownSourceIds: new Set(['I1']) }).ok).toBe(false)
  })
})
