import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const run = (args, env = {}) => spawnSync(process.execPath, ['scripts/evals/obranjeni.mjs', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', KATEDRA_OBRANJENI_DIR: '', ...env } })

function workspace(caseCount = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'obr-'))
  const cases = join(dir, 'cases'); const orig = join(dir, 'orig'); mkdirSync(cases); mkdirSync(orig)
  const tpl = JSON.parse(readFileSync(join(ROOT, 'evals/obranjeni/predlozak-zavrsni.json'), 'utf8'))
  for (let i = 1; i <= caseCount; i++) {
    const id = `c${i}`
    writeFileSync(join(cases, `${id}.json`), JSON.stringify({ ...tpl, template: undefined, id, title: `Sintetički naslov ${i}`, topic: 'Tema', researchQuestion: 'Pitanje?', wordCount: { min: 1, max: 100000 }, exclusion: { titles: [`Sintetički naslov ${i}`], authors: ['Primjer, Ana'], identifiers: ['urn:nbn:hr:1:2'], repositoryUrls: [] } }))
    writeFileSync(join(orig, `${id}.txt`), 'Originalni obranjeni rad govori o sasvim drugim stvarima i nema zajednickih nizova s Katedrinim tekstom ni u jednoj rečenici.')
  }
  const client = join(dir, 'client.mjs')
  writeFileSync(client, `
let calls = 0
export default {
  writer: { provider: 'anthropic', model: 'claude-sonnet-5-6', async write({ case: c, exclusion, discoverSources }) {
    if (typeof discoverSources !== 'function' || !exclusion.titles.length) throw new Error('nema zastite od curenja')
    calls += 1
    return { manuscript: { title: c.title, sections: [{ title: '1. Uvod', text: 'Katedrin rad tvrdi da povjerenje u institucije varira među državama članicama Europske unije.' }], sources: [] }, usage: { inputTokens: 100000, outputTokens: 40000 } }
  } },
  judge: { provider: 'openai', model: 'gpt-6.2-sol', async judge(req) {
    const katIsA = req.a.sections[0].text.startsWith('Katedrin')
    return { raw: { verdicts: req.criteria.map((c) => ({ criterion: c, winner: katIsA ? 'A' : 'B', rationale: 'bolje', evidence: [{ side: 'A', quote: req.a.sections[0].text.slice(0, 30) }] })) }, usage: { inputTokens: 20000, outputTokens: 2000 } }
  } },
}
`)
  return { dir, cases, orig, client, out: join(dir, 'out') }
}

