import { describe, expect, it } from 'vitest'

import type { AutopilotPlan } from '../manuscript/autopilot'
import {
  acceptFix, acceptRevision, cleanPartText, coverageApplies, coverageBlocks, draftParts, endsMidSentence, fixFindings, fixUnit, measureCoverage, planDeviation, revisionPlan, runChapterChecks, shortChapterFindings, splitStitched, stitchParts,
  summarizeChecks, worstCategory, type CoverageInput, type DraftPart,
} from './autopilot-checks'

const SECTION = { id: 'sec-analiza', title: '2. Analiza', kind: 'chapter' as const }
const PLAN: AutopilotPlan = {
  thesis: 'Teza.', question: 'Pitanje?', perspectives: [], visuals: [], origin: 'ai',
  chapters: [
    { title: 'Sažetak', role: 'sazetak', kind: 'frontmatter', pages: 1, content: 'Sažetak.', visuals: [] },
    { title: 'Uvod', role: 'uvod', kind: 'chapter', pages: 1, content: 'Uvod.', visuals: [], sectionId: 'sec-uvod' },
    {
      title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: 'Analiza.', visuals: [], sectionId: 'sec-analiza', sources: ['I1'],
      subchapters: [
        { title: 'Stavovi', words: 100, content: 'Stavovi.', sources: ['I1'] },
        { title: 'Potpora', words: 100, content: 'Potpora.', sources: ['I2'] },
      ],
    },
    { title: 'Zaključak', role: 'zakljucak', kind: 'conclusion', pages: 1, content: 'Zaključak.', visuals: [], sectionId: 'sec-zakljucak' },
  ],
}

const words = (n: number, word = 'riječ') => Array.from({ length: n }, () => word).join(' ')
const parts = () => draftParts(PLAN, SECTION) as DraftPart[]

describe('pisanje po potpoglavlju', () => {
  it('daje potpoglavlja iz plana s numeriranim naslovima; poglavlje bez potpoglavlja piše se cijelo', () => {
    expect(parts().map((part) => part.heading)).toEqual(['2.1. Stavovi', '2.2. Potpora'])
    expect(draftParts(PLAN, { id: 'sec-uvod', title: '1. Uvod', kind: 'chapter' })).toBeNull()
    // Bez broja u naslovu sekcije broj dolazi iz plana (sažetak nije numeriran).
    expect(draftParts(PLAN, { id: 'sec-analiza', title: 'Analiza', kind: 'chapter' })?.[0].heading).toBe('2.1. Stavovi')
  })

  it('slaže deterministički i uklanja naslov koji je model ponovio', () => {
    const [one, two] = parts()
    expect(cleanPartText('## 2.1. Stavovi\nTekst.', one)).toBe('Tekst.')
    const stitched = stitchParts([{ part: one, text: 'Stavovi\n\nPrvi.' }, { part: two, text: 'Drugi.' }])
    expect(stitched).toBe('2.1. Stavovi\n\nPrvi.\n\n2.2. Potpora\n\nDrugi.')
    expect(stitchParts([{ part: one, text: 'Stavovi\n\nPrvi.' }, { part: two, text: 'Drugi.' }])).toBe(stitched)
  })
})

