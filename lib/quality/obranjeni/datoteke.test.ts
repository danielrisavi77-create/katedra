import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCitationCheckResponse } from '../../manuscript/citation-check'
import { citationCheckParts } from '../../manuscript/citation-chunks'
import { TASK_INPUT_CAP } from '../../server/writing-engine'
import { resolvePaperSpec } from '../../server/writing-engine/paper-spec'
import type { EvidenceSourceRecord } from '../../evidence/types'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { packProfileHintOf } from '../../agents/pack-profile.server'
import { candidateToManuscriptSource } from '../../server/sources/types'
import { createFileProvider, extractRouteConstants, pipelineSourceFromCandidate, routerPick } from './datoteke'
import { runKatedraPaper } from './pipeline'
import { FULLTEXT_MAX_DOIS } from '../../manuscript/source-discovery'
import { fetchCaseFullText, type IngestFn } from './fulltext'
import { fullTextCell } from './report'

const route = readFileSync(path.join(__dirname, '../../../app/api/chat/route.js'), 'utf8')
const msg = (content: string) => [{ role: 'user' as const, content }]
/** Plan koji prolazi PLAN GATE: uvod bez potpoglavlja je prvi korak pisanja (poglavlje-01), razrada ima izvor I1. */
const plan = (theory: { subchapters?: boolean; pages?: number } = {}) => JSON.stringify({
  thesis: 'Populizam na mrežama koriste i etablirane stranke, a antielitizam razlikuje izazivače.',
  question: 'Koliko je populizam prisutan u objavama na mrežama?',
  perspectives: [
    { label: 'Ideacijski pristup', position: 'Populizam je tanka ideologija.', why: 'Određuje kategorije kodiranja.' },
    { label: 'Stilski pristup', position: 'Populizam je komunikacijski stil.', why: 'Objašnjava raširenost.' },
  ],
  chapters: [
    { title: 'Uvod', role: 'uvod', pages: 2, content: 'Uvod u temu.' },
    { title: 'Teorijski okvir', role: 'razrada', pages: theory.pages ?? 6, content: 'Pristupi populizmu.', sources: ['I1'],
      ...(theory.subchapters === false ? {} : { subchapters: [{ title: 'Pristupi', words: 600, content: 'Ideacijski i stilski pristup.', sources: ['I1'] }] }) },
    { title: 'Analiza', role: 'razrada', pages: 4, content: 'Analiza objava.', subchapters: [{ title: 'Objave', words: 600, content: 'Objave u kampanji.', sources: ['I1'] }] },
    { title: 'Zaključak', role: 'zakljucak', pages: 2, content: 'Odgovor.' },
    { title: 'Literatura', role: 'literatura', pages: 1, content: '' },
  ],
})

