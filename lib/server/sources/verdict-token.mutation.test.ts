// Mutacijski gard nad potpisom presude probira (sigurnost, odluka vlasnika 2026-12-12: 0 % nerelevantnih izvora).
// Svaka izmjena polja koje potpis veže (korisnik, projekt, tema, id, naslov, godina, porijeklo, presuda, model, vrijeme,
// sam potpis, ključ) mora oboriti provjeru; izmjena koja ne mijenja značenje (razmaci, interpunkcija, velika slova u
// naslovu rada) ne smije. Bez ovoga izmijenjeni klijent mogao bi "probrati" izvor koji model nije prihvatio.
import { describe, expect, it } from 'vitest'

import { screenedSource, TEST_BINDING, TEST_SCREENING_KEY } from './__fixtures__/signed-screen'
import { admitSources, screeningKey, signScreenAnswer, verifyVerdict, type VerdictBinding } from './verdict-token'
import type { ManuscriptSourceV1 } from '../../manuscript/types'

const TITLE = 'Intergovernmentalizam i zajednička vanjska politika EU'
const BIND: VerdictBinding = { ...TEST_BINDING, title: TITLE }
const source: ManuscriptSourceV1 = { id: 'doi:10.1000/x1', title: 'Liberal intergovernmentalism', year: '1993', origin: 'registry', verified: false }
const good = screenedSource(source, TITLE)
const token = good.screening!.token

const swapPayload = (field: 'd' | 'm' | 'at', value: string) => {
  const [prefix, payload, mac] = token.split('.')
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, string>
  return `${prefix}.${Buffer.from(JSON.stringify({ ...data, [field]: value })).toString('base64url')}.${mac}`
}

describe('potpis presude probira', () => {
  it('čista osnovica: valjan token vrijedi i izvor prolazi', () => {
    expect(verifyVerdict(TEST_SCREENING_KEY, BIND, good, token)).toMatchObject({ d: 'yes' })
    expect(admitSources({ title: TITLE, sources: [good] }, TEST_BINDING, TEST_SCREENING_KEY)).toEqual({ ok: true, overrides: [] })
  })

  it('razmaci, interpunkcija i velika slova u naslovu rada ne mijenjaju temu', () => {
    for (const title of [`  ${TITLE.toUpperCase()}  `, TITLE.replace(/ /g, '  '), `${TITLE}.`, TITLE.replace('i zajednička', 'i, zajednička')]) {
      expect(verifyVerdict(TEST_SCREENING_KEY, { ...BIND, title }, good, token), title).not.toBeNull()
    }
  })

  const mutations: Array<[string, () => ReturnType<typeof verifyVerdict>]> = [
    ['drugi korisnik', () => verifyVerdict(TEST_SCREENING_KEY, { ...BIND, userId: 'user-2' }, good, token)],
    ['drugi projekt', () => verifyVerdict(TEST_SCREENING_KEY, { ...BIND, projectId: 'project-2' }, good, token)],
    ['druga tema', () => verifyVerdict(TEST_SCREENING_KEY, { ...BIND, title: 'Migracije i tržište rada' }, good, token)],
    ['drugi id izvora', () => verifyVerdict(TEST_SCREENING_KEY, BIND, { ...good, id: 'doi:10.1000/x2' }, token)],
    ['drugi naslov izvora', () => verifyVerdict(TEST_SCREENING_KEY, BIND, { ...good, title: 'Neofunctionalism' }, token)],
    ['druga godina izvora', () => verifyVerdict(TEST_SCREENING_KEY, BIND, { ...good, year: '1994' }, token)],
    ['drugo porijeklo', () => verifyVerdict(TEST_SCREENING_KEY, BIND, { ...good, origin: 'student' }, token)],
    ['presuda "ne" prepisana u "da"', () => verifyNoToYes()],
    ['drugi model', () => verifyVerdict(TEST_SCREENING_KEY, BIND, good, swapPayload('m', 'claude-opus'))],
    ['drugo vrijeme', () => verifyVerdict(TEST_SCREENING_KEY, BIND, good, swapPayload('at', '2027-01-01T00:00:00.000Z'))],
    ['promijenjen bajt potpisa', () => { const [p, d, m] = token.split('.'); const mac = Buffer.from(m, 'base64url'); mac[5] ^= 0x10; return verifyVerdict(TEST_SCREENING_KEY, BIND, good, `${p}.${d}.${mac.toString('base64url')}`) }],
    ['skraćen potpis', () => verifyVerdict(TEST_SCREENING_KEY, BIND, good, token.slice(0, -4))],
    ['drugi prefiks', () => verifyVerdict(TEST_SCREENING_KEY, BIND, good, token.replace(/^ks1/, 'ks2'))],
    ['drugi ključ', () => verifyVerdict(screeningKey({ SUPABASE_SERVICE_ROLE_KEY: 'drugi-kljuc' }) as Buffer, BIND, good, token)],
    ['potpis bez ključa izveden iz praznog teksta', () => verifyVerdict(TEST_SCREENING_KEY, BIND, good, `ks1.${token.split('.')[1]}.`)],
  ]

  /** Klijent koji presudu "ne" pokuša pretvoriti u "da" mijenjanjem podataka tokena. */
  function verifyNoToYes() {
    const rejected = screenedSource(source, TITLE, 'no').screening!.token
    const [p, d, m] = rejected.split('.')
    const data = JSON.parse(Buffer.from(d, 'base64url').toString('utf8')) as Record<string, string>
    return verifyVerdict(TEST_SCREENING_KEY, BIND, good, `${p}.${Buffer.from(JSON.stringify({ ...data, d: 'yes' })).toString('base64url')}.${m}`)
  }

  for (const [label, mutate] of mutations) {
    it(`mutacija obara provjeru: ${label}`, () => {
      expect(mutate()).toBeNull()
    })
  }

  it('nema ključa: izvori se ne koriste (unavailable), prazan popis prolazi', () => {
    expect(screeningKey({})).toBeNull()
    expect(screeningKey({ SUPABASE_SERVICE_ROLE_KEY: 'REPLACE_ME' })).toBeNull()
    expect(admitSources({ title: TITLE, sources: [good] }, TEST_BINDING, null)).toEqual({ ok: false, reason: 'unavailable' })
    expect(admitSources({ title: TITLE, sources: [] }, TEST_BINDING, null)).toEqual({ ok: true, overrides: [] })
  })
})

