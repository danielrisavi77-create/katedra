import { describe, expect, it } from 'vitest'

import { isApparatusTitle, normalizeSectionTitle, sectionRole } from './section-roles'

describe('sectionRole', () => {
  it.each([
    ['Uvod', 'uvod'],
    ['1. Uvod', 'uvod'],
    ['Introduction', 'uvod'],
    ['Cilj rada', 'cilj'],
    ['Ciljevi i hipoteze', 'cilj'],
    ['2.1. Teorijski okvir', 'teorija'],
    ['Teorijski okvir i pregled literature', 'pregled_literature'],
    ['Pregled literature', 'pregled_literature'],
    ['Pregled', 'pregled_literature'],
    ['Metodologija', 'metodologija'],
    ['Ispitanici i metode', 'metodologija'],
    ['Materijali i metode', 'metodologija'],
    ['III. Metode istraživanja', 'metodologija'],
    ['Rezultati', 'rezultati'],
    ['Rezultati istraživanja', 'rezultati'],
    ['Results', 'rezultati'],
    ['Analiza i rasprava', 'analiza'],
    ['Evaluacija', 'analiza'],
    ['Rasprava', 'rasprava'],
    ['Diskusija', 'rasprava'],
    ['Discussion', 'rasprava'],
    ['Zaključak', 'zakljucak'],
    ['5. Zaključna razmatranja', 'zakljucak'],
    ['Conclusions', 'zakljucak'],
    ['Sažetak', 'sazetak'],
    ['Summary', 'summary'],
    ['Abstract', 'summary'],
    ['Sažetak na engleskom jeziku', 'summary'],
    ['Literatura', 'literatura'],
    ['Popis literature', 'literatura'],
    ['Izvori', 'literatura'],
    ['Izvori i metode', 'metodologija'],
    ['Prilozi', 'prilozi'],
    ['Dodatak A', 'prilozi'],
    ['Razrada', 'razrada'],
    ['Nešto sasvim treće', 'razrada'],
  ])('%s -> %s', (title, role) => {
    expect(sectionRole(title)).toBe(role)
  })

  it('falls back to the section kind for unknown titles', () => {
    expect(sectionRole('Završna riječ', 'conclusion')).toBe('zakljucak')
    expect(sectionRole('Bibliografski dodatak?', 'references')).toBe('literatura')
    expect(sectionRole('Naslovnica', 'frontmatter')).toBe('uvod')
    expect(sectionRole('Nepoznato', 'chapter')).toBe('razrada')
  })

  it('treats Kontekst as theory in art and design only', () => {
    expect(sectionRole('Kontekst', 'chapter', 'umjetnost')).toBe('teorija')
    expect(sectionRole('Kontekst', 'chapter', 'drustvene')).toBe('razrada')
  })

  it('normalizes diacritics and numbering', () => {
    expect(normalizeSectionTitle('  2.1.  Žđ Šuma ')).toBe('zd suma')
    expect(normalizeSectionTitle('IV) Uvod')).toBe('uvod')
  })
})

describe('isApparatusTitle', () => {
  it.each(['Početak dokumenta', 'ZAHVALA', 'Sadržaj', 'Izjava o samostalnoj izradi rada', 'Životopis autora', 'Popis tablica i slika', 'POPIS OZNAKA', 'Kratice', 'Neobjavljeni izvori'])('"%s" nije tekst rada', (title) => expect(isApparatusTitle(title)).toBe(true))
  it.each(['Uvod', 'Popis stanovništva 1991.', 'Izjave svjedoka', 'Životopis bana', 'Sadržaj pojma kulture', 'Izvori prava', 'Oznake identiteta u gradu', 'Zahvalnost u filozofiji'])('"%s" jest poglavlje', (title) => expect(isApparatusTitle(title)).toBe(false))
})
