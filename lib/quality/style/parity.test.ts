// Paritetni test RP5: TS port mora dati iste brojke kao izvorne Python skripte iz katedra-pkg na tri fiksna teksta.
// Ocekivani JSON je zamrznut izvodom `fixtures/gen-expected.py` (python3, jednom, lokalno) i commitan; vidi gen-expected.py.
// Tekstovi: poglavlje-02 (stvarni nacrt test-rada), upute-hks-fzs (katedra-lite tests/fixtures), sinteticki-zamke
// (svaka zamka a do f, kvar 169, meta-napomena).

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { lintCroatian } from '../../language/croatian'
import { aiStyleFindings, measureAiStyle } from './ai-style'
import { checkStyle } from './index'
import { analyzeProseTraps } from './prose-traps'
import { measureRepetition, measureStyleHabits } from './repetition'
import { chaptersForAiStyle, chaptersForTraps, loadMarkdown } from './text'

const DIR = path.join(__dirname, 'fixtures')
const NAMES = ['poglavlje-02', 'upute-hks-fzs', 'sinteticki-zamke'] as const

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const load = (name: string) => ({
  text: fs.readFileSync(path.join(DIR, `${name}.txt`), 'utf8'),
  expected: JSON.parse(fs.readFileSync(path.join(DIR, `${name}.expected.json`), 'utf8')) as Json,
})

const entries = (o: Record<string, number>) => Object.entries(o)

function compareAiMeasures(ts: ReturnType<typeof measureAiStyle>, py: Json) {
  expect(ts.words).toBe(py.rijeci)
  expect(ts.paragraphs).toBe(py.odlomaka)
  expect(ts.sentences).toBe(py.recenica)
  expect(ts.cohesionPer1000).toBe(py.kohezija_na_1000)
  expect(ts.connectivesTotal).toBe(py.veznika_ukupno)
  expect(ts.distinctConnectives).toBe(py.razlicitih_veznika)
  expect(entries(ts.connectives)).toEqual(entries(py.veznici))
  expect(ts.median).toBe(py.medijan)
  expect(ts.mean).toBe(py.prosjek)
  expect(ts.sd).toBe(py.sd)
  expect(ts.longest).toBe(py.najduza)
  expect(ts.longShare).toBe(py.udio_dugih)
  expect(ts.shortShare).toBe(py.udio_kratkih)
  expect(ts.longestSentences).toEqual(py.najduze_recenice)
  expect(entries(ts.starts)).toEqual(entries(py.pocetci))
  expect(entries(ts.verbs)).toEqual(entries(py.glagoli))
  expect(entries(ts.phrases)).toEqual(entries(py.fraze))
  expect(ts.hedges).toBe(py.ograde)
  expect(ts.hedgesPer1000).toBe(py.ograde_na_1000)
}

const idKey = (f: { id: string; key?: string | null; severity: string }) => `${f.id}|${f.key ?? ''}|${f.severity}`

describe.each(NAMES)('paritet s Pythonom: %s', (name) => {
  const { text, expected } = load(name)

  it('check_ai_style: mjere i nalazi za cijeli rad', () => {
    const { paragraphs } = loadMarkdown(text)
    const m = measureAiStyle(paragraphs)
    compareAiMeasures(m, expected.ai_style.mjere)
    expect(aiStyleFindings(m).map(idKey)).toEqual(expected.ai_style.nalazi.map(idKey))
  })

  it('check_ai_style --po-poglavljima: mjere i nalazi po poglavlju', () => {
    const chapters = chaptersForAiStyle(text)
    expect(chapters.map((c) => c.title)).toEqual(expected.ai_style.poglavlja.map((p: Json) => p.mjere.naziv))
    chapters.forEach((c, i) => {
      const m = measureAiStyle(c.paragraphs, c.title)
      compareAiMeasures(m, expected.ai_style.poglavlja[i].mjere)
      expect(aiStyleFindings(m, c.title).map(idKey)).toEqual(expected.ai_style.poglavlja[i].nalazi.map(idKey))
    })
  })

  it('provjeri_zamke_proze: svih sest zamki', () => {
    const { chapters, cells } = chaptersForTraps(text)
    const r = analyzeProseTraps(chapters, cells)
    const z = expected.zamke
    expect(r.words).toBe(z.rijeci)
    expect(r.sentences).toBe(z.recenica)
    expect(r.paragraphs).toBe(z.odlomaka)
    expect(chapters.map((c) => c.title)).toEqual(z.poglavlja)
    expect(r.commaCapital.map((h) => [h.chapter, h.word, h.sentence])).toEqual(z.a_zarez_veliko.map((h: Json) => [h.poglavlje, h.rijec, h.recenica]))
    const b = z.b_tik
    expect(r.punctuation.words).toBe(b.rijeci)
    expect(r.punctuation.colons).toBe(b.dvotocke)
    expect(r.punctuation.colonsPer1000).toBe(b.dvotocka_na_1000)
    expect(r.punctuation.asideDashes).toBe(b.spojne_crtice)
    expect(r.punctuation.overColonThreshold).toBe(Boolean(b.prag_dvotocka))
    expect(r.punctuation.overDashThreshold).toBe(b.prag_crtica)
    expect(r.punctuation.byChapter.map((c) => [c.chapter, c.words, c.colons, c.colonsPer1000, c.asideDashes, c.overColonThreshold])).toEqual(
      b.po_poglavljima.map((c: Json) => [c.poglavlje, c.rijeci, c.dvotocke, c.dvotocka_na_1000, c.spojne_crtice, c.prag_dvotocka]),
    )
    expect(r.punctuation.skeletons.map((s) => [s.chapter, s.kind, s.sentence])).toEqual(b.kosturi)
    expect(r.skeleton.map((s) => [s.chapter, s.kind, s.description])).toEqual(z.c_kostur.map((h: Json) => [h.poglavlje, h.vrsta, h.opis]))
    expect(r.units.map((u) => [u.level === '!' ? '!' : 'i', u.chapter, u.kind, u.description])).toEqual(
      z.d_jedinice.map((h: Json) => [h.razina, h.poglavlje, h.vrsta, h.opis]),
    )
    expect(r.oneOffNumbers.map((h) => [h.chapter, h.numbers, h.sentence])).toEqual(z.e_jednokratne.map((h: Json) => [h.poglavlje, h.brojke, h.recenica]))
    expect(r.scope.map((h) => [h.chapter, h.quantifiers, h.sentence])).toEqual(z.f_doseg.map((h: Json) => [h.poglavlje, h.kvantifikatori, h.recenica]))
  })

  it('check_repetition: ritam, pocetci, fraze, glagoli', () => {
    const m = measureRepetition(text)!
    const e = expected.ponavljanje
    expect(m.sentences).toBe(e.recenica)
    expect(m.mean).toBe(e.prosjek)
    expect(m.median).toBe(e.medijan)
    expect(m.min).toBe(e.min)
    expect(m.max).toBe(e.max)
    expect(m.shortSentences).toBe(e.kratke)
    expect(m.shortShare).toBeCloseTo(e.kratke_udio, 12)
    expect(m.starts).toEqual(e.pocetci)
    expect(m.phrases).toEqual(e.fraze)
    expect(m.attributionVerbs).toEqual(e.glagoli)
  })

  it('provjeri_stil: dvotocke i duge crtice', () => {
    const m = measureStyleHabits(text)
    const e = expected.stil
    expect(m.sentences).toBe(e.recenica)
    expect(m.colons).toBe(e.dvotocke)
    expect(m.enumerationColons).toBe(e.nabraja)
    expect(m.elaborationColons).toEqual(e.razrada)
    expect(m.colonsPer100).toBeCloseTo(e.gustoca_na_100, 10)
    expect(m.longDashes).toBe(e.duge_crtice)
    expect(m.repeatedOpeners).toEqual(e.otvaraci)
  })
})

