import { describe, expect, it } from 'vitest'
import { chapterEntry, renderMarkdown, type CaseEntry } from './report'

const base = { label: 't', generatedAt: '2026-12-12', mode: 'datoteke', cases: [] as CaseEntry[] }
const entry = (hard: CaseEntry['hard']): CaseEntry => ({ id: 'c1', profileId: 'p', status: 'izmjereno', hard })

describe('renderMarkdown: signali determinističkih provjera', () => {
  it('SIGNAL, pojas i preskočena provjera idu u izvješće; pad HARD ostaje u stupcu tvrdih provjera', () => {
    const md = renderMarkdown({ ...base, cases: [entry({ ok: false, failed: ['stil: bez HARD nalaza (meta-napomena)'], counts: {}, band: '4 (drži: Izvori)', signals: [{ source: 'brojke', id: 'statistika-proturjecje', message: 'p = 0,32 opisano kao značajno' }, { source: 'rubrika', id: 'rubrika-pojas', message: 'pojas 4' }], skipped: ['pokrivenost: nema plana'] })] })
    expect(md).toContain('pale (stil: bez HARD nalaza (meta-napomena))')
    expect(md).toContain('## Signali determinističkih provjera (savjetodavno)')
    expect(md).toContain('- pojas rubrike iz artefakata: 4 (drži: Izvori)')
    expect(md).toContain('- [brojke] statistika-proturjecje: p = 0,32 opisano kao značajno')
    expect(md).toContain('- PRESKOČENO: pokrivenost: nema plana')
    expect(md).not.toContain('rubrika-pojas')
  })

  it('negativna kontrola: bez signala i preskočenih provjera nema odjeljka', () => {
    const md = renderMarkdown({ ...base, cases: [entry({ ok: true, failed: [], counts: {} })] })
    expect(md).not.toContain('Signali determinističkih provjera')
  })

  it('bez pojasa u unosu signal pojasa ostaje vidljiv', () => {
    const md = renderMarkdown({ ...base, cases: [entry({ ok: true, failed: [], counts: {}, signals: [{ source: 'rubrika', id: 'rubrika-pojas', message: 'pojas nepoznato' }] })] })
    expect(md).toContain('[rubrika] rubrika-pojas: pojas nepoznato')
  })
})

