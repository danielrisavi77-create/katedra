import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { writeCheckedChapter } from '../../../app/pisi/components/live-writing/checked-chapter'
import { evaluatePlanGate } from '../../academic/plan-gate'
import { parsePlan } from '../../manuscript/autopilot'
import { resolvePaperSpec } from '../../server/writing-engine/paper-spec'
import { createFileProvider, extractPlanRevisionLimit, type PipelineSource } from './datoteke'
import { planFixInstruction, runKatedraPaper, SIMULATED_APPROVAL_AT } from './pipeline'
import { chapterEntry, renderFlow } from './report'

const proseWordsOf = (value: string) => (value.match(/\S+/g) ?? []).length
const STUDIO = readFileSync(path.join(__dirname, '../../../app/pisi/components/live-writing/use-chat-live-writing.ts'), 'utf8')

const PLAN = {
  thesis: 'Potpora socijalnoj Europi u Hrvatskoj uvjetna je i ovisi o povjerenju u institucije.',
  question: 'Koliko i pod kojim uvjetima građani podržavaju socijalnu Europu?',
  perspectives: [
    { label: 'Institucionalni pristup', position: 'Potpora ovisi o povjerenju u institucije.', why: 'Objašnjava razlike među skupinama.' },
    { label: 'Pristup interesa', position: 'Potpora ovisi o očekivanoj koristi.', why: 'Objašnjava uvjetnost potpore.' },
  ],
  chapters: [
    { title: 'Sažetak', role: 'sazetak', pages: 0.5, content: 'Sažetak rada.' },
    { title: 'Summary', role: 'summary', pages: 0.5, content: 'Summary.' },
    { title: 'Uvod', role: 'uvod', pages: 2, content: 'Uvod u temu, pitanje i tezu.' },
    { title: 'Analiza', role: 'razrada', pages: 4, content: 'Analiza stavova građana.', subchapters: [
      { title: 'Stavovi građana', words: 300, content: 'Stavovi građana o socijalnoj Europi.', sources: ['I1'] },
      { title: 'Uvjeti potpore', words: 300, content: 'Uvjeti pod kojima je potpora veća.', sources: ['I1'] },
    ] },
    { title: 'Zaključak', role: 'zakljucak', pages: 2, content: 'Odgovor na pitanje.' },
    { title: 'Literatura', role: 'literatura', pages: 1, content: '' },
  ],
}
const PART_1 = 'Građani podržavaju socijalnu Europu (Horvat, 2020). Napomena za studenta: dopuni primjerom.'
const PART_1_FIXED = 'Građani podržavaju socijalnu Europu (Horvat, 2020).'
const PART_2 = 'Potpora je uvjetna i raste s povjerenjem u institucije (Horvat, 2020).'
const SOURCE: PipelineSource = { id: 'doi:10.1000/h', title: 'Socijalna Europa i građani', authors: 'Horvat, Ana', year: '2020', verified: true, doi: '10.1000/h', origin: 'registry', abstract: 'Građani podržavaju socijalnu Europu uvjetno, ovisno o povjerenju u institucije i očekivanoj koristi.' }
const CHECK_OK = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'

type Answers = Record<string, string | ((content: string) => string)>

function harness(answers: Answers, options: { sources?: PipelineSource[]; maxPlanRevisions?: number; repairTextChanges?: boolean } = {}) {
  const out = mkdtempSync(path.join(tmpdir(), 'tok-'))
  const provider = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 8192 } })
  const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Socijalna Europa' })
  const testCase = { id: 'c', title: 'Socijalna Europa', topic: 'Socijalna Europa', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId: '' }
  const dir = path.join(out, 'odgovori', 'c')
  mkdirSync(dir, { recursive: true })
  const content = (step: string) => (JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', `${step}.json`), 'utf8')).messages as Array<{ content: string }>).map((m) => m.content).join('\n')
  const run = () => runKatedraPaper(provider, testCase, spec, options.sources ?? [SOURCE], { records: [] }, { maxPlanRevisions: options.maxPlanRevisions ?? 5, repairTextChanges: options.repairTextChanges })
  /** Odgovara na sve što čeka dok tok ne završi ili ne naiđe na korak bez odgovora u fiksturi. */
  const drive = async () => {
    let result = await run()
    for (let guard = 0; result.status === 'ceka' && guard < 30; guard += 1) {
      const known = result.pending.filter((step) => step in answers || step.startsWith('provjera-citata'))
      if (known.length !== result.pending.length) break
      for (const step of known) {
        const answer = answers[step] ?? CHECK_OK
        writeFileSync(path.join(dir, `${step}.txt`), typeof answer === 'function' ? answer(content(step)) : answer)
      }
      result = await run()
    }
    return result
  }
  return { out, dir, content, run, drive, requested: () => readdirSync(path.join(out, 'zahtjevi', 'c')).map((f) => f.replace(/\.json$/, '')) }
}

