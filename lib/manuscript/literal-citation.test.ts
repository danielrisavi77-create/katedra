// Djelo navedeno u tekstu ne smije nestati iz popisa literature (probni seminarski 2027-01-01).
import { describe, expect, it } from 'vitest'
import { citationUsage } from './citation-check'
import { citedReferenceList } from './reference-list'
import type { ManuscriptSourceV1 } from './types'

const source = (id: string, title: string, authors?: string, year?: string): ManuscriptSourceV1 => ({ id, title, authors, year, type: 'other', retrievedAt: '', origin: 'registry', verified: false })
const list = [
  source('a', 'Otvorena knjižnica', '24Vijesti', '2022'),
  source('b', 'Popis knjižnica', 'Ministarstvo kulture i medija'),
  source('c', 'Zakon o knjižnicama i knjižničnoj (informacijskoj) djelatnosti (pročišćeni tekst)', undefined, '2019'),
  source('d', 'Čitanje u gradu', 'Dom za knjigu', '2021'),
  source('e', 'Navike čitanja', 'Perić Babić, Ana'),
  source('g', 'Plan čitanja', 'Grad Karlovac', '2021'),
  source('h', 'Stranica knjižnice', 'Grad Karlovac'),
  source('f', 'Nespomenuto djelo', 'Marić, Ana', '2020'),
]

describe('doslovno navedena djela', () => {
  it.each([
    ['Broj je porastao (24Vijesti, 2022).', 'a'],
    ['Izvor: izradio autor prema podacima iz djela Dom za knjigu (2021) i Ministarstvo kulture i medija (b.g.).', 'b,d'],
    ['Mreža je obvezna (Zakon o knjižnicama i knjižničnoj (informacijskoj) djelatnosti, 2019).', 'c'],
    ['Mreža je obvezna (Zakon o knjižnicama i knjižničnoj (informacijskoj) djelatnosti, 2019: čl. 5).', 'c'],
    ['Mreža je obvezna (Zakon o knjižnicama i knjižničnoj (informacijskoj) djelatnosti, 2019, čl. 5.).', 'c'],
    ['Izvor: izradio autor prema Grad Karlovac (2021: 5–6; b.g.).', 'g,h'],
    ['Izvor: izradio autor prema Perić Babić (b.g.: 4).', 'e'],
  ])('%s', (text, ids) => {
    const usage = citedReferenceList(text, list, 'fpzg')
    expect(usage.entries.map((entry) => entry.id).sort().join()).toBe(ids)
    expect(usage.missing).toEqual([])
  })

  it('kriva godina i samo ime nisu navod, a već prepoznato djelo ne povlači djelo istog naziva i godine', () => {
    expect(citationUsage('O tome piše 24Vijesti. Godine 2022. broj je rastao (24Vijesti, 2020).', list).cited).toEqual([])
    expect(citationUsage('Mreža raste (24Vijesti, 2022, NN 7/22).', list).cited).toEqual([])
    const twins = [source('x', 'Prvo', 'Marić, Ana', '2020a'), source('y', 'Drugo', 'Marić, Ana', '2020b')]
    expect(citationUsage('Tako je (Marić, 2020a).', twins).cited).toEqual([0])
  })

  it.each([
    ['Izvor: izradio autor prema podacima 24Vijesti (2022b, 2022c).', 'n,o'],
    ['Broj je porastao (24Vijesti, 2022a, 2022c: 4).', 'm,o'],
    ['Broj je porastao, pišu na 24Vijestima (2022b).', 'n'],
    ['Tako je (Marić, 2020a, 2020b: 12).', 'x,y'],
    ['Tako je (Marićević, 2020a, 2020b).', ''],
    ['Tako je (Marić, 2020a: 2020).', 'x'],
  ])('više godina istog autora u jednoj zagradi: %s', (text, ids) => {
    const works = [source('m', 'Prva vijest', '24Vijesti', '2022a'), source('n', 'Druga vijest', '24Vijesti', '2022b'), source('o', 'Treća vijest', '24Vijesti', '2022c'),
      source('x', 'Prvo', 'Marić, Ana', '2020a'), source('y', 'Drugo', 'Marić, Ana', '2020b')]
    expect(citedReferenceList(text, works, 'fpzg').entries.map((entry) => entry.id).sort().join()).toBe(ids)
  })
})
