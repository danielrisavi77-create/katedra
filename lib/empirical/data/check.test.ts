// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runChapterChecks } from '../../agents/autopilot-checks'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { analyzeStudentTable } from './analyze'
import { displaysFor } from './assign'
import { noDataFindings, studentDataFindings } from './check'
import type { StudentResults } from './student-data'
import { parseTextTable } from './table'

let results: StudentResults
const at = (id: string) => results.ledger.find((row) => row.id === id)!.display
beforeAll(async () => {
  const table = parseTextTable(fs.readFileSync(path.join(__dirname, 'fixtures', 'sestrinstvo.csv'), 'utf8'))
  results = await analyzeStudentTable({
    table, variables: [{ index: 0, label: 'Odjel', kind: 'kategorija' }, { index: 1, label: 'Znanje prije', kind: 'broj' }, { index: 2, label: 'Znanje poslije', kind: 'broj' }, { index: 3, label: 'Pušenje', kind: 'kategorija' }],
    requests: [{ type: 'promjena', before: 'Znanje prije', after: 'Znanje poslije' }, { type: 'odnos', a: 'Znanje prije', b: 'Odjel' }],
  })
})
const hard = (text: string, role: Parameters<typeof studentDataFindings>[0]['role'] = 'rezultati') => studentDataFindings({ text, role, results }).filter((item) => item.level === 'HARD').map((item) => item.id)

describe('brojke poglavlja prema izračunu', () => {
  it('točne brojke, zaokruženja i konstante metode prolaze', () => {
    expect(hard(`U istraživanju su sudjelovala 63 ispitanika (N = 63). Znanje je poraslo za ${at('A1.razlika')} bodova, t(${at('A1.df')}) = ${at('A1.t')}, p < 0,001, 95 % IP [${results.ledger.find((row) => row.id === 'A1.razlika')!.ci!.map((v) => v.toFixed(2).replace('.', ',')).join('; ')}]. Prosjek prije je ${at('V2.m').slice(0, -1)}.`)).toEqual([])
    expect(hard('Razina značajnosti je 5 %, a razlika je značajna kad je p < 0,05.')).toEqual([])
    expect(hard('Prema Horvatu (2020) prosjek je bio 71,30 bodova.')).toEqual([])
  })
  it.each([
    ['pogrešan prosjek', 'Prosjek znanja prije edukacije bio je 71,30 bodova.'], ['pogrešan N', 'Sudjelovalo je 120 ispitanika.'], ['pogrešan p', 'Razlika je značajna, p = 0,042.'],
    ['postotak koji je samo slučajno jednak broju ispitanika', 'Na svim odjelima 63 % ispitanika puši.'], ['izmišljen omjer', 'Više od polovice, točnije 57,9 % ispitanika, ne puši.'],
  ])('%s je nalaz koji traži novo pisanje', (_, text) => expect(hard(text)).toEqual(['brojka-izvan-podataka']))
  it('teorija se ne provjerava prema podacima studenta', () => expect(hard('Prosjek je 71,30.', 'teorija')).toEqual([]))
  it('tablica: točna prolazi, izmijenjena ćelija ne', () => {
    const rows = results.displays.find((item) => item.id === 'T-A2')!.rows
    const text = (cells: string[][]) => `Tablica: Znanje\n${cells.map((row) => `| ${row.join(' | ')} |`).join('\n')}\nIzvor: vlastito istraživanje`
    expect(hard(text(rows))).toEqual([])
    expect(hard(text(rows.map((row, i) => (i === 1 ? [row[0], row[1], '99,99', ...row.slice(3)] : row))))).toEqual(['brojka-izvan-podataka'])
  })
  it('[PODATAK] pada samo gdje podatak postoji', () => {
    expect(hard('Sudjelovalo je [PODATAK: broj ispitanika].')).toEqual(['podatak-postoji'])
    expect(hard('Vraćeno je [PODATAK: broj vraćenih upitnika], a odobrenje je izdano [PODATAK: datum odobrenja etičkog povjerenstva].')).toEqual([])
  })
})