const FULL: Answers = {
  plan: JSON.stringify(PLAN),
  'poglavlje-01': 'Uvod postavlja pitanje o socijalnoj Europi (Horvat, 2020).',
  'poglavlje-02-dio-1': PART_1,
  'poglavlje-02-dio-2': PART_2,
  'poglavlje-02-popravak': PART_1_FIXED,
  'poglavlje-03': 'Zaključak odgovara na pitanje: potpora je uvjetna (Horvat, 2020).',
  sazetak: 'Rad pokazuje da je potpora socijalnoj Europi uvjetna.',
  summary: 'The paper shows that support for social Europe is conditional.',
}

describe('benchmark u načinu datoteka ide produkcijskim tokom RP7', () => {
  it('granica promjena plana dolazi iz studija; promijenjen oblik pada glasno', async () => {
    expect(extractPlanRevisionLimit(STUDIO)).toBe(5)
    expect(() => extractPlanRevisionLimit('const x = 1')).toThrow(/MAX_PLAN_REVISIONS/)
  })

  it('plan koji ne prolazi PLAN GATE vodi u plan-popravak s razlozima provjere; popravljen plan se (simulirano) odobrava', async () => {
    const h = harness({ ...FULL, plan: 'bez plana', 'plan-popravak': JSON.stringify(PLAN) })
    let result = await h.run()
    expect(result.pending).toEqual(['plan'])
    writeFileSync(path.join(h.dir, 'plan.txt'), 'bez plana')
    result = await h.run()
    expect(result.pending).toEqual(['plan-popravak'])
    const reasons = result.plan.rounds[0].reasons
    expect(result.plan.rounds[0]).toMatchObject({ step: 'plan', origin: 'fallback', passed: false })
    expect(reasons.length).toBeGreaterThan(0)
    // Uputa promjene je ono što bi student zatražio: razlozi provjere, uz prethodni plan kao kontekst.
    expect(h.content('plan-popravak')).toContain(planFixInstruction(reasons).split('\n')[1])
    result = await h.drive()
    expect(result.status, JSON.stringify({ pending: result.pending, chapters: result.chapters.map((c) => c.title) })).toBe('gotovo')
    expect(result.plan).toMatchObject({ revisions: 1, maxRevisions: 5, structure: 'apply', approval: { simulated: true, actor: 'student' } })
    expect(result.plan.rounds.map((r) => [r.step, r.passed])).toEqual([['plan', false], ['plan-popravak', true]])
    expect(result.approvedPlan?.approval?.at).toBe(SIMULATED_APPROVAL_AT)
    expect(renderFlow({ id: 'c', plan: result.plan, chapters: result.chapters.map(chapterEntry) }).join('\n')).toContain('ODOBRENJE PLANA SIMULIRANO')
  })

  it('negativna kontrola: plan koji ne prođe ni nakon granice promjena ne piše nijedno poglavlje', async () => {
    const h = harness({ plan: 'bez plana', 'plan-popravak': 'bez plana', 'plan-popravak-2': 'bez plana' }, { maxPlanRevisions: 2 })
    const result = await h.drive()
    expect(result.status).toBe('plan-odbijen')
    expect(result.plan.revisions).toBe(2)
    expect(result.approvedPlan).toBeNull()
    expect(h.requested().sort()).toEqual(['plan', 'plan-popravak', 'plan-popravak-2'])
  })

  it('poglavlje po potpoglavlju: dio 2 vidi kraj dijela 1; popravak prihvaćen tek kad ga verify-rewrite propusti', async () => {
    const h = harness(FULL)
    const result = await h.drive()
    expect(result.status, JSON.stringify({ pending: result.pending, chapters: result.chapters.map((c) => c.title) })).toBe('gotovo')
    expect(h.requested()).toEqual(expect.arrayContaining(['poglavlje-02-dio-1', 'poglavlje-02-dio-2', 'poglavlje-02-popravak', 'provjera-citata-02', 'sazetak', 'summary']))
    expect(h.requested()).not.toContain('poglavlje-02')
    // Negativna kontrola dosljednosti plana: plan s nosačima ne traži promjenu.
    expect(h.requested()).not.toContain('plan-popravak')
    expect(h.content('poglavlje-02-dio-2')).toContain('Građani podržavaju socijalnu Europu')
    // Popravak: samo potpoglavlje s nalazom, nalaz kao podatkovni redak.
    const fix = h.content('poglavlje-02-popravak')
    expect(fix).toContain('napomena autoru stoji usred proze rada')
    expect(fix).toContain(PART_1)
    expect(fix).not.toContain(PART_2)
    const analiza = result.chapters.find((c) => c.title.endsWith('Analiza'))
    expect(analiza?.steps).toEqual(['poglavlje-02-dio-1', 'poglavlje-02-dio-2', 'poglavlje-02-popravak', 'provjera-citata-02'])
    expect(analiza?.checks).toMatchObject({ delivered: true, hard: [], fix: { attempted: true, applied: true } })
    expect(chapterEntry(analiza!)).toMatchObject({ fix: 'prihvacen', citationCheck: 'provedena', coverage: expect.stringMatching(/^smanjen_opseg/) })
    const text = result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text ?? ''
    expect(text).toContain('2.1. Stavovi građana')
    expect(text).not.toContain('Napomena za studenta')
    // summary prevodi hrvatski sažetak iz proposed
    expect(h.content('summary')).toContain('Rad pokazuje da je potpora socijalnoj Europi uvjetna.')
  })

  it('napomena RUČNO PROVJERI iz sažetka ne ulazi u summary, prijevod ni rukopis (benchmark runda 3)', async () => {
    const NOTE = 'sažetak ne nosi oznake; treba ga uskladiti s konačnim tekstom.'
    const h = harness({ ...FULL, sazetak: `Rad pokazuje da je potpora socijalnoj Europi uvjetna.\n\nRUČNO PROVJERI: ${NOTE}`, summary: 'The paper shows that support is conditional.\n\nMANUAL CHECK: the summary carries no markers.' })
    const result = await h.drive()
    expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
    expect(h.content('summary')).toContain('Rad pokazuje da je potpora socijalnoj Europi uvjetna.')
    expect(h.content('summary')).not.toContain(NOTE)
    const all = (result.manuscript?.sections ?? []).map((section) => section.text).join('\n')
    expect(all).not.toMatch(/RUČNO PROVJERI|MANUAL CHECK/)
    // negativna kontrola: sam sažetak ostaje u rukopisu
    expect(all).toContain('The paper shows that support is conditional.')
  })

  describe('granica opsega ne proturječi specifikaciji u istom zahtjevu (benchmark runda 3)', () => {
    const limitAndTarget = (request: string) => ({
      limit: Number(/ČVRSTA GRANICA OPSEGA: najviše (\d+) riječi/.exec(request)?.[1]),
      target: Number(/SPECIFIKACIJA ZA OVAJ DIO[^\n]*cilj oko (\d+) riječi/.exec(request)?.[1]),
      min: Number(/SPECIFIKACIJA ZA OVAJ DIO[^\n]*raspon (\d+) do/.exec(request)?.[1]),
    })
    it('zaključak (poglavlje bez potpoglavlja): tvrda granica nije ispod cilja ni najmanjeg opsega iz specifikacije', async () => {
      const h = harness(FULL)
      const result = await h.drive()
      expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
      const { limit, target, min } = limitAndTarget(h.content('poglavlje-03'))
      expect(Number.isFinite(limit) && Number.isFinite(target) && Number.isFinite(min)).toBe(true)
      expect(limit).toBeGreaterThanOrEqual(target)
      expect(limit).toBeGreaterThanOrEqual(min)
    })
    it('potpoglavlja: zbroj tvrdih granica nije ispod cilja poglavlja iz specifikacije', async () => {
      const h = harness(FULL)
      await h.drive()
      const first = limitAndTarget(h.content('poglavlje-02-dio-1'))
      const second = limitAndTarget(h.content('poglavlje-02-dio-2'))
      expect(first.limit + second.limit).toBeGreaterThanOrEqual(first.target)
    })
  })

  describe('tvrda granica opsega potpoglavlja', () => {
    const WORDS = ['biračka', 'stranka', 'program', 'institucija', 'povjerenje', 'koalicija', 'izbor', 'koristi', 'sloboda', 'solidarnost', 'tržište', 'rad', 'država', 'mirovina', 'zdravstvo', 'obrazovanje', 'migracija', 'sigurnost', 'razvoj', 'regija', 'zajednica', 'pravda', 'jednakost', 'reforma', 'proračun', 'dug', 'plaća', 'sindikat', 'udruga', 'mediji']
    const sentence = (i: number) => `Pojam ${WORDS[i % 30]} objašnjava ponašanje birača u kontekstu ${WORDS[(i + 7) % 30]} politike i ${WORDS[(i + 13) % 30]} reforme.`
    /** Proza od otprilike `n` riječi (10 riječi po rečenici), jedan citat na početku, bez brojki. */
    const prose = (n: number) => `Građani podržavaju socijalnu Europu (Horvat, 2020). ${Array.from({ length: Math.ceil(n / 10) }, (_, i) => sentence(i)).join(' ')}`
    const SHORT = `Građani podržavaju socijalnu Europu (Horvat, 2020). ${Array.from({ length: 10 }, (_, i) => sentence(i)).join(' ')}`

    it('predugo potpoglavlje daje točno jedan zahtjev skraćivanja; prihvaćen je kraći tekst s istim citatom', async () => {
      const h = harness({ ...FULL, 'poglavlje-02-dio-1': prose(2600), 'poglavlje-02-dio-1-skracivanje': SHORT, 'poglavlje-02-popravak': SHORT })
      const result = await h.drive()
      expect(result.status, JSON.stringify({ pending: result.pending })).toBe('gotovo')
      expect(h.requested().filter((step) => step.endsWith('-skracivanje'))).toEqual(['poglavlje-02-dio-1-skracivanje'])
      const request = h.content('poglavlje-02-dio-1-skracivanje')
      expect(request).toContain('SKRAĆIVANJE, jedan prolaz')
      expect(request).toContain('bez gubitka citata i oznaka')
      expect(h.content('poglavlje-02-dio-2')).toContain('ČVRSTA GRANICA OPSEGA: najviše')
      const analiza = result.chapters.find((c) => c.title.endsWith('Analiza'))
      expect(analiza?.steps).toContain('poglavlje-02-dio-1-skracivanje')
      expect(analiza?.checks?.length?.[0]).toMatchObject({ part: 1, shortened: true })
      expect(analiza?.checks?.manual.some((f) => f.id === 'opseg-preko-granice')).toBe(false)
      const text = result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text ?? ''
      expect(text).toContain('(Horvat, 2020)')
      expect(proseWordsOf(text)).toBeLessThan(400)
    })

    it('negativna kontrola: dio unutar tolerancije se ne skraćuje', async () => {
      const h = harness({ ...FULL, 'poglavlje-02-dio-1': prose(100), 'poglavlje-02-popravak': prose(100) })
      const result = await h.drive()
      expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
      expect(h.requested().filter((step) => step.endsWith('-skracivanje'))).toEqual([])
    })

    it('skraćeni tekst koji izgubi citat se odbija: ostaje izvorni dio uz upozorenje, bez drugog zahtjeva', async () => {
      const withoutCitation = SHORT.replace(' (Horvat, 2020)', '')
      const h = harness({ ...FULL, 'poglavlje-02-dio-1': prose(2600), 'poglavlje-02-dio-1-skracivanje': withoutCitation, 'poglavlje-02-popravak': prose(2600) })
      const result = await h.drive()
      expect(result.status, JSON.stringify({ pending: result.pending })).toBe('gotovo')
      expect(h.requested().filter((step) => step.endsWith('-skracivanje'))).toEqual(['poglavlje-02-dio-1-skracivanje'])
      const analiza = result.chapters.find((c) => c.title.endsWith('Analiza'))
      expect(analiza?.checks?.length?.[0]).toMatchObject({ part: 1, shortened: false, warning: expect.stringContaining('citati') })
      expect(analiza?.checks?.manual.some((f) => f.id === 'opseg-preko-granice')).toBe(true)
      const text = result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text ?? ''
      expect(text).toContain('Pojam biračka')
      expect(text).toContain('(Horvat, 2020)')
    })
  })

  it('popravak koji izgubi citat odbija se: ostaje nacrt, blokirajući nalaz i bez provjere citata (kao na serveru)', async () => {
    const h = harness({ ...FULL, 'poglavlje-02-popravak': 'Građani podržavaju socijalnu Europu.' })
    const result = await h.drive()
    expect(result.status, JSON.stringify({ pending: result.pending, chapters: result.chapters.map((c) => c.title) })).toBe('gotovo')
    const analiza = result.chapters.find((c) => c.title.endsWith('Analiza'))!
    expect(analiza.checks?.fix).toMatchObject({ attempted: true, applied: false })
    expect(analiza.checks?.fix?.reasons.join(' ')).toMatch(/citati/)
    expect(analiza.checks?.hard.map((f) => f.id)).toContain('meta-napomena')
    expect(chapterEntry(analiza)).toMatchObject({ status: 'mehanicko', verified: false, citationCheck: 'preskočena: blokirajući nalaz (mehanicko)' })
    expect(h.requested()).not.toContain('provjera-citata-02')
    expect(result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text).toContain('Napomena za studenta')
  })

  it('treba_autora: poglavlje bez ikakve građe ne piše se (bez poziva modela) i to stoji u izvješću', async () => {
    const bare = { ...SOURCE, abstract: undefined }
    // Plan najprije dobiva jednu promjenu jer potpoglavlja nemaju nosača s tekstom; kad to ostane, plan se ipak može odobriti.
    const h = harness({ ...FULL, 'plan-popravak': JSON.stringify(PLAN) }, { sources: [bare] })
    const result = await h.drive()
    expect(h.content('plan-popravak')).toContain('bez ijednog nosača s tekstom')
    expect(h.requested()).not.toContain('plan-popravak-2')
    expect(result.plan.rounds.map((round) => [round.passed, (round.signals ?? []).length > 0])).toEqual([[true, true], [true, true]])
    expect(result.status, JSON.stringify({ pending: result.pending, chapters: result.chapters.map((c) => c.title) })).toBe('gotovo')
    expect(h.requested().some((s) => s.startsWith('poglavlje-02'))).toBe(false)
    const analiza = result.chapters.find((c) => c.title.endsWith('Analiza'))!
    expect(chapterEntry(analiza)).toMatchObject({ written: false, delivered: false, status: 'treba_autora', citationCheck: 'preskočena: poglavlje nije pisano' })
  })

  it('promijenjen plan zastarijeva odgovore poglavlja (.zastarjelo), ne miješa ih s novim planom', async () => {
    const h = harness(FULL)
    expect((await h.drive()).status).toBe('gotovo')
    const changed = { ...PLAN, thesis: `${PLAN.thesis} Izmijenjeno.` }
    writeFileSync(path.join(h.dir, 'plan.txt'), JSON.stringify(changed))
    const result = await h.run()
    expect(result.pending).toEqual(['poglavlje-01'])
    expect(existsSync(path.join(h.dir, 'poglavlje-01.txt.zastarjelo'))).toBe(true)
  })

  it('isti redoslijed, isti dijelovi i isti prihvat popravka kao studio (writeCheckedChapter)', async () => {
    const h = harness(FULL)
    const result = await h.drive()
    const plan = result.approvedPlan!
    const section = { id: plan.chapters.find((c) => c.title === 'Analiza')!.sectionId!, title: '2. Analiza', kind: 'chapter' as const }
    const calls: string[] = []
    const studio = await writeCheckedChapter({
      section, plan, previousChapter: null, citationStyle: undefined, show: () => {}, isFatal: () => true,
      stream: async (task) => {
        if (task.kind === 'improve') { calls.push(`popravak:${task.selection}`); return PART_1_FIXED }
        calls.push(`dio-${task.part}`)
        return task.part === 1 ? PART_1 : PART_2
      },
    })
    expect(calls).toEqual(['dio-1', 'dio-2', `popravak:${PART_1}`])
    if (studio.kind !== 'done') throw new Error('studio nije završio')
    expect(result.manuscript?.sections.find((s) => s.id === section.id)?.text).toBe(studio.text)
    expect(result.chapters.find((c) => c.title === section.title)?.checks?.fix).toEqual(studio.checks.fix)
  })

  it('plan iz fiksture prolazi PLAN GATE (fikstura nije sama po sebi neuspjeh)', async () => {
    const parsed = parsePlan(JSON.stringify(PLAN), { workType: 'z' })
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(evaluatePlanGate(parsed.plan, 'z')).toMatchObject({ passed: true })
  })
})

