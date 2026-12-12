// Mutacijski gard nad brojkama koje ulaze u rad (WP-L1, docs/product/EMPIRIJSKI_MODUL.md E8). Katedra nema konvenciju
// tests/gate-mutations* kao Lekta, pa je gard uz modul (isti obrazac kao source-policy.mutation.test.ts). Svaka mutacija je
// pokušaj da se izmišljena brojka provuče pored iznimaka (godina, upućivanje, citat, datum, oznaka) ili da knjiga nosi zapis
// koji nije njezina vrijednost. Svaka mora ostati HARD nalaz ili pogreška; baseline (iznimka bez mutacije) ostaje čist.
import { describe, expect, it } from 'vitest'

import { checkResultsAgainstLedger, indexLedger, ledgerEntry, LedgerError, LedgerRenderError, renderLedgerText, strayNumberFindings, untracedNumberFindings } from './ledger'

const HASH = 'cd'.repeat(32)
const pop = ledgerEntry({ id: 'S.pop', method: 'frequencies', inputs: { datasetHash: HASH, variables: ['populizam'], filter: null, weights: null }, decisions: [], value: 41.27, unit: '%', n: 1200 }, { kind: 'number', decimals: 1 })

/** [baseline koji iznimka smije propustiti, mutacija s izmišljenom brojkom, brojka koja mora biti nalaz] */
const SNEAKS: ReadonlyArray<[string, string, string]> = [
  ['U Tablici 2 prikazani su udjeli.', 'U Tablici 2 i 45 ispitanika prikazani su udjeli.', '45'],
  ['Tablica 3 prikazuje udjele.', 'Tablica 3,5 prikazuje udjele.', '3,5'],
  ['Izbori su održani 2024. godine.', 'Udio je 2024 % veći.', '2024'],
  ['Godina 2024 bila je izborna.', 'Prosjek je 2024,5 eura.', '2024,5'],
  ['Prema Muddeu (Mudde 2004, 543).', 'Prema ESS-u (ESS 2018, 45 %).', '45'],
  ['Prema Muddeu (Mudde 2004, 543).', 'Prema ESS-u u 2018, 45 ispitanika.', '45'],
  ['Vidi str. 45 izvora.', 'Udio je 45 % od svih.', '45'],
  ['Preuzeto 12. 12. 2026.', 'Preuzeto je 12 dokumenata.', '12'],
  ['U 21. stoljeću.', 'U 21 slučaju.', '21'],
  ['Hipoteza H1 je potvrđena.', 'Hipoteza H1 potvrđena je u 7 od 9 slučajeva.', '7'],
  ['Udio iznosi {{ledger:S.pop}}.', 'Udio iznosi {{ledger:S.pop}}5.', '5'],
  ['Udio iznosi {{ledger:S.pop}}.', 'Udio iznosi 1{{ledger:S.pop}}.', '1'],
  ['Udio iznosi {{ledger:S.pop}}.', 'Udio iznosi ４１,３ %.', '４１,３'],
  ['Izvor: https://ec.europa.eu/eurostat/a1/2.', 'Izvor nudi 3 skupa (https://ec.europa.eu/eurostat).', '3'],
  ['### 4.1 Opisna statistika', '### Opisna statistika 4,1', '4,1'],
  ['1. Prvi nalaz', 'Nalazi: 3) udio raste.', '3'],
  // Pregled #129: godina prolazi samo u kontekstu datuma ili citata, ne ispred imenice koja se broji.
  ['Izbori su održani u 2024. godini.', 'Anketu je ispunilo 2024 ispitanika.', '2024'],
  ['U 2024. održani su izbori.', 'U 2024 slučajeva model griješi.', '2024'],
  ['U razdoblju 2019–2024 udio raste.', 'U razdoblju 2019–2024 ispitanika.', '2024'],
  ['Prema Muddeu (Mudde 2004, 543).', 'Godina 2024 ispitanika.', '2024'],
  // upućivanje i redni broj ne skrivaju broj ispred imenice koja se broji
  ['U Tablici 3 prikazani su udjeli.', 'U Tablici 312 ispitanika.', '312'],
  ['U 21. stoljeću.', 'Anketu je ispunilo 312. ispitanika.', '312'],
  ['1. Prvi nalaz', '45. ispitanika je odgovorilo.', '45'],
  ['### 4.1 Opisna statistika', '## 45 ispitanika podržava', '45'],
  // brojevi riječima, razlomci i postoci riječju
  ['Dvije skupine uspoređene su.', 'Anketu je ispunilo pet od sedam ispitanika.', 'pet'],
  ['Dvostruko kodiranje je pravilo.', 'Četrdeset posto ispitanika podržava.', 'Četrdeset posto'],
  ['U drugoj polovici 20. stoljeća.', 'Dvije trećine ispitanika.', 'trećine'],
  ['U drugoj polovici 20. stoljeća.', 'Polovica ispitanika podržava.', 'Polovica'],
  ['Dvije skupine uspoređene su.', 'Tri ispitanika nisu odgovorila.', 'Tri ispitanika'],
  ['Dvostruko kodiranje je pravilo.', 'Dvostruko više žena.', 'Dvostruko više'],
  // znakovi sličnog oblika, eksponenti, razlomci i broj razbijen oblikovanjem
  ['Koeficijent χ² i R² te η².', 'Bilo je ³¹² ispitanika.', '³¹²'],
  ['Koeficijent χ² i R² te η².', 'Udio je ½ ispitanika.', '½'],
  ['Hipoteza H1 i H2 te T3.', 'Ukupno 4O ispitanika.', '4'],
  ['Hipoteza H1 i H2 te T3.', 'Bilo je l2 ispitanika.', '2'],
  ['Hipoteza H1 i H2 te T3.', 'Ukupno 45ispitanika.', '45'],
  ['Udio iznosi {{ledger:S.pop}}.', 'Bilo je 4\u200B5 ispitanika.', '45'],
  ['Udio iznosi {{ledger:S.pop}}.', 'Bilo je 4**5** ispitanika.', '45'],
  ['Udio iznosi {{ledger:S.pop}}.', 'Ukupno 1\u00A0234 ispitanika.', '1234'],
  // lokator mora imati oblik lokatora; razina intervala samo 90, 95 ili 99 %
  ['Izvor: doi:10.1017/abc.2004.1.', 'Uzorak doi:45 ispitanika.', '45'],
  ['Izračunat je 95 % interval pouzdanosti.', 'Izračunat je 97 % interval pouzdanosti.', '97'],
  ['Prema čl. 24. i 25. Zakona.', 'Prema čl. 24. i 45 ispitanika.', '45'],
]

