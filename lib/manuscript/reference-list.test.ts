// Popis literature rada: samo citirana djela (FPZG). Negativne kontrole: citirani ostaje, necitirani ispada, pravni ključ
// (UEU, 2016: čl. 24) se prepoznaje, citat bez izvora se prijavljuje, numerički stil ne prorjeđuje popis.
import { describe, expect, it } from 'vitest'

import { createManuscript, documentText, plainTextDocument } from './model'
import { describeOnly } from './finding-note'
import { citedReferenceList, manuscriptBodyText, referenceEntryText, referenceNotes, withCitedReferences } from './reference-list'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

const src = (id: string, authors: string, year: string, title: string, extra: Partial<ManuscriptSourceV1> = {}): ManuscriptSourceV1 => ({ id, authors, year, title, verified: true, ...extra })
const SOURCES = [
  src('a', 'Kos-Stanišić, Lidija', '2010', 'Latinska Amerika'),
  src('b', 'Laursen, Finn', '2016', 'Comparative regional integration'),
  src('c', 'Sjursen, Helene', '2013', 'Foreign policy'),
  src('ueu', '', '2016', 'Ugovor o Europskoj uniji (pročišćena verzija)', { type: 'legal', venue: 'Službeni list Europske unije C 202' }),
]
const TEXT = 'Regionalna integracija ima dugu povijest (Kos-Stanišić, 2010). Ugovor to uređuje (UEU, 2016: čl. 24).'

describe('popis literature samo s citiranim izvorima', () => {
  it('propis uveden punim nazivom i kraticom ulazi u popis; samo spomenut ne ulazi', () => {
    const law = src('zid', '', '2015', 'Zakon o izmjenama i dopunama Zakona o izborima zastupnika u Hrvatski sabor', { type: 'legal', venue: 'Narodne novine' })
    const ids = (text: string) => citedReferenceList(`${TEXT} ${text}`, [...SOURCES, law]).entries.map((s) => s.id)
    expect(ids('Glas je uveden Zakonom o izmjenama i dopunama Zakona o izborima zastupnika u Hrvatski sabor (NN [PROVJERI NN BR.]; u nastavku: ZID).')).toContain('zid')
    expect(ids('O Zakonu o izmjenama i dopunama Zakona o izborima zastupnika u Hrvatski sabor raspravljalo se.')).not.toContain('zid')
  })

  it('citirani izvori ostaju, necitirani ispadaju', () => {
    const list = citedReferenceList(TEXT, SOURCES)
    expect(list.entries.map((s) => s.id)).toEqual(['a', 'ueu'])
    expect(list.omitted.map((s) => s.id)).toEqual(['b', 'c'])
    expect(list.missing).toEqual([])
    expect(list.filtered).toBe(true)
  })

  it('pravni ključ (UEU, 2016: čl. 24) veže pravni izvor bez autora', () => {
    expect(citedReferenceList('Vidi (UEU, 2016: čl. 24).', SOURCES).entries.map((s) => s.id)).toEqual(['ueu'])
    expect(citedReferenceList('Vidi (UFEU, 2016: čl. 24).', SOURCES).entries).toEqual([])
  })

  it('narativni citat također računa kao citiran', () => {
    expect(citedReferenceList('Prema Laursen (2016) integracija je složena.', SOURCES).entries.map((s) => s.id)).toEqual(['b'])
  })

  it('citat bez izvora na popisu se prijavljuje', () => {
    const list = citedReferenceList('Tvrdnja (Wessel, 2020) i druga (Kos-Stanišić, 2010).', SOURCES)
    expect(list.missing).toEqual(['(Wessel, 2020)'])
    expect(list.entries.map((s) => s.id)).toEqual(['a'])
  })

  it('numerički citati ne prorjeđuju popis (redoslijed nosi značenje)', () => {
    const list = citedReferenceList('Prvo [1] pa drugo [2].', SOURCES)
    expect(list.filtered).toBe(false)
    expect(list.entries).toHaveLength(SOURCES.length)
    expect(list.omitted).toEqual([])
  })

  it('napomena studentu imenuje izvore izvan popisa i citate bez izvora; bez nalaza je prazna', () => {
    const notes = referenceNotes(citedReferenceList('Tvrdnja (Wessel, 2020) i (Kos-Stanišić, 2010).', SOURCES))
    expect(notes).toHaveLength(2)
    expect(notes[0]).toContain('Laursen 2016')
    expect(notes[0]).toContain('Sjursen 2013')
    expect(notes[0]).toContain('Ostaju u Literaturi projekta')
    expect(notes[1]).toContain('(Wessel, 2020)')
    expect(referenceNotes(citedReferenceList('(Kos-Stanišić, 2010)', [SOURCES[0]]))).toEqual([])
  })

  it('napomene o izvorima opisuju otvoreno mjesto i ne daju nalog studentu', () => {
    const twin = { ...SOURCES[0], id: 'blizanac', title: 'Drugo djelo' }
    const swapped = { ...SOURCES[0], id: 'zamijenjen', authors: 'Lie-qin, Wang', year: '2011' }
    const notes = [
      ...referenceNotes(citedReferenceList('Tvrdnja (Wessel, 2020), (Kos-Stanišić, 2010) i (Lie-qin, 2011).', [...SOURCES, twin, swapped])),
      ...referenceNotes(citedReferenceList('Prvo [1] pa drugo [2].', SOURCES)),
    ]
    for (const part of ['Izvan popisa', '(Wessel, 2020)', 'Drugo djelo', 'Lie-qin', 'brojevima']) expect(notes.some((note) => note.includes(part)), part).toBe(true)
    for (const note of notes) expect(describeOnly(note), note).toBe(note)
  })

  it('jedinica popisa: pravni izvor punim nazivom i glasilom, ostalo autor (godina) naslov', () => {
    expect(referenceEntryText(SOURCES[0])).toBe('Kos-Stanišić, Lidija (2010) Latinska Amerika.')
    expect(referenceEntryText(SOURCES[3])).toContain('Ugovor o Europskoj uniji')
    expect(referenceEntryText(SOURCES[3])).toContain('(2016)')
  })
})

