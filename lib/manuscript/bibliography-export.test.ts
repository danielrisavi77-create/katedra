import { describe, expect, it } from 'vitest'

import { toBibtex, toRis } from './bibliography-export'
import type { ManuscriptSourceV1 } from './types'

const article: ManuscriptSourceV1 = {
  id: 'a', title: 'Povjerenje & izlaznost: 50% više', authors: 'Horvat, Ana; Državni zavod za statistiku', year: '2020', type: 'article', venue: 'Politička misao',
  volume: '57', issue: '2', pages: '171–191', urlOrDoi: '10.1234/abc_1', verified: true,
}

describe('izvoz izvora', () => {
  it('BibTeX i RIS nose ista polja zapisa, s ustanovom kao jednim autorom i DOI-jem', () => {
    const bib = toBibtex([article])
    expect(bib).toMatch(/^@article\{horvat2020-\w{5},/)
    expect(bib).toContain('author = {Horvat, Ana and {Državni zavod za statistiku}}')
    expect(bib).toContain('title = {{Povjerenje \\& izlaznost: 50\\% više}}')
    expect(bib).toContain('pages = {171--191}')
    expect(bib).toContain('doi = {10.1234/abc_1}')
    expect(bib).not.toContain('url =')
    const ris = toRis([article])
    for (const line of ['TY  - JOUR', 'AU  - Horvat, Ana', 'AU  - Državni zavod za statistiku', 'JO  - Politička misao', 'SP  - 171', 'EP  - 191', 'DO  - 10.1234/abc_1', 'ER  - ']) expect(ris).toContain(line)
  })

  it('negativna kontrola: nepoznato ostaje izostavljeno, ništa se ne izmišlja', () => {
    const bare: ManuscriptSourceV1 = { id: 'b', title: 'Bilješke', year: 'b.g.', verified: false, notes: 'moja privatna bilješka', retrievedAt: '2026-12-01T10:00:00Z' }
    expect(toBibtex([bare]).replace(/\{[^,]+,/, '{K,')).toBe('@misc{K,\n  title = {{Bilješke}}\n}\n')
    expect(toRis([bare])).toBe('TY  - GEN\r\nTI  - Bilješke\r\nER  - \r\n')
  })

  it('poglavlje nosi urednike, nakladnika i mjesto knjige, a knjiga nakladnika samo jednom', () => {
    const chapter: ManuscriptSourceV1 = { id: 'c', title: 'Otoci', type: 'chapter', venue: 'Gradovi', bookEditors: 'Perić, Iva; Lang, Otto', publisher: 'Izmišljena naklada', place: 'Split', verified: false }
    const bib = toBibtex([chapter])
    for (const line of ['booktitle = {Gradovi}', 'editor = {Perić, Iva and Lang, Otto}', 'publisher = {Izmišljena naklada}', 'address = {Split}']) expect(bib).toContain(line)
    const ris = toRis([chapter])
    for (const line of ['A2  - Perić, Iva', 'A2  - Lang, Otto', 'PB  - Izmišljena naklada', 'CY  - Split']) expect(ris).toContain(line)
    const book = toRis([{ ...chapter, type: 'book', venue: 'Izmišljena naklada', bookEditors: undefined }])
    expect(book.match(/PB {2}-/g)).toHaveLength(1)
  })

  it('mrežni izvor dobiva adresu i datum pristupa, a ključevi se ne ponavljaju', () => {
    const web: ManuscriptSourceV1 = { id: 'w', title: 'Stranica', urlOrDoi: 'https://example.hr/a', retrievedAt: '2026-12-01T10:00:00Z', firstPage: '7', verified: true }
    expect(toBibtex([web])).toContain('urldate = {2026-12-01}')
    expect(toBibtex([web])).not.toContain('pages')
    expect(toRis([web])).toContain('Y2  - 2026/12/01')
    const keys = [...toBibtex([web, web]).matchAll(/^@misc\{([^,]+),/gm)].map((match) => match[1])
    expect(new Set(keys).size).toBe(2)
  })
})