describe('renderMarkdown: otkrivanje izvora', () => {
  const web = { mode: 'Web pretraga u benchmarku ide kroz pretplatnički alat WebSearch agenta petlje (model claude-haiku-5-5), NE kroz API alat web_search', model: 'claude-haiku-5-5', queries: ['a b', 'c d'], searches: 2, overLimit: 0, results: 14, hits: 6, rejected: 1, confirmed: 4, titles: [] }
  it('web pretraga nosi oznaku nacina (pretplatnicki alat, ne API), a probir oznaku bez potpisa', () => {
    const md = renderMarkdown({ ...base, cases: [{ ...entry(undefined), sources: { concepts: 'claude-haiku-5-5', web, screening: 'Probir modelom bez potpisa presuda', accepted: 12 } }] })
    expect(md).toContain('## Otkrivanje izvora (kao u produkciji)')
    expect(md).toContain('NAČIN WEB PRETRAGE: Web pretraga u benchmarku ide kroz pretplatnički alat WebSearch')
    expect(md).toContain('2 pretraga, 14 rezultata, 6 prihvaćenih pogodaka, 1 odbačenih')
    expect(md).toContain('potvrđeno u registru 4')
    expect(md).toContain('izvora u radu nakon probira: 12')
  })
  it('kvote profila: manjak s brojkama i udio dopune vidljivi su u izvjescu; ispunjene kvote ne upozoravaju', () => {
    const render = (quotas: NonNullable<NonNullable<CaseEntry['sources']>['quotas']>) => renderMarkdown({ ...base, cases: [{ ...entry(undefined), sources: { concepts: null, web: null, screening: 'x', accepted: 25, quotas } }] })
    const bad = render({ shortfalls: ['knjige 4 od 8 (omjer vrsta izvora za struku)'], confirmed: { need: 25, have: 8 } })
    expect(bad).toContain('KVOTE PROFILA: manjak: knjige 4 od 8')
    expect(bad).toContain('potvrđeno 8 od najmanje 25 izvora')
    const good = render({ shortfalls: [], confirmed: { need: 25, have: 25 } })
    expect(good).toContain('KVOTE PROFILA: ispunjene')
    expect(good).not.toContain('UPOZORENJE')
  })
  it('web pogoci koji nisu usli na popis imaju razlog u izvješću; bez njih retka nema', () => {
    const md = (webDropped: Array<{ title: string; url: string; reason: string }>) => renderMarkdown({ ...base, cases: [{ ...entry(undefined), sources: { concepts: null, web, screening: 'x', accepted: 1, webDropped } }] })
    const out = md([{ title: 'Rad\nbez autora', url: 'https://x.org/a', reason: 'pravilo isključivanja: bez autora' }])
    expect(out).toContain('- WEB POGOCI IZVAN POPISA (1):\n  - Rad bez autora: pravilo isključivanja: bez autora (https://x.org/a)')
    expect(md([])).not.toContain('IZVAN POPISA')
  })
  it('upozorava kad je agent premasio granicu pretraga; bez podataka nema odjeljka', () => {
    const md = renderMarkdown({ ...base, cases: [{ ...entry(undefined), sources: { concepts: null, web: { ...web, overLimit: 3 }, screening: 'x', accepted: 1 } }] })
    expect(md).toContain('UPOZORENJE: agent je izveo 3 pretraga više')
    expect(renderMarkdown({ ...base, cases: [entry(undefined)] })).not.toContain('Otkrivanje izvora')
  })
})

describe('oznaka u tekstu i stanje poglavlja', () => {
  const entry = (severity: 'vazno' | 'sitno') => chapterEntry({
    title: 'Teorijski dio', steps: [], written: true, checks: null, citationCheck: 'provedena',
    openCitations: [{ id: 'n1', quote: 'Definicija [TREBA IZVOR].', problem: 'oznaka', note: 'Čeka izvor.', severity, origin: 'local', located: true }],
  })

  it('[TREBA IZVOR] drži poglavlje otvorenim i kad ga AI provjera ne ponovi', () => {
    expect(entry('vazno')).toMatchObject({ verified: false, status: 'otvorene tvrdnje', hard: [{ id: 'citat-oznaka' }] })
  })

  it('negativna kontrola: [PROVJERI STR.] je sitna oznaka i ne otvara tvrdnju', () => {
    expect(entry('sitno').hard).toEqual([])
  })
})

it('prikazuje raspon PDF-a bez izmišljanja rezultata za nepoznate granice', () => {
  const similarity = { coverage: 0, longestRun: 0, flagged: false, pdfRange: { first: 7, last: 64, total: 65 } }
  const md = renderMarkdown({ ...base, cases: [{ ...entry(undefined), similarity }] })
  expect(md).toContain('| c1 | 7–64 od 65 | - | - | - | - |')
})

it('odvaja usporedbu teksta od suda i čuva tablicu kod više naslova', () => {
  const c: CaseEntry = { ...entry({ ok: false, failed: ['A | B'], counts: {} }), status: 'preskoceno', similarity: { coverage: 0, longestRun: 0, flagged: false, body: { draftWords: 90, originalWords: 100, coverage: 0, longestRun: 0 } } }
  const md = renderMarkdown({ ...base, cases: [c, entry(undefined)] })
  expect(md).toContain('Uspoređeno s izvornikom 1/2. Prepoznate granice obaju glavnih tekstova 1/2. Valjan sud u paru 0/2.')
  expect(md).toContain('uspoređeno (bez suda)')
  expect(md).toContain('A \\| B')
})
