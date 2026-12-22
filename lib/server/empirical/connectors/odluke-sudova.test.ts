// Odluke sudova: isključeno bez varijable i bez retka registra. Sve odluke i odgovori ispod su IZMIŠLJENI, ništa nije preuzeto s odluke.sudovi.hr.
import { describe, expect, it } from 'vitest'

import { legalReference } from '../../../academic/legal-source'
import { evaluateSourceAccess, SOURCE_REGISTER, type SourcePolicyRow, type SourceRegister } from '../../../empirical/source-policy'
import { COURT_DECISIONS_FLAG, courtDecisionsEnabled, courtDecisionSource, fetchCourtDecision } from './odluke-sudova'
import { testContext } from './testing'

const REF = { court: 'Izmišljeni sud', caseNumber: 'Izm 1/2020-2', date: '2020-03-05', url: 'https://odluke.sudovi.hr/izmisljeno/1' }
const HTML = { headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<html><head><title>x</title></head><body><script>1</script><h1>PRESUDA</h1><p>Izmišljena&nbsp;izreka.</p></body></html>' }
const ROBOTS = { headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /zabranjeno/' }
const ROUTES = { [REF.url]: HTML, 'https://odluke.sudovi.hr/robots.txt': ROBOTS }
const ENV = { KATEDRA_CONTACT_EMAIL: 'kontakt@katedra.test' }
const ON = { ...ENV, [COURT_DECISIONS_FLAG]: 'true' }

/** Registar kakav bi bio nakon potvrde uvjeta (samo za test): novi redak s automatskim pristupom. */
const row = SOURCE_REGISTER.rows.find((item) => item.id === 'odluke-sudovi') as SourcePolicyRow
const CONFIRMED: SourceRegister = { ...SOURCE_REGISTER, rows: [...SOURCE_REGISTER.rows, { ...row, verifiedAt: '2027-01-10', access: { ...row.access, automated: true, modes: ['html'], pathPrefixes: ['/'] } }] }

describe('odluke sudova su isključene', () => {
  it('bez varijable okoline nema nijednog zahtjeva, ni kad registar dopušta', async () => {
    for (const env of [ENV, { ...ENV, [COURT_DECISIONS_FLAG]: '1' }, { ...ENV, [COURT_DECISIONS_FLAG]: 'TRUE' }, { ...ENV, KATEDRA_EMPIRICAL_MODULE: 'true' }]) {
      const { ctx, log } = testContext(ROUTES, { env, register: CONFIRMED, asOf: '2027-02-01' })
      const got = await fetchCourtDecision(REF, ctx)
      expect(got).toMatchObject({ ok: false, log: { reason: 'module_disabled', code: 'court_decisions_disabled' } })
      expect(log).toEqual([])
    }
    expect(courtDecisionsEnabled({})).toBe(false)
  })

  it('s varijablom, ali sa stvarnim registrom, i dalje nema zahtjeva', async () => {
    const { ctx, log } = testContext(ROUTES, { env: ON, asOf: '2026-12-22' })
    expect(await fetchCourtDecision(REF, ctx)).toMatchObject({ ok: false, log: { reason: 'not_in_policy', code: 'student_only' } })
    expect(log).toEqual([])
    expect(evaluateSourceAccess(REF.url, { mode: 'html', env: { KATEDRA_EMPIRICAL_MODULE: 'true' }, asOf: '2026-12-22' })).toMatchObject({ allowed: false, reason: 'student_only' })
    expect(row.note).toMatch(/robots\.txt nije potvrđen/)
  })

  it('kontrola: varijabla i potvrđen redak zajedno dohvaćaju, uz robots.txt i razmak od jedne sekunde', async () => {
    const { ctx, log, sleeps } = testContext(ROUTES, { env: ON, register: CONFIRMED, asOf: '2027-02-01' })
    const got = await fetchCourtDecision(REF, ctx)
    if (got.ok !== true) throw new Error('dohvat nije uspio')
    expect(got.text).toBe('PRESUDA\nIzmišljena izreka.')
    expect(got.attribution).toContain('odluke.sudovi.hr')
    expect(log.map((entry) => entry.url)).toEqual(['https://odluke.sudovi.hr/robots.txt', REF.url])
    expect(sleeps).toEqual([1000])
  })

  it('robots.txt koji brani stranicu zaustavlja dohvat', async () => {
    const url = 'https://odluke.sudovi.hr/zabranjeno/1'
    const { ctx, log } = testContext({ ...ROUTES, [url]: HTML }, { env: ON, register: CONFIRMED, asOf: '2027-02-01' })
    expect(await fetchCourtDecision({ ...REF, url }, ctx)).toMatchObject({ ok: false, log: { reason: 'robots_disallowed' } })
    expect(log.map((entry) => entry.url)).toEqual(['https://odluke.sudovi.hr/robots.txt'])
  })
})

describe('navod izvora u popisu literature', () => {
  it('odluka ima naziv, bazu i poveznicu; drugi pravni izvor ostaje bez poveznice', () => {
    expect(legalReference(courtDecisionSource(REF))).toBe('Izmišljeni sud, Izm 1/2020-2, 5. 3. 2020. (2020) Sudska praksa RH (odluke.sudovi.hr), https://odluke.sudovi.hr/izmisljeno/1.')
    expect(legalReference({ title: 'Izmišljeni pravilnik', type: 'legal', year: '2020', urlOrDoi: 'https://example.org/1' })).toBe('Izmišljeni pravilnik (2020).')
  })
})