describe('provjere poglavlja', () => {
  const coverage = (verdict: CoverageInput['verdict']): CoverageInput => ({ verdict, reasons: ['razlog'], plannedWords: 600, recommendedWords: verdict === 'smanjen_opseg' ? 300 : null, toRead: [{ label: 'Horvat (2020)', key: 'I1', level: 'sazetak' }] })

  it('plan_state odstupanje: opseg izvan 70 do 140 % je signal, nenapisano potpoglavlje je strukturni HARD', () => {
    const [one, two] = parts()
    const findings = planDeviation({ parts: [{ part: one, text: words(50) }, { part: two, text: '' }], plan: PLAN, section: SECTION, text: '' })
    expect(findings).toEqual([
      expect.objectContaining({ id: 'odstupanje-kratko', level: 'SIGNAL', part: 1 }),
      expect.objectContaining({ id: 'potpoglavlje-nije-napisano', level: 'HARD', category: 'strukturno', part: 2 }),
    ])
    // Negativna kontrola: opseg unutar raspona nema nalaza.
    expect(planDeviation({ parts: [{ part: one, text: words(100) }, { part: two, text: words(120) }], plan: PLAN, section: SECTION, text: '' })).toEqual([])
  })

  it('oznake idu u RUČNO PROVJERI, meta-napomena je mehanički HARD u svom potpoglavlju', () => {
    const [one, two] = parts()
    const first = 'Građani podržavaju socijalnu Europu (Horvat, 2020) [PROVJERI STR.]. Napomena za studenta: dopuni primjerom.'
    const written = [{ part: one, text: first }, { part: two, text: 'Potpora je uvjetna (Horvat, 2020).' }]
    const run = runChapterChecks({ text: stitchParts(written), section: SECTION, plan: PLAN, parts: written, coverage: null })
    expect(run.failed).toEqual([])
    expect(run.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'oznake', level: 'SIGNAL', message: '1 × [PROVJERI STR.] u tekstu' }),
      expect.objectContaining({ id: 'meta-napomena', level: 'HARD', category: 'mehanicko', part: 1 }),
    ]))
    expect(worstCategory(run.findings)).toBe('mehanicko')
    expect(fixUnit(run.findings, written)).toEqual({ part: 1 })
    expect(fixFindings(run.findings)[0]).toContain('napomena autoru stoji usred proze rada')
  })

  it('tekst koji stane usred rečenice je strukturni HARD u svom potpoglavlju; popis, izvor prikaza i citat na kraju nisu', () => {
    const [one, two] = parts()
    const cut = 'Birači u većim gradovima preferencijski glas koriste češće nego birači u manjim sredi'
    const written = [{ part: one, text: 'Potpora je uvjetna (Horvat, 2020).' }, { part: two, text: `Prva rečenica stoji.\n\n${cut}` }]
    const run = runChapterChecks({ text: stitchParts(written), section: SECTION, plan: PLAN, parts: written, coverage: null })
    expect(run.findings.filter((item) => item.id === 'tekst-prekinut')).toEqual([expect.objectContaining({ level: 'HARD', category: 'strukturno', part: 2 })])
    expect(worstCategory(run.findings)).toBe('strukturno')
    for (const whole of [`${cut}.`, `${cut} [PROVJERI STR.]`, `${cut} (Horvat, 2020)`, `Izvor: ${cut}`, `- ${cut}`, `| ${cut} |`, 'Kratak naslov bez točke', '']) expect(endsMidSentence(whole), whole).toBe(false)
  })

  it('lektor i fusnote: pravopis i tipografija te disciplina bilježaka idu u RUČNO PROVJERI', () => {
    const text = 'Rast je bio velik u razdoblju 2019-2023 (Horvat, 2020).^[Smerdel, nav. dj., str. 50.] Drugi „primjer“ (Horvat, 2020).'
    const run = runChapterChecks({ text, section: SECTION, plan: PLAN, parts: null, coverage: null, priorFootnotes: [], sources: [{ authors: 'Horvat, Ana' }] })
    expect(run.failed).toEqual([])
    const ids = run.findings.map((item) => item.id)
    expect(ids).toEqual(expect.arrayContaining(['jezik-raspon-godine', 'jezik-navodnici-tipografski', 'fusnota-skraceno-prvo', 'fusnota-siroce']))
    for (const item of run.findings.filter((finding) => finding.source === 'jezik' || finding.source === 'fusnote')) expect(item.level).toBe('SIGNAL')
    expect(worstCategory(run.findings)).toBeNull()
  })

  it('Summary je engleski: hrvatska pravopisna i tipografska pravila na njemu ne daju nalaze', () => {
    const text = 'Turnout rose by 4,5 percent between 2019-2023 (Horvat, 2020).'
    const summary = runChapterChecks({ text, section: { id: 'sec-summary', title: 'Summary', kind: 'frontmatter' }, plan: PLAN, parts: null, coverage: null })
    expect(summary.findings.some((item) => item.source === 'jezik')).toBe(false)
    expect(summary.notApplicable).toContain('lektor (lintCroatian): Summary je engleski tekst')
    // Negativna kontrola: isti tekst u poglavlju na hrvatskom i dalje dobiva nalaz o rasponu godina.
    const chapter = runChapterChecks({ text, section: SECTION, plan: PLAN, parts: null, coverage: null })
    expect(chapter.findings.some((item) => item.id === 'jezik-raspon-godine')).toBe(true)
  })

  it('provjere po struci rade samo uz struku rada i idu u RUČNO PROVJERI', () => {
    const text = 'Zakon o obveznim odnosima to uređuje (Horvat, 2020).'
    const legal = runChapterChecks({ text, section: SECTION, plan: PLAN, parts: null, coverage: null, discipline: 'pravo' })
    expect(legal.findings).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'struka-pravo-propis-bez-nn', source: 'struka', level: 'SIGNAL' })]))
    const none = runChapterChecks({ text, section: SECTION, plan: PLAN, parts: null, coverage: null })
    expect(none.findings.some((item) => item.source === 'struka')).toBe(false)
  })

  it('fusnote bez konteksta ranijih poglavlja: provjera se ne izvodi i poglavlje nije "provjereno"', () => {
    const run = runChapterChecks({ text: 'Tvrdnja (Horvat, 2020).^[Horvat, nav. dj., str. 3.]', section: SECTION, plan: PLAN, parts: null, coverage: null })
    expect(run.notRun.join(' ')).toMatch(/ranijih poglavlja/)
    // Poglavlje bez fusnota nema što provjeriti, pa ništa ne ostaje neizvedeno zbog fusnota.
    const plain = runChapterChecks({ text: 'Tvrdnja (Horvat, 2020).', section: SECTION, plan: PLAN, parts: null, coverage: null })
    expect(plain.notRun.join(' ')).not.toMatch(/fusnote/)
  })

  it('pokrivenost: treba_autora blokira s pitanjem, smanjen opseg je signal, nije izmjereno nikad nije provjereno', () => {
    expect(coverageBlocks(coverage('treba_autora'))).toBe(true)
    expect(coverageBlocks(coverage('smanjen_opseg'))).toBe(false)
    expect(coverageBlocks('nije_izmjereno')).toBe(false)
    const blocked = runChapterChecks({ text: 'Tekst.', section: SECTION, plan: PLAN, parts: null, coverage: coverage('treba_autora') })
    expect(blocked.questions[0]).toContain('[I1] Horvat (2020)')
    expect(summarizeChecks({ text: 'Tekst.', run: blocked, coverage: coverage('treba_autora'), parts: null, fix: null }).status).toBe('treba_autora')
    const reduced = runChapterChecks({ text: `${words(30, 'tekst')}.`, section: SECTION, plan: PLAN, parts: null, coverage: coverage('smanjen_opseg') })
    expect(summarizeChecks({ text: `${words(30, 'tekst')}.`, run: reduced, coverage: coverage('smanjen_opseg'), parts: null, fix: null })).toMatchObject({ status: 'isporuceno', verified: false })
    const unmeasured = runChapterChecks({ text: `${words(30, 'tekst')}.`, section: SECTION, plan: PLAN, parts: null, coverage: 'nije_izmjereno' })
    expect(summarizeChecks({ text: `${words(30, 'tekst')}.`, run: unmeasured, coverage: 'nije_izmjereno', parts: null, fix: null })).toMatchObject({ verified: false, notRun: expect.arrayContaining([expect.stringContaining('pokrivenost')]) })
  })

  it('pokrivenost se ne traži za okvir rada bez planiranih izvora (kao plan_gate), a traži se za poglavlje razrade', () => {
    expect(coverageApplies(PLAN, { id: 'sec-zakljucak', title: '3. Zaključak', kind: 'conclusion' })).toBe(false)
    expect(coverageApplies(PLAN, SECTION)).toBe(true)
    // "Cilj rada" u medicini i prirodnim znanostima: bez planiranih izvora ne zaustavlja pisanje, s njima se mjeri kao i drugi dijelovi.
    const goal = { id: 'sec-cilj', title: '2. Cilj rada', kind: 'chapter' as const }
    const goalPlan = (sources: string[]) => ({ ...PLAN, chapters: [{ title: 'Cilj rada', role: 'cilj', kind: 'chapter', pages: 1, content: 'Cilj i hipoteze.', visuals: [], sectionId: 'sec-cilj', sources }] }) as unknown as typeof PLAN
    expect(coverageApplies(goalPlan([]), goal)).toBe(false)
    expect(coverageApplies(goalPlan(['I1']), goal)).toBe(true)
  })

  it('pravilo 5: provjera koja pukne ide u failed i poglavlje nije provjereno', () => {
    const run = { findings: [], questions: [], failed: ['check_argument: pukao'], notRun: [], notApplicable: [] }
    expect(summarizeChecks({ text: 'Tekst.', run, coverage: null, parts: null, fix: null })).toMatchObject({ status: 'isporuceno', delivered: true, verified: false })
    expect(summarizeChecks({ text: 'Tekst.', run: { ...run, failed: [] }, coverage: null, parts: null, fix: null })).toMatchObject({ status: 'provjereno', verified: true })
    expect(summarizeChecks({ text: '', run: { ...run, failed: [] }, coverage: null, parts: null, fix: null })).toMatchObject({ delivered: false, verified: false })
  })

  it('prihvat popravka: prazan odgovor i gubitak citata se odbijaju', () => {
    expect(acceptFix('Tekst (Horvat, 2020).', '', {}).safe).toBe(false)
    expect(acceptFix('Tekst (Horvat, 2020).', 'Tekst.', {}).safe).toBe(false)
    expect(acceptFix('Tekst (Horvat, 2020). Napomena za studenta: x.', 'Tekst (Horvat, 2020).', {}).safe).toBe(true)
  })
})