describe('pružatelj datoteke', () => {
  it('system i granica izlaza dolaze iz app/api/chat/route.js; promijenjen oblik pada glasno', () => {
    const c = extractRouteConstants(route)
    expect(c.maxOutputTokens).toBe(8192)
    expect(c.system).toContain('akademski content/process copilot')
    expect(() => extractRouteConstants('const x = 1')).toThrow(/KATEDRA_SYSTEM_BOUNDARY/)
  })
  it('router: samo Anthropic daje Opus, Haiku i Sonnet kao sudca istog davatelja; s Geminijem sudac je drugog davatelja', () => {
    expect(routerPick('writing', ['anthropic']).model).toBe('claude-opus-5-6')
    expect(routerPick('checks', ['anthropic']).model).toBe('claude-haiku-5-5')
    expect(routerPick('final_review', ['anthropic'])).toMatchObject({ model: 'claude-sonnet-5-6', independence: 'same-provider' })
    expect(routerPick('final_review', ['anthropic', 'google'])).toMatchObject({ provider: 'google', independence: 'cross-provider' })
    expect(() => routerPick('writing', [])).toThrow()
  })
  it('mjerenje jednog koraka: odgovor zadržanog koraka vrijedi i uz promijenjenu uputu, ostali zastarijevaju', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'dat-'))
    const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 }, keep: (step) => !step.startsWith('popravak-') })
    mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
    for (const step of ['poglavlje-01', 'popravak-01']) {
      p.call({ caseId: 'c', step, role: 'writing', messages: msg('A') })
      writeFileSync(path.join(out, 'odgovori', 'c', `${step}.txt`), 'odgovor')
    }
    expect(p.call({ caseId: 'c', step: 'poglavlje-01', role: 'writing', messages: msg('B') }).status).toBe('odgovor')
    expect(p.call({ caseId: 'c', step: 'popravak-01', role: 'writing', messages: msg('B') }).status).toBe('ceka')
  })
  it('zahtjev se zapisuje jednom (idempotentno), odgovor i usage se čitaju, promijenjen zahtjev odlaže zastarjeli odgovor', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'dat-'))
    const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
    const first = p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') })
    expect(first.status).toBe('ceka')
    const reqPath = path.join(out, 'zahtjevi', 'c', 'plan.json')
    const written = readFileSync(reqPath, 'utf8')
    expect(JSON.parse(written)).toMatchObject({ role: 'writing', model: 'claude-opus-5-6', system: 'S', maxOutputTokens: 100 })
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') }).status).toBe('ceka')
    expect(readFileSync(reqPath, 'utf8')).toBe(written)
    mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), 'odgovor')
    const est = p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') })
    expect(est).toMatchObject({ status: 'odgovor', answer: { text: 'odgovor', usageEstimated: true } })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.usage.json'), JSON.stringify({ inputTokens: 10, outputTokens: 5 }))
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') })).toMatchObject({ answer: { usage: { inputTokens: 10, outputTokens: 5 }, usageEstimated: false } })
    // Nova granica izlaza uz istu uputu: zahtjev pokazuje novu granicu, a odgovor pisan pod starom
    // (možda odrezan) odlazi u .zastarjelo; ista granica u sljedećem pozivu više ništa ne mijenja.
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A'), maxOutputTokens: 300 }).status).toBe('ceka')
    expect(JSON.parse(readFileSync(reqPath, 'utf8')).maxOutputTokens).toBe(300)
    expect(readFileSync(path.join(out, 'odgovori', 'c', 'plan.txt.zastarjelo'), 'utf8')).toBe('odgovor')
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), 'odgovor pod novom granicom')
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A'), maxOutputTokens: 300 })).toMatchObject({ status: 'odgovor', answer: { text: 'odgovor pod novom granicom' } })
    // promijenjen prompt (npr. prethodni korak ponovno odgovoren): stari odgovor ne smije proći
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('B') }).status).toBe('ceka')
    expect(existsSync(path.join(out, 'odgovori', 'c', 'plan.txt'))).toBe(false)
    expect(existsSync(path.join(out, 'odgovori', 'c', 'plan.txt.zastarjelo'))).toBe(true)
    // drugo zastarijevanje ne briše prvi zastarjeli odgovor
    expect(readFileSync(path.join(out, 'odgovori', 'c', 'plan.txt.zastarjelo'), 'utf8')).toBe('odgovor')
    expect(readFileSync(path.join(out, 'odgovori', 'c', 'plan.txt.zastarjelo-2'), 'utf8')).toBe('odgovor pod novom granicom')
  })
})

describe('izvor iz kandidata usklađen s produkcijskim putem', () => {
  const base = {
    id: 'doi:10.1/x', title: 'Naslov', authors: [{ family: 'Naz', given: 'Dr. Fouzia' }, { family: 'Horvat', given: 'Ivan' }], year: 2020, venue: null, type: 'article' as const,
    doi: '10.1/x', url: null, oaPdfUrl: null, abstract: null, language: 'en', citedBy: 1, provider: ['openalex' as const], peerReviewed: true, retrievedAt: '2026-12-11T10:00:00.000Z',
  }
  it('autori idu kroz normalizaciju, retrievedAt se prenosi, i jedno i drugo kao u candidateToManuscriptSource', () => {
    const source = pipelineSourceFromCandidate(base)
    const production = candidateToManuscriptSource(base)
    expect(source.authors).toBe(production.authors)
    expect(source.authors).not.toMatch(/Dr\./)
    expect(source.retrievedAt).toBe(production.retrievedAt)
    expect(source.retrievedAt).toBe('2026-12-11T10:00:00.000Z')
  })
  it('negativna kontrola: prazan retrievedAt ne ulazi u izvor', () => {
    expect(pipelineSourceFromCandidate({ ...base, retrievedAt: '' })).not.toHaveProperty('retrievedAt')
  })
})

