import { describe, expect, it } from 'vitest'

import { captionedDisplays, displayReferenceNotes, manuscriptDisplays, missingDisplayNotes, missingDisplays, unreferencedDisplays } from './displays'
import type { ManuscriptV1, TiptapNode } from './types'

const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const table = (caption: string): TiptapNode => ({ type: 'dataTable', attrs: { caption, source: 'DZS', rows: [['A', 'B'], ['1', '2']] } })
const chart = (caption: string): TiptapNode => ({ type: 'dataChart', attrs: { caption, source: 'DZS', kind: 'stupci', rows: [['A', 'B'], ['x', '2']] } })
const section = (id: string, order: number, content: TiptapNode[]) => ({ id, title: id, kind: 'chapter' as const, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc', content } })
const work = (...sections: ReturnType<typeof section>[]): Pick<ManuscriptV1, 'sections'> => ({ sections })

describe('prikazi i njihovo spominjanje u tekstu', () => {
  it('numerira tablice i grafikone zasebno, redom sekcija kao izvoz', () => {
    const items = manuscriptDisplays(work(section('b', 1, [table('Druga'), chart('Prvi')]), section('a', 0, [table('Prva')])))
    expect(items.map((item) => [item.kind, item.number, item.caption])).toEqual([['tablica', 1, 'Prva'], ['tablica', 2, 'Druga'], ['grafikon', 1, 'Prvi']])
  })

  it('poziv u bilo kojem padežu i u fusnoti vrijedi; nespomenuti prikaz se javlja', () => {
    const manuscript = work(section('a', 0, [
      para('Kao što pokazuje tablica 1, rast je stalan.'),
      table('Rast'),
      { type: 'paragraph', content: [{ type: 'text', text: 'Pad je vidljiv' }, { type: 'footnote', attrs: { text: 'Vidi grafikon 1.' } }] },
      chart('Pad'),
      table('Bez poziva'),
    ]))
    expect(unreferencedDisplays(manuscript).map((item) => `${item.kind} ${item.number}`)).toEqual(['tablica 2'])
    expect(displayReferenceNotes(manuscript)[0]).toContain('Tablica 2 (Bez poziva)')
  })

  it('negativna kontrola: studentov natpis "Tablica 1." i broj 12 nisu poziv na tablicu 1', () => {
    const manuscript = work(section('a', 0, [para('Tablica 1. Rast'), table('Rast'), para('U tablici 12 su ostali podaci.')]))
    expect(unreferencedDisplays(manuscript)).toHaveLength(1)
    expect(displayReferenceNotes(work(section('a', 0, [para('U tablici 1 je rast.'), table('Rast')])))).toEqual([])
  })
})

describe('prikaz koji tekst najavljuje, a rukopis ga nema', () => {
  it('natpis i rečenica o shemi bez sheme se javljaju', () => {
    const manuscript = work(section('a', 0, [para('Shema 1 prikazuje redoslijed koraka.'), para('Shema 1. Redoslijed koraka'), para('U tablici 1 je rast, a u tablici 2 pad.'), table('Rast')]))
    expect(missingDisplays(manuscript)).toEqual(['Tablica 2', 'Shema 1'])
    expect(missingDisplayNotes(manuscript)[0]).toContain('Tablica 2; Shema 1')
    // Jedini prikaz je grafikon 1, pa shema nema svoj prikaz.
    expect(missingDisplays(work(section('a', 0, [para('Grafikon 1 i shema 1 slijede.'), chart('Pad')])))).toEqual(['Shema 1'])
  })
  it('negativna kontrola: umetnut prikaz, tuđi prikaz u citatu, godina i postotak nisu nedostatak', () => {
    const manuscript = work(section('a', 0, [
      para('Tablica 1 i shema 1 stoje niže (Kos, 2018, tablica 4).'), table('Rast'), chart('Koraci'),
      para('Slika 2018. godine bila je drukčija, a u tablici 12,5 posto nema.'),
      { type: 'paragraph', content: [{ type: 'text', text: 'Pad je velik.' }, { type: 'footnote', attrs: { text: 'Kos, Navike, slika 7.' } }] },
    ]))
    expect(missingDisplayNotes(manuscript)).toEqual([])
  })

  it('popisi, brojevi stranica i raspon od nule nisu najava, a natpis se prepoznaje', () => {
    const list = section('Popis slika', 1, [para('Slika 4. Trg'), para('Slika 5. Most')])
    const manuscript = work(section('a', 0, [para('Popis slika 47'), para('Izrada tablice 21'), para('Brojevi iz tablice 0 do 9 se zbrajaju.'), para('Rezultat je u tablici 2.a za svaku dob.')]), list)
    expect(missingDisplays(manuscript)).toEqual([])
    // Negativna kontrola: ista rečenica s točkom i isti natpis u poglavlju.
    expect(missingDisplays(work(section('a', 0, [para('Podaci su u tablici 21.'), para('Slika 4. Trg')])))).toEqual(['Tablica 21', 'Slika 4'])
    expect(captionedDisplays(work(section('a', 0, [para('Slika 4. Trg'), para('Slika 5 prikazuje most.'), para('Tablica 2: Rast'), para('Slika 6.')])))).toEqual(['Slika 4', 'Tablica 2', 'Slika 6'])
  })
})
