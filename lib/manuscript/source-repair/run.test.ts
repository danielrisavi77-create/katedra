import { beforeAll, describe, expect, it, vi } from 'vitest'

import { analyzeStudentTable } from '../../empirical/data/analyze'
import type { StudentDataV1 } from '../../empirical/data/student-data'
import { parseTextTable } from '../../empirical/data/table'
import type { EvidenceSourceRecord } from '../../evidence/types'
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, type CitationFinding } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import { passageKeys, passageRef, type SourceRepairItem } from './contract'
import { composeCitation } from './citations'
import { candidatesFor } from './evidence'
import { protectionFor } from './policy'
import { asInPaper } from './proposals'
import { repairSources, type RepairInput, type RepairPorts } from './run'
import { REPAIR_LIMITS, REPAIR_TEXT_CHANGES, type RepairStyle } from './types'
import { undoRepair } from './undo'

const HORVAT: ManuscriptSourceV1 = { id: 'h', title: 'Studentsko odgađanje', authors: 'Horvat, Ana', year: '2020', verified: true, type: 'article' }
const KOVAC: ManuscriptSourceV1 = { id: 'k', title: 'Samoregulacija učenja', authors: 'Kovač, Ivan', year: '2021', verified: true, type: 'article' }
const NOVAK: ManuscriptSourceV1 = { id: 'n', title: 'Planiranje vremena', authors: 'Novak, Petra', year: '2022', verified: true, type: 'article' }

const record = (sourceId: string, passages: Array<[page: string | null, text: string, kind?: 'printed' | 'physical' | 'none']>): EvidenceSourceRecord => ({
  sourceId, fileName: `${sourceId}.pdf`, pageCount: passages.length, pageKind: 'printed', hints: {}, textChars: 1_000, ingestedAt: '2026-12-22T00:00:00.000Z',
  passages: passages.map(([pageLabel, text, kind = 'printed'], index) => ({ id: `${sourceId}-${index}`, sourceId, pageLabel, pageKind: kind, passage: index + 1, text, charStart: index * 1_000, charEnd: index * 1_000 + text.length })),
})

const P_NUMBERS = 'U ispitanom uzorku studenata prokrastinacija se redovito javlja kod 46,5 % sudionika, najčešće pri pisanju dužih radova.'
const P_OTHER = 'Autorica u ovom dijelu opisuje kako su nastavnici procjenjivali motivaciju i koje su ocjene davali tijekom semestra.'
const P_KOVAC = 'Studenti koji redovito planiraju učenje rjeđe odgađaju svoje obveze od studenata koji ne planiraju.'

const APA: RepairStyle = { key: 'apa7', pages: 'navod', footnotes: false, numeric: false }
const FPZG: RepairStyle = { key: 'fpzg', pages: 'svaki', footnotes: false, numeric: false }

const finding = (quote: string, problem: CitationFinding['problem'], extra: Partial<CitationFinding> = {}): CitationFinding => ({ id: quote.slice(0, 5), quote, problem, note: 'Nalaz.', severity: 'vazno', origin: 'ai', located: true, ...extra })
const checkReply = (rows: unknown[] = []): string => `${CITATION_JSON_OPEN}${JSON.stringify({ findings: rows })}${CITATION_JSON_CLOSE}`
/** Odgovor modela: odabrani odlomak po tekstu, da test ne ovisi o broju P. */
type Row = { radnja: string; tekst?: string; recenica?: string; traziti?: boolean }
const reply = (rows: Row[]) => async (items: SourceRepairItem[], evidence: Array<{ sourceId: string; pageLabel: string | null; passage: number; text: string }>): Promise<string> => {
  const keys = passageKeys(items)
  return JSON.stringify({ popravci: rows.map((row, index) => {
    const hit = evidence.find((item) => row.tekst && item.text.includes(row.tekst))
    return { id: index + 1, radnja: row.radnja, odlomak: hit ? keys.get(passageRef(hit)) : null, recenica: row.recenica ?? '', traziti: row.traziti ?? false }
  }) })
}

function setup(over: Partial<Omit<RepairInput, 'ports'>> & { text: string }, ports: Partial<RepairPorts> = {}) {
  const all = {
    propose: vi.fn(ports.propose ?? (async () => '{"popravci":[]}')),
    check: vi.fn(ports.check ?? (async () => checkReply())),
    current: ports.current ?? (() => true),
    isBudgetError: ports.isBudgetError ?? (() => false),
    ...(ports.search ? { search: vi.fn(ports.search) } : {}),
    ...(ports.save ? { save: vi.fn(ports.save) } : {}),
  }
  const input: RepairInput = {
    findings: [], material: { sources: [HORVAT, KOVAC], records: [record('h', [['12', P_NUMBERS], ['31', P_OTHER]]), record('k', [['77', P_KOVAC]])] },
    evidence: [], style: APA, protection: protectionFor({ meta: {}, sources: [] }), budget: { calls: 0, searches: 0 }, signal: new AbortController().signal, textChanges: true, ...over, ports: all,
  }
  return { input, ports: all }
}

const LEAD = 'Uvodna rečenica odlomka najavljuje temu.'
const TAIL = 'Završna rečenica odlomka zaokružuje misao.'
const wrap = (sentence: string): string => `2.1. Pojam\n\n${LEAD} ${sentence} ${TAIL}\n\nDrugi odlomak ostaje isti,  i s dvostrukim razmakom.`