describe('provjera poglavlja', () => {
  const section = { id: 'r', title: 'Rezultati', kind: 'chapter' as const }
  const run = (studentData?: Parameters<typeof runChapterChecks>[0]['studentData']) => runChapterChecks({ text: 'Prosjek znanja bio je 71,30 bodova.', section, plan: null, parts: null, coverage: null, studentData }).findings.filter((item) => item.id === 'brojka-izvan-podataka')
  it('blokira samo rad s podacima (negativna kontrola: bez njih šuti)', () => {
    expect(run({ schemaVersion: 1, status: 'imam', at: '', results })).toMatchObject([{ level: 'HARD', category: 'strukturno', source: 'brojke' }])
    expect(run()).toEqual([])
    expect(run({ schemaVersion: 1, status: 'prikupit_cu', at: '' })).toEqual([])
  })
})

describe('raspodjela prikaza', () => {
  const plan = { chapters: [
    { title: 'Rezultati', role: 'rezultati', kind: 'chapter', pages: 5, content: '', visuals: [], sectionId: 'r', subchapters: [{ title: 'Obilježja uzorka', words: 200, content: 'opis ispitanika', sources: [] }, { title: 'Znanje prije i poslije edukacije', words: 300, content: 'promjena', sources: [] }, { title: 'Znanje i odjel', words: 300, content: 'razlika među odjelima', sources: [] }] },
    { title: 'Analiza', role: 'analiza', kind: 'chapter', pages: 2, content: '', visuals: [], sectionId: 'a' },
  ] } as unknown as AutopilotPlan
  it('svaki prikaz ide u točno jedno potpoglavlje, a drugo poglavlje ih ne ponavlja', () => {
    const section = { id: 'r', title: 'Rezultati', kind: 'chapter' as const }
    const parts = [1, 2, 3].map((part) => displaysFor(results, plan, section, part).map((item) => item.id))
    expect(parts.flat().sort()).toEqual(results.displays.map((item) => item.id).sort())
    expect(parts[0]).toContain('T-uzorak')
    expect(parts[2]).toContain('T-A2')
    expect(displaysFor(results, plan, { id: 'a', title: 'Analiza', kind: 'chapter' })).toEqual([])
  })
})

describe('prikazi idu u pravo potpoglavlje', () => {
  const table = (id: string, caption: string) => ({ id, kind: 'tablica' as const, caption, source: '', rows: [['a', 'b'], ['x', '1']] })
  const planOf = (titles: string[]) => ({ chapters: [{ title: 'Rezultati', role: 'rezultati', kind: 'chapter', pages: 5, content: '', visuals: [], sectionId: 'r', subchapters: titles.map((title) => ({ title, words: 200, content: '', sources: [] })) }] }) as unknown as AutopilotPlan
  const part = (titles: string[], display: ReturnType<typeof table>) => titles.findIndex((_, i) => displaysFor({ displays: [display] }, planOf(titles), { id: 'r', title: 'Rezultati', kind: 'chapter' }, i + 1).length) + 1
  const psychology = ['Obilježja uzorka', 'Deskriptivni pokazatelji mjera', 'Akademska prokrastinacija i samoregulacija učenja', 'Povezanost obaju konstrukata s prosjekom ocjena', 'Predviđanje prosjeka ocjena', 'Akademska prokrastinacija prema spolu']
  it.each([
    ['Akademska prokrastinacija prema obilježju: Spol', 'T-A5', 6], ['Linearna regresija: Prosjek ocjena', 'T-A4', 5], ['Pearsonovi koeficijenti korelacije među glavnim varijablama', 'T-korelacije', 4], ['Obilježja uzorka', 'T-uzorak', 1], ['Deskriptivni pokazatelji', 'T-opis', 2],
  ])('%s', (caption, id, expected) => expect(part(psychology, table(id, caption))).toBe(expected))
  it('grafikon s istim vrijednostima kao tablica se ne nudi, s drugima se nudi', () => {
    const chart = (value: string) => ({ id: 'G-V2', kind: 'grafikon' as const, chart: 'stupci' as const, caption: 'Raspodjela: Godina', source: '', rows: [['Godina', 'Udio'], ['1', '28,0'], ['2', value]] })
    const sample = { ...table('T-uzorak', 'Obilježja uzorka'), rows: [['Obilježje', 'n', '%'], ['Godina: 1', '52', '28,0'], ['Godina: 2', '41', '22,0']] }
    const ids = (value: string) => displaysFor({ displays: [sample, chart(value)] }, planOf(['Obilježja uzorka']), { id: 'r', title: 'Rezultati', kind: 'chapter' }, 1).map((item) => item.id)
    expect(ids('22,0')).toEqual(['T-uzorak'])
    expect(ids('72,0')).toEqual(['T-uzorak', 'G-V2'])
  })
  it('kratki korijen u padežu ("dobi") i negativna kontrola', () => {
    expect(part(['Znanje sestara', 'Znanje prema dobi'], table('T-A1', 'Znanje prema obilježju: Dob'))).toBe(2)
    expect(part(['Znanje prema dobi', 'Znanje prema odjelu'], table('T-A1', 'Znanje prema obilježju: Odjel'))).toBe(2)
  })
})

