import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCitationCheckResponse } from '../../manuscript/citation-check'
import { citationCheckParts } from '../../manuscript/citation-chunks'
import { TASK_INPUT_CAP } from '../../server/writing-engine'
import { resolvePaperSpec } from '../../server/writing-engine/paper-spec'
import { createFileProvider, extractRouteConstants, pipelineSourceFromCandidate, routerPick, runKatedraPaper } from './datoteke'

const route = readFileSync(path.join(__dirname, '../../../app/api/chat/route.js'), 'utf8')
const msg = (content: string) => [{ role: 'user' as const, content }]

describe('pružatelj datoteke', () => {
  it('system i granica izlaza dolaze iz app/api/chat/route.js; promijenjen oblik pada glasno', () => {
    const c = extractRouteConstants(route)
    expect(c.maxOutputTokens).toBe(8192)
    expect(c.system).toContain('akademski content/process copilot')
    expect(() => extractRouteConstants('const x = 1')).toThrow(/KATEDRA_SYSTEM_BOUNDARY/)
  })
  it('router: samo Anthropic daje Opus, Haiku i Sonnet kao sudca istog davatelja; s Geminijem sudac je drugog davatelja', () => {
    expect(routerPick('writing', ['anthropic']).model).toBe('claude-opus-5-5')
    expect(routerPick('checks', ['anthropic']).model).toBe('claude-haiku-5-5')
    expect(routerPick('final_review', ['anthropic'])).toMatchObject({ model: 'claude-sonnet-5-5', independence: 'same-provider' })
    expect(routerPick('final_review', ['anthropic', 'google'])).toMatchObject({ provider: 'google', independence: 'cross-provider' })
    expect(() => routerPick('writing', [])).toThrow()
  })
  it('zahtjev se zapisuje jednom (idempotentno), odgovor i usage se čitaju, promijenjen zahtjev odlaže zastarjeli odgovor', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'dat-'))
    const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
    const first = p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') })
    expect(first.status).toBe('ceka')
    const reqPath = path.join(out, 'zahtjevi', 'c', 'plan.json')
    const written = readFileSync(reqPath, 'utf8')
    expect(JSON.parse(written)).toMatchObject({ role: 'writing', model: 'claude-opus-5-5', system: 'S', maxOutputTokens: 100 })
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') }).status).toBe('ceka')
    expect(readFileSync(reqPath, 'utf8')).toBe(written)
    mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), 'odgovor')
    const est = p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') })
    expect(est).toMatchObject({ status: 'odgovor', answer: { text: 'odgovor', usageEstimated: true } })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.usage.json'), JSON.stringify({ inputTokens: 10, outputTokens: 5 }))
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('A') })).toMatchObject({ answer: { usage: { inputTokens: 10, outputTokens: 5 }, usageEstimated: false } })
    // promijenjen prompt (npr. prethodni korak ponovno odgovoren): stari odgovor ne smije proći
    expect(p.call({ caseId: 'c', step: 'plan', role: 'writing', messages: msg('B') }).status).toBe('ceka')
    expect(existsSync(path.join(out, 'odgovori', 'c', 'plan.txt'))).toBe(false)
    expect(existsSync(path.join(out, 'odgovori', 'c', 'plan.txt.zastarjelo'))).toBe(true)
  })
})

