// Lažni nalazi iz desetog testa engina (out12: pravo, psihologija, strojarstvo, sestrinstvo). Svaki ima negativnu kontrolu.
import { describe, expect, it } from 'vitest'
import { evaluatePlanGate } from '../academic/plan-gate'
import { fitToRule } from '../academic/requested-length'
import { chapterCap, partCeilings, proseWords, specFloor } from '../agents/length-budget'
import { runChapterChecks } from '../agents/autopilot-checks'
import type { AutopilotPlan } from '../manuscript/autopilot'
import { citationUsage, parseCitationCheckResponse, scanChapterCitations } from '../manuscript/citation-check'
import { parenthesizedNumbers } from '../manuscript/citation-keys'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { checkCalculationText } from './numbers/calculations'
import { checkHypotheses, declaredAlpha, paperTextFromMarkdown } from './numbers'
import { checkField } from './field/check'
import { citationCheckFindings } from './obranjeni/checks'

const source = (id: string, authors: string, year = '2020'): ManuscriptSourceV1 => ({ id, title: `Naslov ${id}`, authors, year, verified: true })
const SOURCES = [source('a', 'Antić, Ana'), source('b', 'Babić, Bruno'), source('c', 'Cindrić, Cvita')]

describe('brojevi jednadžbi nisu citati', () => {
  const chapter = 'Signal se demodulira [2].\na(t) = x(t) + j · x̂(t) (15)\nIzrazi (4) i (5) daju frekvencije, a prema izrazima (24) do (26) i jednadžbi (3) slijedi kurtosis.'
  it('u radu s uglatim zagradama i u radu s oblim', () => {
    expect(parenthesizedNumbers(chapter)).toEqual([])
    expect(scanChapterCitations(chapter, SOURCES).findings.filter((item) => item.problem === 'izvor_nije_na_popisu')).toEqual([])
    expect(citationUsage(chapter, SOURCES).cited).toEqual([1])
    const vancouver = 'Kut je mali (1).\nΔf = f_s / N = 1/T (17)\nRazlučivost ovisi o trajanju (3), kako pokazuje izraz (17).'
    expect(citationUsage(vancouver, SOURCES).cited).toEqual([0, 2])
  })
  it('negativna kontrola: nepostojeći broj citata i rečenica s "=" ostaju citati', () => {
    expect(scanChapterCitations('Učinak je potvrđen (1). Ranije je opisan drukčije (9).', SOURCES).findings.map((item) => item.problem)).toContain('izvor_nije_na_popisu')
    expect(parenthesizedNumbers('Razlika među skupinama bila je statistički značajna uz p = 0,03 (2)').map((item) => item.inner)).toEqual(['2'])
  })
  it('interval pouzdanosti u uglatim zagradama nije citat', () => {
    expect(scanChapterCitations('Povezanost je pozitivna, r = 0,44, 95 % IP [0,31; 0,55].', SOURCES).citationsInText).toBe(0)
    expect(scanChapterCitations('Omjer izgleda iznosi 2,1 (95 % CI [1,20; 3,45]).', SOURCES).citationsInText).toBe(0)
    expect(scanChapterCitations('Tako pokazuju i drugi [1, 3].', SOURCES).citationsInText).toBe(1)
  })
})

describe('brojka bez izvora', () => {
  const problems = (text: string, ownNumber?: (raw: string) => boolean) => scanChapterCitations(text, SOURCES, [], ownNumber ? { ownNumber } : {}).findings.map((item) => item.problem)
  it('broj članka, datum, vlastiti račun i studentov rezultat ne traže izvor', () => {
    expect(problems('Prostor koji članak 88. otvara ovlast je s teretom.')).toEqual([])
    expect(problems('Primjena je počela 25. svibnja 2018. godine.')).toEqual([])
    expect(problems('Ukupna varijanca iznosi 0,8289 + 2 + 0,25 = 3,0789.')).toEqual([])
    expect(problems('Prosjek ocjena iznosi 3,78 (SD = 0,53).', (raw) => ['3,78', '0,53'].includes(raw))).toEqual([])
  })
  it('negativna kontrola: tvrdnja o svijetu i brojka izvan rezultata traže izvor', () => {
    expect(problems('U Hrvatskoj puši 31 % odraslih.')).toEqual(['brojka_bez_izvora'])
    expect(problems('Prosjek ocjena iznosi 4,12.', (raw) => raw === '3,78')).toEqual(['brojka_bez_izvora'])
  })
})

