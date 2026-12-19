import { describe, expect, it } from 'vitest'

import { createManuscript } from '../manuscript/model'
import { tableNode } from '../manuscript/tables'
import { chartNode } from '../manuscript/charts'
import type { ManuscriptV1, TiptapNode } from '../manuscript/types'
import { displayNumberMismatches, empiricalNotes, sampleSizeStatus } from './text-numbers'

const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const section = (id: string, title: string, order: number, content: TiptapNode[]) => ({ id, title, kind: 'chapter' as const, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc' as const, content } })
const base = createManuscript({ projectId: 'p', workType: 'd' })
const paper = (sections: ManuscriptV1['sections'], meta: Partial<ManuscriptV1['meta']> = {}): ManuscriptV1 => ({ ...base, meta: { ...base.meta, ...meta }, sections })

const table = tableNode({ caption: 'Odaziv po državama', source: 'Vlastito istraživanje', rows: [['Država', 'Odaziv (%)', 'N'], ['Belgija', '88,4', '120'], ['Hrvatska', '46,9', '292']] })
const chart = chartNode({ caption: 'Povjerenje', source: '', kind: 'stupci', rows: [['Godina', 'Povjerenje'], ['2019', '31'], ['2023', '27']] })

describe('brojke u tekstu naspram prikaza', () => {
  const work = paper([section('r', 'Rezultati', 0, [
    table,
    para('Kao što pokazuje Tablica 1, odaziv u Belgiji iznosi 88 %, a u Hrvatskoj 46,9 %. U tablici 1 Hrvatska ima 300 ispitanika.'),
    chart,
    para('Na grafikonu 1 povjerenje pada s 31 na 25 posto 2023. godine. Prema Grafikonu 2 sve raste. U 3. poglavlju tablica 1 pokazuje 120 ispitanika u Belgiji (Horvat, 2020: 45).'),
  ])])

  it('zaokružena vrijednost prolazi, brojka koje u prikazu nema se javlja, nepostojeći prikaz također', () => {
    expect(displayNumberMismatches(work).map(({ kind, number, missing, exists }) => ({ kind, number, missing, exists }))).toEqual([
      { kind: 'tablica', number: 1, missing: ['300'], exists: true },
      { kind: 'grafikon', number: 1, missing: ['25'], exists: true },
      { kind: 'grafikon', number: 2, missing: [], exists: false },
    ])
  })

  it('napomene za izvoz', () => {
    const notes = empiricalNotes(work)
    expect(notes[0]).toBe('Tablica 1 nema vrijednost 300 iz rečenice „U tablici 1 Hrvatska ima 300 ispitanika.” (Rezultati). Provjeri brojku ili prikaz.')
    expect(notes[2]).toBe('Tekst poziva grafikon 2, a u radu ne postoji (Rezultati).')
  })
})

describe('veličina uzorka', () => {
  it('empirijski rad bez navedenog uzorka dobiva napomenu; teorijski ne', () => {
    const noSample = paper([section('m', 'Metodologija', 0, [para('Podaci su prikupljeni anketom među studentima politologije.')])])
    expect(sampleSizeStatus(noSample)).toMatchObject({ empirical: true, stated: false })
    expect(empiricalNotes(noSample)).toEqual(['Rad je empirijski, a nigdje ne navodi veličinu uzorka (npr. "N = 120" ili "120 ispitanika").'])
    expect(empiricalNotes(paper(noSample.sections, { researchKind: 'teorijski' }))).toEqual([])
    const stated = paper([section('m', 'Metodologija', 0, [para('Anketu je ispunilo 412 ispitanika (N = 412).')])])
    expect(sampleSizeStatus(stated)).toMatchObject({ empirical: true, stated: true })
  })
})