describe('citati nisu brojke o podacima', () => {
  it.each([
    'Slično nalaze i drugi autori, 71,30 bodova [@horvat2020-a1b2c].', 'Prosjek je bio 71,30 bodova. [@horvat2020-a1b2c, str. 45]', 'Porast od 12,5 % opisuje se i ranije [@horvat2020-a1b2c, str. 12-14; @kovac2021-d3e4f].',
    'Udio je bio 57,9 % [3].', 'Udio je bio 57,9 % [12, str. 145].', 'Udio je 57,9 % [@novak2019-z9y8x, [PROVJERI STR.]].', 'Udio je bio 57,9 % (Horvat, 2020: 145).', 'Horvat (2020, str. 45) navodi 57,9 %.',
    'Edukacija se preporučuje [@horvat2020-a1b2c] i u novijim smjernicama [@kovac2021-12345, str. 1.234].',
  ])('%s', (text) => expect(studentDataFindings({ text, role: 'rezultati', results })).toEqual([]))
  it('negativna kontrola: ključ u jednoj rečenici ne pokriva drugu, a interval nije citat', () => {
    expect(hard('Edukacija pomaže [@horvat2020-a1b2c, str. 12]. Prosjek je bio 71,30 bodova.')).toEqual(['brojka-izvan-podataka'])
    expect(hard('Razlika je pouzdana, 95 % IP [88,10; 92,30].')).toEqual(['brojka-izvan-podataka'])
    expect(hard('Prosjek je bio 71,30 bodova.')).toEqual(['brojka-izvan-podataka'])
  })
})

describe('tuđa brojka i razina pouzdanosti', () => {
  const found = (text: string) => studentDataFindings({ text, role: 'rasprava', results, authors: ['Kim'] }).map((item) => `${item.level} ${item.id}`)
  it('"95-postotni interval" je konstanta, a "27-postotni udio" podatak', () => {
    expect(hard(`Znanje je poraslo za ${at('A1.razlika')} bodova, uz 95-postotni interval pouzdanosti.`)).toEqual([])
    expect(hard('Zabilježen je 27-postotni udio pušača.')).toEqual(['brojka-izvan-podataka'])
  })
  it('brojka autora citiranog u odlomku nije studentova; brojka uz "ovdje" i dalje jest', () => {
    const cited = 'Znanje raste i drugdje (Galić i Matešić, 2019).'
    expect(found(`${cited} Promjena je veća od one koju su dobili Galić i Matešić (r = -0,203).`)).toEqual(['SIGNAL tuda-brojka-bez-citata'])
    expect(found(`${cited} Ovdje je r = 0,913, više nego što navode Galić i Matešić.`)).toEqual(['HARD brojka-izvan-podataka'])
    expect(found('Kim i suradnici dobili su r = -0,203, što je manje. Slično vrijedi i drugdje [3].')).toEqual(['SIGNAL tuda-brojka-bez-citata'])
    // Bez citata u odlomku ime nije pokriće.
    expect(found('Promjena je veća od one koju su dobili Galić i Matešić (r = -0,203).')).toEqual(['HARD brojka-izvan-podataka'])
  })
})