describe('stranica', () => {
  const claim = 'Prokrastinacija se javlja kod 46,5 % studenata u uzorku (Horvat, 2020: [PROVJERI STR.]).'

  it('potvrđuje stranicu iz odlomka u kojem stoji brojka tvrdnje, bez poziva za prijedlog', async () => {
    const { input, ports } = setup({ text: wrap(claim), style: FPZG, findings: [finding(claim, 'provjeri_stranicu', { relation: 'supports', sourceKey: 'I1' })] })
    const out = await repairSources(input)
    expect(out.text).toBe(wrap('Prokrastinacija se javlja kod 46,5 % studenata u uzorku (Horvat, 2020: 12).'))
    expect(ports.propose).not.toHaveBeenCalled()
    expect(ports.check).toHaveBeenCalledTimes(1)
    expect(out.log.repairs).toMatchObject([{ action: 'stranica_potvrdena', before: claim, model: false, source: { id: 'h', page: '12' } }])
    expect(out.findings).toEqual([])
  })

  it('krivu stranicu ispravlja prema odlomku', async () => {
    const wrong = claim.replace('[PROVJERI STR.]', '45')
    const { input } = setup({ text: wrap(wrong), style: FPZG, findings: [finding(wrong, 'provjeri_stranicu', { sourceKey: 'I1' })] })
    const out = await repairSources(input)
    expect(out.text).toContain('(Horvat, 2020: 12)')
    expect(out.log.repairs[0].action).toBe('stranica_ispravljena')
  })

  it.each([
    ['fizički broj stranice', [['12', P_NUMBERS, 'physical']]],
    ['ista brojka na dvije stranice', [['12', P_NUMBERS], ['40', `${P_NUMBERS} Isti nalaz ponavlja se u raspravi.`]]],
    ['brojke nema u izvoru', [['12', P_OTHER]]],
  ] as const)('ne potvrđuje: %s (negativna kontrola)', async (_name, passages) => {
    const { input } = setup({ text: wrap(claim), style: FPZG, material: { sources: [HORVAT], records: [record('h', passages.map((item) => [...item] as [string, string, 'printed' | 'physical']))] }, findings: [finding(claim, 'provjeri_stranicu', { sourceKey: 'I1' })] })
    const out = await repairSources(input)
    expect(out.text).toBe(wrap(claim))
    expect(out.log.open).toMatchObject([{ quote: claim }])
  })

  it('miče nepotvrđenu stranicu samo gdje je stil ne traži, a uz doslovni navod je ostavlja', async () => {
    const plain = 'Autorica opisuje kako studenti doživljavaju rokove (Horvat, 2020, str. [PROVJERI STR.]).'
    const quoted = 'Autorica navodi da je "odgađanje studentima svakodnevna i ustaljena navika" (Horvat, 2020, str. [PROVJERI STR.]).'
    const out = await repairSources(setup({ text: wrap(plain), findings: [finding(plain, 'oznaka', { origin: 'local' })] }).input)
    expect(out.text).toContain('rokove (Horvat, 2020).')
    expect(out.log.repairs[0].action).toBe('stranica_uklonjena')
    const kept = await repairSources(setup({ text: wrap(quoted), findings: [finding(quoted, 'oznaka', { origin: 'local' })] }).input)
    expect(kept.text).toBe(wrap(quoted))
  })

  it.each([
    'Autorica opisuje rokove, a Horvat i sur. (2020, str. [PROVJERI STR.]) dodaju primjere.',
    'Autorica opisuje kako studenti doživljavaju rokove (Horvat i sur., 2020, str. [PROVJERI STR.]; Kovač, 2021).',
  ])('prepoznaje oznaku unutar narativnog i višestrukog citata: %s', async (sentence) => {
    const out = await repairSources(setup({ text: wrap(sentence), findings: [finding(sentence, 'oznaka', { origin: 'local' })] }).input)
    expect(out.text).toBe(wrap(sentence.replace(', str. [PROVJERI STR.]', '')))
  })

  it('u fusnoti s dva autora potvrđuje stranicu istog djela', async () => {
    const both = { ...HORVAT, authors: 'Horvat, Ana; Perić, Iva' }
    const note = 'Prokrastinacija se javlja kod 46,5 % studenata.^[Horvat; Perić, Studentsko odgađanje, 2020, str. 45.] [PROVJERI STR.]'
    const out = await repairSources(setup({ text: wrap(note), style: { key: 'pravo-fusnote', pages: 'svaki', footnotes: true, numeric: false }, material: { sources: [both], records: [record('h', [['12', P_NUMBERS]])] }, findings: [finding(note, 'oznaka', { origin: 'local' })] }).input)
    expect(out.text).toContain('^[Horvat; Perić, Studentsko odgađanje, 2020, str. 12.] ')
    expect(out.text).not.toContain('PROVJERI')
  })

  it('uz web stranicu bez paginacije miče oznaku i u stilu koji traži stranicu; uz ostale izvore bez paginacije ne', async () => {
    const plain = 'Autorica opisuje kako studenti doživljavaju rokove (Horvat, 2020: [PROVJERI STR.]).'
    const paged = record('h', [[null, P_OTHER, 'none']])
    const web = { ...paged, passages: paged.passages.map((passage) => ({ ...passage, webSection: 'Rokovi' })) }
    const make = (item: EvidenceSourceRecord) => setup({ text: wrap(plain), style: FPZG, material: { sources: [HORVAT], records: [item] }, findings: [finding(plain, 'oznaka', { origin: 'local' })] }).input
    expect((await repairSources(make(web))).text).toContain('rokove (Horvat, 2020).')
    expect((await repairSources(make(paged))).text).toBe(wrap(plain))
  })

  it('kad kod ne može odlučiti, model bira odlomak, a stranicu upisuje kod', async () => {
    const vague = 'Ocjene nastavnika ovise o motivaciji studenata (Horvat, 2020: [PROVJERI STR.]).'
    const base = { text: wrap(vague), style: FPZG, findings: [finding(vague, 'provjeri_stranicu', { relation: 'supports' as const, sourceKey: 'I1' })] }
    const out = await repairSources(setup(base, { propose: reply([{ radnja: 'podupire', tekst: 'nastavnici procjenjivali' }]) as RepairPorts['propose'] }).input)
    expect(out.text).toContain('(Horvat, 2020: 31)')
    expect(out.log.repairs[0]).toMatchObject({ action: 'stranica_potvrdena', model: true })
    // Tvrdnja koju provjera smatra potkrijepljenom ne smije se ublažiti ni ukloniti.
    const removed = await repairSources(setup(base, { propose: reply([{ radnja: 'ukloni' }]) as RepairPorts['propose'] }).input)
    expect(removed.text).toBe(wrap(vague))
  })
})

