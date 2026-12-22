import JSZip from 'jszip'
import { Packer } from 'docx'
import { describe, expect, it } from 'vitest'

import { resolveDocumentFormat } from '../academic/document-format'
import { runRubric } from '../quality/rubric'
import { lintCroatian } from '../language/croatian'
import { citationKeyFor, citationKeyTag, keyGroups, parenthesizedNumbers, renderCitationKeys } from './citation-keys'
import { scanChapterCitations } from './citation-check'
import { buildManuscriptDocument } from './docx-document'
import { createManuscript, plainTextDocument } from './model'
import { citedReferenceList, referenceNotes, withCitedReferences } from './reference-list'
import { documentText } from './model'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

const izvor = (id: string, authors: string, year: string, title: string): ManuscriptSourceV1 => ({ id, authors, year, title, venue: 'Časopis', type: 'article', verified: true })
const A = izvor('doi:10.1/a', 'Antić, Ana', '2001', 'Prvi naslov')
const B = izvor('doi:10.1/b', 'Babić, Bruno', '2002', 'Drugi naslov')
const C = izvor('doi:10.1/c', 'Cindrić, Cvita', '2003', 'Treći naslov')
const D = izvor('doi:10.1/d', 'Dadić, Dora', '2004', 'Necitirani naslov')
const k = citationKeyTag