// Izvori prije plana (katedra-pkg katedra-lite plan.md): benchmark otkriva izvore i puni tekst prije plana, pa uputa za
// plan nosi otkrivene izvore s ključevima, a korak potpoglavlja prikazuje izvore koje mu plan dodjeljuje prve.
describe('benchmark: izvori prije plana i planirani izvori potpoglavlja', () => {
  const extra = (n: number): PipelineSource => ({ ...SOURCE, id: `doi:10.1000/x${n}`, doi: `10.1000/x${n}`, title: `Drugi izvor ${n}`, authors: `Kovač${n}, Ivo`, abstract: `Sažetak drugog izvora ${n} o temi rada.` })
  const plan = { ...PLAN, chapters: PLAN.chapters.map((chapter) => chapter.title === 'Analiza'
    ? { ...chapter, subchapters: chapter.subchapters?.map((sub, index) => ({ ...sub, sources: index === 0 ? ['I3'] : ['I1'] })) }
    : chapter) }

  it('uputa za plan nosi otkrivene izvore s ključevima, a potpoglavlje svoj planirani izvor prvi', async () => {
    const h = harness({ ...FULL, plan: JSON.stringify(plan), 'plan-popravak': JSON.stringify(plan) }, { sources: [SOURCE, extra(2), extra(3)] })
    await h.drive()
    const planPrompt = h.content('plan')
    for (const key of ['[I1]', '[I2]', '[I3]']) expect(planPrompt).toContain(key)
    const keys = (step: string) => h.content(step).split('\n').filter((line) => /^\[I\d+\]/.test(line)).map((line) => /^\[(I\d+)\]/.exec(line)?.[1])
    expect(keys('poglavlje-02-dio-1')[0]).toBe('I3')
    // Negativna kontrola: drugo potpoglavlje ima I1 kao planirani izvor, ne I3.
    expect(keys('poglavlje-02-dio-2')[0]).toBe('I1')
  })
})