describe('rad bez podataka ne opisuje provedeno istraživanje', () => {
  const found = (text: string, role: Parameters<typeof noDataFindings>[0]['role'] = 'metodologija') => noDataFindings({ text, role }).map((item) => item.level)
  it.each([
    ['psihologija', 'U istraživanju je sudjelovalo 120 studenata.'], ['psihologija', 'Istraživanje je provedeno u svibnju 2026. godine.'], ['sestrinstvo', 'Anketa je provedena među bolesnicima.'], ['sestrinstvo', 'Podaci su prikupljeni upitnikom SF-36.'],
    ['strojarstvo', 'Mjerenje vibracija provedeno je na ventilatoru. Izmjerena je brzina od 4,5 mm/s.'], ['strojarstvo', 'Prototip je izrađen i sustav je implementiran.'],
  ])('%s: "%s"', (_, text) => expect(found(text)).toContain('HARD'))
  it.each([
    'Istraživanje će se provesti u svibnju.', 'Istraživanje još nije provedeno.', 'Planirani uzorak čine studenti prve godine.', 'Pretraživanje literature provedeno je u bazi PubMed.', 'U istraživanju je sudjelovalo 120 studenata (Horvat, 2020).', 'Mjerenje je provedeno na ventilatoru [@horvat2020-a1b2c].', 'Kad bi istraživanje bilo provedeno, uzorak bi bio velik.',
  ])('dopušteno: "%s"', (text) => expect(found(text)).toEqual([]))
  it('u raspravi je nejasna rečenica signal, a tvrdnja o ovom radu blokira', () => {
    expect(found('U istraživanju je sudjelovalo 120 studenata.', 'rasprava')).toEqual(['SIGNAL'])
    expect(found('U ovom istraživanju je sudjelovalo 120 studenata.', 'rasprava')).toEqual(['HARD'])
    expect(found('U istraživanju je sudjelovalo 120 studenata.', 'pregled_literature')).toEqual([])
  })
  it('pregledni rad: povijesni događaj, tuđi projekt, tuđa istraživanja i formula nisu studentovo istraživanje', () => {
    for (const text of ['Na gradilištu je sudjelovalo oko 3.000 brigadira.', 'Izrađen je idejni projekt nasipa uz rijeku.', 'U tim istraživanjima ispitano je 40 učenika.', 'Većina istraživanja o toj temi provedena je u inozemstvu.', 'Dokažimo tvrdnju za n = 4.']) expect(found(text, 'razrada')).toEqual([])
    expect(found('Na gradilištu je sudjelovalo oko 3.000 brigadira.', 'sazetak')).toEqual([])
    // Negativna kontrola: izmišljeno istraživanje i izrada u razradi i dalje se vide.
    for (const text of ['U istraživanju je sudjelovalo 40 učenika.', 'Izrađen je prototip uređaja.', 'Anketa je provedena u dvije škole.']) expect(found(text, 'razrada')).toEqual(['SIGNAL'])
    expect(found('Izrađen je nacrt nosača.', 'metodologija')).toEqual(['HARD'])
  })
  it('"n =" u formuli nije uzorak ni u metodi i rezultatima; izmišljen uzorak ostaje nalaz', () => {
    for (const role of ['metodologija', 'rezultati'] as const) {
      for (const text of ['Za n = 3 pogreška je manja od 0,01.', 'Kod prve formule, za n=4, pogreška pada.', 'Najmanji n za koji vrijedi nejednakost je n = 37.']) expect(found(text, role), text).toEqual([])
      for (const text of ['Studentice (n = 45) imaju viši prosjek.', 'Viši prosjek ima prva skupina (n = 45).', 'Uzorak je n = 45.', 'Rezultati su dobiveni za n = 45 ispitanika.', 'Prosjek je 4,2 (N = 120).']) expect(found(text, role), text).toEqual(['HARD'])
    }
  })
})
