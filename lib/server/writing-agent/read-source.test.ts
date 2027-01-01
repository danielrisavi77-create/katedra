import { describe, expect, it } from 'vitest'
import { buildPdf } from '../../evidence/test-pdf'
import { testClient, type FakeRoute } from '../sources/testing'
import { countWholePages, createSourceReader, edgeOffset, parsePages, printedLabels, READ_MAX_CHARS, renderSource, WHOLE_PAGE_READS, type ReadSource } from './read-source'

const HOST = 'casopis.example.org'
const robots: FakeRoute = { match: `${HOST}/robots.txt`, status: 404, body: '' }
const line = (n: number) => `Izmisljena recenica broj ${'abcdefgh'[n]} o vodovodu i gradskim cestama u malom mjestu.`
/** Deset listova: zaglavlje s tiskanim brojem od 101, na petom listu riječ koje drugdje nema. */
const article = buildPdf(Array.from({ length: 10 }, (_, i) => ({ paragraphs: [[`Casopis za ceste ${101 + i}`], [line(i % 8), line((i + 1) % 8)], [i === 4 ? 'Mostarina je ukinuta u cijelom okrugu.' : 'Ostali podaci su opceniti.']] })))
const read = (routes: FakeRoute[], log?: Parameters<typeof testClient>[2]) => createSourceReader({ http: testClient([robots, ...routes], {}, log), env: {} })

describe('procitaj_izvor', () => {
  it('PDF: tiskane stranice iz zaglavlja, čitanje po stranicama i po pojmu', async () => {
    const open = read([{ match: `${HOST}/clanak.pdf`, body: article }])
    const url = `https://${HOST}/clanak.pdf`
    expect(await open({ url })).toContain('tiskane stranice 101–110')
    const page = await open({ url, stranice: '105' })
    expect(page).toContain('[str. 105]')
    expect(page).toContain('Mostarina')
    expect(page).not.toContain('[str. 104]')
    const found = await open({ url, trazi: 'ukinuta mostarina' })
    expect(found).toMatch(/\[str\. 105\][\s\S]*Mostarina/)
    expect(await open({ url, stranice: '5' })).toContain('Tih stranica nema')
  })

  it('isti izvor dohvaća jednom', async () => {
    const log: NonNullable<Parameters<typeof testClient>[2]> = []
    const open = read([{ match: `${HOST}/clanak.pdf`, body: article }], log)
    await Promise.all([open({ url: `https://${HOST}/clanak.pdf` }), open({ url: `http://${HOST}/clanak.pdf#page=3`, stranice: '102' })])
    expect(log.filter((entry) => JSON.stringify(entry).includes('clanak.pdf'))).toHaveLength(1)
  })

  it('web stranica: odjeljci bez broja stranice', async () => {
    const body = `<html><head><title>Vijesti</title></head><body><article><h1>Vijesti</h1><h2>Ceste</h2>${['dvanaest cesta', 'jedan most', 'dva trga', 'novu knjižnicu', 'staru tržnicu'].map((what) => `<p>Grad je prošle godine obnovio ${what} u starom dijelu naselja, a radove je platio iz vlastitog proračuna.</p>`).join('')}</article></body></html>`
    const text = await read([{ match: `${HOST}/vijest`, body, headers: { 'content-type': 'text/html' } }])({ url: `https://${HOST}/vijest` })
    expect(text).toContain('bez brojeva stranica')
    expect(text).toContain('dvanaest cesta')
    expect(text).not.toContain('[str.')
  })

  it('web stranica: potpis i datum iz njezinih podataka stoje uz tekst', async () => {
    const body = (head: string) => `<html><head><title>Vijest</title>${head}</head><body><article>${['cesta', 'most', 'trg', 'park'].map((what) => `<p>Grad je prošle godine obnovio ${what} i o tome izvijestio sve stanovnike okolnih mjesta.</p>`).join('')}</article></body></html>`
    const open = (head: string) => read([{ match: `${HOST}/vijest`, body: body(head), headers: { 'content-type': 'text/html' } }])({ url: `https://${HOST}/vijest` })
    expect(await open('<script type="application/ld+json">{"@graph":[{"@type":"WebSite","name":"Portal"},{"@type":"NewsArticle","datePublished":"2024-02-29T10:00:00Z","author":[{"name":"Ana Anić"}]}]}</script>')).toContain('Podaci stranice: autor: Ana Anić, objavljeno: 2024-02-29')
    expect(await open('<meta name="author" content="admin"><meta property="article:published_time" content="2023-05-01">')).toContain('Podaci stranice: objavljeno: 2023-05-01')
    expect(await open('<meta property="article:author" content="https://primjer.hr/ana">')).not.toContain('Podaci stranice')
  })

  it('odbijeno ostaje odbijeno: robots.txt, sudska odluka, neispravna adresa', async () => {
    const closed = createSourceReader({ http: testClient([{ match: `${HOST}/robots.txt`, body: 'User-agent: *\nDisallow: /' }, { match: `${HOST}/clanak.pdf`, body: article }], {}), env: {} })
    expect(await closed({ url: `https://${HOST}/clanak.pdf` })).toContain('ne dopušta automatsko čitanje')
    expect(await read([])({ url: 'https://hudoc.echr.coe.int/eng?i=001-1' })).toContain('Ovu adresu Katedra ne otvara')
    expect(await read([])({ url: 'https://127.0.0.1/a.pdf' })).toContain('ne otvara')
    expect(await read([])({ url: 'nije adresa' })).toContain('nije ispravna')
  })
})