describe('razina nalaza (prioriteti.md)', () => {
  it('svaki nalaz ima razinu SIGNAL ili HARD, a samo meta-napomena je HARD', () => {
    for (const name of NAMES) {
      const r = checkStyle(load(name).text)
      for (const f of r.findings) {
        expect(['SIGNAL', 'HARD']).toContain(f.level)
        if (f.level === 'HARD') expect(f.id).toBe('meta-napomena')
      }
      expect(r.counts.SIGNAL + r.counts.HARD).toBe(r.findings.length)
    }
  })
})

// provjeri_jezik.py: pravila Pythona preslikana na pravila lintCroatian. `ravni_navodnici` se NE prenosi: vlasnik je
// odlucio da navodnici ostaju ravni " (navodnici-tipografski vraca tipografske u ravne). `od_strane`, `vrsiti`, `putem` i
// `radi_toga_sto` su u TS-u jedno pravilo (administrativni-stil).

const RULE_MAP: Record<string, string> = {
  sa_umjesto_s: 'sa-umjesto-s',
  s_umjesto_sa: 's-umjesto-sa',
  ne_spojeno: 'ne-spojeno',
  da_li: 'da-li',
  da_prezent: 'da-prezent',
  obzirom: 'obzirom-na',
  u_vezi_bez_s: 'u-vezi-toga',
  enklitika_pocetak: 'enklitika-na-pocetku',
  redni_broj_bez_tocke: 'redni-broj-bez-tocke',
  datum_bez_razmaka: 'datum-razmaci',
  razmak_pred_interpunkcijom: 'razmak-ispred-interpunkcije',
  dvostruki_razmak: 'dvostruki-razmak',
  spojnica_u_rasponu: 'raspon-spojnica',
  postotaka: 'postotaka',
  od_strane: 'administrativni-stil',
  vrsiti: 'administrativni-stil',
  putem: 'administrativni-stil',
  radi_toga_sto: 'administrativni-stil',
  isti_kao_zamjenica: 'isti-kao-zamjenica',
  postotak_bez_razmaka: 'postotak-bez-razmaka',
}

// Pojave koje Python prijavljuje, a lektor ih namjerno ne dira jer stoje u zasticenom podrucju (URL, popis literature).
const PROTECTED_PY_HITS = new Set(['2026-02', '115-9'])

describe.each(NAMES)('paritet provjeri_jezik.py s lintCroatian: %s', (name) => {
  const { text, expected } = load(name)
  const counts = (pairs: string[]) => pairs.reduce<Record<string, number>>((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {})

  it('isti broj nalaza po preslikanom pravilu (osim zasticenih podrucja i odluke o navodnicima)', () => {
    const py = counts(
      (expected.jezik.nalazi as Json[])
        .filter((n) => n.pravilo !== 'ravni_navodnici' && !PROTECTED_PY_HITS.has(n.nadjeno))
        .map((n) => RULE_MAP[n.pravilo]),
    )
    const ts = counts(lintCroatian(text).map((f) => f.ruleId).filter((id) => Object.values(RULE_MAP).includes(id)))
    expect(ts).toEqual(py)
  })
})