describe('obranjeni.mjs', () => {
  it('bez kljuca: stub "preskoceno: nema kljuca", izlaz 0, izvjesce se pise', () => {
    const w = workspace()
    const r = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, '--label=t'])
    expect(r.status, r.stderr).toBe(0)
    const report = JSON.parse(readFileSync(join(w.out, 't.json'), 'utf8'))
    expect(report.cases[0]).toMatchObject({ id: 'c1', status: 'preskoceno' })
    expect(report.cases[0].reason).toContain('preskočeno: nema ključa')
    expect(readFileSync(join(w.out, 't.md'), 'utf8')).toContain('Matrica pokrivenosti')
  })
  it('klijent bez kljuceva oba davatelja je isto stub; isti davatelj za pisca i suca je neispravna uporaba (izlaz 2)', () => {
    const w = workspace()
    const stub = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--client=${w.client}`, '--label=s'])
    expect(stub.status, stub.stderr).toBe(0)
    expect(JSON.parse(readFileSync(join(w.out, 's.json'), 'utf8')).cases[0].reason).toContain('nema ključa')
    const same = join(w.dir, 'same.mjs')
    writeFileSync(same, readFileSync(w.client, 'utf8').replace("provider: 'openai'", "provider: 'anthropic'"))
    expect(run([`--cases=${w.cases}`, `--out=${w.out}`, `--client=${same}`]).status).toBe(2)
  })
  it('zivi prolaz s lazim klijentom: pobjeda Katedre, slicnost ispod praga, cijena u izvjescu', () => {
    const w = workspace()
    const r = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--client=${w.client}`, '--label=z', '--packet'], { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k' })
    const report = JSON.parse(readFileSync(join(w.out, 'z.json'), 'utf8'))
    const c = report.cases[0]
    expect(c.status).toBe('izmjereno')
    expect(c.pairwise.tally.loss).toBe(0)
    expect(c.pairwise.tally.win).toBeGreaterThan(0)
    expect(c.similarity.flagged).toBe(false)
    expect(c.cost.usd).toBeGreaterThan(0)
    expect(existsSync(join(w.out, 'paket-za-mentore', 'P01-A.md'))).toBe(true)
    expect(existsSync(join(w.out, 'paket-kljuc', 'kljuc.json'))).toBe(true)
    expect([0, 1]).toContain(r.status) // tvrde provjere na minimalnom radu mogu pasti; ovdje se mjeri tok
  })
  it('proracun: --max-usd staje cisto, a ponovno pokretanje nastavlja bez ponovnog placanja gotovih slucajeva', () => {
    const w = workspace(3)
    const env = { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k' }
    const dry = run([`--cases=${w.cases}`, `--out=${w.out}`, `--client=${w.client}`, '--dry'], env)
    expect(dry.status).toBe(0)
    const est = Number(dry.stderr.match(/Procjena troska: ([\d.]+) USD/)[1])
    const perCase = est / 3
    const first = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--client=${w.client}`, '--label=b', `--max-usd=${(perCase * 1.0001).toFixed(4)}`], env)
    expect([0, 1], first.stderr).toContain(first.status)
    const r1 = JSON.parse(readFileSync(join(w.out, 'b.json'), 'utf8'))
    expect(r1.cases.map((e) => e.status)).toEqual(['izmjereno', 'zaustavljeno', 'zaustavljeno'])
    expect(first.stderr).toContain('zaustavljeno: 2')
    const second = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--client=${w.client}`, '--label=b2', `--max-usd=${(perCase * 1.0001).toFixed(4)}`], env)
    const r2 = JSON.parse(readFileSync(join(w.out, 'b2.json'), 'utf8'))
    expect(r2.cases.map((e) => e.status)).toEqual(['izmjereno', 'izmjereno', 'zaustavljeno'])
    expect(second.status === 0 || second.status === 1).toBe(true)
  })
  it('negativna kontrola: neispravan --max-usd i neispravan slucaj daju izlaz 2', () => {
    const w = workspace()
    expect(run([`--cases=${w.cases}`, '--max-usd=-1']).status).toBe(2)
    writeFileSync(join(w.cases, 'bad.json'), '{"id":"bad"}')
    expect(run([`--cases=${w.cases}`, `--out=${w.out}`]).status).toBe(2)
  })
})

describe('obranjeni-odabir.mjs', () => {
  it('nad snimljenim XML-om pise slucajeve i izvjesce pokrivenosti', () => {
    const out = mkdtempSync(join(tmpdir(), 'odabir-'))
    const r = spawnSync(process.execPath, ['scripts/evals/obranjeni-odabir.mjs', '--fixtures=evals/fixtures/oai', `--out=${out}`, '--statuses=verified'], { cwd: ROOT, encoding: 'utf8' })
    expect(r.status, r.stderr).toBe(0)
    const cov = JSON.parse(readFileSync(join(out, '_pokrivenost.json'), 'utf8'))
    expect(cov.selected).toBe(2)
    expect(cov.coverage.cellsWithTarget).toBe(0)
    expect(cov.coverage.cells.find((c) => c.profileId === 'fpzg-politologija-zavrsni').found).toBe(2)
  })
  it('mrezna greska daje jasnu poruku i izlaz 2', () => {
    const r = spawnSync(process.execPath, ['scripts/evals/obranjeni-odabir.mjs', '--base=http://127.0.0.1:9/oai', '--max-pages=1'], { cwd: ROOT, encoding: 'utf8' })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('Dohvat nije uspio')
  })
})

