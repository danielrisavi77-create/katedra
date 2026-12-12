// Knjiga izračuna (WP-L1): redak i zapis, zamjena oznaka, most prema checkNumbers i evaluateClaims.
// Negativne kontrole: brojka izvan oznake je HARD nalaz; oznaka bez retka ruši zamjenu; brojka bez retka u uređenom tekstu je
// HARD nalaz; ista tvrdnja s različitom brojkom kroz poglavlja je HARD (evaluateClaims). Pokušaji da se brojka provuče pored
// iznimaka su u ledger.mutation.test.ts.
import { describe, expect, it } from 'vitest'

import { buildTable } from './displays'
import {
  checkResultsAgainstLedger,
  findPlaceholders,
  indexLedger,
  ledgerEntry,
  LedgerError,
  LedgerRenderError,
  renderLedgerText,
  strayNumberFindings,
  type StatsLedgerEntry,
} from './ledger'

const HASH = 'ab'.repeat(32)
const inputs = (...variables: string[]) => ({ datasetHash: HASH, variables, filter: null, weights: null })

const LEDGER: StatsLedgerEntry[] = [
  ledgerEntry({ id: 'S.pop', method: 'frequencies', inputs: inputs('populizam'), decisions: [], value: 41.27, unit: '%', n: 1200 }, { kind: 'number', decimals: 1 }),
  ledgerEntry({ id: 'S.anti', method: 'frequencies', inputs: inputs('antielitizam'), decisions: [], value: 38.2, unit: '%', n: 1200 }, { kind: 'number', decimals: 1 }),
  ledgerEntry({ id: 'N', method: 'frequencies', inputs: inputs('jedinica'), decisions: [], value: 1200, unit: null, n: 1200 }, { kind: 'number', decimals: 0 }),
  ledgerEntry({ id: 'T3.chi2', method: 'chi2_independence', inputs: inputs('vođa', 'populizam'), decisions: ['skupine se ne spajaju (sve očekivane frekvencije najmanje 5)'], value: 12.3456, unit: null, n: 1200, p: 0.0021 }, { kind: 'number', decimals: 2 }),
  ledgerEntry({ id: 'T3.df', method: 'chi2_independence', inputs: inputs('vođa', 'populizam'), decisions: [], value: 4, unit: null, n: 1200 }, { kind: 'number', decimals: 0 }),
  ledgerEntry({ id: 'T3.p', method: 'chi2_independence', inputs: inputs('vođa', 'populizam'), decisions: [], value: 0.0021, unit: null, n: 1200 }, { kind: 'p' }),
  ledgerEntry({ id: 'R1.b_obrazovanje', method: 'ols_hc1', inputs: inputs('populizam', 'obrazovanje'), decisions: ['HC1 robusne pogreške'], value: -0.4567, unit: null, n: 1180, ci: [-0.712, -0.201], p: 0.0004 }, { kind: 'number', decimals: 2 }),
]

const RESULTS = '## Rezultati\n\nUdio izjava s populističkim elementima iznosi {{ledger:S.pop}} (N = {{ledger:N}}). Razlika među vođama je statistički značajna, χ2({{ledger:T3.df}}) = {{ledger:T3.chi2}}, p = {{ledger:T3.p}} (v. Tablica 2).'
const DISCUSSION = '## Rasprava\n\nNalaz da udio izjava s populističkim elementima iznosi {{ledger:S.pop}} u skladu je s tezom o manihejskoj podjeli (Mudde 2004, 543).'