describe('izvori u benchmarku idu kroz isti put kao u produkciji', () => {
  it('poglavlje dobiva id, ključ autor-godina, sažetak i porijeklo iz registra, nikad "korisnik provjerio"', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'izv-'))
    const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
    const source = pipelineSourceFromCandidate({
      id: 'doi:10.1057/s41304-017-0141-8', title: 'Social media populism', authors: [{ family: 'Bobba', given: 'Giuliano' }], year: 2019, venue: 'European Political Science',
      type: 'article', doi: '10.1057/s41304-017-0141-8', url: 'https://doi.org/10.1057/s41304-017-0141-8', oaPdfUrl: null, abstract: 'Populism on Facebook pays off.',
      language: 'en', citedBy: 1, provider: ['openalex'], peerReviewed: true, retrievedAt: '',
    })
    expect(source).toMatchObject({ origin: 'registry', verified: false, authors: 'Bobba, Giuliano' })
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })
    const testCase = { id: 'c', title: 'Populizam', topic: 'Populizam', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId: '' }
    expect((await runKatedraPaper(p, testCase, [source])).pending).toEqual(['plan'])
    mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), plan())
    expect((await runKatedraPaper(p, testCase, [source])).pending).toEqual(['poglavlje-01'])
    const content = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', 'poglavlje-01.json'), 'utf8')).messages[0].content as string
    expect(content).toContain('[I1] Bobba (2019) | Social media populism | European Political Science | članak | doi:10.1057/s41304-017-0141-8 | pronađeno u registru (metapodaci provjereni)')
    expect(content).toContain('sažetak (izvadak): Populism on Facebook pays off.')
    expect(content).not.toContain('korisnik provjerio')
  })
})

describe('sloj fakulteta u benchmarku (isti put kao resolveEngineProfile u /api/chat)', () => {
  // Prije RP3 benchmark je slao overlay: null, pa FPZG rad nije vidio SLOJ FAKULTETA, KUĆNI STIL ni PISANJE NA USTANOVI.
  async function chapterRequest(unitId: string, profileHint: DoctrineProfileHint | null = null): Promise<{ plan: string; chapter: string }> {
    const out = mkdtempSync(path.join(tmpdir(), 'sloj-'))
    const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })
    const testCase = { id: 'c', title: 'Populizam', topic: 'Populizam', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId, profileHint }
    const source = { id: 's1', title: 'Social media populism', authors: 'Bobba, Giuliano', year: '2019', verified: true, origin: 'registry' as const, abstract: 'Populism on Facebook pays off.' }
    expect((await runKatedraPaper(p, testCase, [source])).pending).toEqual(['plan'])
    mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), plan())
    expect((await runKatedraPaper(p, testCase, [source])).pending).toEqual(['poglavlje-01'])
    const read = (step: string) => JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', `${step}.json`), 'utf8')).messages[0].content as string
    return { plan: read('plan'), chapter: read('poglavlje-01') }
  }

  it('FPZG slučaj dobiva sloj fakulteta u planu i u poglavlju', async () => {
    const { plan, chapter } = await chapterRequest('fpzg')
    expect(plan).toContain('SLOJ FAKULTETA: Fakultet političkih znanosti')
    expect(chapter).toContain('KUĆNI STIL (Fakultet političkih znanosti')
    expect(chapter).toContain('PISANJE NA USTANOVI:')
  })

  // RP3 nalaz (RP8): benchmark je slao profile: null, a ruta stroju daje hint Lektina profila (packProfileRecord).
  it('hint Lektina profila stiže do upute kao u ruti; bez profila (negativna kontrola) ne stiže', async () => {
    const pack = { id: 'p', unitId: 'fpzg', citation: 'vancouver', label: 'FPZG test profil' }
    expect((await chapterRequest('fpzg', packProfileHintOf(pack))).chapter).toContain('Vancouver')
    expect((await chapterRequest('fpzg')).chapter).not.toContain('Vancouver')
  })

  it('negativna kontrola: slučaj bez jedinice nema sloja', async () => {
    const { plan, chapter } = await chapterRequest('')
    expect(plan).not.toContain('SLOJ FAKULTETA')
    expect(chapter).not.toContain('KUĆNI STIL')
    expect(chapter).not.toContain('PISANJE NA USTANOVI:')
  })
})

