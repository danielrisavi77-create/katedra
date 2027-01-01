import { describe, expect, it, vi } from 'vitest'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import type { SourceCandidate } from '../sources/types'
import { buildDossier, type DossierInput } from './dossier'
import type { ReadSource, SourceReader } from './read-source'

const source = (id: string, authors: string, urlOrDoi?: string): ManuscriptSourceV1 => ({ id, title: `Djelo ${id}`, authors, year: '2020', urlOrDoi, type: 'article', retrievedAt: '2026-01-01', origin: 'registry', verified: false }) as ManuscriptSourceV1
const document = (url: string): ReadSource => ({ url, kind: 'pdf', title: null, pages: [{ list: 1, label: '7', section: null, paragraphs: ['Časopis o mostovima, sv. 3.', 'The toll was abolished in 1990.'] }] })

function input(over: Partial<DossierInput> = {}): DossierInput {
  const open = vi.fn(async (url: string) => (url.includes('nema') ? null : document(url)))
  const records = vi.fn(async () => [{ doi: '10.1000/most', title: 'Točan naslov', authors: [{ family: 'Anić', given: 'Ana' }], year: 2019, venue: 'Mostovi', volume: '3' } as unknown as SourceCandidate])
  const read = Object.assign(async () => '', { open, records }) as SourceReader
  return {
    text: 'Mostarina je ukinuta 1990. (Anić, 2020). Rijeka je široka (Babić, 2020). Ovo je uvod.',
    sources: [source('a', 'Anić, Ana', '10.1000/most'), null, source('b', 'Babić, Bruno', 'https://nema.example/b')],
    copies: { a: 'https://kopija.example/a.pdf' },
    citation: { key: 'apa7' } as DossierInput['citation'],
    read, pick: async (questions) => questions.map(() => [1]), ...over,
  }
}

describe('građa za provjeru', () => {
  it('uz tvrdnju stavlja doslovno mjesto iz pročitane kopije i zapis iz registra', async () => {
    const data = input()
    const text = await buildDossier(data)
    expect(data.read.open).toHaveBeenCalledWith('https://kopija.example/a.pdf')
    expect(text).toContain('REGISTAR: Anić, Ana | Točan naslov | 2019 | Mostovi | sv. 3')
    expect(text).toMatch(/- Mostarina je ukinuta[^]*> \[?str\. 7\]?[^]*The toll was abolished in 1990\./)
    expect(text).not.toContain('Ovo je uvod')
  })

  it('djelo koje se ne otvara ostaje neprovjereno, pod svojim brojem', async () => {
    const text = await buildDossier(input())
    expect(text).toMatch(/### 3\. Babić[^]*DOKUMENT SE NIJE OTVORIO[^]*Rijeka je široka/)
  })

  it('spor izvor ne zaustavlja provjeru', async () => {
    const read = Object.assign(async () => '', { open: () => new Promise<null>(() => {}) }) as SourceReader
    expect(await buildDossier(input({ read, budgetMs: 20 }))).toContain('NIJE PROVJERENO. Otvori ga sam.')
  })

  it('nakon prekida ne pretražuje dalje dokument', async () => {
    const stop = new AbortController()
    const pick = vi.fn(async () => { stop.abort(); return null })
    const text = Array.from({ length: 30 }, (_, n) => `Most ${n} je srušen (Anić, 2020).`).join(' ')
    expect(await buildDossier(input({ text, pick, signal: stop.signal }))).not.toContain('The toll')
    expect(pick).toHaveBeenCalledTimes(1)
  })

  it('bez čitača koji otvara dokumente nema građe', async () => {
    expect(await buildDossier(input({ read: async () => '' }))).toBe('')
  })
})