function manuscriptWith(body: string, references: string): ManuscriptV1 {
  const base = createManuscript({ projectId: 'p1', title: 'Rad', workType: 'z' })
  const sections = base.sections.map((section) => {
    if (section.kind === 'references') return { ...section, content: plainTextDocument(references) }
    if (section.kind === 'frontmatter') return { ...section, content: plainTextDocument(body) }
    return section
  })
  return { ...base, sections, sources: SOURCES }
}
const refsOf = (m: ManuscriptV1) => documentText(m.sections.find((s) => s.kind === 'references')?.content)

describe('izvoz: prazna Literatura se puni citiranim izvorima', () => {
  it('puni samo citirane, abecedno; necitirani ne ulaze', () => {
    const text = refsOf(withCitedReferences(manuscriptWith(TEXT, '')))
    expect(text).toContain('Kos-Stanišić')
    expect(text).toContain('Ugovor o Europskoj uniji')
    expect(text).not.toContain('Laursen')
    expect(text).not.toContain('Sjursen')
  })

  it('studentov popis se ne prepisuje', () => {
    const own = 'Moj ručni popis.'
    expect(refsOf(withCitedReferences(manuscriptWith(TEXT, own)))).toBe(own)
  })

  it('tekst bez citata ne stvara prazan popis', () => {
    expect(refsOf(withCitedReferences(manuscriptWith('Tekst bez ijednog citata.', '')))).toBe('')
  })

  it('tijelo rada ne uključuje samu literaturu (popis ne citira sam sebe)', () => {
    expect(manuscriptBodyText(manuscriptWith('Tijelo.', 'Laursen, Finn (2016) Comparative'))).toBe('Tijelo.')
  })
})

describe('abecedni popis literature (test engina 2026-12-20, Lekta reference.alphabetical)', () => {
  const src = (id: string, authors: string, year: string) => ({ id, title: `Naslov ${id}`, authors, year, verified: true }) as never
  const lib = [src('m', 'Matthes, Jörg', '2022'), src('c', 'Čolaković, Dora', '2016'), src('b', 'Biočina, Zdravka', '2024'), src('a', 'Allcott, Hunt', '2020')]
  it('autor-godina: popis ide abecedno po prvom autoru, hrvatskom abecedom (C prije Č prije M)', () => {
    const list = citedReferenceList('Vidi (Matthes, 2022), (Čolaković, 2016), (Biočina, 2024) i (Allcott, 2020).', lib)
    expect(list.entries.map((s) => s.id)).toEqual(['a', 'b', 'c', 'm'])
  })
  it('negativna kontrola: numericko citiranje cuva redoslijed knjiznice', () => {
    const list = citedReferenceList('Prema [1] i [2], te [3] [4].', lib)
    expect(list.entries.map((s) => s.id)).toEqual(['m', 'c', 'b', 'a'])
  })
})

describe('zapis izvora koji treba provjeriti prije izvoza', () => {
  const src = (over: object) => ({ id: 'a', title: 'Mjerenje navika', authors: 'Kos, Iva', year: '2018', type: 'article', venue: 'Izmišljeni časopis', verified: true, ...over }) as never
  const notes = (over: object, text = 'Tvrdnja (Kos, 2018).') => referenceNotes(citedReferenceList(text, [src(over)])).join('\n')
  it('članak bez časopisa i napomena registra vide se u dijalogu izvoza', () => {
    expect(notes({ venue: undefined })).toContain('Zapis bez časopisa ili knjige u kojoj je rad objavljen: Kos 2018 (Mjerenje navika)')
    const doubt = notes({ notes: 'Izvor metapodataka: Hrčak: https://hrcak.srce.hr/1 Registri navode različitu godinu objave (1998. i 2018.): provjeri je na samom članku.' })
    expect(doubt).toContain('Kos 2018: Registri navode različitu godinu objave')
    expect(doubt).not.toContain('Izvor metapodataka')
  })
  it('negativna kontrola: potpun zapis, atribucija bez upozorenja, knjiga i necitirani izvor ne stvaraju napomenu', () => {
    expect(notes({ notes: 'Izvor metapodataka: Hrčak: https://hrcak.srce.hr/1' })).toBe('')
    expect(notes({ type: 'book', venue: undefined })).toBe('')
    expect(notes({ venue: undefined }, 'Tekst bez citata.')).not.toContain('Zapis bez časopisa')
  })
})
