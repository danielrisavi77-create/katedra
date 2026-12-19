import { describe, expect, it } from 'vitest'

import { compareManuscripts, paragraphChanges } from './version-diff'
import type { ManuscriptV1, TiptapNode } from './types'

const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const section = (id: string, title: string, order: number, texts: string[]) =>
  ({ id, title, kind: 'chapter' as const, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc', content: texts.map(para) } })
const work = (...sections: ReturnType<typeof section>[]): Pick<ManuscriptV1, 'sections'> => ({ sections })

describe('usporedba odlomaka', () => {
  it('dodano i uklonjeno redom, zajednički odlomci ostaju', () => {
    expect(paragraphChanges(['A', 'B', 'C'], ['A', 'X', 'C', 'D'])).toEqual([{ kind: 'uklonjeno', text: 'B' }, { kind: 'dodano', text: 'X' }, { kind: 'dodano', text: 'D' }])
    expect(paragraphChanges(['A'], ['A'])).toEqual([])
  })
})

describe('usporedba verzija rukopisa', () => {
  it('izmijenjeno, isto, dodano, uklonjeno i preimenovano poglavlje s razlikom riječi', () => {
    const before = work(section('u', 'Uvod', 0, ['Prvi odlomak uvoda.', 'Drugi odlomak.']), section('t', 'Teorija', 1, ['Teorija ostaje.']), section('s', 'Stari dio', 2, ['Ovo ide van.']))
    const after = work(section('u', 'Uvod', 0, ['Prvi odlomak uvoda.', 'Novi drugi odlomak s više riječi.']), section('t', 'Teorijski okvir', 1, ['Teorija ostaje.']), section('n', 'Rasprava', 2, ['Nova rasprava.']))
    const diff = compareManuscripts(before, after)
    expect(diff.sections.map((s) => [s.sectionId, s.status, s.wordDelta])).toEqual([['u', 'izmijenjeno', 4], ['t', 'izmijenjeno', 0], ['n', 'dodano', 2], ['s', 'uklonjeno', -3]])
    expect(diff.sections[0].changes).toEqual([{ kind: 'uklonjeno', text: 'Drugi odlomak.' }, { kind: 'dodano', text: 'Novi drugi odlomak s više riječi.' }])
    expect(diff.sections[1]).toMatchObject({ previousTitle: 'Teorija', changes: [] })
    expect(diff).toMatchObject({ wordDelta: 3, changedSections: 4 })
  })

  it('iste verzije nemaju promjena', () => {
    const same = work(section('u', 'Uvod', 0, ['Tekst.']))
    expect(compareManuscripts(same, same)).toMatchObject({ wordDelta: 0, changedSections: 0 })
  })
})