describe('obranjeni.mjs --provider=datoteke', () => {
  // Bez mreze u testovima: dohvat punog teksta iskljucen (--puni-tekst=0); put punog teksta testira lib/quality/obranjeni.
  const FILES = ['--provider=datoteke', '--puni-tekst=0']
  const candidates = Array.from({ length: 12 }, (_, i) => ({ id: `doi:10.1000/s${i}`, title: `Sintetički izvor ${i} o povjerenju`, authors: [{ family: 'Izvor', given: `A${i}` }], year: 2020, venue: null, type: 'article', doi: `10.1000/s${i}`, url: null, oaPdfUrl: null, abstract: `Sažetak izvora ${i}: povjerenje u institucije razlikuje se među državama članicama Europske unije i kroz vrijeme.`, language: 'hr', citedBy: 0, provider: ['openalex'], peerReviewed: true, retrievedAt: '2026-12-11T00:00:00Z' }))
  const plan = { thesis: 'Povjerenje varira među državama.', question: 'Koliko varira povjerenje?', perspectives: [], chapters: [
    { title: 'Uvod', role: 'uvod', pages: 3, content: 'Uvod u temu', visuals: [] }, { title: 'Teorijski okvir', role: 'razrada', pages: 8, content: 'Teorija', visuals: [] },
    { title: 'Zaključak', role: 'zakljucak', pages: 3, content: 'Zaključak', visuals: [] }, { title: 'Literatura', role: 'literatura', pages: 2, content: '', visuals: [] }] }
  // Prvi plan nema potpoglavlja ni perspektiva pa ne prolazi PLAN GATE; plan-popravak ih dodaje (kao studentova promjena).
  const fixedPlan = { ...plan, perspectives: [
    { label: 'Institucionalni pristup', position: 'Povjerenje ovisi o kvaliteti institucija.', why: 'Objašnjava razlike među državama.' },
    { label: 'Kulturni pristup', position: 'Povjerenje ovisi o političkoj kulturi.', why: 'Objašnjava trajnost razlika.' }],
  chapters: plan.chapters.map((ch) => ch.role === 'razrada' ? { ...ch, sources: ['I1'], subchapters: [{ title: 'Pojam povjerenja', words: 800, content: 'Pojam i mjerenje povjerenja.', sources: ['I1'] }, { title: 'Razlike među državama', words: 800, content: 'Razlike i objašnjenja.', sources: ['I2'] }] } : ch) }

  /** Odgovara na sve zahtjeve koji čekaju; vraća njihove nazive. */
  function answerAll(out, caseId) {
    const dir = join(out, 'zahtjevi', caseId)
    if (!existsSync(dir)) return []
    const answered = []
    for (const f of readdirSync(dir)) {
      const req = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      if (existsSync(req.answerPath)) continue
      mkdirSync(join(out, 'odgovori', caseId), { recursive: true })
      let text
      if (req.step === 'plan') text = JSON.stringify(plan)
      else if (req.step.startsWith('plan-popravak')) text = JSON.stringify(fixedPlan)
      else if (req.step.startsWith('provjera-citata')) text = 'Citati su usklađeni s popisom izvora.'
      else if (req.step === 'sazetak') text = 'Sažetak: rad pokazuje da povjerenje varira.'
      else if (req.step === 'summary') text = 'Summary: trust varies.'
      else if (req.step.startsWith('poglavlje')) text = `Katedrin tekst ${req.step}: povjerenje u institucije razlikuje se među državama članicama (Izvor, 2020).`
      else {
        const body = req.messages[0].content
        const a = body.split('=== RUKOPIS A ===')[1].split('=== RUKOPIS B ===')[0]
        const b = body.split('=== RUKOPIS B ===')[1]
        const pick = (t) => t.replace(/^\s*## [^\n]*\n\n/, '').trim().slice(0, 40)
        const katIsA = a.includes('Katedrin tekst')
        const criteria = ['thesis', 'introElements', 'conclusionAnswers', 'markers', 'citationDensity', 'sourceConsistency', 'sectionWords', 'repetition', 'sentenceVariance', 'paragraphLength', 'fillers', 'argument', 'sourceUse', 'methodologyFit']
        text = '```json\n' + JSON.stringify({ verdicts: criteria.map((c) => ({ criterion: c, winner: katIsA ? 'A' : 'B', rationale: 'jasnije', evidence: [{ side: 'A', quote: pick(a) }] })) }) + '\n```'
      }
      writeFileSync(req.answerPath, text)
      answered.push(req.step)
    }
    return answered
  }

  it('kruzni tok: zahtjevi, odgovori, nastavak, router uloge, sudac istog davatelja, procjena po cjeniku', () => {
    const w = workspace()
    mkdirSync(join(w.out, 'izvori'), { recursive: true })
    writeFileSync(join(w.out, 'izvori', 'c1.json'), JSON.stringify(candidates))
    const base = [`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, '--label=d', ...FILES]
    let last
    for (let i = 0; i < 20; i++) {
      last = run(base)
      expect([0, 1], last.stderr).toContain(last.status)
      if (!answerAll(w.out, 'c1').length) break
    }
    const report = JSON.parse(readFileSync(join(w.out, 'd.json'), 'utf8'))
    const c = report.cases[0]
    expect(c.status, JSON.stringify(c)).toBe('izmjereno')
    expect(c.pairwise.ok).toBe(true)
    expect(c.pairwise.tally.loss).toBe(0)
    expect(c.judgeIndependence).toBe('same-provider')
    expect(report.judgeSameProvider).toBe(true)
    expect(c.cost.basis).toBe('procjena po cjeniku API-ja')
    expect(c.cost.usd).toBeGreaterThan(0)
    expect(readFileSync(join(w.out, 'd.md'), 'utf8')).toContain('sudac je istog davatelja')
    const req = (step) => JSON.parse(readFileSync(join(w.out, 'zahtjevi', 'c1', `${step}.json`), 'utf8'))
    expect(req('plan')).toMatchObject({ role: 'writing', model: 'claude-opus-5-6', maxOutputTokens: 11264 + 6144 })
    expect(req('poglavlje-01')).toMatchObject({ role: 'writing', model: 'claude-opus-5-6' })
    expect(req('provjera-citata-01')).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5' })
    expect(req('sud-1')).toMatchObject({ role: 'final_review', model: 'claude-sonnet-5-6', reviewIndependence: 'same-provider' })
    expect(req('plan').system).toContain('Katedra')
    expect(req('plan').messages[0].content.length).toBeGreaterThan(100)
    // poglavlje 2 se piše po potpoglavlju i vidi prethodno poglavlje (pravi tok); dio 2 vidi kraj dijela 1
    expect(req('poglavlje-02-dio-1').messages[0].content).toContain('Katedrin tekst poglavlje-01')
    expect(req('poglavlje-02-dio-2').messages[0].content).toContain('Katedrin tekst poglavlje-02-dio-1')
    expect(existsSync(join(w.out, 'zahtjevi', 'c1', 'poglavlje-02.json'))).toBe(false)
    // PLAN GATE: prvi plan pada, plan-popravak nosi razloge, odobrenje je simulirano i označeno
    expect(req('plan-popravak').messages[0].content).toContain('plan nema potpoglavlja')
    expect(c.plan).toMatchObject({ revisions: 1, maxRevisions: 5, approval: { simulated: true }, structure: 'apply' })
    expect(c.plan.rounds.map((r) => r.passed)).toEqual([false, true])
    expect(c.chapters.map((ch) => ch.title)).toEqual(['1. Uvod', '2. Teorijski okvir', '3. Zaključak'])
    expect(c.chapters[1]).toMatchObject({ written: true, delivered: true, fix: 'nije trazen', citationCheck: 'provedena', steps: ['poglavlje-02-dio-1', 'poglavlje-02-dio-2', 'provjera-citata-02'] })
    // RP12: signali, pojas i preskočeno idu u entry.hard
    expect(Array.isArray(c.hard.signals)).toBe(true)
    expect(typeof c.hard.band).toBe('string')
    expect(Array.isArray(c.hard.skipped)).toBe(true)
    const md = readFileSync(join(w.out, 'd.md'), 'utf8')
    expect(md).toContain('ODOBRENJE PLANA SIMULIRANO')
    expect(md).toContain('| 2. Teorijski okvir | da |')
    // idempotentno: ponovno pokretanje nema novih zahtjeva ni promjena
    const before = readFileSync(join(w.out, 'zahtjevi', 'c1', 'sud-1.json'), 'utf8')
    const again = run(base)
    expect([0, 1]).toContain(again.status)
    expect(readFileSync(join(w.out, 'zahtjevi', 'c1', 'sud-1.json'), 'utf8')).toBe(before)
    expect(answerAll(w.out, 'c1')).toEqual([])
  }, 120_000)
  it('bez odgovora staje na prvom koraku (plan) sa stanjem "ceka"; bez izvora jasan razlog', () => {
    const w = workspace()
    mkdirSync(join(w.out, 'izvori'), { recursive: true })
    writeFileSync(join(w.out, 'izvori', 'c1.json'), JSON.stringify(candidates))
    run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, '--label=d', ...FILES])
    const c = JSON.parse(readFileSync(join(w.out, 'd.json'), 'utf8')).cases[0]
    expect(c).toMatchObject({ status: 'ceka', pending: ['plan'], fullText: { attempted: 0, withPassages: 0 } })
    expect(readdirSync(join(w.out, 'zahtjevi', 'c1'))).toEqual(['plan.json'])
    expect(existsSync(join(w.out, 'izvori', 'c1.puni-tekst.json'))).toBe(false)
  })
  it('bez izvora slucaj ceka na korak "pojmovi" (Haiku, uloga checks) i ne ide u plan', () => {
    const w = workspace()
    run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, '--label=d', ...FILES])
    const c = JSON.parse(readFileSync(join(w.out, 'd.json'), 'utf8')).cases[0]
    expect(c).toMatchObject({ status: 'ceka', pending: ['pojmovi'] })
    expect(readdirSync(join(w.out, 'zahtjevi', 'c1'))).toEqual(['pojmovi.json'])
    expect(JSON.parse(readFileSync(join(w.out, 'zahtjevi', 'c1', 'pojmovi.json'), 'utf8'))).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5', maxOutputTokens: 700 + 6144 })
  })
  it('nakon odgovora "pojmovi" slucaj ceka na "web-pretraga" (Haiku) s uputom za WebSearch; nema plana ni puno teksta', () => {
    const w = workspace()
    mkdirSync(join(w.out, 'odgovori', 'c1'), { recursive: true })
    writeFileSync(join(w.out, 'odgovori', 'c1', 'pojmovi.txt'), '{"pojmovi":[{"hr":"povjerenje","en":"trust","jak":true}]}')
    run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, '--label=d', ...FILES])
    const c = JSON.parse(readFileSync(join(w.out, 'd.json'), 'utf8')).cases[0]
    expect(c).toMatchObject({ status: 'ceka', pending: ['web-pretraga'] })
    expect(readdirSync(join(w.out, 'zahtjevi', 'c1')).sort()).toEqual(['pojmovi.json', 'web-pretraga.json'])
    const req = JSON.parse(readFileSync(join(w.out, 'zahtjevi', 'c1', 'web-pretraga.json'), 'utf8'))
    expect(req).toMatchObject({ role: 'checks', model: 'claude-haiku-5-5' })
    expect(req.system).toContain('WebSearch')
    expect(req.answerPath).toMatch(/web-pretraga\.txt$/)
  })
  it('premalo izvora (dostavljeno) staje slucaj s jasnim razlogom umjesto nastavka u plan s malo izvora', () => {
    const w = workspace()
    const dir = join(w.out, 'dostavljeno')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'c1.json'), JSON.stringify(candidates.slice(0, 3)))
    run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--izvori=${dir}`, '--label=d', ...FILES])
    const c = JSON.parse(readFileSync(join(w.out, 'd.json'), 'utf8')).cases[0]
    expect(c.status).toBe('ceka')
    expect(c.reason).toMatch(/premalo izvora: 3 od najmanje \d+/)
    expect(existsSync(join(w.out, 'zahtjevi', 'c1', 'plan.json'))).toBe(false)
  })
  it('negativna kontrola: --provider=datoteke s --client i nepoznat provider su neispravna uporaba', () => {
    const w = workspace()
    expect(run([`--cases=${w.cases}`, `--client=${w.client}`, ...FILES]).status).toBe(2)
    expect(run([`--cases=${w.cases}`, '--provider=nesto']).status).toBe(2)
  })
})