describe('potpora', () => {
  const wrong = 'Studenti koji planiraju učenje rjeđe odgađaju obveze (Horvat, 2020).'
  const base = { text: wrap(wrong), findings: [finding(wrong, 'izvor_ne_podupire', { relation: 'contextualizes', sourceKey: 'I1' })] }

  it('citat prelazi na izvor čiji odlomak nosi tvrdnju; rečenica i ostatak odlomka ostaju isti', async () => {
    const { input } = setup(base, { propose: reply([{ radnja: 'podupire', tekst: 'redovito planiraju' }]) as RepairPorts['propose'] })
    const out = await repairSources(input)
    expect(out.text).toBe(wrap('Studenti koji planiraju učenje rjeđe odgađaju obveze (Kovač, 2021).'))
    expect(out.log.repairs).toMatchObject([{ action: 'drugi_izvor', source: { id: 'k' } }])
  })

  it('u izvoru bez paginacije dva odlomka smiju nositi isti broj: uz zahtjev ide svaki na koji se rečenica poziva', async () => {
    const claim = 'Studenti koji planiraju učenje rjeđe odgađaju obveze (Kovač, 2021).'
    const same = record('k', [[null, P_KOVAC, 'none'], [null, 'Planiranje učenja studenti najčešće povezuju s manje odgađanja obveza pred ispite.', 'none']])
    same.passages = same.passages.map((item) => ({ ...item, passage: 4 }))
    const { input, ports } = setup({ text: wrap(claim), findings: [finding(claim, 'izvor_ne_podupire')], material: { sources: [KOVAC], records: [same] } })
    await repairSources(input)
    const [items, evidence] = ports.propose.mock.calls[0]
    expect(items[0].passages).toHaveLength(2)
    expect(evidence.map(passageRef).sort()).toEqual([...items[0].passages].sort())
  })

  it('odbacuje potporu kad odlomak nema brojku tvrdnje (negativna kontrola)', async () => {
    const numeric = 'Čak 72,4 % studenata koji planiraju učenje rjeđe odgađa obveze (Horvat, 2020).'
    const { input } = setup({ text: wrap(numeric), findings: [finding(numeric, 'izvor_ne_podupire', { sourceKey: 'I1' })] }, { propose: reply([{ radnja: 'podupire', tekst: 'redovito planiraju' }]) as RepairPorts['propose'] })
    const out = await repairSources(input)
    expect(out.text).toBe(wrap(numeric))
    expect(out.log.repairs).toEqual([])
    expect(out.log.open).toHaveLength(1)
  })

  it('tvrdnji s [TREBA IZVOR] dodaje citat i miče oznaku', async () => {
    const bare = 'Studenti koji planiraju učenje rjeđe odgađaju obveze [TREBA IZVOR].'
    const out = await repairSources(setup({ text: wrap(bare), findings: [finding(bare, 'oznaka', { origin: 'local' })] }, { propose: reply([{ radnja: 'podupire', tekst: 'redovito planiraju' }]) as RepairPorts['propose'] }).input)
    expect(out.text).toBe(wrap('Studenti koji planiraju učenje rjeđe odgađaju obveze (Kovač, 2021).'))
  })

  it('bez odlomka u radu traži nov izvor, dodaje ga na kraj popisa i sprema samo kad ga citira', async () => {
    const claim = 'Tjedni raspored smanjuje broj propuštenih rokova [TREBA IZVOR].'
    const passage = 'Uvođenje tjednog rasporeda smanjilo je broj propuštenih rokova u obje promatrane skupine studenata.'
    let round = 0
    const propose = (async (...args: Parameters<RepairPorts['propose']>) => { round += 1; return (reply(round === 1 ? [{ radnja: 'nista', traziti: true }] : [{ radnja: 'podupire', tekst: 'tjednog rasporeda' }]) as RepairPorts['propose'])(...args) })
    const found = [{ source: NOVAK, record: record('n', [['5', passage]]) }]
    const make = (saved: boolean) => { round = 0; return setup({ text: wrap(claim), findings: [finding(claim, 'oznaka', { origin: 'local' })] }, { propose, search: async () => found, save: async () => saved }) }
    const ok = make(true)
    const out = await repairSources(ok.input)
    expect(out.text).toContain('propuštenih rokova (Novak, 2022).')
    expect(out.newSources.map((item) => item.source.id)).toEqual(['n'])
    expect(ok.ports.check.mock.calls[0][2].map((source) => source.id)).toEqual(['h', 'k', 'n'])
    expect(out.log).toMatchObject({ searches: 1, repairs: [{ action: 'novi_izvor' }] })
    // Izvor koji nije spremljen ne smije ostati citiran.
    const unsaved = await repairSources(make(false).input)
    expect(unsaved.text).toBe(wrap(claim))
    expect(unsaved.newSources).toEqual([])
  })

  it('pretraga bez nalaza ne sprema ništa', async () => {
    const { input, ports } = setup(base, { propose: reply([{ radnja: 'nista', traziti: true }]) as RepairPorts['propose'], search: async () => [], save: async () => true })
    const out = await repairSources(input)
    expect(out.text).toBe(base.text)
    expect(ports.search).toHaveBeenCalledTimes(1)
    expect(ports.save).not.toHaveBeenCalled()
  })
})

describe('ublažavanje', () => {
  const strong = 'Svi studenti koji planiraju učenje nikad ne odgađaju obveze (Kovač, 2021).'
  const base = { text: wrap(strong), findings: [finding(strong, 'izvor_ne_podupire', { sourceKey: 'I2' })] }
  const soften = (recenica: string, tekst: string | undefined = 'redovito planiraju') => reply([{ radnja: 'ublazi', recenica, ...(tekst ? { tekst } : {}) }]) as RepairPorts['propose']

  it('svodi tvrdnju na odlomak i čuva citat', async () => {
    const out = await repairSources(setup(base, { propose: soften('Studenti koji planiraju učenje rjeđe odgađaju obveze ⟦1⟧.') }).input)
    expect(out.text).toBe(wrap('Studenti koji planiraju učenje rjeđe odgađaju obveze (Kovač, 2021).'))
    expect(out.log.repairs[0].action).toBe('ublazeno')
  })

  it.each([
    ['nova brojka', 'Oko 30 % studenata koji planiraju učenje rjeđe odgađa obveze ⟦1⟧.'],
    ['novo ime', 'Studenti koji planiraju prema modelu Zimmerman rjeđe odgađaju obveze ⟦1⟧.'],
    ['novi citat', 'Studenti koji planiraju učenje rjeđe odgađaju obveze ⟦1⟧ (Perić, 2019).'],
    ['izmišljena oznaka citata', 'Studenti koji planiraju učenje rjeđe odgađaju obveze ⟦2⟧.'],
    ['govor o postupku', 'Studenti prema dostupnim izvatcima rjeđe odgađaju obveze ⟦1⟧, kaže odlomak.'],
    ['dvije rečenice', 'Studenti rjeđe odgađaju obveze ⟦1⟧. Planiranje im pritom pomaže.'],
  ])('odbacuje prijedlog: %s (negativna kontrola)', async (_name, sentence) => {
    const out = await repairSources(setup(base, { propose: soften(sentence) }).input)
    expect(out.text).toBe(base.text)
    expect(out.log.repairs).toEqual([])
  })

  it('bez odlomka se tvrdnja smije samo suziti, ne dopuniti', async () => {
    const claim = 'Zakonodavac je ovdje prvi put naveo konkretne kategorije podataka.'
    const input = { text: wrap(claim), findings: [finding(claim, 'bez_izvora')] }
    const narrowed = await repairSources(setup(input, { propose: soften('Zakonodavac je ovdje naveo konkretne kategorije podataka.', '') }).input)
    expect(narrowed.text).toBe(wrap('Zakonodavac je ovdje naveo konkretne kategorije podataka.'))
    const added = await repairSources(setup(input, { propose: soften('Zakonodavac je ovdje naveo biometrijske kategorije podataka.', '') }).input)
    expect(added.text).toBe(input.text)
  })

  it('cijelu rečenicu nikad ne uklanja, ni kad citirani izvor proturječi: mjesto ostaje otvoreno', async () => {
    const against = { ...base, findings: [finding(strong, 'izvor_ne_podupire', { sourceKey: 'I2', relation: 'contradicts' })] }
    const out = await repairSources(setup(against, { propose: reply([{ radnja: 'ukloni', tekst: 'redovito planiraju' }]) as RepairPorts['propose'] }).input)
    expect(out.text).toBe(base.text)
    expect(out.log).toMatchObject({ repairs: [], open: [{ quote: strong }] })
  })
})