// Kao produkcija: popis napomena nakon teksta ne ide u rukopis, opseg, stil ni provjeru citata (živi test kvalitete).
describe('benchmark: napomene nakon teksta', () => {
  const NOTES = '\n\nRUČNO PROVJERI:\n- [PROVJERI STR.] uz Horvat (2020): tvrdnja je iz sažetka.'
  it('tijelo ide u rukopis i provjeru citata, napomene u izvješće poglavlja', async () => {
    const h = harness({ ...FULL, 'poglavlje-02-dio-2': PART_2 + NOTES, sazetak: `${FULL.sazetak}${NOTES}` })
    const result = await h.drive()
    const analiza = result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text ?? ''
    expect(analiza).toContain(PART_2)
    expect(analiza).not.toContain('RUČNO PROVJERI')
    expect(result.manuscript?.sections.find((s) => s.role === 'sazetak')?.text).toBe(FULL.sazetak)
    expect(result.chapters.find((c) => c.title.endsWith('Analiza'))?.notes).toEqual(['[PROVJERI STR.] uz Horvat (2020): tvrdnja je iz sažetka.'])
    const checkStep = h.requested().find((step) => step.startsWith('provjera-citata-02'))
    expect(checkStep && h.content(checkStep)).not.toContain('tvrdnja je iz sažetka')
  })
  it('negativna kontrola: bez popisa poglavlje nema napomena', async () => {
    const result = await harness(FULL).drive()
    expect(result.chapters.every((c) => c.notes === undefined)).toBe(true)
  })
})