describe('redak knjige i zapis', () => {
  it('display nastaje iz vrijednosti i pravila prikaza (hrvatski zapis), isto svaki put', () => {
    expect(LEDGER.map((e) => e.display)).toEqual(['41,3 %', '38,2 %', '1.200', '12,35', '4', '0,002', '-0,46'])
    expect(ledgerEntry({ ...LEDGER[6] }, { kind: 'number', decimals: 2 })).toEqual(LEDGER[6])
    expect(ledgerEntry({ ...LEDGER[5], value: 0.0004 }, { kind: 'p' }).display).toBe('< 0,001')
  })

  it('negativne kontrole: ručno promijenjen display, metoda izvan jezgre, hash bez SHA-256, dvostruki id', () => {
    expect(() => indexLedger(LEDGER)).not.toThrow()
    const problems = (entries: StatsLedgerEntry[]): string[] => {
      try {
        indexLedger(entries)
        return []
      } catch (e) {
        return (e as LedgerError).problems
      }
    }
    expect(problems([{ ...LEDGER[0], display: '41,4 %' }]).join()).toMatch(/display "41,4 %" nije zapis/)
    expect(problems([{ ...LEDGER[0], display: '41,3' }]).join()).toMatch(/nije zapis/)
    expect(problems([{ ...LEDGER[0], method: 'procjena_modela' as StatsLedgerEntry['method'] }]).join()).toMatch(/nije u statističkoj jezgri/)
    expect(problems([{ ...LEDGER[0], inputs: { ...LEDGER[0].inputs, datasetHash: 'abc' } }]).join()).toMatch(/SHA-256/)
    expect(problems([LEDGER[0], LEDGER[0]]).join()).toMatch(/dvostruki id/)
    expect(problems([{ ...LEDGER[0], id: 'T3.' }]).join()).toMatch(/id nije valjan/)
    expect(() => indexLedger(new Map([['drugi', LEDGER[0]]]))).toThrow(LedgerError)
  })
})

describe('zamjena oznaka', () => {
  it('zamjenjuje svaku oznaku zapisom retka; drugi prolaz je no-op; CR se normalizira', () => {
    const once = renderLedgerText(RESULTS.replace(/\n/g, '\r\n'), LEDGER)
    expect(once.text).toBe('## Rezultati\n\nUdio izjava s populističkim elementima iznosi 41,3 % (N = 1.200). Razlika među vođama je statistički značajna, χ2(4) = 12,35, p = 0,002 (v. Tablica 2).')
    expect(once.ledgerIds).toEqual(['S.pop', 'N', 'T3.df', 'T3.chi2', 'T3.p'])
    expect(renderLedgerText(once.text, LEDGER)).toEqual({ text: once.text, ledgerIds: [] })
  })

  it('negativna kontrola: oznaka bez retka ruši zamjenu i navodi sve id-ove odjednom', () => {
    const run = () => renderLedgerText('A {{ledger:S.pop}}, B {{ledger:T9.nema}}, C {{ledger:R2.b}}, D {{ledger:T9.nema}}.', LEDGER)
    expect(run).toThrow(LedgerRenderError)
    try {
      run()
    } catch (e) {
      expect((e as LedgerRenderError).code).toBe('missing_row')
      expect((e as LedgerRenderError).items).toEqual(['T9.nema', 'R2.b'])
    }
  })

  it('neispravna oznaka nije tiho preskočena', () => {
    for (const bad of ['{{ ledger:S.pop}}', '{{Ledger:S.pop}}', '{{ledger:S.pop }}', '{{ledger:}}', '{{ledger:S.pop', 'S.pop}}', '{{vrijednost}}']) {
      expect(findPlaceholders(`Udio je ${bad}.`).malformed.length, bad).toBeGreaterThan(0)
      expect(() => renderLedgerText(`Udio je ${bad}.`, LEDGER), bad).toThrow(expect.objectContaining({ code: 'malformed_placeholder' }))
    }
  })
})

describe('brojka izvan oznake', () => {
  it('čist nacrt nema nalaza: upućivanja, godine, citati i oznake nisu brojke', () => {
    expect(strayNumberFindings(RESULTS)).toEqual([])
    expect(strayNumberFindings(DISCUSSION)).toEqual([])
  })

  it('negativna kontrola: brojka koju je model napisao je HARD i kad je jednaka zapisu iz knjige', () => {
    const findings = strayNumberFindings('Udio izjava s populističkim elementima iznosi 41,3 % (N = {{ledger:N}}).', 'Rezultati')
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ id: 'knjiga-brojka-izvan-oznake', level: 'HARD', severity: 'greska', chapter: 'Rezultati' })
    expect(findings[0].message).toContain('41,3')
  })
})

