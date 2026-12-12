// Mutacijski gard nad brojkama koje ulaze u rad (WP-L1, docs/product/EMPIRIJSKI_MODUL.md E8). Katedra nema konvenciju
// tests/gate-mutations* kao Lekta, pa je gard uz modul (isti obrazac kao source-policy.mutation.test.ts). Svaka mutacija je
// pokušaj da se izmišljena brojka provuče pored iznimaka (godina, upućivanje, citat, datum, oznaka) ili da knjiga nosi zapis
// koji nije njezina vrijednost. Svaka mora ostati HARD nalaz ili pogreška; baseline (iznimka bez mutacije) ostaje čist.
import { describe, expect, it } from 'vitest'

import { indexLedger, ledgerEntry, LedgerError, LedgerRenderError, renderLedgerText, strayNumberFindings, untracedNumberFindings } from './ledger'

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