describe('sažetak na jeziku studija ima vlastiti korak (UNIZD, retest out5-t3)', () => {
  const FOREIGN_PLAN = { ...PLAN, chapters: [PLAN.chapters[0], { title: 'Sažetak na francuskom (Résumé)', role: 'sazetak', pages: 0.5, content: 'Résumé rada.' }, ...PLAN.chapters.slice(1)] }
  const FOREIGN_ANSWERS: Answers = { ...FULL, plan: JSON.stringify(FOREIGN_PLAN), 'sazetak-fr': 'Cet article montre que le soutien à l’Europe sociale est conditionnel.' }

  it('hrvatski i francuski sažetak traže se kao dva koraka; odgovori se ne poništavaju i francuski stiže u rukopis', async () => {
    const h = harness(FOREIGN_ANSWERS)
    const result = await h.drive()
    expect(result.status, JSON.stringify({ pending: result.pending })).toBe('gotovo')
    expect(h.requested()).toEqual(expect.arrayContaining(['sazetak', 'sazetak-fr', 'summary']))
    // Isti korak ne smije dvaput tražiti različite upute: francuski ima svoju uputu na francuskom jeziku.
    expect(h.content('sazetak-fr')).toContain('Prevedi ovaj hrvatski sažetak na francuski jezik')
    expect(h.content('sazetak-fr')).toContain('Rad pokazuje da je potpora socijalnoj Europi uvjetna.')
    expect(h.content('sazetak')).toContain('Napiši sažetak rada')
    expect(h.content('sazetak')).not.toContain('na francuski jezik')
    const text = (title: string) => result.manuscript?.sections.find((s) => s.title === title)?.text ?? ''
    expect(text('Sažetak na francuskom (Résumé)')).toContain('Cet article montre')
    expect(text('Sažetak')).toContain('Rad pokazuje')
    expect(text('Summary')).toContain('The paper shows')
  })

  it('negativna kontrola: bez francuskog sažetka u planu nema koraka sazetak-fr', async () => {
    const h = harness(FULL)
    await h.drive()
    expect(h.requested()).not.toContain('sazetak-fr')
  })

  it('francuski se prevodi iz hrvatskog: prvo se čeka hrvatski sažetak, pa tek onda francuski', async () => {
    const { sazetak: _omitted, ...withoutCroatian } = FOREIGN_ANSWERS
    void _omitted
    const h = harness(withoutCroatian)
    const result = await h.drive()
    expect(result.pending).toEqual(['sazetak'])
    expect(h.requested()).not.toContain('sazetak-fr')
  })
})