it('sažetak s odgovarajućim URN-om ne zamjenjuje cijeli rad ni ocjenu suca', () => {
  const w = workspace()
  const file = join(w.cases, 'c1.json')
  const c = JSON.parse(readFileSync(file, 'utf8'))
  c.repository.urn = 'urn:nbn:hr:1:2'
  writeFileSync(file, JSON.stringify(c))
  const refs = join(w.dir, 'abstracts.json')
  writeFileSync(refs, JSON.stringify({ c1: { urn: c.repository.urn, abstract: 'Jedan drugi tekst.' } }))
  writeFileSync(join(w.dir, 'c1.json'), JSON.stringify({ sections: [{ title: 'Sažetak', text: 'Jedan kratak tekst.' }], sources: [] }))
  const r = run([`--cases=${w.cases}`, `--manuscripts=${w.dir}`, `--abstracts=${refs}`, `--out=${w.out}`, '--label=sa'])
  expect(r.status, r.stderr).toBe(1) // nedovoljan rukopis i dalje pada na tvrdim provjerama
  const [entry] = JSON.parse(readFileSync(join(w.out, 'sa.json'), 'utf8')).cases
  expect(entry).toMatchObject({ status: 'preskoceno', abstractComparison: { longestRun: 1 } })
  expect(entry.similarity).toBeUndefined()
  expect(entry.pairwise).toBeUndefined()
  expect(readFileSync(join(w.out, 'sa.md'), 'utf8')).toContain('Samo hrvatski sažeci')
})