describe('pravila presude iz odgovora modela', () => {
  const candidates = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }, { id: 'd', title: 'D' }]
  const sign = (answer: unknown) => signScreenAnswer({ key: TEST_SCREENING_KEY, binding: BIND, candidates, answer: JSON.stringify(answer), model: 'm', at: 't' }).verdicts.map((v) => [v.id, v.verdict])

  it('"da" bez razloga je "možda"; dvostruka ocjena, nepoznata ocjena i id koji nije dan nemaju presudu', () => {
    expect(sign({ ocjene: [
      { id: 'a', ocjena: 'da', razlog: 'teorijski okvir rada' },
      { id: 'b', ocjena: 'da', razlog: 'ok' },
      { id: 'c', ocjena: 'da', razlog: 'prvi put' }, { id: 'c', ocjena: 'ne', razlog: 'drugi put' },
      { id: 'd', ocjena: 'svakako', razlog: 'nepoznato' },
      { id: 'x', ocjena: 'da', razlog: 'izmišljen kandidat' },
    ] })).toEqual([['a', 'yes'], ['b', 'maybe']])
  })

  it('negativna kontrola: jednoznačne ocjene s razlogom daju presudu svakom kandidatu', () => {
    expect(sign({ ocjene: candidates.map((c, i) => ({ id: c.id, ocjena: ['da', 'ne', 'mozda', 'da'][i], razlog: 'razlog dovoljno dug' })) }))
      .toEqual([['a', 'yes'], ['b', 'no'], ['c', 'maybe'], ['d', 'yes']])
  })
})