describe('ponovna provjera, granice i prekid', () => {
  const wrong = 'Studenti koji planiraju učenje rjeđe odgađaju obveze (Horvat, 2020).'
  const after = 'Studenti koji planiraju učenje rjeđe odgađaju obveze (Kovač, 2021).'
  const base = { text: wrap(wrong), findings: [finding(wrong, 'izvor_ne_podupire', { sourceKey: 'I1' })] }
  const propose = reply([{ radnja: 'podupire', tekst: 'redovito planiraju' }]) as RepairPorts['propose']

  it('vraća staro kad ponovljena provjera nije bolja', async () => {
    const out = await repairSources(setup(base, { propose, check: async () => checkReply([{ quote: after, problem: 'izvor_ne_podupire', note: 'I dalje ne.', severity: 'vazno' }]) }).input)
    expect(out.text).toBe(base.text)
    expect(out.findings).toMatchObject([{ quote: wrong, problem: 'izvor_ne_podupire' }])
    expect(out.log.open[0].why).toMatch(/nije bila bolja/)
  })

  it('zadržava popravak kad je ostala samo otvorena stranica, i nalaz ostaje vidljiv', async () => {
    const out = await repairSources(setup(base, { propose, check: async () => checkReply([{ quote: after, problem: 'provjeri_stranicu', relation: 'supports', note: 'Stranica.', severity: 'sitno' }]) }).input)
    expect(out.text).toContain(after)
    expect(out.findings).toMatchObject([{ problem: 'provjeri_stranicu' }])
  })

  it.each([
    ['proračun', true, 'proracun'],
    ['greška', false, 'greska'],
  ])('kad ponovna provjera ne prođe (%s), modelski prijedlog se vraća, a stranica koju dokazuje kod ostaje', async (_name, budget, stoppedBy) => {
    const paged = 'Prokrastinacija se javlja kod 46,5 % studenata u uzorku (Horvat, 2020: [PROVJERI STR.]).'
    const text = `${wrap(wrong)}\n\n${LEAD} ${paged}`
    const { input, ports } = setup({ text, style: FPZG, findings: [...base.findings, finding(paged, 'provjeri_stranicu', { sourceKey: 'I1' })] }, { propose, check: async () => { throw new Error('402') }, isBudgetError: () => budget })
    const out = await repairSources(input)
    expect(out.text).toBe(text.replace('[PROVJERI STR.]', '12'))
    expect(out.log).toMatchObject({ stoppedBy, calls: 2 })
    expect(ports.check).toHaveBeenCalledTimes(1)
  })

  it('istek proračuna na prvom pozivu zaustavlja sve daljnje pozive', async () => {
    const { input, ports } = setup(base, { propose: async () => { throw new Error('402') }, isBudgetError: () => true, search: async () => [], save: async () => true })
    const out = await repairSources(input)
    expect(out).toMatchObject({ text: base.text, log: { stoppedBy: 'proracun', calls: 1 } })
    expect(ports.search).not.toHaveBeenCalled()
    expect(ports.check).not.toHaveBeenCalled()
  })

  it('granica po radu dijeli se među poglavljima i nikad se ne prelazi', async () => {
    const budget = { calls: REPAIR_LIMITS.callsPerWork - 1, searches: 0 }
    const { input, ports } = setup({ ...base, budget }, { propose })
    const out = await repairSources(input)
    expect(out.text).toBe(base.text)
    expect(ports.propose).not.toHaveBeenCalled()
    expect(budget.calls).toBeLessThanOrEqual(REPAIR_LIMITS.callsPerWork)
    expect(out.log.stoppedBy).toBe('granica')
  })

  it('granica po poglavlju vrijedi i uz mnogo nalaza i pretragu', async () => {
    const claims = Array.from({ length: 30 }, (_unused, index) => `Tvrdnja broj ${String.fromCharCode(65 + index % 26)}${index} o planiranju učenja nema navedeni izvor.`)
    const { input, ports } = setup({ text: claims.join(' '), findings: claims.map((item) => finding(item, 'bez_izvora')) }, {
      propose: async (items) => JSON.stringify({ popravci: items.map((_item, index) => ({ id: index + 1, radnja: 'ukloni', odlomak: null, recenica: '', traziti: true })) }), search: async () => [{ source: NOVAK, record: record('n', [['5', P_KOVAC]]) }], save: async () => true,
    })
    const out = await repairSources(input)
    expect(out.log.calls).toBeLessThanOrEqual(REPAIR_LIMITS.callsPerChapter)
    expect(ports.propose.mock.calls.length + ports.check.mock.calls.length + (ports.search?.mock.calls.length ?? 0)).toBe(out.log.calls)
    expect(out.log.open.length).toBeGreaterThan(0)
  })

  it('prekid usred poziva ostavlja cijeli tekst i nalaze', async () => {
    const controller = new AbortController()
    const { input } = setup({ ...base, signal: controller.signal }, { propose, check: async () => { controller.abort(); throw new DOMException('prekid', 'AbortError') } })
    const out = await repairSources(input)
    expect(out).toMatchObject({ text: base.text, findings: base.findings, log: { stoppedBy: 'prekid', repairs: [] } })
  })

  it('poglavlje koje je student u međuvremenu uredio ili prihvatio ostaje netaknuto, a novi izvor se ne sprema', async () => {
    const { input } = setup(base, { propose, current: () => false })
    expect((await repairSources(input)).text).toBe(base.text)
  })

  it('drugi prolaz nad popravljenim tekstom ne mijenja ništa i ne zove model', async () => {
    const first = await repairSources(setup(base, { propose }).input)
    const again = setup({ text: first.text, previous: first.log, findings: [finding(after, 'izvor_ne_podupire', { sourceKey: 'I2' })] }, { propose })
    const second = await repairSources(again.input)
    expect(second.text).toBe(first.text)
    expect(again.ports.propose).not.toHaveBeenCalled()
    expect(second.log.repairs).toEqual(first.log.repairs)
    // Negativna kontrola: bez zapisa prethodnog prolaza isti nalaz pokreće popravak.
    const without = setup({ text: first.text, findings: [finding(after, 'izvor_ne_podupire', { sourceKey: 'I2' })] }, { propose })
    await repairSources(without.input)
    expect(without.ports.propose).toHaveBeenCalled()
  })
})

