import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadDocumentFacts, loadProfileHint, packCaptions, packChapterTitlesUppercase, resetProfileHintCache } from './profile-hint-client'

const pack = {
  profiles: [
    { id: 'fpzg-diplomski', label: 'FPZG, diplomski', status: 'verified', citation: 'fpzg', wordMin: 1, minReferences: 20, sections: ['Uvod'], font: 'x' },
    { id: 'bez-stila', unitId: 'x' },
    { id: 'fpzg-zavrsni', unitId: 'fpzg', label: 'FPZG, završni', status: 'partial', font: 'Times New Roman', size: 12, spacing: 1.5, citation: 'fpzg', sections: ['sadržaj', 'uvod'] },
    { id: 'los-unos', unitId: 'fpzg', font: '', size: 72, spacing: '1,5', margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 30 }, justify: 'da', pageNumbering: 'roman' },
    { id: 'kbf-diplomski', unitId: 'fpzg', status: 'partial', margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 3.5 }, justify: true, pageNumbering: 'od-uvoda' },
    { id: 'pola-margina', unitId: 'fpzg', margins: { top: 2.5, left: 3 } },
    { id: 'scsr', unitId: 'fpzg', footnoteSize: 10, titlePage: { lines: ['Studijski centar socijalnog rada', 7, ''], typography: 'social-work', mentorRequired: true, extra: 'x' } },
    { id: 'trazi-datum', unitId: 'fpzg', writing: { accessDate: true } },
    { id: 'bez-datuma', unitId: 'fpzg', writing: { accessDate: false } },
    { id: 'kriv-datum', unitId: 'fpzg', writing: { accessDate: 'da' } },
    { id: 'losa-naslovnica', unitId: 'fpzg', footnoteSize: 40, titlePage: { mentorRequired: 'da' } },
  ],
  units: [{ id: 'fpzg', name: 'Fakultet političkih znanosti', inst: 'Sveučilište u Zagrebu' }],
}

describe('loadProfileHint', () => {
  beforeEach(() => resetProfileHintCache())
  afterEach(() => vi.unstubAllGlobals())

  it('fetches the pack once, caches it and maps only hint fields', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pack)))
    vi.stubGlobal('fetch', fetchMock)
    const hint = await loadProfileHint('fpzg-diplomski')
    expect(hint).toEqual({ id: 'fpzg-diplomski', label: 'FPZG, diplomski', status: 'verified', citation: 'fpzg', wordMin: 1, minReferences: 20, sections: ['Uvod'] })
    expect(await loadProfileHint('bez-stila')).toEqual({ id: 'bez-stila' })
    expect(await loadProfileHint('nepoznat')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns null without fetching for an empty id', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadProfileHint(null)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns null on failure and retries later', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('x', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(pack)))
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadProfileHint('fpzg-diplomski')).toBeNull()
    expect((await loadProfileHint('fpzg-diplomski'))?.citation).toBe('fpzg')
  })
})

describe('loadDocumentFacts: datum pristupa', () => {
  beforeEach(() => resetProfileHintCache())
  afterEach(() => vi.unstubAllGlobals())

  it('prenosi pravilo profila (true i izričito false), a bez podatka ili s krivim tipom ništa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(pack))))
    expect(await loadDocumentFacts('trazi-datum', null)).toMatchObject({ accessDate: true })
    expect(await loadDocumentFacts('bez-datuma', null)).toMatchObject({ accessDate: false })
    expect(await loadDocumentFacts('fpzg-zavrsni', null)).not.toHaveProperty('accessDate')
    expect(await loadDocumentFacts('kriv-datum', null)).not.toHaveProperty('accessDate')
  })
})

describe('loadDocumentFacts', () => {
  beforeEach(() => resetProfileHintCache())
  afterEach(() => vi.unstubAllGlobals())

  it('maps typography and the unit from the same cached pack, without touching the prompt hint', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pack)))
    vi.stubGlobal('fetch', fetchMock)
    // `hint` i `unitId` služe samo izboru citatnog stila (citation-style), istom kao u uputi piscu.
    expect(await loadDocumentFacts('fpzg-zavrsni', 'fpzg')).toEqual({
      hint: expect.objectContaining({ citation: 'fpzg' }), unitId: 'fpzg', profileFound: true, status: 'partial', profileLabel: 'FPZG, završni', font: 'Times New Roman', size: 12, spacing: 1.5, citation: 'fpzg',
      sections: ['sadržaj', 'uvod'], unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu',
    })
    expect(await loadProfileHint('fpzg-zavrsni')).not.toHaveProperty('font')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('drops out-of-range or malformed values instead of guessing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(pack))))
    const facts = await loadDocumentFacts('los-unos', null)
    expect(facts).toEqual({ hint: expect.any(Object), unitId: 'fpzg', profileFound: true, status: 'partial', unitName: 'Fakultet političkih znanosti', institution: 'Sveučilište u Zagrebu' })
  })

  it('maps structured margins, justify and the page-number scheme when the pack carries them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(pack))))
    expect(await loadDocumentFacts('kbf-diplomski', null)).toMatchObject({
      margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 3.5 }, justify: true, pageNumbering: 'od-uvoda',
    })
    // Djelomične margine nisu margine: bez nagađanja strana koje nedostaju.
    expect(await loadDocumentFacts('pola-margina', null)).not.toHaveProperty('margins')
  })

  it('maps the footnote size and the title page, dropping malformed parts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(pack))))
    expect(await loadDocumentFacts('scsr', null)).toMatchObject({
      footnoteSize: 10, titlePage: { lines: ['Studijski centar socijalnog rada'], typography: 'social-work', mentorRequired: true },
    })
    const bad = await loadDocumentFacts('losa-naslovnica', null)
    expect(bad).not.toHaveProperty('footnoteSize')
    expect(bad).not.toHaveProperty('titlePage')
  })

  it('reports an unavailable pack and an empty selection openly', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 503 })))
    expect(await loadDocumentFacts('fpzg-zavrsni', 'fpzg')).toEqual({ profileFound: false, packUnavailable: true })
    expect(await loadDocumentFacts(null, null)).toEqual({ profileFound: false })
  })
})

describe('oblik naslova i natpisa iz paketa', () => {
  it('prepoznaje samo rečenice koje traže tiskana slova za poglavlja', () => {
    expect(packChapterTitlesUppercase(['Naslove treba numerirati po razinama; naslov 1. razine tiskanim slovima, 2. razine podebljano, 3. razine podebljano i kurzivom.'])).toBe(true)
    expect(packChapterTitlesUppercase(['DR.SC.-08: nazivi poglavlja velikim podebljanim slovima, potpoglavlja malim slovima.'])).toBe(true)
    expect(packChapterTitlesUppercase(['Citiranje je autor-godina (velikim slovima prezime).', 'Naslov 1. razine podebljano.'])).toBe(false)
    expect(packChapterTitlesUppercase(undefined)).toBe(false)
  })

  it('položaj natpisa: samo poznate vrijednosti', () => {
    expect(packCaptions({ captions: { table: 'above', figure: 'below' } })).toEqual({ table: 'above', figure: 'below' })
    expect(packCaptions({ captions: { table: 'lijevo' } })).toBeUndefined()
    expect(packCaptions(undefined)).toBeUndefined()
  })
})
