import { describe, expect, it } from 'vitest'
import { WEB_SEARCH_MAX_USES } from '../../server/sources/web-search'
import { parseWebSearchFile, webAnswerFromFile, buildWebSearchFilePrompt, WEB_FILE_INSTRUCTIONS } from './websearch'

const cand = (url: string, extra: Record<string, unknown> = {}) => ({ url, naslov: 'Intergovernmentalizam i ZVSP', autori: ['Novak, Ivo'], godina: 2019, izvor: 'Politička misao', doi: null, jezik: 'hr', vrsta: 'clanak', zasto: 'teorijski okvir', ...extra })
const file = (blocks: string[], candidates: unknown[]) => [...blocks, 'KANDIDATI:', JSON.stringify({ kandidati: candidates })].join('\n')
const block = (url: string, title = 'Intergovernmentalizam i ZVSP') => `REZULTAT: ${url}\nNASLOV: ${title}\nISJECAK: tekst`

describe('web pretraga u datoteke-nacinu', () => {
  it('uputa trazi stvarni WebSearch, najvise 5 pretraga i tocan prepis poveznice; produkcijska uputa slijedi', () => {
    const p = buildWebSearchFilePrompt({ topic: 'Tema', researchQuestion: 'Pitanje?', concepts: ['intergovernmentalizam'], discipline: 'drustvene', language: 'hr' })
    expect(p.system.startsWith(WEB_FILE_INSTRUCTIONS)).toBe(true)
    expect(p.system).toContain(`najviše ${WEB_SEARCH_MAX_USES} pretraga`)
    expect(p.system).toContain('TOČNO kako ju je vratila pretraga')
    expect(p.system).toContain('Zadatak: alatom web_search pronađi')
    expect(p.messages[0].content).toContain('intergovernmentalizam')
  })

  it('parsira upite, rezultate (kljuc poveznice) i JSON kandidata', () => {
    const parsed = parseWebSearchFile(['UPIT: a b', 'UPIT: c d', block('https://hrcak.srce.hr/1/'), block('not a url'), 'KANDIDATI:', '{"kandidati":[]}'].join('\n'))
    expect(parsed.queries).toEqual(['a b', 'c d'])
    expect([...parsed.results.keys()]).toEqual(['hrcak.srce.hr/1'])
    expect(parsed.malformed).toBe(1)
    expect(parsed.candidatesText).toBe('{"kandidati":[]}')
  })

  it('kandidat prolazi samo uz poveznicu iz upisanih rezultata (http/https i zavrsna kosa crta su ista poveznica); izmisljena se odbacuje', () => {
    const ans = webAnswerFromFile(file([block('https://hrcak.srce.hr/123')], [cand('http://hrcak.srce.hr/123/'), cand('https://hrcak.srce.hr/999'), cand('https://hrcak.srce.hr/123/clanak')]))
    expect(ans.hits.map((h) => h.url)).toEqual(['https://hrcak.srce.hr/123']) // poveznica je iz rezultata, ne modelova
    expect(ans.rejected).toBe(2)
    expect(ans.resultCount).toBe(1)
  })

  it('negativna kontrola: bez ijednog REZULTAT bloka nema pogodaka; blokirana domena se odbacuje i uz rezultat', () => {
    expect(webAnswerFromFile(file([], [cand('https://hrcak.srce.hr/123')])).hits).toEqual([])
    const blocked = webAnswerFromFile(file([block('https://www.studocu.com/x')], [cand('https://www.studocu.com/x')]))
    expect(blocked.hits).toEqual([])
    expect(blocked.rejected).toBe(1)
  })

  it('pretrage preko granice max_uses su oznacene, ne tiho prihvacene', () => {
    const queries = Array.from({ length: 7 }, (_, i) => `UPIT: q${i}`)
    const ans = webAnswerFromFile([...queries, 'KANDIDATI:', '{"kandidati":[]}'].join('\n'))
    expect(ans.searches).toBe(WEB_SEARCH_MAX_USES)
    expect(ans.overLimit).toBe(2)
  })

  it('datoteka bez retka KANDIDATI ili s ogradom ``` ne ruši: kandidata nema, rezultati se broje', () => {
    const noCandidates = webAnswerFromFile(['UPIT: x', block('https://hrcak.srce.hr/5')].join('\n'))
    expect(noCandidates).toMatchObject({ hits: [], resultCount: 1 })
    const fenced = webAnswerFromFile([block('https://hrcak.srce.hr/5'), 'KANDIDATI:', '```json', JSON.stringify({ kandidati: [cand('https://hrcak.srce.hr/5')] }), '```'].join('\n'))
    expect(fenced.hits).toHaveLength(1)
  })
})