function rad(chapters: string[], sources: ManuscriptSourceV1[], style = 'vancouver'): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p', title: 'Rad', workType: 'z' })
  const chapter = base.sections.find((section) => section.kind === 'chapter') ?? base.sections[0]
  const references = base.sections.find((section) => section.kind === 'references') as ManuscriptV1['sections'][number]
  const sections = [...chapters.map((text, index) => ({ ...chapter, id: `c${index}`, title: `Poglavlje ${index + 1}`, kind: 'chapter' as const, order: index, content: plainTextDocument(text) })), { ...references, order: chapters.length }]
  return { ...base, sections, sources, meta: { citationStyle: style } }
}
/** Tekst rada i popis nakon izvoza; svaka tvrdnja "o X" mora voditi na stavku popisa s autorom X. */
function izvezi(manuscript: ManuscriptV1) {
  const out = withCitedReferences(manuscript)
  const list = documentText(out.sections.find((section) => section.kind === 'references')?.content).split(/\n+/).filter(Boolean)
  const body = out.sections.filter((section) => section.kind !== 'references').map((section) => documentText(section.content)).join('\n\n')
  return { list, body }
}
function provjeriVeze(manuscript: ManuscriptV1) {
  const { list, body } = izvezi(manuscript)
  expect(body).not.toContain('[@')
  const claims = [...body.matchAll(/Tvrdnja o (\p{L}+)[^([]*[([](\d+)/gu)]
  expect(claims.length).toBeGreaterThan(0)
  for (const [, name, number] of claims) expect(list[Number(number) - 1]).toContain(name)
  return { list, body }
}

describe('ključ izvora u brojčanom stilu', () => {
  const poglavlja = [`Tvrdnja o Cindrić ${k(C)}. Tvrdnja o Antić ${k(A)}.`, `Tvrdnja o Babić ${k(B)}. Opet tvrdnja o tome [@${citationKeyFor(C)}; @${citationKeyFor(B)}].`]

  it('broj i poredak popisa idu redom prvog pojavljivanja', () => {
    const { list, body } = provjeriVeze(rad(poglavlja, [A, B, C, D]))
    expect(list).toHaveLength(3)
    expect(list[0]).toMatch(/^1\. Cindrić C\./)
    expect(body).toContain('Opet tvrdnja o tome (1, 3).')
  })
  it('nakon premještanja poglavlja, umetanja citata i promjene knjižnice broj i dalje vodi na isti izvor', () => {
    const swapped = rad(poglavlja, [A, B, C, D])
    swapped.sections = swapped.sections.map((section) => (section.id === 'c0' ? { ...section, order: 1 } : section.id === 'c1' ? { ...section, order: 0 } : section))
    expect(provjeriVeze(swapped).list[0]).toContain('Babić')
    expect(provjeriVeze(rad([`Tvrdnja o Antić ${k(A)}.`, ...poglavlja], [A, B, C, D])).list[0]).toContain('Antić')
    // Uklonjen i dodan izvor, obrnut redoslijed knjižnice, ispravljena godina.
    expect(provjeriVeze(rad(poglavlja, [{ ...C, year: '2013' }, B, A])).list[0]).toContain('Cindrić')
  })
  it('IEEE: uglate zagrade u tekstu i popisu; promjena stila u autor-godina daje autora i godinu', () => {
    const { list, body } = provjeriVeze(rad(poglavlja, [A, B, C], 'ieee'))
    expect(list[0]).toMatch(/^\[1\] /)
    expect(body).toContain('[1, 3]')
    const author = izvezi(rad(poglavlja, [A, B, C], 'apa7'))
    expect(author.body).toContain('Tvrdnja o Cindrić (Cindrić, 2003).')
    expect(author.list[0]).toMatch(/^Antić, A\. \(2001\)/)
  })
  it('ključ bez izvora ostaje vidljiv i prijavljen, nikad krivi broj', () => {
    const manuscript = rad([`Tvrdnja o Cindrić ${k(C)}. Tvrdnja ${k(D)}.`], [A, C])
    expect(izvezi(manuscript).body).toContain(k(D))
    expect(citedReferenceList(`x ${k(D)}`, [A, C], 'ieee').missing).toEqual([k(D)])
    expect(scanChapterCitations(`Tvrdnja ${k(D)}.`, [A, C]).findings.map((item) => item.problem)).toEqual(['izvor_nije_na_popisu'])
  })
  it('stari rukopis s golim brojevima ne mijenja tekst: popis redom knjižnice, s brojevima i napomenom', () => {
    const manuscript = rad(['Tvrdnja o Cindrić (3). Tvrdnja o Antić (1).'], [A, B, C])
    const { list, body } = provjeriVeze(manuscript)
    expect(body).toBe('Tvrdnja o Cindrić (3). Tvrdnja o Antić (1).')
    expect(list).toHaveLength(3)
    expect(referenceNotes(citedReferenceList(body, [A, B, C], 'vancouver'))[0]).toContain('nije potvrđeno da svaki broj')
    // Novo poglavlje s ključevima uz staro s brojevima: jedna numeracija za oba.
    provjeriVeze(rad(['Tvrdnja o Cindrić (3).', `Tvrdnja o Babić ${k(B)}.`], [A, B, C]))
  })
  it('provjera citata i linter vide ključ kao citat, ne kao tekst', () => {
    const text = `U istraživanju je bilo 247 sudionika ${k(C)}.`
    const scan = scanChapterCitations(text, [A, C])
    expect(scan.findings).toEqual([])
    expect(scan.uncitedSources).toHaveLength(1)
    expect(lintCroatian(text)).toEqual(lintCroatian('U istraživanju je bilo 247 sudionika [1].'))
  })
  it('ključ u ćeliji tablice, natpisu i fusnoti', () => {
    const table = `Tablica 1. Pregled ${k(A)}\n| Metoda | Nalaz |\n| --- | --- |\n| Prva | porast ${k(B)} |`
    const manuscript = rad([`Tvrdnja o Cindrić ${k(C)}.^[Vidi i ${k(A)}.]\n\n${table}`], [A, B, C])
    const { body, list } = izvezi(manuscript)
    expect(body).not.toContain('[@')
    expect(list).toHaveLength(3)
    expect(body).toContain('porast (3)')
  })
  it('ključ s lokatorom i više ključeva', () => {
    const groups = keyGroups(`a [@${citationKeyFor(A)}, str. 12; @${citationKeyFor(B)}] b`, [A, B])
    expect(groups[0].items.map((item) => [item.index, item.locator])).toEqual([[0, 'str. 12'], [1, '']])
    expect(renderCitationKeys(`a [@${citationKeyFor(A)}, str. 12].`, [A], new Map([[0, 4]]), 'ieee')).toBe('a [4, str. 12].')
    // Doslovni navod bez potvrđene stranice: oznaka unutar zagrade ne smije sakriti ključ.
    expect(renderCitationKeys(`„a“ [@${citationKeyFor(A)}, [PROVJERI STR.]].`, [A], new Map([[0, 4]]), 'vancouver')).toBe('„a“ (4, [PROVJERI STR.]).')
  })
  it('od teksta do Word dokumenta: broj u tekstu i stavka popisa', async () => {
    const manuscript = rad(poglavlja, [A, B, C, D], 'ieee')
    const { document } = buildManuscriptDocument(manuscript, resolveDocumentFormat({ profileFound: false }, manuscript.meta), { title: 'Rad' } as never)
    const xml = await (await JSZip.loadAsync(await Packer.toBuffer(document))).file('word/document.xml')?.async('string') as string
    const text = xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    expect(text).toContain('Tvrdnja o Cindrić [1]. Tvrdnja o Antić [2].')
    expect(text).toMatch(/\[1\] C\. Cindrić/)
    expect(text).toMatch(/\[2\] A\. Antić/)
    expect(text).toMatch(/\[3\] B\. Babić/)
    expect(text).not.toContain('Dadić')
    expect(text).not.toContain('[@')
  })
})

describe('(n) kao citat', () => {
  const gustoca = (text: string) => runRubric({ sections: [{ title: 'Razrada', text }], sources: [A, B, C] }).stats.citations
  it('Vancouver (n) broji se kao citat', () => {
    expect(gustoca('Prva tvrdnja (1). Druga tvrdnja (2, 3). Treća tvrdnja [1].')).toBe(3)
  })
  it('godina, postotak, nabrajanje i oznaka uz riječ nisu citat', () => {
    const text = 'Rast je bio velik (2019). Udio je malen (5 %). Razlozi su: (1) cijena, (2) kvaliteta i (3) navika. Funkcija f(2) pada.'
    expect(parenthesizedNumbers(text)).toEqual([])
    expect(gustoca(text)).toBe(0)
  })
  it('jedna zagrada (Autor, godina) ne gasi brojeve poglavlja', () => {
    expect(citedReferenceList('Tvrdnja (1). Tvrdnja (3). Navod (Antić, 2001).', [A, B, C]).legacyNumbers).toBe(true)
  })
})