describe('dugo poglavlje u načinu datoteka (s kraja na kraj)', () => {
  function longChapter(chars: number): string {
    const paragraphs: string[] = []
    for (let n = 1; paragraphs.join('\n\n').length < chars; n += 1) {
      paragraphs.push(Array.from({ length: 8 }, (_, s) => `Tvrdnja ${n}.${s + 1} o populizmu na mrežama oslanja se na literaturu (Horvat, 2020, str. ${s + 1}).`).join(' '))
    }
    return paragraphs.join('\n\n')
  }

  it('poglavlje od 90000 znakova: granica izlaza po opsegu, provjera citata po dijelovima pod granicom ulaza, spojeni nalazi', async () => {
    // Dulje od CITATION_SINGLE_MAX_CHARS (46.500 uz granicu ulaza od 60.000), pa provjera ide u dijelovima.
    const LONG = longChapter(90_000)
    expect(LONG.length).toBeGreaterThanOrEqual(90_000)
    const PARTS = citationCheckParts(LONG)
    expect(PARTS.length).toBeGreaterThan(1)
    const out = mkdtempSync(path.join(tmpdir(), 'dugo-'))
    const p = createFileProvider({ outDir: out, constants: extractRouteConstants(route) })
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })
    const testCase = { id: 'c', title: 'Populizam', topic: 'Populizam', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId: '' }
    const answers = path.join(out, 'odgovori', 'c')
    mkdirSync(answers, { recursive: true })
    const request = (name: string) => JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', `${name}.json`), 'utf8')) as { maxOutputTokens: number; messages: Array<{ content: string }> }
    const source = { id: 's1', title: 'Populism online', authors: 'Horvat, Ana', year: '2020', verified: true, origin: 'registry' as const, abstract: 'Populist communication online combines people-centrism and anti-elitism in election campaigns across parties.' }
    const paper = () => runKatedraPaper(p, testCase, [source])
    let result = await paper()
    let partRounds = 0
    for (let guard = 0; result.status === 'ceka' && guard < 40; guard += 1) {
      // Svi dijelovi dugog poglavlja čekaju u istom prolazu, ne jedan po jedan.
      const pendingParts = result.pending.filter((name) => name.startsWith('provjera-citata-02-d'))
      if (pendingParts.length) { partRounds += 1; expect(pendingParts).toHaveLength(PARTS.length) }
      for (const name of result.pending) {
        let text = 'Kratko poglavlje bez citata.'
        if (name === 'plan') text = plan({ subchapters: false, pages: 17 })
        else if (name === 'poglavlje-02') text = LONG
        else if (name.startsWith('provjera-citata-02-d')) {
          const part = PARTS[Number(name.split('-d')[1]) - 1]
          expect(request(name).messages[0].content).toContain(part)
          const quote = part.split(/(?<=\)\.)\s/)[0]
          text = `<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote, problem: 'provjeri_stranicu', note: 'Provjeri stranicu.', severity: 'sitno' }] })}<!-- /CITATI:JSON -->`
        } else if (name.startsWith('provjera-citata-')) text = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
        writeFileSync(path.join(answers, `${name}.txt`), text)
      }
      result = await paper()
    }
    expect(result.status, JSON.stringify(result.pending)).toBe('gotovo')
    expect(partRounds).toBe(1)
    // Teorijski okvir (17 stranica plana) dobiva granicu po opsegu; uvod ostaje na granici rute.
    expect(request('poglavlje-01').maxOutputTokens).toBe(8192 + 6144)
    expect(request('poglavlje-02').maxOutputTokens).toBeGreaterThan(8192 + 6144)
    // Kratko poglavlje: jedan korak pod dosadašnjim imenom; dugo: korak po dijelu, svaki pod granicom ulaza.
    expect(existsSync(path.join(out, 'zahtjevi', 'c', 'provjera-citata-01.json'))).toBe(true)
    expect(existsSync(path.join(out, 'zahtjevi', 'c', 'provjera-citata-02.json'))).toBe(false)
    for (let i = 1; i <= PARTS.length; i += 1) {
      const messages = request(`provjera-citata-02-d${i}`).messages
      expect(messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(TASK_INPUT_CAP)
    }
    const merged = result.citationChecks['2. Teorijski okvir']
    const parsed = parseCitationCheckResponse(merged, LONG)
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings).toHaveLength(PARTS.length)
    expect(parsed.findings.every((finding) => finding.located)).toBe(true)
    expect(result.manuscript?.sections.find((section) => section.title === '2. Teorijski okvir')?.text).toBe(LONG)
    // Svaki prolaz ponovno izvodi provjere poglavlja (RP7) nad 90000 znakova, pa test treba više od zadanih 5 s.
  }, 60_000)
})