describe('studentov tekst', () => {
  const remove = { propose: reply([{ radnja: 'ukloni' }]) as RepairPorts['propose'] }
  let data: StudentDataV1
  beforeAll(async () => {
    // Stvarni zapis: isti izračun kao u dijalogu "Imaš li podatke?".
    const table = parseTextTable('skupina;stres\nA;3,1\nA;3,9\nB;2,2\nB;2,6\nB;2,9')
    data = { schemaVersion: 1, status: 'imam', at: '2026-12-22T10:00:00Z', results: await analyzeStudentTable({ table, origin: 'Anketa.', variables: [{ index: 0, label: 'skupina', kind: 'kategorija' }, { index: 1, label: 'stres', kind: 'broj' }], requests: [{ type: 'odnos', a: 'stres', b: 'skupina' }] }) }
  })
  const run = async (sentence: string, meta: { studentData?: StudentDataV1 }, problem: CitationFinding['problem'] = 'izvor_ne_podupire') => {
    const { input, ports } = setup({ text: wrap(sentence), findings: [finding(sentence, problem, { origin: 'local' })], protection: protectionFor({ meta, sources: [] }) }, remove)
    return { out: await repairSources(input), asked: ports.propose.mock.calls.length > 0 }
  }

  it('ne dira brojku iz izračuna ni kad uz nju stoji citat; bez podataka istu rečenicu popravlja (negativna kontrola)', async () => {
    const sentence = 'Prosječan stres u skupini A iznosi 3,50 (Horvat, 2020).'
    const kept = await run(sentence, { studentData: data })
    expect(kept).toMatchObject({ asked: false, out: { text: wrap(sentence) } })
    expect(kept.out.log.open[0].why).toContain('iz tvojih podataka')
    expect((await run(sentence, {})).asked).toBe(true)
  })

  it('uz studentove podatke štiti i necitiranu brojku, a tuđu citiranu brojku i dalje popravlja', async () => {
    expect((await run('U anketi je 58,1 % ispitanika potvrdilo odgađanje.', { studentData: data }, 'brojka_bez_izvora')).asked).toBe(false)
    expect((await run('U anketi je 58,1 % ispitanika potvrdilo odgađanje (Horvat, 2020).', { studentData: data })).asked).toBe(true)
  })

  it('odgovor "tek ću prikupiti" ili "nemam" nije podatak: brojka bez izvora se popravlja', async () => {
    for (const status of ['prikupit_cu', 'nemam'] as const) expect((await run('U anketi je 58,1 % ispitanika potvrdilo odgađanje.', { studentData: { schemaVersion: 1, status, at: '2026-12-22T10:00:00Z' } }, 'brojka_bez_izvora')).asked).toBe(true)
  })

  it('datum odgovora i otisak podataka nisu brojke rada', () => {
    const { numbers } = protectionFor({ meta: { studentData: data }, sources: [] })
    expect(numbers.has('3.5')).toBe(true)
    expect(numbers.has('2026')).toBe(false)
    expect(numbers.has('12')).toBe(false)
  })

  it('rečenicu s [PODATAK] ne mijenja', async () => {
    expect(await run('Prosjek ocjena iznosi [PODATAK: prosjek] među ispitanicima.', {})).toMatchObject({ asked: false })
  })
})

describe('vraćanje staroga', () => {
  const strong = 'Svi studenti koji planiraju učenje nikad ne odgađaju obveze (Kovač, 2021).'
  const base = { text: wrap(strong), findings: [finding(strong, 'izvor_ne_podupire', { sourceKey: 'I2', relation: 'contradicts' })] }

  it.each([
    ['ublaženu', { radnja: 'ublazi', tekst: 'redovito planiraju', recenica: 'Studenti koji planiraju učenje rjeđe odgađaju obveze ⟦1⟧.' }],
  ])('vraća %s rečenicu na isto mjesto, znak po znak, i ne popravlja je ponovno', async (_name, row) => {
    const propose = reply([row]) as RepairPorts['propose']
    const out = await repairSources(setup(base, { propose }).input)
    expect(out.text).not.toBe(base.text)
    const [repair] = out.log.repairs
    expect(undoRepair(out.text, repair)).toBe(base.text)
    const log = { ...out.log, repairs: [{ ...repair, undone: true as const }] }
    const again = setup({ ...base, previous: log }, { propose })
    expect((await repairSources(again.input)).text).toBe(base.text)
    expect(again.ports.propose).not.toHaveBeenCalled()
    // Tekst koji je student u međuvremenu promijenio ne prepisuje se.
    expect(undoRepair('Sasvim drugi tekst poglavlja.', repair)).toBeNull()
    expect(undoRepair(out.text, log.repairs[0])).toBeNull()
  })

  it('rečenicu uklonjenu u ranijem radu vraća na isto mjesto', () => {
    const removed = { id: 'popravak-1', action: 'uklonjeno' as const, problem: 'izvor_ne_podupire' as const, before: strong, after: '', reason: 'Ranije uklonjeno.', model: true, beside: { sentence: LEAD, at: 'iza' as const } }
    expect(undoRepair(base.text.replace(`${strong} `, ''), removed)).toBe(base.text)
  })
})

describe('brojevi jednadžbi i razina pouzdanosti', () => {
  // Lažan nalaz lokalne provjere ne smije postati izmjena teksta: ni prijedlog, ni sužavanje, ni uklanjanje.
  const remove = { propose: reply([{ radnja: 'ukloni' }]) as RepairPorts['propose'] }
  const many = Array.from({ length: 16 }, (_item, index): ManuscriptSourceV1 => ({ ...HORVAT, id: `s${index}`, title: `Izvor ${index}`, authors: `Autor${index}, Ana` }))
  const NUMERIC: RepairStyle = { key: 'ieee', pages: 'navod', footnotes: false, numeric: true }
  it.each([
    ['(15) bez izvora na popisu', 'Uvrštavanjem u jednadžbu (15) dobiva se ukupni otpor sustava.', 'izvor_nije_na_popisu', APA, undefined],
    ['(15) kad popis ima 16 izvora', 'Uvrštavanjem u (15) dobiva se ukupni otpor sustava.', 'izvor_ne_podupire', APA, many],
    ['(15) u brojčanom stilu', 'Prema izrazu (15) otpor raste s duljinom vodiča.', 'izvor_ne_podupire', NUMERIC, many],
    ['95-postotni interval', 'Za procjenu je izračunat 95-postotni interval pouzdanosti srednje vrijednosti.', 'brojka_bez_izvora', APA, undefined],
    ['95 % IP', 'Uz procjenu je naveden 95 % IP za svaku skupinu ispitanika.', 'brojka_nije_u_gradi', APA, undefined],
    ['95 %-tni interval', 'Prikazan je 95 %-tni interval pouzdanosti za svaku skupinu.', 'bez_izvora', APA, undefined],
    ['pouzdanost od 95 %', 'Zaključci vrijede uz pouzdanost od 95 % za sve skupine.', 'brojka_bez_izvora', APA, undefined],
  ] as const)('%s ostaje netaknut i bez poziva modela', async (_name, sentence, problem, style, sources) => {
    const { input, ports } = setup({ text: wrap(sentence), style, findings: [finding(sentence, problem, { origin: 'local' })], ...(sources ? { material: { sources: [...sources], records: [] } } : {}) }, remove)
    const out = await repairSources(input)
    expect(out.text).toBe(wrap(sentence))
    expect(ports.propose).not.toHaveBeenCalled()
    expect(ports.check).not.toHaveBeenCalled()
    expect(out.log.repairs).toEqual([])
  })

  it.each([
    ['obična brojka bez izvora', 'Odgađanje se javlja kod 95 % studenata završne godine.', APA],
    ['"(1)" kao citat u brojčanom stilu', 'Odgađanje je najčešće pri pisanju dužih radova (1).', NUMERIC],
  ] as const)('negativna kontrola: %s i dalje ide u popravak', async (_name, sentence, style) => {
    const { input, ports } = setup({ text: wrap(sentence), style, findings: [finding(sentence, 'bez_izvora')] }, remove)
    await repairSources(input)
    expect(ports.propose).toHaveBeenCalled()
  })
})

