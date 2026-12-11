import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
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