describe('nalaz provjere citata nosi dovoljno za popravak', () => {
  const long = `Poslodavci uvode nadzor radi produktivnosti i učinkovitosti, zaštite od mogućih sporova zbog diskriminacije ili uznemiravanja, povrede autorskih prava, uporabe sredstava rada u osobne svrhe te povreda koje radnik počini nesavjesnim radom [@babic2020-xxxxx].`
  const raw = (quote: string, severity: string, problem = 'izvor_ne_podupire') => `<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote, problem, severity, note: 'Nema u odlomku.', source: 'I2' }] })}<!-- /CITATI:JSON -->`
  it('odrezan citat vraća cijelu rečenicu i id izvora', () => {
    const parsed = parseCitationCheckResponse(raw(long.slice(0, 200), 'vazno'), `Prva rečenica.\n\n${long} Zadnja rečenica.`, SOURCES)
    expect(parsed.ok && parsed.findings[0]).toMatchObject({ sentence: long, sourceId: 'b', sourceKey: 'I2', located: true })
  })
  it('tvrdnja bez potpore broji se kao HARD, sitnica ne, a nečitljiv odgovor nije "bez nalaza"', () => {
    const levels = (severity: string) => citationCheckFindings({ Uvod: raw('Prva rečenica stoji.', severity) }, [{ title: 'Uvod', text: 'Prva rečenica stoji.' }], SOURCES).map((item) => item.level)
    expect([levels('kriticno'), levels('vazno'), levels('sitno')]).toEqual([['HARD'], ['HARD'], ['SIGNAL']])
    expect(() => citationCheckFindings({ Uvod: 'nema bloka' }, [], SOURCES)).toThrow()
  })
})

describe('nalazi o cijelom radu ne izvode se iz jednog poglavlja', () => {
  const run = (title: string, text: string, priorText?: string) => runChapterChecks({ text, section: { id: 'x', title, kind: 'chapter' }, plan: null, parts: null, coverage: null, priorText }).findings.map((item) => item.id)
  const method = 'Rezultat se smatra statistički značajnim kad je p manji od 0,05. Primijenjen je Welchov t-test.'
  it('prag i test iz metodologije vrijede za rezultate', () => {
    expect(run('Rezultati', 'Razlika nije značajna, p = 0,973.', method)).not.toContain('statistika-alfa-nedeklarirana')
    expect(run('Rezultati', 'Razlika nije značajna, p = 0,973.')).not.toContain('statistika-alfa-nedeklarirana')
    expect(run('Rezultati', 'Razlika nije značajna, p = 0,973.', 'Uzorak je prigodan.')).toEqual(expect.arrayContaining(['statistika-alfa-nedeklarirana', 'statistika-test-neimenovan']))
    expect(declaredAlpha('Razina značajnosti postavljena je na 5 %.')).toBe(0.05)
    expect(declaredAlpha('Udio je porastao za 5 %.')).toBeNull()
  })
  it('presuda hipotezi riječima; hipoteza bez presude ostaje nalaz', () => {
    const paper = (verdict: string) => checkHypotheses(paperTextFromMarkdown(`# Problem\n\nOčekuje se veza (H1).\n\nOčekuje se razlika (H2).\n\nOčekuje se doprinos (H3).\n\n# Rasprava\n\n${verdict}`)).bez_presude
    expect(paper('Prva je hipoteza time potvrđena. Druga hipoteza, prema kojoj se očekivala razlika, nije potvrđena. Nalaz je u skladu s trećom hipotezom.')).toEqual([])
    expect(paper('Prve dvije hipoteze dobile su potporu.')).toEqual([3])
    expect(paper('Prva hipoteza odnosi se na vezu.')).toEqual([1, 2, 3])
  })
  it('hipoteze se prosuđuju tek u zaključku', () => {
    expect(run('Problem', 'Očekuje se negativna veza (H1).', '')).not.toContain('hipoteza-bez-presude')
    expect(run('Zaključak', 'Rad je pokazao vezu.', 'Očekuje se negativna veza (H1).')).toContain('hipoteza-bez-presude')
    expect(run('Zaključak', 'Prva hipoteza je potvrđena.', 'Očekuje se negativna veza (H1).')).not.toContain('hipoteza-bez-presude')
  })
  it('jednadžba iz ranijeg poglavlja ima oznaku', () => {
    const ids = (text: string, priorText?: string) => checkField({ text, discipline: 'tehnika', role: 'razrada', sectionTitle: 'Razrada', priorText }).map((item) => item.id)
    expect(ids('Prema izrazu (8) zbroj je cijeli broj.', 'BPFO + BPFI = z · f_r (8)')).toEqual([])
    expect(ids('Prema izrazu (8) zbroj je cijeli broj.\nf_r = n/60 (18)')).toEqual([])
    expect(ids('Prema izrazu (8) zbroj je cijeli broj.', 'v = s / t (2)')).toEqual(['struka-tehnika-jednadzba-bez-oznake'])
  })
  it('dvije relativne promjene nisu razlika dviju stopa', () => {
    const rules = (text: string) => checkCalculationText(text).map((item) => item.pravilo)
    expect(rules('Zabilježen je porast razine signala za 2,9 %, a kurtosisa za 33,3 % u odnosu na ispravan ležaj.')).not.toContain('postotni_bod')
    expect(rules('Zabilježen je porast stope za 5 %, s 20 % na 25 %.')).toContain('postotni_bod')
  })
})