describe('benchmark: provjera fusnota dobiva izvore i ranije fusnote kao autopilot (RP7)', () => {
  const FULL_NOTE = '^[Horvat, Ana: Socijalna Europa, Zagreb: Školska knjiga, 2020, str. 15.]'
  const withNotes: Answers = {
    ...FULL,
    'poglavlje-01': `Uvod postavlja pitanje o socijalnoj Europi.${FULL_NOTE}`,
    'poglavlje-03': `Zaključak odgovara na pitanje: potpora je uvjetna.${FULL_NOTE}`,
  }
  const noteFindings = async (answers: Answers) => {
    const h = harness(answers)
    const result = await h.drive()
    return (result.chapters ?? []).flatMap((c) => c.checks?.manual ?? []).filter((f) => f.source === 'fusnote')
  }

  it('puna fusnota ponovljena u kasnijem poglavlju prijavljuje se jer ranije fusnote stižu u provjeru', async () => {
    const found = await noteFindings(withNotes)
    expect(found.length).toBeGreaterThan(0)
  })

  it('negativna kontrola: ista fusnota samo jednom ne daje nalaz o ponavljanju', async () => {
    const once = await noteFindings({ ...withNotes, 'poglavlje-03': 'Zaključak odgovara na pitanje: potpora je uvjetna.' })
    expect(once.length).toBeLessThan((await noteFindings(withNotes)).length)
  })
})

