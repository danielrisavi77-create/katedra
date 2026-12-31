import { expect, it } from 'vitest'
import { auditSources } from './source-audit'

it('requires a separate registry record matching the manuscript, not a supplied flag or URL', async () => {
  const source = { id: 'a', title: 'Politika', authors: 'Horvat, Ana', year: '2021', urlOrDoi: 'https://doi.org/10.1000/a', verified: true }
  expect((await auditSources([source]))[0].verified).toBe(false)
  const checkedAt = '2026-01-01T00:00:00Z'
  const results = await auditSources([source, { ...source, authors: '' }, { ...source, year: '2020' }], {
    'https://api.crossref.org/works/10.1000%2fa': { checkedAt, body: { message: {
      DOI: '10.1000/a', ...{ title: ['Politika'], author: [{ family: 'Horvat', given: 'Ana' }], issued: { 'date-parts': [[2021]] } },
    } } },
  })
  expect(results.map((r) => r.verified)).toEqual([true, false, false])
  expect(results[0]).toMatchObject({ verification: { checkedAt }, claimSupport: 'not_checked' })
})

it('matches a Croatian act only against the correct issue, authority and ELI', async () => {
  const url = 'https://narodne-novine.nn.hr/clanci/sluzbeni/2007_06_58_1863.html'
  const title = 'Zakon o volonterstvu'
  const act = { title, authority: 'HRVATSKI SABOR', eli: 'https://narodne-novine.nn.hr/eli/sluzbeni/2007/58/1863', checkedAt: '2026-01-01T00:00:00Z' }
  const s = { title: title + ', NN 58/07', year: '2007', authors: 'Hrvatski sabor', urlOrDoi: url }
  const results = await auditSources([s, { ...s, title }, { ...s, authors: 'Vlada' }, { ...s, title: title + ', NN 59/07' }], {}, { [url]: act })
  expect(results.map((r) => r.verified)).toEqual([true, true, false, false])
  expect((await auditSources([s], {}, { [url]: { ...act, eli: act.eli + '1' } }))[0].verified).toBe(false)
})