describe('opseg i vrata plana', () => {
  it('natpisi, izvori, tablice i jednadžbe nisu proza', () => {
    expect(proseWords('Prva rečenica teksta.\n\nTablica: Obilježja uzorka\n| a | b |\nIzvor: vlastito istraživanje (N = 186)\n\nGrafikon (stupci): Raspodjela\n| a | 1 |\nIzvor: izrada autora\n\nv = s / t (2)')).toBe(3)
    expect(proseWords('Tablica 1 sažima nalaze triju istraživanja.')).toBe(6)
  })
  it('granica poglavlja ne pada ispod raspona iz iste upute', () => {
    const cap = chapterCap({ sectionMin: 850, sectionMax: 950, paperMax: 12000, writtenBefore: 11230, laterMin: 0 })
    expect(cap).toBe(850)
    const parts = partCeilings([330, 300, 270], 1, cap, specFloor({ wordTarget: 900, wordMin: 850, wordMax: 950 }, cap))
    expect(parts.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(850)
    expect(chapterCap({ sectionMin: 850, sectionMax: 950, paperMax: 12000, writtenBefore: 9000, laterMin: 0 })).toBe(950)
  })
  it('raspon studenta ostaje unutar onoga što je zadao, a sukob s profilom se kaže', () => {
    expect(fitToRule({ min: 6000, max: 12000 }, { min: 12000 })).toMatchObject({ fits: true, min: 10800, max: 12000, conflict: true })
    expect(fitToRule({ min: 6000, max: 15000 }, { min: 12000 })).toMatchObject({ min: 12000, max: 15000, conflict: true })
  })
  it('potpoglavlja vlastitih rezultata ne traže planirane izvore, analiza literature traži', () => {
    const plan = (role: string, title: string) => ({ thesis: 'Samoregulacija smanjuje odgađanje obveza.', question: 'Kako?', perspectives: [], visuals: [], origin: 'ai', chapters: [{ title: 'Dio', role, kind: 'chapter', pages: 4, content: 'Opis', visuals: [], subchapters: [{ title, words: 200, content: 'Prikaz nalaza', sources: [] }] }] }) as unknown as AutopilotPlan
    expect(evaluatePlanGate(plan('rezultati', 'Predviđanje prosjeka ocjena'), 's').passed).toBe(true)
    expect(evaluatePlanGate(plan('analiza', 'Obilježja uzorka'), 's').passed).toBe(true)
    expect(evaluatePlanGate(plan('analiza', 'Predviđanje prosjeka ocjena'), 's').passed).toBe(false)
    expect(evaluatePlanGate(plan('pregled_literature', 'Rezultati dosadašnjih istraživanja'), 's').passed).toBe(false)
  })
})