describe('studentov izvor i obrazloženje', () => {
  const mine: ManuscriptSourceV1 = { id: 'source-1', title: 'Intervju s diplomatom', origin: 'student', verified: false }
  const justification = 'Intervju je primarni izvor o pregovorima koje rad izravno analizira.'

  it('"ne" bez obrazloženja je odbijen, s obrazloženjem prolazi i ide u izjavu', () => {
    const blocked = screenedSource(mine, TITLE, 'no')
    expect(admitSources({ title: TITLE, sources: [blocked] }, TEST_BINDING, TEST_SCREENING_KEY)).toMatchObject({ ok: false, refused: [{ code: 'not_relevant' }] })
    const kept = { ...blocked, screening: { ...blocked.screening!, override: { justification, at: '' } } }
    expect(admitSources({ title: TITLE, sources: [kept] }, TEST_BINDING, TEST_SCREENING_KEY)).toEqual({ ok: true, overrides: [{ id: 'source-1', title: mine.title, verdict: 'no', justification }] })
    // Mutacija: prekratko obrazloženje ne vrijedi.
    const short = { ...blocked, screening: { ...blocked.screening!, override: { justification: 'Treba mi.', at: '' } } }
    expect(admitSources({ title: TITLE, sources: [short] }, TEST_BINDING, TEST_SCREENING_KEY).ok).toBe(false)
  })

  it('obrazloženje bez potpisane presude ne otključava izvor (izmijenjeni klijent ne može preskočiti probir)', () => {
    const forged = { ...mine, screening: { token: 'ks1.e30.AAAA', verdict: 'no' as const, reason: '', topicKey: '', at: '', override: { justification, at: '' } } }
    expect(admitSources({ title: TITLE, sources: [forged] }, TEST_BINDING, TEST_SCREENING_KEY)).toMatchObject({ ok: false, refused: [{ code: 'invalid' }] })
  })
})

describe('web pogodak bez potvrde registra (PR 138)', () => {
  const web: ManuscriptSourceV1 = { id: 'web:primjer.hr:abc123', title: 'Intergovernmentalizam u praksi', year: '2022', origin: 'registry', verified: false }
  const sign = (ocjena: string) => signScreenAnswer({ key: TEST_SCREENING_KEY, binding: BIND, candidates: [{ id: web.id, title: web.title, year: 2022 }], answer: JSON.stringify({ ocjene: [{ id: web.id, ocjena, razlog: 'teorijski okvir rada' }] }), model: 'm', at: 't' }).verdicts[0]

  it('potpis kandidata vrijedi za izvor u radu (Katedrin nalaz, isto porijeklo kao registar)', () => {
    const row = sign('da')
    expect(admitSources({ title: TITLE, sources: [{ ...web, screening: { token: row.token, verdict: 'yes', reason: '', topicKey: '', at: '' } }] }, TEST_BINDING, TEST_SCREENING_KEY)).toEqual({ ok: true, overrides: [] })
  })

  it('"ne" za web pogodak ne može se zadržati obrazloženjem (nije studentov izvor)', () => {
    const row = sign('ne')
    const kept = { ...web, screening: { token: row.token, verdict: 'no' as const, reason: '', topicKey: '', at: '', override: { justification: 'Ovaj izvor je ključan za analizu teme rada i mora ostati.', at: '' } } }
    expect(admitSources({ title: TITLE, sources: [kept] }, TEST_BINDING, TEST_SCREENING_KEY)).toMatchObject({ ok: false, refused: [{ code: 'not_relevant' }] })
  })
})

describe('potpis presude ne ovisi o bibliografskim podacima probira (postojeci tokeni ostaju valjani)', () => {
  const sign = (extra: Record<string, unknown>) => signScreenAnswer({ key: TEST_SCREENING_KEY, binding: BIND, candidates: [{ id: 'a', title: 'A', year: 2020, ...extra }], answer: JSON.stringify({ ocjene: [{ id: 'a', ocjena: 'da', razlog: 'teorijski okvir rada' }] }), model: 'm', at: 't' }).verdicts[0].token
  it('isti id, naslov, godina i porijeklo daju isti token s metapodacima i bez njih; druga godina ga mijenja (negativna kontrola)', () => {
    expect(sign({ authors: 'Horvat', venue: 'Acta', type: 'article', doi: true, language: 'hr' })).toBe(sign({}))
    expect(sign({ year: 2021 })).not.toBe(sign({}))
  })
})
