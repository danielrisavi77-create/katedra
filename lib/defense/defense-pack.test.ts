import { describe, expect, it } from 'vitest'

import { createManuscript } from '../manuscript/model'
import type { ManuscriptV1, TiptapNode } from '../manuscript/types'
import { buildDefensePack, defensePackMarkdown } from './defense-pack'

const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = (text: string): TiptapNode => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] })
const section = (id: string, title: string, order: number, content: TiptapNode[], kind: ManuscriptV1['sections'][number]['kind'] = 'chapter') =>
  ({ id, title, kind, order, status: 'draft' as const, updatedAt: '', content: { type: 'doc' as const, content } })

const base = createManuscript({ projectId: 'p', workType: 'd' })
const paper: ManuscriptV1 = {
  ...base,
  title: 'Obvezno glasanje u Europi',
  meta: { ...base.meta, mentor: 'prof. dr. sc. Ana Horvat' },
  sections: [
    section('u', 'Uvod', 0, [para('Cilj rada je ispitati utječe li obvezno glasanje na odaziv birača. Postavljena je hipoteza H1 da obvezno glasanje povećava odaziv.')], 'frontmatter'),
    section('t', 'Teorijski okvir', 1, [heading('Racionalni izbor'), para('Downs (1957) tvrdi da je glasanje iracionalno. Prema Downs (1957), trošak nadmašuje korist.'), heading('Građanska dužnost')]),
    section('m', 'Metodologija', 2, [para('Korištena je anketa na uzorku od 412 ispitanika u tri države.')]),
    section('r', 'Rezultati', 3, [para('Rezultati pokazuju da je odaziv u Belgiji 88 % (Hooghe, 2019). U našem uzorku 61 % ispitanika glasa redovito.')]),
    section('z', 'Zaključak', 4, [para('Hipoteza H1 je potvrđena jer je odaziv viši u državama s obveznim glasanjem. Ograničenje rada je mali broj država u uzorku.')], 'conclusion'),
    section('l', 'Literatura', 5, [para('Downs, A. (1957). An Economic Theory of Democracy. 88 % ovdje ne smije ući.')], 'references'),
  ],
}

describe('paket za obranu', () => {
  const pack = buildDefensePack(paper)

  it('kostur prezentacije izvlači rečenice iz pravih poglavlja, a literaturu preskače', () => {
    expect(pack.slides.map((slide) => slide.title)).toEqual(['Obvezno glasanje u Europi', 'Problem, cilj i istraživačko pitanje', 'Teorijski okvir', 'Metodologija', 'Glavni rezultati', 'Zaključak i doprinos', 'Ograničenja i daljnja istraživanja'])
    expect(pack.slides[0].points).toEqual([{ text: 'Mentor: prof. dr. sc. Ana Horvat', sectionTitle: 'Podaci o radu' }])
    expect(pack.slides[1].points[0]).toEqual({ text: 'Cilj rada je ispitati utječe li obvezno glasanje na odaziv birača.', sectionTitle: 'Uvod' })
    expect(pack.slides[2].points.map((point) => point.text)).toEqual(['Racionalni izbor', 'Građanska dužnost'])
    expect(pack.slides[3].points[0].sectionTitle).toBe('Metodologija')
    expect(pack.slides[4].points[0].text).toContain('Rezultati pokazuju')
    expect(pack.slides[5].points[0].text).toContain('Hipoteza H1 je potvrđena')
    expect(pack.slides[6].points[0].text).toContain('Ograničenje rada')
    expect(pack.slides.every((slide) => !slide.missing)).toBe(true)
  })

  it('ključne brojke s oznakom izvora; brojke iz literature ne ulaze', () => {
    expect(pack.numbers).toEqual([
      { sentence: 'Korištena je anketa na uzorku od 412 ispitanika u tri države.', sectionTitle: 'Metodologija', cited: false },
      { sentence: 'Rezultati pokazuju da je odaziv u Belgiji 88 % (Hooghe, 2019).', sectionTitle: 'Rezultati', cited: true },
      { sentence: 'U našem uzorku 61 % ispitanika glasa redovito.', sectionTitle: 'Rezultati', cited: false },
    ])
  })

  it('pitanja povjerenstva s mjestom odgovora u radu', () => {
    const byQuestion = Object.fromEntries(pack.questions.map((q) => [q.question, q.answerIn ?? null]))
    expect(byQuestion['Je li hipoteza H1 potvrđena i na temelju kojih podataka?']).toBe('Zaključak')
    expect(byQuestion['Koliko je uzorak reprezentativan i smijete li rezultate poopćiti?']).toBe('Metodologija')
    expect(byQuestion['Najčešće se oslanjate na autora Downs. Zašto baš na njega i postoje li drugačija stajališta?']).toBe('Teorijski okvir')
    expect(byQuestion['Koja su ograničenja vašeg rada?']).toBe('Zaključak')
    expect(byQuestion['Što biste istražili dalje ili napravili drugačije?']).toBeNull()
  })

  it('prazan rad: slajdovi javljaju što treba dopisati, pitanja nemaju odgovor u radu', () => {
    const empty = buildDefensePack({ ...base, title: 'Prazno' })
    expect(empty.slides.slice(1).every((slide) => slide.points.length === 0 && slide.missing)).toBe(true)
    expect(empty.numbers).toEqual([])
    expect(empty.questions.every((q) => q.answerIn === undefined)).toBe(true)
  })

  it('Markdown sadrži slajdove, brojke s oznakom izvora i pitanja', () => {
    const md = defensePackMarkdown(pack)
    expect(md).toContain('### 2. Problem, cilj i istraživačko pitanje\n- Cilj rada je ispitati utječe li obvezno glasanje na odaziv birača. (Uvod)')
    expect(md).toContain('(Rezultati; s izvorom)')
    expect(md).toContain('Što biste istražili dalje ili napravili drugačije? Rad nema izravan odgovor; pripremi ga.')
  })
})