describe('popravak nikad ne pogoršava (test engina 2026-12-22)', () => {
  const EN: ManuscriptSourceV1 = { id: 'g', title: 'Repositioning for pressure injury prevention', authors: 'Gillespie, Brigid', year: '2021', verified: true, type: 'article' }
  const ALGO = 'Zbog visoke incidencije uvedeni su algoritmi prevencije i liječenja te standardi zdravstvene njege u domu za starije.'
  const material = { sources: [HORVAT, EN], records: [record('h', [['12', ALGO], ['14', 'Medicinska sestra podatke prikuplja u roku od 24 sata od prijma bolesnika i pregledava kožu.']]), record('g', [['3', 'All trials had small samples and thus were underpowered to detect treatment effects of repositioning.']])] }
  const soften = (recenica: string) => reply([{ radnja: 'ublazi', recenica }]) as RepairPorts['propose']
  const cases: Array<[string, string, string, Partial<CitationFinding>]> = [
    ['obrazloženje iz engleskog izvora', 'Autori ne zaključuju da je postupak neučinkovit, jer su usporedbe imale premalo sudionika (Gillespie, 2021).', 'Autori ne zaključuju da je postupak neučinkovit ⟦1⟧.', {}],
    ['rok od 24 sata', 'Pri prijmu treba u prva 24 sata pregledati kožu bolesnika (Horvat, 2020).', 'Pri prijmu treba pregledati kožu bolesnika ⟦1⟧.', {}],
    ['"algoritmi" koji u izvoru stoje', 'Zbog visoke incidencije uvedeni su algoritmi prevencije i standardi zdravstvene njege (Horvat, 2020).', 'Zbog visoke incidencije uvedeni su standardi zdravstvene njege ⟦1⟧.', {}],
    ['opća rečenica umjesto konkretne', 'Pregled traži jačanje sigurnosti sestara u primjeni ljestvica (Horvat, 2020).', 'Pregled traži ulaganje u obrazovanje sestara ⟦1⟧.', {}],
    ['autorovo obrazloženje bez citata', 'Dom istu osobu prati godinama, dok je na odjelu ona samo nekoliko dana.', 'Dom istu osobu prati godinama.', { problem: 'bez_izvora' }],
  ]
  it.each(cases)('ne izbacuje: %s', async (_name, sentence, next, over) => {
    const out = await repairSources(setup({ text: wrap(sentence), material, findings: [finding(sentence, 'izvor_ne_podupire', over)] }, { propose: soften(next) }).input)
    expect(out.text).toBe(wrap(sentence))
    // Razlog odbijanja ostaje zapisan, ne prešućen.
    if (!out.log.repairs.length) expect(out.log.open[0].why).toMatch(/Razlog: .+|provjeru koda \(.+\)/)
    expect(out.log.repairs.every((item) => item.before === item.after)).toBe(true)
  })

  it('odbija izmjenu na koju se oslanja susjedna rečenica, a bez nje je pušta (negativna kontrola)', async () => {
    const sentence = 'Stariji radovi zadržani su zbog ljestvica, jer noviji pregledi to pitanje preskaču (Horvat, 2020).'
    const run = async (tail: string) => repairSources(setup({ text: `${LEAD} ${sentence} ${tail}`, material, findings: [finding(sentence, 'izvor_ne_podupire')] }, { propose: soften('Stariji radovi zadržani su zbog ljestvica ⟦1⟧.') }).input)
    expect((await run('Stoga taj izbor ne iznenađuje.')).log.repairs).toEqual([])
    expect((await run('Noviji pregledi ipak donose druge podatke.')).log.repairs).toEqual([])
    expect((await run(TAIL)).text).toContain('zbog ljestvica (Horvat, 2020). Završna')
  })

  it('rečenici bez citata skida samo riječi opsega, a zaključak ostavlja i kad ga provjera ospori', async () => {
    const own = 'Otvoreno ostaje pitanje planiranja učenja, premda su upravo navike uvijek bile najosjetljivije.'
    const run = (next: string) => repairSources(setup({ text: wrap(own), findings: [finding(own, 'izvor_ne_podupire', { relation: 'contradicts', sourceKey: 'I1' })] }, { propose: soften(next) }).input)
    expect((await run('Otvoreno ostaje pitanje planiranja učenja.')).text).toBe(wrap(own))
    const scoped = own.replace('uvijek ', '')
    expect((await run(scoped)).text).toBe(wrap(scoped))
  })

  it.each([
    ['umetak iza zareza bez svoje imenice', 'Motivacija ulazi u ocjenu preko upitnika, skupa pitanja koja ispunjavaju nastavnici (Horvat, 2020).', 'Motivacija ulazi u ocjenu, skupa pitanja koja ispunjavaju nastavnici ⟦1⟧.'],
    ['rečenicu bez početka', 'Trajanje semestra i motivaciju nastavnici procjenjuju prema istom mjerilu (Horvat, 2020).', 'motivaciju nastavnici procjenjuju prema istom mjerilu ⟦1⟧.'],
    ['samo zavisnu rečenicu', 'Budući da upitnik obuhvaća nastavnike do 2020. godine, njegov popis pitanja ne izdvaja učinak ocjene (Horvat, 2020).', 'Budući da upitnik obuhvaća nastavnike ⟦1⟧.'],
    ['samo zavisnu rečenicu i kad u njoj stoji autor', 'Budući da Horvat (2020) obuhvaća nastavnike do 2020. godine, njegov popis pitanja ne izdvaja učinak ocjene.', 'Budući da ⟦1⟧ obuhvaća nastavnike.'],
  ])('odbija rez koji ostavlja %s', async (_name, sentence, next) => {
    const out = await repairSources(setup({ text: wrap(sentence), findings: [finding(sentence, 'izvor_ne_podupire', { relation: 'contradicts', sourceKey: 'I1' })] }, { propose: reply([{ radnja: 'ublazi', tekst: 'nastavnici procjenjivali', recenica: next }]) as RepairPorts['propose'] }).input)
    expect(out.text).toBe(wrap(sentence))
    expect(out.log.open[0].why).toContain('rez kvari rečenicu')
  })

  it('autorovoj rečenici bez citata ne dodaje izvor na temelju jednog izbora modela', async () => {
    const own = 'Studenti najčešće redovito planiraju učenje i rjeđe odgađaju obveze.'
    const run = (row: { radnja: string; recenica?: string }) => repairSources(setup({ text: wrap(own), findings: [finding(own, 'bez_izvora')] }, { propose: reply([{ tekst: 'redovito planiraju', ...row }]) as RepairPorts['propose'], search: async () => [] }).input)
    const next = own.replace('najčešće ', '')
    const out = await run({ radnja: 'ublazi', recenica: next })
    expect(out.text).toBe(wrap(next))
    expect(out.log.repairs[0].source).toBeUndefined()
    expect((await run({ radnja: 'podupire' })).text).toBe(wrap(own))
  })

  it('citat prebacuje samo na odlomak koji govori isto ili na isto djelo s pogrešnim autorom', async () => {
    const NOTES: RepairStyle = { key: 'chicago', pages: 'navod', footnotes: true, numeric: false }
    const wrongAuthor = (title: string) => `Ostaju i svrhe izvan učenja, poput zaštite ustanove i njezinih podataka.^[Student Istraživač, ${title}, 2021]`
    const run = (sentence: string) => repairSources(setup({ text: wrap(sentence), style: NOTES, findings: [finding(sentence, 'izvor_nije_na_popisu', { origin: 'local' })] }, { propose: reply([{ radnja: 'podupire', tekst: 'redovito planiraju' }]) as RepairPorts['propose'] }).input)
    expect((await run(wrongAuthor('Sasvim drugo djelo'))).log.repairs).toEqual([])
    expect((await run(wrongAuthor('Samoregulacija učenja'))).log.repairs).toMatchObject([{ action: 'drugi_izvor', source: { id: 'k' } }])
  })

  it('pogrešna brojka smije ispasti samo kad odlomak citiranog izvora potvrdi proturječje', async () => {
    const wrongNumber = 'Prokrastinacija se redovito javlja kod 90 % sudionika (Horvat, 2020).'
    const run = (tekst?: string) => repairSources(setup({ text: wrap(wrongNumber), findings: [finding(wrongNumber, 'izvor_ne_podupire', { relation: 'contradicts', sourceKey: 'I1' })] }, { propose: reply([{ radnja: 'ublazi', tekst, recenica: 'Prokrastinacija se redovito javlja kod sudionika ⟦1⟧.' }]) as RepairPorts['propose'] }).input)
    expect((await run('prokrastinacija se redovito')).text).toContain('javlja kod sudionika (Horvat, 2020)')
    expect((await run()).text).toBe(wrap(wrongNumber))
  })

  it('ne okreće tvrdnju ispuštanjem ili dodavanjem negacije, a kraćenje uz istu negaciju pušta', async () => {
    const run = (sentence: string, next: string) => repairSources(setup({ text: wrap(sentence), findings: [finding(sentence, 'izvor_ne_podupire', { relation: 'contradicts', sourceKey: 'I1' })] }, { propose: soften(next) }).input)
    const negative = 'Planiranje učenja nikad nije povezano s odgađanjem obveza (Horvat, 2020).'
    expect((await run(negative, 'Planiranje učenja povezano s odgađanjem obveza ⟦1⟧.')).text).toBe(wrap(negative))
    expect((await run(negative, 'Planiranje učenja nije povezano s odgađanjem obveza ⟦1⟧.')).text).toContain('učenja nije povezano')
    const positive = 'Planiranje učenja uvijek je povezano s odgađanjem obveza (Horvat, 2020).'
    expect((await run(positive, 'Planiranje učenja nije povezano s odgađanjem obveza ⟦1⟧.')).text).toBe(wrap(positive))
  })

  it('greška koju otkrije ponovljena provjera ide u drugi krug, a neriješena ostaje zapisana', async () => {
    const sentence = 'Model je uvijek provjeravan u domaćem istraživanju (Horvat, 2020).'
    const found = { problem: 'izvor_ne_podupire', relation: 'contradicts', source: 'I1', note: 'Istraživanje je provedeno u Bihaću.', severity: 'kriticno' }
    const notes: string[] = []
    const propose: RepairPorts['propose'] = async (items) => { notes.push(items[0].note); return JSON.stringify({ popravci: [{ id: 1, radnja: notes.length === 1 ? 'ublazi' : 'nista', odlomak: null, recenica: 'Model je provjeravan u domaćem istraživanju ⟦1⟧.', traziti: false }] }) }
    const out = await repairSources(setup({ text: wrap(sentence), findings: [finding(sentence, 'izvor_ne_podupire', { sourceKey: 'I1' })] }, { propose, check: async () => checkReply([{ quote: 'Model je provjeravan u domaćem istraživanju (Horvat, 2020).', ...found }]) }).input)
    expect(notes).toHaveLength(2)
    expect(notes[1]).toContain('Bihaću')
    expect(out.text).toBe(wrap(sentence))
    expect(out.findings).toMatchObject([{ severity: 'kriticno', note: expect.stringContaining('Bihaću') }])
  })

  it('brojku koja stoji u pročitanom izvoru potvrđuje kod, bez prijedloga modela', async () => {
    const sentence = 'Medicinska sestra podatke o koži bolesnika prikuplja u roku od 24 sata (Horvat, 2020).'
    const { input, ports } = setup({ text: wrap(sentence), material, findings: [finding(sentence, 'brojka_nije_u_izvoru')], textChanges: false })
    const out = await repairSources(input)
    expect(ports.propose).not.toHaveBeenCalled()
    expect(out).toMatchObject({ text: wrap(sentence), findings: [], log: { calls: 1, repairs: [{ action: 'odlomak', model: false, before: sentence, after: sentence }] } })
    // Negativna kontrola: brojke nema u citiranom izvoru.
    const missing = setup({ text: wrap(sentence.replace('24', '36')), material, findings: [finding(sentence.replace('24', '36'), 'brojka_nije_u_izvoru')], textChanges: false })
    expect((await repairSources(missing.input)).log.repairs).toEqual([])
  })

  it('kad su izmjene tvrdnje isključene, nema ni sužavanja ni novog citata, a rečenica bez citata ne troši poziv', async () => {
    // U aplikaciji su uključene.
    expect(REPAIR_TEXT_CHANGES).toBe(true)
    const strong = 'Studenti koji planiraju učenje nikad ne odgađaju obveze (Horvat, 2020).'
    const plain = 'Planiranje učenja svima smanjuje odgađanje obveza.'
    for (const row of [{ radnja: 'ublazi', recenica: 'Studenti koji planiraju učenje često ne odgađaju obveze ⟦1⟧.' }, { radnja: 'ukloni' }, { radnja: 'podupire', tekst: 'redovito planiraju' }]) {
      const { input, ports } = setup({ text: wrap(`${strong} ${plain}`), findings: [finding(strong, 'izvor_ne_podupire', { relation: 'contradicts' }), finding(plain, 'bez_izvora')], textChanges: false }, { propose: reply([row]) as RepairPorts['propose'], search: async () => [], save: async () => true })
      const out = await repairSources(input)
      expect(out.text).toBe(input.text)
      expect(ports.propose.mock.calls[0][0]).toHaveLength(1)
      expect(ports.search).not.toHaveBeenCalled()
      expect(out.log.open.map((item) => item.quote).sort()).toEqual([plain, strong].sort())
    }
  })

  it('tvrdnji bez citata dodaje citat samo kad se provjera, izbor odlomka i ponovna provjera slože', async () => {
    const claim = 'Studenti koji redovito planiraju učenje rjeđe odgađaju obveze.'
    const cited = 'Studenti koji redovito planiraju učenje rjeđe odgađaju obveze (Kovač, 2021: 77).'
    const run = async (over: Partial<CitationFinding>, tekst: string, found: unknown[] = [], text = claim) => {
      const { input, ports } = setup({ text: wrap(text), style: FPZG, findings: [finding(text, 'bez_izvora', over)], textChanges: false }, { propose: reply([{ radnja: 'podupire', tekst }]) as RepairPorts['propose'], check: async () => checkReply(found) })
      return { out: await repairSources(input), ports }
    }
    const { out } = await run({ supportKey: 'I2' }, 'redovito planiraju')
    expect(out).toMatchObject({ text: wrap(cited), findings: [], log: { repairs: [{ action: 'citat_dodan', before: claim, after: cited, source: { id: 'k', page: '77' } }] } })
    // Negativne kontrole: drugi izvor, izvor kojeg nema, prigovor ponovne provjere, brojka izvan odlomka.
    expect((await run({ supportKey: 'I1' }, 'redovito planiraju')).out.text).toBe(wrap(claim))
    expect((await run({ supportKey: 'I9' }, 'redovito planiraju')).ports.propose).not.toHaveBeenCalled()
    expect((await run({}, 'redovito planiraju')).ports.propose).not.toHaveBeenCalled()
    expect((await run({ supportKey: 'I2' }, 'redovito planiraju', [{ quote: cited, problem: 'izvor_ne_podupire', relation: 'contextualizes', source: 'I2', note: 'Ne nosi.', severity: 'vazno' }])).out.text).toBe(wrap(claim))
    const number = 'Studenti koji redovito planiraju učenje 38,2 % rjeđe odgađaju obveze.'
    expect((await run({ supportKey: 'I2' }, 'redovito planiraju', [], number)).out.text).toBe(wrap(number))
  })

  it('ponovljena provjera ne otvara pregledanu nepromijenjenu rečenicu kao tvrdnju bez izvora, a novu grešku uz nju i dalje javlja', async () => {
    const claim = 'Studenti koji redovito planiraju učenje rjeđe odgađaju obveze.'
    const beside = 'Planiranje zato vrijedi uvesti već na početku studija.'
    const run = (problem: string) => repairSources(setup({ text: wrap(`${claim} ${beside}`), style: FPZG, findings: [finding(claim, 'bez_izvora', { supportKey: 'I2' })], textChanges: false }, {
      propose: reply([{ radnja: 'podupire', tekst: 'redovito planiraju' }]) as RepairPorts['propose'],
      check: async () => checkReply([{ quote: beside, problem, note: 'Nalaz ponovljene provjere.', severity: 'vazno' }]),
    }).input)
    const quiet = await run('bez_izvora')
    expect(quiet.text).toContain('(Kovač, 2021: 77)')
    expect(quiet.findings).toEqual([])
    // Negativna kontrola: drugačiji nalaz o istoj rečenici ne prolazi šutke.
    const loud = await run('izvor_ne_podupire')
    expect(loud.findings.length > 0 || !loud.text.includes('(Kovač, 2021: 77)')).toBe(true)
  })

  it('odlomci s istim brojem ostaju različiti, a isti tekst se ne nudi dvaput', () => {
    const same = record('h', [[null, ALGO, 'none'], [null, ALGO, 'none'], [null, 'Dom za starije uveo je algoritme prevencije nakon visoke incidencije.', 'none']])
    const records = [{ ...same, passages: same.passages.map((item) => ({ ...item, passage: 1 })) }]
    const out = candidatesFor('Zbog visoke incidencije uvedeni su algoritmi prevencije u domu za starije.', ['h'], { sources: [HORVAT], records })
    expect(out).toHaveLength(2)
    expect(new Set(out.map((item) => item.ref)).size).toBe(2)
  })

  it('umetnuti citat ima oblik koji rad već koristi, i u fusnoti', () => {
    const TRI: ManuscriptSourceV1 = { id: 't', title: 'Determinante', authors: 'Živčić, Iva; Smojver, Sanja; Martinac, Tamara', year: '2015', verified: true }
    const LAW: ManuscriptSourceV1 = { id: 'l', title: 'Odgovornost za obradu podataka', authors: 'Pichler, Davorin', year: '2024', venue: 'Zbornik radova', verified: true }
    const FOOT: RepairStyle = { key: 'pravo-fusnote', pages: 'svaki', footnotes: true, numeric: false }
    const plain = composeCitation(TRI, null, APA, [TRI]) as string
    expect(asInPaper(plain, TRI, { sources: [TRI], records: [] }, APA)).toBe('(Živčić i sur., 2015)')
    const note = composeCitation(LAW, '101', FOOT, [LAW]) as string
    expect(note).toBe('^[Pichler, Odgovornost za obradu podataka, Zbornik radova, 2024, str. 101]')
    expect(asInPaper(note, LAW, { sources: [LAW], records: [], chapter: 'Ranija tvrdnja.^[Pichler, Odgovornost, 2024, str. 97]' }, FOOT)).toBe('^[Pichler, Odgovornost, 2024, str. 101]')
  })
})