describe('measureCoverage: ista presuda na serveru i u pregledniku', () => {
  const sources = [
    { id: 'src-1', title: 'A', authors: 'Horvat, Ana', year: '2020', verified: true, abstract: 'Sažetak prvog izvora.' },
    { id: 'src-2', title: 'B', authors: 'Kovač, Ivo', year: '2021', verified: true, abstract: 'Sažetak drugog izvora.' },
  ]
  const full = (sourceId: string) => ({ sourceId, pageLabel: '3', pageKind: 'printed' as const, passage: 1, text: 'Odlomak.' })

  it('okvir bez izvora ne traži pokrivenost; poglavlje tijela čita izvore poglavlja i svih potpoglavlja', () => {
    expect(measureCoverage(PLAN, { id: 'sec-uvod', title: '1. Uvod', kind: 'chapter' }, sources, [])).toBeNull()
    const both = measureCoverage(PLAN, SECTION, sources, [full('src-1'), full('src-2')])
    expect(both).toMatchObject({ verdict: 'dovoljno' })
    // Negativna kontrola: odlomak samo jednog planiranog izvora nije dovoljan.
    expect(measureCoverage(PLAN, SECTION, sources, [full('src-1')])).toMatchObject({ verdict: 'smanjen_opseg' })
  })
})