describe('most prema checkNumbers i evaluateClaims', () => {
  const chapters = [{ chapter: 'Rezultati', text: RESULTS }, { chapter: 'Rasprava', text: DISCUSSION }]

  it('čist nacrt: zamijenjen tekst prolazi provjere brojki bez HARD nalaza', () => {
    const report = checkResultsAgainstLedger(chapters, LEDGER)
    expect(report.blocking).toBe(false)
    expect(report.ledgerFindings).toEqual([])
    expect(report.findings.filter((f) => f.level === 'HARD')).toEqual([])
    expect(report.chapters.map((c) => c.ledgerIds)).toEqual([['S.pop', 'N', 'T3.df', 'T3.chi2', 'T3.p'], ['S.pop']])
    expect(report.chapters[0].text).not.toContain('{{')
    expect(report.claims.summary.chapters).toBe(2)
  })

  it('negativna kontrola: brojka izvan oznake u nacrtu blokira poglavlje', () => {
    const report = checkResultsAgainstLedger([chapters[0], { chapter: 'Rasprava', text: DISCUSSION.replace('{{ledger:S.pop}}', '43 %') }], LEDGER)
    expect(report.blocking).toBe(true)
    expect(report.ledgerFindings.map((f) => [f.id, f.chapter])).toEqual([['knjiga-brojka-izvan-oznake', 'Rasprava']])
  })

  it('negativna kontrola: nacrt s oznakom bez retka ne daje izvješće nego pogrešku', () => {
    expect(() => checkResultsAgainstLedger([{ chapter: 'Rezultati', text: 'Udio je {{ledger:S.nema}}.' }], LEDGER)).toThrow(LedgerRenderError)
  })

  it('uređen tekst: brojka koje nema u knjizi je HARD; zapis vrijednosti, n, p i granice intervala nisu', () => {
    // Razina 95 % uz "CI" je konstanta metode (odluka L1), ne podatak; razina izvan 90, 95 i 99 je brojka bez retka.
    const traced = 'Koeficijent obrazovanja iznosi -0,46 (95 % CI od -0,71 do -0,20; p < 0,001; n = 1.180).'
    const ok = checkResultsAgainstLedger([{ chapter: 'Rezultati', text: traced }], LEDGER, 'edited')
    expect(ok.ledgerFindings).toEqual([])
    const bad = checkResultsAgainstLedger([{ chapter: 'Rezultati', text: traced.replace('95 % CI', '97 % CI') }], LEDGER, 'edited')
    expect(bad.ledgerFindings.map((f) => f.id)).toEqual(['knjiga-brojka-bez-retka'])
    expect(bad.ledgerFindings[0].message).toContain('"97"')
    expect(bad.blocking).toBe(true)
    expect(() => checkResultsAgainstLedger([{ chapter: 'Rezultati', text: RESULTS }], LEDGER, 'edited')).toThrow(LedgerRenderError)
  })

  it('negativna kontrola: ista tvrdnja s različitom brojkom kroz poglavlja je HARD iz evaluateClaims', () => {
    const report = checkResultsAgainstLedger(
      [
        { chapter: 'Rezultati', text: 'Udio izjava s populističkim elementima iznosi 41,3 %.' },
        { chapter: 'Rasprava', text: 'Udio izjava s populističkim elementima iznosi 38,2 %.' },
      ],
      LEDGER,
      'edited',
    )
    expect(report.ledgerFindings).toEqual([])
    expect(report.claims.findings.map((f) => f.type)).toEqual(['numeric_conflict'])
    expect(report.findings.some((f) => f.id === 'ledger-brojke-proturjece' && f.level === 'HARD')).toBe(true)
    expect(report.blocking).toBe(true)
  })
})

describe('prikazi primaju redove knjige (P1)', () => {
  it('buildTable čita redove iz ledgerEntry bez prilagodbe', () => {
    const table = buildTable(
      {
        title: 'Udio populističkih elemenata',
        labelHeader: 'Element',
        columns: [{ header: 'Udio', decimals: 1, unit: '%' }],
        rows: [{ label: 'Populizam', cells: [{ ledgerId: 'S.pop' }] }, { label: 'Antielitizam', cells: [{ ledgerId: 'S.anti' }] }],
        source: { kind: 'own_calculation', basedOn: [{ name: 'Vlada RH', retrievedAt: '2026-12-12' }] },
      },
      LEDGER,
      1,
    )
    expect(table.rows.map((r) => r.cells[1].text)).toEqual([LEDGER[0].display, LEDGER[1].display])
  })
})
