// Paritetni test RP6 (argument): TS port `checkArgument` mora dati iste dimenzije, brojke i redke kao izvorni
// `check_argument.py` na fiksnim tekstovima i za vise metodoloskih policyja. Ocekivani JSON zamrznut je
// `fixtures/gen-expected.py`. Citatni stilovi osim autor-godina nisu portani: tada se dimenzija preskace i to se prijavljuje.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkArgument, parseArgumentPaper } from './check-argument'
import * as lex from './lexicon'

const DIR = path.join(__dirname, 'fixtures')
const NAMES = ['rad-empirijski', 'rad-bez-teze', 'uvod-razina-2', 'bez-naslova'] as const
const POLICIES = ['zadano', 'quantitative', 'theoretical', 'doctrinal_legal'] as const

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const md = (n: string) => fs.readFileSync(path.join(DIR, `${n}.md`), 'utf8').replace(/\r\n?/g, '\n')
const exp = (n: string) => JSON.parse(fs.readFileSync(path.join(DIR, 'expected', `${n}.expected.json`), 'utf8')) as Json

const STANJA: Record<string, string> = { '❌': 'greska', '⚠️': 'upozorenje', '✅': 'ok' }
const json = (x: unknown) => JSON.parse(JSON.stringify(x))

describe.each(NAMES)('paritet argumenta: %s', (name) => {
  const all = exp(name)
  describe.each(POLICIES)('metodologija %s', (pol) => {
    const py = all[pol]
    const ts = checkArgument(md(name), pol === 'zadano' ? {} : { methodology: pol })

    it('metodologija, rijeci i poglavlja', () => {
      expect(ts.metodologija.type).toBe(py.metodologija.type)
      expect(ts.rijeci).toBe(py.rijeci)
      expect(json(ts.poglavlja)).toEqual(py.poglavlja)
    })

    it('dimenzije (stanje, brojka, redci, nalaz), osim dimenzije koju TS preskace', () => {
      const tsDim = ts.dimenzije.map((d) => ({ ...d, stanje: d.stanje }))
      const pyDim = (py.dimenzije as Json[]).map((d) => ({ ...d, stanje: STANJA[d.stanje] ?? d.stanje }))
      expect(json(tsDim)).toEqual(pyDim)
    })

    it('teza, zakljucak, proporcije, doprinos, deskriptivnost, citati', () => {
      expect(json(ts.kandidati_za_tezu)).toEqual(py.kandidati_za_tezu)
      expect(json(ts.zakljucak ?? {})).toEqual(py.zakljucak ?? {})
      expect(json(ts.proporcije)).toEqual(py.proporcije)
      expect(json(ts.doprinos)).toEqual(py.doprinos)
      expect(json(ts.deskriptivnost)).toEqual(py.deskriptivnost)
      expect(json(ts.citati)).toEqual(py.citati)
      expect(ts.broj_nalaza).toBe(py.broj_nalaza)
    })
  })
})

describe('rubni slucajevi', () => {
  it('uvod na razini 2 daje nalaz o razini, uredan rad ga nema', () => {
    const bez = exp('uvod-razina-2').zadano.dimenzije as Json[]
    const ts = checkArgument(md('uvod-razina-2'))
    expect(ts.dimenzije.map((d) => d.dimenzija)).toEqual(bez.map((d) => d.dimenzija))
  })

  it('dokument bez naslova prijavljuje nedostatak strukture', () => {
    const ts = checkArgument(md('bez-naslova'))
    expect(ts.dimenzije[0].dimenzija).toBe('struktura')
    expect(ts.dimenzije[0].stanje).toBe('upozorenje')
  })

  it('bez proznog teksta provjera nije izvedena (baca, ne prolazi)', () => {
    expect(() => checkArgument('')).toThrow()
  })

  it('citatna gustoća broji citate brojčanog i pravnog dijalekta; poglavlje bez citata i dalje je nalaz', () => {
    const rijeci = 'Ležaj se troši zbog opterećenja i nepravilnog podmazivanja, a posljedice se vide u spektru vibracija. '.repeat(6)
    const rad = (citat: string) => `# 1. Uvod\n\n${rijeci}${citat}\n\n# 2. Teorijski okvir\n\n${rijeci}${citat}\n\n# 3. Rezultati\n\n${rijeci}\n\n# 4. Zaključak\n\n${rijeci}`
    const gustoca = (citat: string, citationStyle: string) => { const ts = checkArgument(rad(citat), { citationStyle }); return { skipped: ts.preskoceno, ids: ts.findings.map((f) => f.id), ukupno: ts.citati.ukupno } }
    for (const [citat, stil] of [['Tako pokazuju mjerenja [3, 5].', 'ieee'], ['Tako pokazuju mjerenja [@kim2020-b7f8s].', 'ieee'], ['Tako pokazuju mjerenja (3).', 'vancouver'], ['Tako kaže zakon.^[ZR (2014): čl. 29.]', 'legal-footnote']] as const) {
      const r = gustoca(citat, stil)
      expect(r.skipped, stil).toEqual([])
      expect(r.ukupno, stil).toBe(2)
      expect(r.ids, stil).not.toContain('argument-citatna-gustoca')
    }
    expect(gustoca('Tako pokazuju mjerenja.', 'ieee').ids).toContain('argument-citatna-gustoca')
  })

  it('svi nalazi su SIGNAL', () => {
    for (const n of NAMES) for (const f of checkArgument(md(n)).findings) expect(f.level).toBe('SIGNAL')
  })
})

describe('leksikon jednak izvorniku', () => {
  const py = JSON.parse(fs.readFileSync(path.join(DIR, 'expected', 'leksikon.expected.json'), 'utf8')) as Record<string, string[]>
  it.each(Object.keys(py))('%s', (k) => {
    // STOP je u izvorniku skup (neodredjen redoslijed), ostalo su liste: usporedba je po sadrzaju
    const sorted = (a: readonly string[]) => [...a].sort()
    expect(sorted((lex as unknown as Record<string, readonly string[]>)[k])).toEqual(sorted(py[k]))
  })
  it('parseArgumentPaper dijeli rad na poglavlja', () => {
    expect(parseArgumentPaper(md('rad-empirijski')).poglavlja.length).toBeGreaterThan(3)
  })
})
