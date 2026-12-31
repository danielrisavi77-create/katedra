// Tvrde provjere benchmarka (RP12): nove deterministicke provjere (stil, brojke, argument, sazetak, pokrivenost) i pojas rubrike.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ObranjeniCase } from './case'
import { manuscriptMarkdown, runHardChecks, type HardChecksExtras, type ObranjeniManuscript } from './checks'

const DIR = join(__dirname, '../../../tests/fixtures/katedra-pkg')
const text = (name: string) => readFileSync(join(DIR, name), 'utf8')
const pack = JSON.parse(text('plan-pokrivenost.json')) as { plan: HardChecksExtras['plan']; sources: ObranjeniManuscript['sources']; passages: HardChecksExtras['passages'] }

function parse(md: string, sources: ObranjeniManuscript['sources'] = []): ObranjeniManuscript {
  const sections = md.split(/^# /m).filter(Boolean).map((part) => { const [title, ...rest] = part.split('\n'); return { title: title.trim(), text: rest.join('\n').trim() } })
  return { sections, sources }
}
const CASE = { wordCount: { min: 0, max: 100000 } } as unknown as ObranjeniCase
const SPEC = { sections: [], minSources: { total: 0 } }
const EXCL = { titles: [], authors: [], identifiers: [] } as never
const run = (m: ObranjeniManuscript, extras?: HardChecksExtras) => runHardChecks(m, CASE, SPEC, EXCL, extras)
const failed = (r: ReturnType<typeof run>) => r.checks.filter((c) => !c.ok).map((c) => c.name)

describe('runHardChecks: detalj pada navodi što je palo (benchmark runda 3)', () => {
  const sec = (title: string, body: string) => ({ title, text: body })
  it('lint: pravilo, poglavlje i odlomak greške; rubrika: dimenzija i dokaz', () => {
    const m: ObranjeniManuscript = {
      sections: [sec('1. Uvod', 'Ovaj rad bavi se temom.'), sec('2. Razrada', 'Ugovor (SL C 202, 7.6.2016.) Službeni list C 202: 13-45.')],
      sources: [],
    }
    const r = run(m)
    const lint = r.checks.find((c) => c.name === 'linter: bez grešaka')
    expect(lint?.ok).toBe(false)
    expect(lint?.detail).toMatch(/2 grešaka/)
    expect(lint?.detail).toMatch(/datum-razmaci \[2. Razrada\] „7\.6\.2016\.”/)
    expect(lint?.detail).toMatch(/raspon-spojnica \[2. Razrada\] „13-45”/)
    const rubric = r.checks.find((c) => c.name === 'specifikacija: bez pada rubrike')
    expect(rubric?.ok).toBe(false)
    expect(rubric?.detail).toMatch(/nalaza razine fail \(\w+: /)
  })
  it('negativna kontrola: čist tekst nema detalj ni grešku lintera', () => {
    const r = run({ sections: [sec('1. Uvod', 'Ugovor (SL C 202, 7. 6. 2016.) Službeni list C 202: 13–45.')], sources: [] })
    expect(r.checks.find((c) => c.name === 'linter: bez grešaka')).toMatchObject({ ok: true, detail: '' })
  })
})

describe('runHardChecks: nove determinističke provjere', () => {
  it('zdrav rad nema HARD nalaz stila, brojki, argumenta ni sažetka', () => {
    const r = run(parse(text('zdravi-rad.md')))
    expect(failed(r).filter((n) => /^(stil|brojke|argument|sazetak)/.test(n))).toEqual([])
    expect(r.counts.hardFindings).toBe(0)
    expect(r.skipped.filter((k) => !k.startsWith('pokrivenost'))).toEqual([])
  })

  it('negativna kontrola: meta-napomena usred proze je HARD nalaz stila i obara slučaj', () => {
    const r = run(parse(text('bolesni-rad.md')))
    expect(failed(r)).toContain('stil: bez HARD nalaza')
    expect(r.ok).toBe(false)
    expect(r.checks.find((c) => c.name === 'stil: bez HARD nalaza')?.detail).toContain('meta-napomena')
    expect(r.counts.hardFindings).toBeGreaterThanOrEqual(1)
  })

  it('SIGNAL se navodi, ali ne obara: "p = 0,32 ... značajno" ide u signale, ne u pad brojki', () => {
    const r = run(parse(text('bolesni-rad.md')))
    expect(r.signals.some((s) => s.source === 'brojke' && s.id === 'statistika-proturjecje')).toBe(true)
    expect(failed(r)).not.toContain('brojke: bez HARD nalaza')
    expect(r.counts.signalFindings).toBe(r.signals.filter((s) => s.id !== 'rubrika-pojas').length)
  })

  it('negativna kontrola: ista provjera nad čistim tekstom nema signal proturječja p-vrijednosti', () => {
    const r = run(parse(text('zdravi-rad.md')))
    expect(r.signals.some((s) => s.id === 'statistika-proturjecje')).toBe(false)
  })

  it('rad bez proznog teksta: provjera koja se nije mogla provesti pada i ulazi u skipped, ne prolazi', () => {
    const r = run({ sections: [{ title: 'Uvod', text: '' }], sources: [] })
    expect(failed(r)).toContain('argument: provedena')
    expect(r.skipped.some((s) => s.startsWith('argument'))).toBe(true)
  })

  it('manuscriptMarkdown daje naslov razine 1 po dijelu', () => {
    expect(manuscriptMarkdown({ sections: [{ title: ' Uvod ', text: 'x' }] })).toBe('# Uvod\n\nx')
  })
})

describe('runHardChecks: pokrivenost poglavlja', () => {
  const written = (title: string, words: number) => ({ title, text: Array.from({ length: words }, () => 'riječ').join(' ') })
  const manuscript = (sections: Array<{ title: string; text: string }>): ObranjeniManuscript => ({ sections, sources: pack.sources })

  it('bez plana pokrivenost nije izmjerena: stoji u skipped i nema provjere "pokrivenost"', () => {
    const r = run(manuscript([written('Analiza', 50)]))
    expect(r.skipped.some((s) => s.startsWith('pokrivenost'))).toBe(true)
    expect(r.checks.some((c) => c.name.startsWith('pokrivenost'))).toBe(false)
    expect(r.coverage).toEqual([])
  })

  it('presude po poglavlju: samo metapodaci daje treba_autora, sažetak uz odlomke smanjen_opseg, odlomci dovoljno', () => {
    const r = run(manuscript([]), { plan: pack.plan, passages: pack.passages })
    expect(r.coverage.map((c) => [c.title, c.verdict])).toEqual([['Teorijski okvir', 'treba_autora'], ['Analiza', 'smanjen_opseg'], ['Rasprava', 'dovoljno']])
  })

  it('HARD: poglavlje s presudom treba_autora napisano u punom opsegu obara slučaj', () => {
    const r = run(manuscript([written('Teorijski okvir', 400)]), { plan: pack.plan, passages: pack.passages })
    expect(failed(r)).toContain('pokrivenost: bez HARD nalaza')
    expect(r.checks.find((c) => c.name === 'pokrivenost: bez HARD nalaza')?.detail).toContain('treba_autora')
  })

  it('negativna kontrola: isto poglavlje zaustavljeno (kratko) ne obara; izvor s odlomkom podiže presudu', () => {
    const stopped = run(manuscript([written('Teorijski okvir', 20)]), { plan: pack.plan, passages: pack.passages })
    expect(failed(stopped)).not.toContain('pokrivenost: bez HARD nalaza')
    const withPassage = run(manuscript([written('Teorijski okvir', 400)]), {
      plan: pack.plan,
      passages: [...(pack.passages ?? []), { sourceId: 's-metapodaci-1', pageLabel: '3', pageKind: 'printed', passage: 1, text: 'o' }, { sourceId: 's-metapodaci-2', pageLabel: '4', pageKind: 'printed', passage: 1, text: 'o' }],
    })
    expect(withPassage.coverage[0].verdict).toBe('dovoljno')
    expect(failed(withPassage)).not.toContain('pokrivenost: bez HARD nalaza')
  })

  // Prvi živi test (fpzg-populizam-2024): Sažetak (470 riječi) i Summary (464) bili su HARD "treba_autora" jer im plan
  // ne navodi izvore. Sažetak se provjerava protiv rada, ne protiv izvora (katedra-pkg pisanje_dokument.md §3.0b).
  it('sažetak, summary i literatura nisu predmet pokrivenosti: napisani bez izvora ne obaraju slučaj', () => {
    const apparatus = [{ title: 'Sažetak', pages: 1 }, { title: 'Summary', pages: 1 }, { title: 'Literatura', pages: 1 }, { title: 'Prilog 1', role: 'prilozi', pages: 1 }]
    const plan = { chapters: [...(pack.plan?.chapters ?? []), ...apparatus] }
    const r = run(manuscript([written('Sažetak', 470), written('Summary', 464), written('Literatura', 745), written('Prilog 1', 300)]), { plan, passages: pack.passages })
    expect(failed(r)).not.toContain('pokrivenost: bez HARD nalaza')
    expect(r.coverage.map((c) => c.title)).toEqual(['Teorijski okvir', 'Analiza', 'Rasprava'])
    expect(r.signals.filter((s) => s.source === 'pokrivenost' && /Sažetak|Summary|Literatura|Prilog/.test(s.message))).toEqual([])
  })

  it('negativna kontrola: poglavlje razrade bez izvora u planu i dalje je HARD treba_autora kad je napisano', () => {
    const plan = { chapters: [...(pack.plan?.chapters ?? []), { title: 'Sažetak', pages: 1 }, { title: 'Studija slučaja', pages: 3 }] }
    const r = run(manuscript([written('Sažetak', 470), written('Studija slučaja', 400)]), { plan, passages: pack.passages })
    const detail = r.checks.find((c) => c.name === 'pokrivenost: bez HARD nalaza')?.detail ?? ''
    expect(detail).toContain('[Studija slučaja]')
    expect(detail).not.toContain('[Sažetak]')
  })

  it('SIGNAL: smanjen opseg i prekoračenje preporučenog opsega idu u signale, ne u pad', () => {
    const r = run(manuscript([written('Analiza', 1500)]), { plan: pack.plan, passages: pack.passages })
    expect(r.signals.filter((s) => s.source === 'pokrivenost').map((s) => s.id)).toContain('pokrivenost-opseg-iznad-gradje')
    expect(failed(r)).not.toContain('pokrivenost: bez HARD nalaza')
  })
})

describe('runHardChecks: pojas rubrike iz artefakata', () => {
  it('bez artefakata ključni kriterij daje nepoznato, a signal pojasa je naveden', () => {
    const r = run(parse(text('zdravi-rad.md')))
    expect(r.band.pojas).toBe('nepoznato')
    expect(r.signals.some((s) => s.id === 'rubrika-pojas' && s.message.includes('nepoznato'))).toBe(true)
  })

  it('negativna kontrola: dodani artefakti ključnih kriterija mijenjaju pojas', () => {
    const base = run(parse(text('zdravi-rad.md')))
    const artifacts = { zadatak: { stanje: 'ok' }, evidence_gate: { stanje: 'ok' } } as never
    const withArtifacts = run(parse(text('zdravi-rad.md')), { artifacts })
    expect(withArtifacts.band.drzi.length).toBeLessThanOrEqual(base.band.drzi.length)
  })
})

describe('runHardChecks: najmanji broj knjiga iz profila (nalaz testa 5: FPZG 0 od 3)', () => {
  const NAME = 'izvori: najmanji broj knjiga (profil)'
  const AUTHORS = ['Horvat', 'Kovač', 'Babić', 'Jurić']
  const check = (types: Array<string | undefined>, books: number | null, cited = types.length) => runHardChecks({
    sections: [{ title: '1. Uvod', text: AUTHORS.slice(0, cited).map((a) => `Tvrdnja (${a}, 2020).`).join(' ') || 'Tekst.' }],
    sources: types.map((type, i) => ({ id: `s${i}`, title: `Rad ${i}`, authors: `${AUTHORS[i]}, A.`, year: '2020', ...(type ? { type } : {}) })),
  }, CASE, { sections: [], minSources: { total: 0, books } }, EXCL).checks.find((c) => c.name === NAME)
  it('rad bez knjiga pada s brojkama; knjige i poglavlja se broje', () => {
    expect(check(['article', 'article'], 3)?.detail).toContain('knjige 0 od 3 citiranih')
    expect(check(['book', 'chapter', 'book', 'article'], 3)).toMatchObject({ ok: true })
  })
  it('knjiga koja stoji samo na popisu, a tekst je ne citira, ne broji se', () => {
    expect(check(['book', 'chapter', 'book'], 3, 2)?.detail).toContain('knjige 2 od 3 citiranih (knjiga na popisu 3; izvora citirano 2 od 3 na popisu; necitirani: Rad 2)')
  })
  it('negativna kontrola: profil bez zahtjeva i rukopis bez vrsta izvora nemaju provjeru', () => {
    expect(check(['article'], null)).toBeUndefined()
    expect(check([undefined, undefined], 3)).toBeUndefined()
  })
})

it('broji urlOrDoi i otkriva izuzeti URN i uz zaseban URL', () => {
  const m = parse('# Uvod\nTekst.', [
    { id: 'a', title: 'Prvi', urlOrDoi: '10.1234/5678' },
    { id: 'b', title: 'Drugi', url: 'https://example.org', urlOrDoi: 'https://urn.nsk.hr/urn:nbn:hr:168:434704' },
  ])
  const r = runHardChecks(m, CASE, SPEC, { identifiers: ['urn:nbn:hr:168:434704'] })
  expect(r.counts).toMatchObject({ sourcesWithLocator: 2, leakedSources: 1 })
})