describe('tiskane oznake', () => {
  const plain = Array.from({ length: 8 }, () => ['Tekst bez broja.', 'Jos teksta.'])
  it('redni brojevi u oznakama PDF-a ne vrijede kao tiskani', () => {
    expect(printedLabels(plain, plain.map((_, i) => String(i + 1)))).toEqual(plain.map(() => null))
    expect(printedLabels(plain, plain.map((_, i) => String(i + 186)))[0]).toBe('186')
  })
  it('broj prilijepljen uz rečenicu ispod razlomljenog zaglavlja', () => {
    const pages = plain.map((_, i) => ['ana', 'anic', ': o cestama', `${21 + i} Prva recenica stranice ide dalje kroz tekst.`, 'Kraj.'])
    expect(printedLabels(pages, null)[2]).toBe('23')
  })
  it('naslovnica i sadržaj ispred prve stranice ostaju bez broja', () => {
    const pages = [['Naslovnica'], ['Sadrzaj'], ...plain.map((_, i) => ['Izvjestaj', `${i + 1}`, 'Tekst.'])]
    expect(edgeOffset(pages)).toBe(-2)
    expect(printedLabels(pages, null).slice(0, 4)).toEqual([null, null, '1', '2'])
  })
  it('brojevi bez niza ne daju pomak', () => {
    expect(edgeOffset(plain.map((_, i) => [`${(i * 37) % 11} podatak`, 'Tekst.']))).toBeNull()
  })
})

describe('renderSource', () => {
  const long: ReadSource = { url: 'https://a.example', kind: 'pdf', title: null, pages: Array.from({ length: 9 }, (_, i) => ({ list: i + 1, label: null, section: null, paragraphs: ['x'.repeat(4000)] })) }
  it('ne prelazi granicu i kaže odakle nastaviti; nepoznat broj nije stranica za citat', () => {
    const text = renderSource(long, { stranice: '1-9' })
    expect(text.length).toBeLessThan(READ_MAX_CHARS + 800)
    expect(text).toContain('nastavi od stranice 2')
    expect(text).toContain('broj lista NIJE broj stranice')
    expect(text).toContain('[list 1, tiskani broj nepoznat]')
  })
  it('rasponi stranica', () => {
    expect(parsePages('str. 45–48, 52')).toEqual([[45, 48], [52, 52]])
    expect(parsePages('prva')).toBeNull()
  })
})

describe('mjera čitanja cijelih stranica', () => {
  it('nakon četvrtog otvaranja istog dokumenta upućuje na pitanja, a pitanja i drugi dokumenti ostaju slobodni', () => {
    const url = 'https://primjer.hr/rad.pdf'
    let reads: Record<string, number> = {}
    for (let n = 0; n < WHOLE_PAGE_READS; n++) {
      const counted = countWholePages(reads, { url: n % 2 ? url : 'http://www.primjer.hr/rad.pdf#page=3', stranice: `${n + 1}` })
      expect(counted.answer).toBeNull()
      reads = counted.reads
    }
    expect(countWholePages(reads, { url, stranice: '9' }).answer).toContain('trazi')
    expect(countWholePages(reads, { url, stranice: '9', trazi: 'Koliki je odaziv?' }).answer).toBeNull()
    expect(countWholePages(reads, { url }).answer).toBeNull()
    expect(countWholePages(reads, { url: 'https://primjer.hr/drugi.pdf', stranice: '9' }).answer).toBeNull()
  })
})