describe('benchmark: popravak izvora iza provjere citata (isti modul kao preglednik i server)', () => {
  const CLAIM = 'Potpora mladih uvijek ovisi o dobi i naobrazbi ispitanika (Horvat, 2020).'
  const SOFT = 'Potpora mladih često ovisi o dobi i naobrazbi ispitanika (Horvat, 2020).'
  const checkWith = (quote: string) => `<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote, problem: 'izvor_ne_podupire', relation: 'contextualizes', source: 'I1', note: 'Izvor govori o uvjetnoj potpori.', severity: 'vazno' }] })}<!-- /CITATI:JSON -->`
  const answers: Answers = {
    ...FULL, 'poglavlje-02-dio-2': `${PART_2} ${CLAIM} Ostale skupine nisu obuhvaćene.`, 'provjera-citata-02': checkWith(CLAIM),
    'popravak-izvora-02-1': (content) => JSON.stringify({ popravci: [{ id: 1, radnja: 'ublazi', odlomak: /(P\d+) \([^\n]*Socijalna Europa/.exec(content)?.[1] ?? null, recenica: 'Potpora mladih često ovisi o dobi i naobrazbi ispitanika ⟦1⟧.', traziti: false }] }),
    'popravak-izvora-02-2-provjera': CHECK_OK,
  }

  it('prijedlog i ponovljena provjera su zasebni koraci; popravljen tekst ide u rad i u sljedeće poglavlje, a brojke u izvješće', async () => {
    const h = harness(answers, { repairTextChanges: true })
    const result = await h.drive()
    expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
    const analiza = result.chapters.find((c) => c.title.endsWith('Analiza'))!
    expect(analiza.steps.slice(-3)).toEqual(['provjera-citata-02', 'popravak-izvora-02-1', 'popravak-izvora-02-2-provjera'])
    expect(analiza.sourceRepair).toMatchObject({ before: 1, byCode: 0, byModel: 1, open: 0, calls: 2, repairs: [{ action: 'ublazeno', before: CLAIM, after: SOFT }] })
    const text = result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text ?? ''
    expect(text).toContain(SOFT)
    expect(text).not.toContain(CLAIM)
    expect(h.content('poglavlje-03')).toContain(SOFT)
    const flow = renderFlow({ id: 'c', chapters: result.chapters.map(chapterEntry) }).join('\n')
    expect(flow).toContain('| 2. Analiza | 1 | 0 | 1 | 0 | 2 | - |')
    expect(flow).toContain('Ciljana pretraga novih izvora je izostavljena')
  })

  it('bez odgovora na popravak tok staje na tom koraku i ne piše sljedeće poglavlje', async () => {
    const { 'popravak-izvora-02-1': _omitted, ...rest } = answers
    void _omitted
    const h = harness(rest, { repairTextChanges: true })
    expect((await h.drive()).pending).toEqual(['popravak-izvora-02-1'])
    expect(h.requested()).not.toContain('poglavlje-03')
  })

  it('negativna kontrola: ponovljena provjera koja nalaz ponovi vraća stari tekst, a mjesto ostaje otvoreno', async () => {
    const result = await harness({ ...answers, 'popravak-izvora-02-2-provjera': checkWith(SOFT), 'popravak-izvora-02-3': '{"popravci":[{"id":1,"radnja":"nista"}]}' }, { repairTextChanges: true }).drive()
    expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
    expect(result.chapters.find((c) => c.title.endsWith('Analiza'))?.sourceRepair).toMatchObject({ before: 1, byModel: 0, open: 1 })
    expect(result.manuscript?.sections.find((s) => s.title.endsWith('Analiza'))?.text).toContain(CLAIM)
  })

  it('stanje poglavlja kaže što je ostalo: otvorena tvrdnja nije "provjereno" ni bez HARD-a; kao u aplikaciji tvrdnja se ne mijenja', async () => {
    const result = await harness(answers).drive()
    expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
    const entry = chapterEntry(result.chapters.find((c) => c.title.endsWith('Analiza'))!)
    expect(entry).toMatchObject({ verified: false, hard: [{ id: 'citat-izvor_ne_podupire', category: 'vazno' }], sourceRepair: { byModel: 0, open: 1 } })
    expect(['otvorene tvrdnje', 'mehanicko', 'strukturno']).toContain(entry.status)
    expect(entry.sourceRepair?.unresolved?.[0].why).toBeTruthy()
    expect(renderFlow({ id: 'c', chapters: [entry] }).join('\n')).toContain('OSTAJE OTVORENO')
  })
})