describe('izvori u benchmarku idu kroz isti put kao u produkciji', () => {
  it('poglavlje dobiva id, ključ autor-godina, sažetak i porijeklo iz registra, nikad "korisnik provjerio"', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'izv-'))
    const p = createFileProvider({ outDir: out, constants: { system: 'S', maxOutputTokens: 100 } })
    const source = pipelineSourceFromCandidate({
      id: 'doi:10.1057/s41304-017-0141-8', title: 'Social media populism', authors: [{ family: 'Bobba', given: 'Giuliano' }], year: 2019, venue: 'European Political Science',
      type: 'article', doi: '10.1057/s41304-017-0141-8', url: 'https://doi.org/10.1057/s41304-017-0141-8', oaPdfUrl: null, abstract: 'Populism on Facebook pays off.',
      language: 'en', citedBy: 1, provider: ['openalex'], peerReviewed: true, retrievedAt: '',
    })
    expect(source).toMatchObject({ origin: 'registry', verified: true, authors: 'Bobba, Giuliano' })
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })
    const testCase = { id: 'c', title: 'Populizam', topic: 'Populizam', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId: '' }
    expect(runKatedraPaper(p, testCase, spec, [source]).pending).toEqual(['plan'])
    mkdirSync(path.join(out, 'odgovori', 'c'), { recursive: true })
    writeFileSync(path.join(out, 'odgovori', 'c', 'plan.txt'), 'bez plana')
    expect(runKatedraPaper(p, testCase, spec, [source]).pending).toEqual(['poglavlje-01'])
    const content = JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', 'poglavlje-01.json'), 'utf8')).messages[0].content as string
    expect(content).toContain('[I1] Bobba (2019) | Social media populism | European Political Science | članak | doi:10.1057/s41304-017-0141-8 | pronađeno u registru (metapodaci provjereni)')
    expect(content).toContain('sažetak (izvadak): Populism on Facebook pays off.')
    expect(content).not.toContain('korisnik provjerio')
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

  it('poglavlje od 30000 znakova: granica izlaza po opsegu, provjera citata po dijelovima pod granicom ulaza, spojeni nalazi', () => {
    const LONG = longChapter(30_000)
    expect(LONG.length).toBeGreaterThanOrEqual(30_000)
    const PARTS = citationCheckParts(LONG)
    expect(PARTS.length).toBeGreaterThan(1)
    const out = mkdtempSync(path.join(tmpdir(), 'dugo-'))
    const p = createFileProvider({ outDir: out, constants: extractRouteConstants(route) })
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' })
    const testCase = { id: 'c', title: 'Populizam', topic: 'Populizam', researchQuestion: 'Pitanje?', workType: 'z' as const, unitId: '' }
    const answers = path.join(out, 'odgovori', 'c')
    mkdirSync(answers, { recursive: true })
    const request = (name: string) => JSON.parse(readFileSync(path.join(out, 'zahtjevi', 'c', `${name}.json`), 'utf8')) as { maxOutputTokens: number; messages: Array<{ content: string }> }
    let result = runKatedraPaper(p, testCase, spec, [])
    for (let guard = 0; result.status === 'ceka' && guard < 40; guard += 1) {
      for (const name of result.pending) {
        let text = 'Kratko poglavlje bez citata.'
        if (name === 'plan') text = 'bez plana'
        else if (name === 'poglavlje-02') text = LONG
        else if (name.startsWith('provjera-citata-02-d')) {
          const part = PARTS[Number(name.split('-d')[1]) - 1]
          expect(request(name).messages[0].content).toContain(part)
          const quote = part.split(/(?<=\)\.)\s/)[0]
          text = `<!-- CITATI:JSON -->${JSON.stringify({ findings: [{ quote, problem: 'provjeri_stranicu', note: 'Provjeri stranicu.', severity: 'sitno' }] })}<!-- /CITATI:JSON -->`
        } else if (name.startsWith('provjera-citata-')) text = '<!-- CITATI:JSON -->{"findings":[]}<!-- /CITATI:JSON -->'
        writeFileSync(path.join(answers, `${name}.txt`), text)
      }
      result = runKatedraPaper(p, testCase, spec, [])
    }
    expect(result.status).toBe('gotovo')
    // Teorijski okvir (raspon do 5100 riječi) dobiva granicu po opsegu; uvod ostaje na granici rute.
    expect(request('poglavlje-01').maxOutputTokens).toBe(8192)
    expect(request('poglavlje-02').maxOutputTokens).toBe(14_336)
    // Kratko poglavlje: jedan korak pod dosadašnjim imenom; dugo: korak po dijelu, svaki pod granicom ulaza.
    expect(existsSync(path.join(out, 'zahtjevi', 'c', 'provjera-citata-01.json'))).toBe(true)
    expect(existsSync(path.join(out, 'zahtjevi', 'c', 'provjera-citata-02.json'))).toBe(false)
    for (let i = 1; i <= PARTS.length; i += 1) {
      const messages = request(`provjera-citata-02-d${i}`).messages
      expect(messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(TASK_INPUT_CAP)
    }
    const merged = result.citationChecks['Teorijski okvir']
    const parsed = parseCitationCheckResponse(merged, LONG)
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings).toHaveLength(PARTS.length)
    expect(parsed.findings.every((finding) => finding.located)).toBe(true)
    expect(result.manuscript?.sections.find((section) => section.title === 'Teorijski okvir')?.text).toBe(LONG)
  })
})
