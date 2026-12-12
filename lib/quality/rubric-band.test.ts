// Pojas rubrike samo iz artefakata (RP6): TS port `bandFromArtifacts` mora dati isti pojas, status i dokaz po kriteriju kao
// izvorni `rubrika.ocijeni` na 48 scenarija (`rubrika-fixtures/scenariji.json`, ocekivano zamrznuto `gen-expected.py`).
// Vlasnikova odluka: pojas nikad iz dojma modela; kljucni kriterij bez artefakta daje "nepoznato". Pojas je SIGNAL.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { QualityManuscript } from './rubric'
import { BAND_REGISTRY, bandFromArtifacts, bandOf, deriveArtifacts, runRubric, type BandCriterion, type RubricArtifacts } from './rubric'

const DIR = path.join(__dirname, 'rubrika-fixtures')
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const scenarios = JSON.parse(fs.readFileSync(path.join(DIR, 'scenariji.json'), 'utf8')) as Record<string, Record<string, unknown>>
const expected = JSON.parse(fs.readFileSync(path.join(DIR, 'rubrika.expected.json'), 'utf8')) as Json

/** `arg.json` -> `arg`, itd.: kljucevi artefakata su imena datoteka bez nastavka. */
const artifactsOf = (files: Record<string, unknown>): RubricArtifacts =>
  Object.fromEntries(Object.entries(files).map(([f, v]) => [f.replace(/\.json$/, ''), v])) as RubricArtifacts

describe('registar rubrike jednak izvorniku', () => {
  it('kriteriji, tezine, kljucnost i citaci', () => {
    const py = Object.entries(expected.registar as Record<string, Json>).map(([id, v]) => ({
      id, naziv: v.naziv, tezina: v.tezina, kljucni: v.kljucni, uvjetnoKljucni: v.uvjetno_kljucni, citac: v.citac, kakoRucno: v.kako_rucno,
    }))
    expect(BAND_REGISTRY.map(({ id, naziv, tezina, kljucni, uvjetnoKljucni, citac, kakoRucno }) => ({ id, naziv, tezina, kljucni, uvjetnoKljucni, citac, kakoRucno }))).toEqual(py)
  })
})

describe.each(Object.keys(scenarios))('paritet pojasa: %s', (ime) => {
  it('pojas, razlog, sto drzi, empirijski i redci kriterija', () => {
    const py = expected.scenariji[ime] as Json
    const ts = bandFromArtifacts(artifactsOf(scenarios[ime]))
    expect(ts.pojas).toBe(py.pojas)
    expect(ts.razlog).toBe(py.razlog)
    expect(ts.drzi).toEqual(py.drzi)
    expect(ts.empirijski).toBe(py.empirijski)
    expect(
      ts.kriteriji.map((k) => ({ kriterij: k.kriterij, naziv: k.naziv, tezina: k.tezina, kljucni: k.kljucni, status: k.status, dokaz: k.dokaz, kako_rucno: k.kakoRucno })),
    ).toEqual(py.kriteriji)
    expect(ts.level).toBe('SIGNAL')
  })
})

describe('odluka vlasnika: pojas samo iz artefakata', () => {
  it('bez ijednog artefakta pojas je nepoznato, ne neki pojas', () => {
    const r = bandFromArtifacts({})
    expect(r.pojas).toBe('nepoznato')
    // Kljucni kriteriji bez artefakta su nepoznati; jedini izuzetak je "zamjerke" (nema zamjerki mentora: ne-primjenjuje-se).
    expect(r.kriteriji.filter((k) => k.kljucni && k.status !== 'ne-primjenjuje-se').every((k) => k.status === 'nepoznato')).toBe(true)
  })

  it('kljucni kriterij bez artefakta ne dopusta pojas iako su ostali ispunjeni', () => {
    const sve = artifactsOf(scenarios['sve-ispunjeno'])
    expect(bandFromArtifacts(sve).pojas).toBe('5')
    const { evidence_gate: _eg, ...bezDokaza } = sve
    void _eg
    const r = bandFromArtifacts(bezDokaza)
    expect(r.pojas).toBe('nepoznato')
    expect(r.drzi.length).toBeGreaterThan(0)
  })

  it('bandOf: nepoznato prevladava nad neispunjenim', () => {
    const redak = (kljucni: boolean, status: BandCriterion['status']): BandCriterion => ({ kriterij: 'x', naziv: 'x', tezina: 1, kljucni, status, dokaz: '', kakoRucno: '' })
    expect(bandOf([redak(true, 'neispunjeno'), redak(true, 'nepoznato')]).pojas).toBe('nepoznato')
    expect(bandOf([redak(true, 'neispunjeno')]).pojas).toBe('3')
    expect(bandOf([redak(true, 'djelomicno')]).pojas).toBe('4')
    expect(bandOf([redak(true, 'ispunjeno'), redak(false, 'nepoznato')]).pojas).toBe('4–5')
    expect(bandOf([redak(true, 'ispunjeno')]).pojas).toBe('5')
  })

  it('stanja artefakata kao kodovi (ok/upozorenje/greska) daju isto kao emoji iz paketa', () => {
    const emoji = artifactsOf(scenarios['samo-arg-uredan'])
    const kod = JSON.parse(JSON.stringify(emoji).replaceAll('✅', 'ok').replaceAll('⚠️', 'upozorenje').replaceAll('❌', 'greska')) as RubricArtifacts
    // Dokaz prepisuje stanje kakvo je u artefaktu, pa se usporedjuju status i pojas, ne tekst dokaza.
    const sazmi = (b: ReturnType<typeof bandFromArtifacts>) => ({ pojas: b.pojas, statusi: b.kriteriji.map((k) => [k.kriterij, k.status]) })
    expect(sazmi(bandFromArtifacts(kod))).toEqual(sazmi(bandFromArtifacts(emoji)))
  })
})

describe('runRubric nosi pojas', () => {
  const manuscript: QualityManuscript = {
    researchQuestion: 'Koliko obvezno glasanje mijenja izlaznost?',
    sections: [
      { title: '1. Uvod', text: 'Obvezno glasanje podiže izlaznost jer povećava trošak ostanka kod kuće, stoga se učinak ne može objasniti samo navikom birača (Primjer, 2019).' },
      { title: '2. Zaključak', text: 'Obvezno glasanje podiže izlaznost birača, a trošak ostanka kod kuće objašnjava učinak.' },
    ],
    sources: [{ authors: 'Primjer, Ana', year: '2019', title: 'A' }],
  }

  it('bez dodatnih artefakata pojas je nepoznato (nema zadatka, dokaza ni dijelova)', () => {
    const r = runRubric(manuscript)
    expect(r.band.pojas).toBe('nepoznato')
    expect(r.band.level).toBe('SIGNAL')
  })

  it('artefakti izvedeni iz rukopisa (arg, izracuni) postoje samo kad ima teksta', () => {
    const d = deriveArtifacts(manuscript)
    expect(d.arg).toBeTruthy()
    expect(d.izracuni).toBeTruthy()
    expect(deriveArtifacts({ ...manuscript, sections: [] })).toEqual({})
  })

  it('zadani artefakti nadjacavaju izvedene i mogu dati pojas', () => {
    const sve = artifactsOf(scenarios['sve-ispunjeno'])
    const r = runRubric(manuscript, { artifacts: sve })
    expect(r.band.pojas).toBe('5')
  })
})