const PASSAGE = 'Populist communication on Facebook combines people-centrism with anti-elitism and pays off in engagement.'
const serverRecord = (sourceId: string): EvidenceSourceRecord => ({
  sourceId, fileName: 'x.pdf', pageCount: 10, pageKind: 'printed', hints: {}, textChars: PASSAGE.length, ingestedAt: '2026-12-11T00:00:00.000Z',
  passages: [{ id: 'p1', sourceId, pageLabel: '4', pageKind: 'printed', passage: 1, text: PASSAGE, charStart: 0, charEnd: PASSAGE.length }],
})
const cand = (id: string, doi: string | null) => ({
  id, title: `T ${id}`, authors: [{ family: 'Bobba', given: 'Giuliano' }], year: 2019, venue: 'EPS', type: 'article' as const, doi, url: null, oaPdfUrl: null,
  abstract: 'Populism on Facebook pays off.', language: 'en', citedBy: 1, provider: ['crossref' as const], peerReviewed: true, retrievedAt: '',
})

describe('puni tekst u benchmarku (isti put kao /api/sources/fetch i preglednik)', () => {
  it('dohvaća samo po DOI-ju bez adrese kandidata, zapise vodi pod id-om izvora i broji ishode', async () => {
    const seen: Array<{ doi: string | null; oaPdfUrl: string | null; trust: boolean }> = []
    const ingest: IngestFn = async (candidate, options) => {
      seen.push({ doi: candidate.doi, oaPdfUrl: candidate.oaPdfUrl, trust: options.trustCandidateUrl })
      return candidate.doi === '10.1000/a' ? { ok: true, record: serverRecord('src_1'), location: { url: 'https://x.org/a.pdf', via: 'openalex', license: null, oaStatus: null, version: null }, retrievedAt: '', pagination: 'listed' } : { ok: false, code: 'not_open_access', attempts: [] }
    }
    const got = await fetchCaseFullText({ candidates: [cand('doi:10.1000/a', '10.1000/a'), cand('doi:10.1000/b', '10.1000/b'), cand('web:bez', null)], ingest })
    expect(seen).toEqual([{ doi: '10.1000/a', oaPdfUrl: null, trust: false }, { doi: '10.1000/b', oaPdfUrl: null, trust: false }])
    expect(got.records.map((r) => r.sourceId)).toEqual(['doi:10.1000/a'])
    expect(got.report).toMatchObject({ attempted: 2, withPassages: 1, passages: 1, failures: { not_open_access: 1 } })
    expect(fullTextCell({ ...got.report, passagesPerChapter: { Uvod: 1, Analiza: 0 } })).toBe('1/2 izvora, 1 odlomaka, poslano uz poglavlja 1')
  })

  it('djelo bez DOI-ja ide s OpenAlex ID-om, bez adrese kandidata', async () => {
    const seen: unknown[] = []
    const ingest: IngestFn = async (candidate) => { seen.push(candidate); return { ok: false, code: 'robots_disallowed', attempts: [] } }
    await fetchCaseFullText({ candidates: [{ ...cand('openalex:W12', null), openAccess: true, oaPdfUrl: 'https://x.org/a.pdf' }], ingest })
    expect(seen).toEqual([{ doi: null, oaPdfUrl: null, title: 'T openalex:W12', type: 'article', firstPage: null, openalexId: 'W12' }])
  })

  it('PDF web pogotka bez DOI-ja ulazi u isti broj pokusaja, s vrstom i autorima za provjeru pripadnosti', async () => {
    const seen: unknown[] = []
    const ingest: IngestFn = async (candidate) => { seen.push(candidate); return { ok: false, code: 'robots_disallowed', attempts: [] } }
    const web = { ...cand('web:azop', null), type: 'report' as const, webPdfUrl: 'https://azop.hr/s.pdf' }
    const got = await fetchCaseFullText({ candidates: [web, cand('web:bez', null), ...Array.from({ length: 20 }, (_, i) => cand(`doi:10.1000/${i}`, `10.1000/x${i}`))], ingest })
    expect(got.report.attempted).toBe(FULLTEXT_MAX_DOIS)
    expect(seen[0]).toEqual({ doi: null, oaPdfUrl: null, title: 'T web:azop', type: 'report', firstPage: null, webPdfUrl: 'https://azop.hr/s.pdf', authors: ['Bobba'] })
    expect(seen[1]).not.toHaveProperty('webPdfUrl')
  })

  it('poveznica web pretrage čita se kao u aplikaciji; odluka suda i dalje ne', async () => {
    const seen: unknown[] = []
    const ingest: IngestFn = async (candidate, options) => { seen.push([candidate.webPdfUrl, candidate.title, options.signedLink]); return { ok: false, code: 'incomplete', attempts: [] } }
    const law = { ...cand('web:nn', null), type: 'legal' as const, webPageUrl: 'https://narodne-novine.nn.hr/clanci/sluzbeni/2015_06_66_1259.html' }
    const court = { ...cand('web:sud', null), type: 'legal' as const, webPageUrl: 'https://hudoc.echr.coe.int/eng?i=001-1' }
    await fetchCaseFullText({ candidates: [law, court], ingest })
    expect(seen).toEqual([['https://narodne-novine.nn.hr/clanci/sluzbeni/2015_06_66_1259.html', 'T web:nn', true]])
  })

  it('razlog neuspjeha ide uz izvor (ingest_failed nosi poruku: PDF predug), a benchmark pokusava isti broj DOI-ja kao produkcija', async () => {
    const ingest: IngestFn = async (candidate) => (candidate.doi === '10.1000/a'
      ? { ok: false, code: 'ingest_failed', attempts: [], message: 'PDF ima vise od 300 stranica.' }
      : { ok: false, code: 'robots_disallowed', attempts: [{ via: 'openalex', host: 'ejournal.example', failure: 'robots_disallowed' }] })
    const many = Array.from({ length: 20 }, (_, i) => cand(`doi:10.1000/${i}`, i === 0 ? '10.1000/a' : `10.1000/x${i}`))
    const got = await fetchCaseFullText({ candidates: many, ingest })
    expect(got.report.attempted).toBe(FULLTEXT_MAX_DOIS)
    expect(got.report.failures).toEqual({ ingest_failed: 1, robots_disallowed: FULLTEXT_MAX_DOIS - 1 })
    expect(got.report.sources.find((r) => r.code === 'ingest_failed')).toMatchObject({ id: 'doi:10.1000/0', message: 'PDF ima vise od 300 stranica.' })
    // negativna kontrola: neuspjeh bez poruke nema polje message
    expect(got.report.sources.find((r) => r.code === 'robots_disallowed')).not.toHaveProperty('message')
  })

  it('odlomci ulaze u uputu poglavlja s oznakom punog teksta; bez zapisa (negativna kontrola) ostaje samo sažetak', async () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam na Facebooku' })
    const testCase = { id: 'c', title: 'Populizam na Facebooku', topic: 'Populizam', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId: '' }
    const source = pipelineSourceFromCandidate(cand('doi:10.1000/a', '10.1000/a'))
    const run = async (records: EvidenceSourceRecord[]) => {
      const out = mkdtempSync(path.join(tmpdir(), 'pt-'))
      const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
      mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
      writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), plan())
      const result = await runKatedraPaper(p, testCase, [source], { records, queries: ['populism facebook'] })
      return { result, content: JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', 'poglavlje-01.json'), 'utf8')).messages[0].content as string }
    }
    const withText = await run([{ ...serverRecord('doi:10.1000/a'), passages: serverRecord('doi:10.1000/a').passages.map((x) => ({ ...x, sourceId: 'doi:10.1000/a' })) }])
    expect(withText.content).toContain('(metapodaci provjereni); puni tekst pročitan')
    expect(withText.content).toContain('[I1.1, str. 4]')
    expect(withText.result.evidencePassages).toEqual({ '1. Uvod': 1 })
    const without = await run([])
    expect(without.content).not.toContain('(metapodaci provjereni); puni tekst pročitan')
    expect(without.result.evidencePassages).toEqual({ '1. Uvod': 0 })
  })
})