describe('pokušaji provlačenja brojke pored iznimaka', () => {
  it.each(SNEAKS)('baseline "%s" je čist, mutacija "%s" daje HARD za "%s"', (baseline, mutant, number) => {
    expect(strayNumberFindings(baseline), baseline).toEqual([])
    const findings = strayNumberFindings(mutant)
    expect(findings.length, mutant).toBeGreaterThan(0)
    expect(findings.every((f) => f.level === 'HARD')).toBe(true)
    expect(findings.map((f) => f.message).join(' '), mutant).toContain(`"${number}"`)
  })

  it('uređen tekst: isti pokušaji ne prolaze ni kao "trag" iz knjige', () => {
    for (const [, mutant] of SNEAKS) {
      const text = mutant.replace(/\{\{ledger:S\.pop\}\}/g, pop.display)
      expect(untracedNumberFindings(text, [pop]).length, text).toBeGreaterThan(0)
    }
  })
})

describe('legitiman tekst nije HARD (pregled #129)', () => {
  const LEGIT = [
    'Prema čl. 24 Ustava i članku 24. stavku 2. Zakona te čl. 24. i 25.',
    'Zakon (NN 85/24) i Narodne novine, br. 85/2024, Uredba (EU) 2016/679, Direktiva 2006/123/EZ, odluka U-I-659/1994.',
    'Na str. 45 i stranici 46; u odjeljku 4.2 i hipotezi 2.',
    'Izračunat je 95 % interval pouzdanosti; 95%-tni interval pouzdanosti; interval pouzdanosti od 99 %.',
    'Tijekom 1990-ih i 90-ih godina, u 1. i 2. valu ESS-a, ESS 2018 i EVS 2017.',
    'Prema Cohenu (1960), Muddeu i Kaltwasseru (2017: 12) te (Cohen, 1960; Krippendorff 2018: 45) i (Smith et al. 2004).',
    'Izbori 1. siječnja 2024. godine; od 2019. do 2024. godine; U 2024. održani su izbori; u razdoblju 2019–2024 udio raste.',
    'U drugoj polovici 20. stoljeća dvije skupine i jedan od modela; dvostruko kodiranje.',
    'Koeficijent χ² i R² te η²; tvrdnja¹; pandemija COVID-19 i SARS-CoV-2; hipoteze H1 i H2.',
  ]
  it.each(LEGIT)('"%s" nema nalaza knjige ni HARD nalaza mosta', (text) => {
    expect(strayNumberFindings(text)).toEqual([])
    expect(untracedNumberFindings(text, [pop])).toEqual([])
    expect(checkResultsAgainstLedger([{ chapter: 'Rezultati', text }], [pop], 'edited').blocking).toBe(false)
  })
})

