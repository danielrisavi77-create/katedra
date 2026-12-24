import { describe, expect, it } from 'vitest'

import type { EvidenceSourceRecord } from '../../evidence/types'
import { createManuscript } from '../../manuscript/model'
import type { ManuscriptV1, TiptapNode } from '../../manuscript/types'
import { findSourceOverlap, overlapSources, type OverlapSource } from './overlap'

const SOURCE = 'Povjerenje građana u lokalne institucije opada kada se odluke donose bez javne rasprave i bez jasnog obrazloženja. Općine s redovitim savjetovanjima bilježe veću izlaznost na lokalnim izborima.'
const sources: OverlapSource[] = [{ sourceId: 's1', label: 'Horvat, 2020', passages: [{ where: 'str. 12', text: SOURCE }] }]
const p = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const paper = (...content: TiptapNode[]): ManuscriptV1 => ({
  ...createManuscript({ projectId: 'p', workType: 'd' }),
  sections: [{ id: 'r', title: 'Analiza', kind: 'chapter', order: 0, status: 'draft', updatedAt: '', content: { type: 'doc', content } }],
})

describe('findSourceOverlap', () => {
  it('nalazi doslovno preuzet niz s mjestom u radu i u izvoru, i kad stoji uputnica na izvor', () => {
    const { findings } = findSourceOverlap(paper(p('Uvodna rečenica.'), p('Smatramo da povjerenje građana u lokalne institucije opada kada se odluke donose bez javne rasprave (Horvat, 2020, str. 12).')), sources)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ kind: 'doslovno', paragraph: 2, sectionId: 'r', sourceId: 's1', where: 'str. 12' })
    expect(findings[0].text).toBe('povjerenje građana u lokalne institucije opada kada se odluke donose bez javne rasprave')
    expect(findings[0].sourceText).toContain('lokalne institucije opada')
  })

  it('negativna kontrola: navodnici, blok citat, vlastiti tekst i kratko poklapanje ne daju nalaz', () => {
    const quoted = findSourceOverlap(paper(
      p('Horvat piše: „Povjerenje građana u lokalne institucije opada kada se odluke donose bez javne rasprave i bez jasnog obrazloženja.” (Horvat, 2020, str. 12).'),
      { type: 'blockquote', content: [p(SOURCE)] },
      p('Naše ankete mjere koliko mještani vjeruju svojem poglavarstvu nakon uvođenja digitalnih obrazaca za prijave.'),
      p('Na lokalnim izborima sudjeluje sve manje mladih birača iz manjih sredina.'),
    ), sources)
    expect(quoted.findings).toEqual([])
  })

  it('označen pojam pod navodnicima ne skriva prepisivanje oko njega', () => {
    const { findings } = findSourceOverlap(paper(p('Povjerenje građana u „lokalne” institucije opada kada se odluke donose bez javne rasprave.')), sources)
    expect(findings).toHaveLength(1)
  })

  it('rečenicu s izmijenjenim oblicima i pokojom riječi javlja kao sličnu, ne kao doslovnu', () => {
    const { findings } = findSourceOverlap(paper(p('Povjerenje mještana u lokalne institucije opada kada se odluke donosi bez javne rasprave i bez jasnog obrazloženja.')), sources)
    expect(findings.map((finding) => finding.kind)).toEqual(['slicno'])
    expect(JSON.stringify(findings)).not.toContain('%')
  })

  it('niz preko granice dvaju odlomaka izvora se ne gubi', () => {
    const split: OverlapSource[] = [{ sourceId: 's1', label: 'x', passages: [{ where: 'str. 1', text: 'Povjerenje građana u lokalne institucije opada' }, { where: 'str. 2', text: 'kada se odluke donose bez javne rasprave.' }] }]
    expect(findSourceOverlap(paper(p('Povjerenje građana u lokalne institucije opada kada se odluke donose.')), split).findings[0]).toMatchObject({ kind: 'doslovno', words: 10, where: 'str. 1' })
  })

  it('izvore slaže iz dohvaćenog teksta i sažetaka', () => {
    const record = { sourceId: 's1', fileName: 'a.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 1, ingestedAt: '', passages: [{ id: 'x', sourceId: 's1', pageLabel: '5', pageKind: 'printed', passage: 1, text: 'abc', charStart: 0, charEnd: 3 }] } as EvidenceSourceRecord
    const list = overlapSources([record], [{ id: 's1', title: 'Naslov', authors: 'Horvat, Ana', year: '2020', abstract: 'sažeto', verified: true }, { id: 's2', title: 'Bez teksta', verified: true }])
    expect(list).toHaveLength(1)
    expect(list[0].label).toBe('Horvat, 2020, Naslov')
    expect(list[0].passages.map((passage) => passage.where)).toEqual(['str. 5', 'sažetak'])
  })
})