describe('ciljana revizija: plan iz prethodnog pokušaja (dio B)', () => {
  const ONE = 'Građani podržavaju socijalnu Europu (Horvat, 2020).'
  const TWO = 'Potpora od 62 posto ovisi o povjerenju (Kovač, 2021).'
  const stitched = () => stitchParts([{ part: parts()[0], text: ONE }, { part: parts()[1], text: TWO }])
  const checksWith = (findings: Parameters<typeof runChapterChecks>[0] extends never ? never : Array<Record<string, unknown>>) =>
    summarizeChecks({ text: stitched(), run: { findings: findings as never, questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null })

  it('rastavlja složeno poglavlje natrag na potpoglavlja; ručno izmijenjen naslov nije pogađanje (negativna kontrola)', () => {
    expect(splitStitched(stitched(), parts())?.map((item) => item.text)).toEqual([ONE, TWO])
    expect(splitStitched(stitched().replace('2.2. Potpora', '2.2. Potpora i ostalo'), parts())).toBeNull()
    expect(splitStitched(`Uvodna rečenica.\n\n${stitched()}`, parts())).toBeNull()
  })

  it('prepisuje samo potpoglavlje s nalazom, ostalo preuzima; brojke iz nalaza smiju se promijeniti', () => {
    const plan = revisionPlan(parts(), { attempt: 1, text: stitched(), checks: checksWith([{ id: 'p-raspon', source: 'brojke', level: 'HARD', category: 'mehanicko', message: 'postotak izvan raspona', excerpt: 'od 62 posto', part: 2 }]) })
    expect(plan?.fromAttempt).toBe(1)
    expect([...(plan?.kept.entries() ?? [])]).toEqual([[1, ONE]])
    const target = plan?.rewrite.get(2)
    expect(target).toMatchObject({ previous: TWO, intended: { '62': 'postotak izvan raspona' } })
    expect(target?.findings[0]).toContain('mjesto: "od 62 posto"')
  })

  it('nalaz bez mjesta, nalaz za autora ili tekst koji se ne da rastaviti daju pisanje cijelog poglavlja (negativne kontrole)', () => {
    const base = { id: 'x', source: 'stil', level: 'HARD', category: 'mehanicko', message: 'm' }
    expect(revisionPlan(parts(), { attempt: 1, text: stitched(), checks: checksWith([base]) })).toBeNull()
    expect(revisionPlan(parts(), { attempt: 1, text: stitched(), checks: checksWith([{ ...base, category: 'treba_autora', part: 1 }]) })).toBeNull()
    expect(revisionPlan(parts(), { attempt: 1, text: 'Ručno prepisano poglavlje.', checks: checksWith([{ ...base, part: 1 }]) })).toBeNull()
    expect(revisionPlan(parts(), { attempt: 1, text: stitched(), checks: checksWith([]) })).toBeNull()
    expect(revisionPlan(null, { attempt: 1, text: stitched(), checks: checksWith([{ ...base, part: 1 }]) })).toBeNull()
  })

  it('verify-rewrite čuva citate i brojke prethodnog teksta, osim brojke koju nalaz označava', () => {
    expect(acceptRevision({ previous: TWO, intended: {} }, 'Potpora od 62 posto ovisi o povjerenju.', {}).safe).toBe(false)
    expect(acceptRevision({ previous: TWO, intended: {} }, 'Potpora od 26 posto ovisi o povjerenju (Kovač, 2021).', {}).safe).toBe(false)
    expect(acceptRevision({ previous: TWO, intended: { '62': 'postotak izvan raspona' } }, 'Potpora od 26 posto ovisi o povjerenju (Kovač, 2021).', {}).safe).toBe(true)
    // Negativna kontrola: ispravak ne smije usput dodati drugu brojku ni dirati neoznačenu.
    expect(acceptRevision({ previous: TWO, intended: { '62': 'postotak izvan raspona' } }, 'Potpora od 26 posto u 2019. ovisi o povjerenju (Kovač, 2021).', {}).safe).toBe(false)
    expect(acceptRevision({ previous: 'Od 62 posto i 40 ispitanika (Kovač, 2021).', intended: { '62': 'x' } }, 'Od 62 posto i 41 ispitanika (Kovač, 2021).', {}).safe).toBe(false)
    expect(acceptRevision({ previous: '', intended: {} }, 'Novo potpoglavlje.', {}).safe).toBe(true)
    expect(acceptRevision({ previous: '', intended: {} }, '  ', {}).safe).toBe(false)
  })
})

describe('prekratko poglavlje (test s modelom, 19. 12. 2026.)', () => {
  it('poglavlje ispod donje granice specifikacije dobiva signal, a na granici ili bez granice ne', () => {
    expect(shortChapterFindings(971, 1050, '1. Uvod')).toEqual([{ id: 'opseg-ispod-granice', source: 'plan', level: 'SIGNAL', message: 'poglavlje "1. Uvod" ima 971 riječi, ispod donje granice od 1050 riječi', advice: 'Dopiši ono što plan poglavlja traži ili zapiši odstupanje od plana s razlogom; manjak ide na račun ukupnog opsega rada.' }])
    expect(shortChapterFindings(1050, 1050, '1. Uvod')).toEqual([])
    expect(shortChapterFindings(10, 0, '1. Uvod')).toEqual([])
  })
})