describe('nalazi Codex pregleda #129', () => {
  const coef = ledgerEntry({ id: 'R1.b', method: 'ols_hc1', inputs: { datasetHash: HASH, variables: ['y', 'x'], filter: null, weights: null }, decisions: [], value: -0.4567, unit: null, n: 1180, ci: [-0.712, -0.201] }, { kind: 'number', decimals: 2 })
  const a = ledgerEntry({ id: 'A', method: 'frequencies', inputs: { datasetHash: HASH, variables: ['a'], filter: null, weights: null }, decisions: [], value: 12, unit: null, n: 12 }, { kind: 'number', decimals: 0 })
  const b = ledgerEntry({ id: 'B', method: 'frequencies', inputs: { datasetHash: HASH, variables: ['b'], filter: null, weights: null }, decisions: [], value: 34, unit: null, n: 34 }, { kind: 'number', decimals: 0 })

  it('uređen tekst: okrenut predznak nije trag iz knjige; isti predznak (i tipografski minus) jest', () => {
    for (const ok of ['Koeficijent iznosi -0,46.', 'Koeficijent iznosi \u22120,46 (od \u20130,71 do -0,20).']) expect(untracedNumberFindings(ok, [coef]), ok).toEqual([])
    for (const bad of ['Koeficijent iznosi 0,46.', 'Koeficijent iznosi +0,46.', 'Granica je 0,71.']) {
      const report = checkResultsAgainstLedger([{ chapter: 'Rezultati', text: bad }], [coef], 'edited')
      expect(report.ledgerFindings.map((f) => f.id), bad).toEqual(['knjiga-brojka-bez-retka'])
      expect(report.blocking).toBe(true)
    }
    // Raspon nije predznak: "12-34" su dvije brojke iz knjige.
    expect(untracedNumberFindings('Raspon je 12-34.', [a, b])).toEqual([])
  })

  it('nacrt: spojene oznake koje bi složile novi broj su HARD; oznake razdvojene riječju ili ", " nisu', () => {
    for (const glued of ['Broj izjava iznosi {{ledger:A}}{{ledger:B}}.', 'Udio je {{ledger:A}},{{ledger:B}}.', 'Udio je {{ledger:A}}.{{ledger:B}}.', 'Broj je {{ledger:A}} {{ledger:B}}.', 'Broj je {{ledger:A}}\u00A0{{ledger:B}}.', 'Broj je {{ledger:A}}\u200B{{ledger:B}}.']) {
      const report = checkResultsAgainstLedger([{ chapter: 'Rezultati', text: glued }], [a, b])
      expect(report.ledgerFindings.map((f) => f.id), glued).toEqual(['knjiga-spojene-oznake'])
      expect(report.blocking).toBe(true)
    }
    for (const fine of ['Vrijednosti su {{ledger:A}}, {{ledger:B}} i ostale.', 'Od {{ledger:A}} do {{ledger:B}} jedinica.', 'Omjer je {{ledger:A}}/{{ledger:B}}.']) {
      expect(strayNumberFindings(fine), fine).toEqual([])
    }
  })

  it('naslovi poglavlja ne gase sukob iste tvrdnje kroz poglavlja (evaluateClaims)', () => {
    const s1 = ledgerEntry({ ...pop, id: 'S.a' }, { kind: 'number', decimals: 1 })
    const s2 = ledgerEntry({ ...pop, id: 'S.b', value: 38.2 }, { kind: 'number', decimals: 1 })
    const chapters = (h1: string, h2: string) => [
      { chapter: 'Rezultati', text: `${h1}Udio izjava s populističkim elementima iznosi 41,3 %.` },
      { chapter: 'Rasprava', text: `${h2}Udio izjava s populističkim elementima iznosi 38,2 %.` },
    ]
    for (const [h1, h2] of [['', ''], ['## Rezultati\n\n', '## Rasprava\n\n'], ['# Rezultati\n', '### Rasprava\n']]) {
      const report = checkResultsAgainstLedger(chapters(h1, h2), [s1, s2], 'edited')
      expect(report.claims.findings.map((f) => f.type), JSON.stringify(h1)).toEqual(['numeric_conflict'])
      expect(report.blocking).toBe(true)
    }
  })
})

describe('mutacije knjige', () => {
  it('krivo zaokružen, odsječen umjesto zaokružen, krivi predznak, jedinica ili decimalni znak nisu zapis vrijednosti', () => {
    for (const display of ['41,4 %', '41,2 %', '-41,3 %', '41,3', '41,3 pp', '41.3 %', '41,30 %x']) {
      expect(() => indexLedger([{ ...pop, display }]), display).toThrow(LedgerError)
    }
    // Baseline: druga decimala je drugo pravilo prikaza iste vrijednosti, ne mutacija.
    for (const display of ['41,27 %', '41 %']) expect(() => indexLedger([{ ...pop, display }]), display).not.toThrow()
  })

  it('redak izbrisan iz knjige ruši zamjenu umjesto da ostavi oznaku ili prazninu', () => {
    expect(renderLedgerText('Udio iznosi {{ledger:S.pop}}.', [pop]).text).toBe('Udio iznosi 41,3 %.')
    expect(() => renderLedgerText('Udio iznosi {{ledger:S.pop}}.', [])).toThrow(LedgerRenderError)
  })
})