it('izvanmrežni uvoz uspoređuje predani tekst i čuva postojeći sud', () => {
  const w = workspace()
  const file = join(w.out, 'slucajevi', 'c1.json')
  mkdirSync(join(w.out, 'slucajevi'), { recursive: true })
  const existing = JSON.stringify({ entry: { status: 'izmjereno' } })
  writeFileSync(file, existing)
  writeFileSync(join(w.dir, 'c1.json'), JSON.stringify({ title: 'Novi tekst', sections: [{ title: 'Uvod', text: 'Sasvim novi sadržaj za provjeru.' }], sources: [] }))
  const r = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--manuscripts=${w.dir}`, '--label=uvoz'])
  expect(r.stderr).toContain('Uspoređeno s izvornikom 1/1')
  expect(r.stderr).toContain('Valjan sud u paru 0/1')
  expect(readFileSync(file, 'utf8')).toBe(existing)
})

it('provjerava dokument iz zasebne lokalne snimke bez prijenosa sadržaja u izvješće', () => {
  const w = workspace()
  const { source, doc } = JSON.parse(readFileSync(join(ROOT, 'lib/quality/obranjeni/document-fixture.json'), 'utf8'))
  const documents = join(w.dir, 'documents.json')
  writeFileSync(documents, JSON.stringify({ [source.urlOrDoi]: doc }))
  writeFileSync(join(w.dir, 'c1.json'), JSON.stringify({ title: 'Uvoz', sections: [{ title: 'Uvod', text: 'Primjer.' }], sources: [source] }))
  const r = run([`--cases=${w.cases}`, `--originals=${w.orig}`, `--out=${w.out}`, `--manuscripts=${w.dir}`, `--documents=${documents}`, '--label=docs'])
  // The one-line synthetic manuscript still fails the other hard checks.
  expect(r.status, r.stderr).toBe(1)
  const report = readFileSync(join(w.out, 'docs.json'), 'utf8')
  expect(JSON.parse(report).cases[0].sourceAudit[0]).toMatchObject({ verified: true, documentAudit: { status: 'verified' }, claimSupport: 'not_checked' })
  expect(report).not.toContain('large cities')
})
