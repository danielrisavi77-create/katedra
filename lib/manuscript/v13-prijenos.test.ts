// Prijenos rezultata ranijih poglavlja u kasnije dijelove: doslovno, s mjestom i u svakoj struci.
import { describe, expect, it } from 'vitest'
import { carriedBlock, carriedConflicts, carriedFor, carriedFrom, carriedItems } from './carry-over'
import { plainTextDocument } from './model'
import type { ManuscriptV1 } from './types'

const PRORACUN = `3.1. Tijek proračuna i međurezultati

Uvrštavanjem u izraz (1) dobiva se:

f_r = 1475 / 60 = 24,5833 Hz

Tablica 4. Rezultati proračuna

| Veličina | Iznos, Hz | Razmak, Hz |
|---|---|---|
| Vanjski prsten (BPFO) | 88,13 | 10,21 |
| Unutarnji prsten (BPFI) | 133,12 | 10,21 |

Izvor: autorov izračun

Odabire se zapis od 2 s, s razlučivošću od 0,5 Hz. Prema literaturi je udio kvarova 41 % [3].`

const sekcija = (id: string, title: string, order: number, text = '') => ({ id, title, order, kind: 'chapter', content: plainTextDocument(text) })
const rad = (...sections: ReturnType<typeof sekcija>[]) => ({ sections }) as unknown as Pick<ManuscriptV1, 'sections'>

describe('što poglavlje predaje dalje', () => {
  it('tehnika: tablica, izračun i odluka doslovno, s mjestom; tuđi postotak ne', () => {
    const block = carriedBlock(carriedFrom('3. Razrada', 'razrada', PRORACUN), 5000)
    expect(block).toContain('[3. Razrada, 3.1. Tijek proračuna i međurezultati]')
    expect(block).toContain('f_r = 1475 / 60 = 24,5833 Hz')
    expect(block).toContain('Vanjski prsten (BPFO) | 88,13 | 10,21')
    expect(block).toContain('Odabire se zapis od 2 s, s razlučivošću od 0,5 Hz.')
    expect(block).not.toContain('41 %')
  })
  it('pravo: usvojeni kriterij; empirijski rad: odluka o hipotezi; pregled: nalaz potpoglavlja', () => {
    expect(carriedFrom('2. Razrada', 'razrada', 'Usvaja se kriterij ekonomske ovisnosti kao odlučujući za kvalifikaciju ugovora.')[0]).toMatchObject({ kind: 'odluka' })
    expect(carriedFrom('5. Rezultati', 'rezultati', 'Povezanost je negativna (r = -0,36). Hipoteza H2a time je potvrđena.').map((item) => item.kind)).toEqual(['nalaz', 'odluka'])
    expect(carriedFrom('3. Pregled literature', 'pregled_literature', 'Ljestvice bodove skupljaju različito (4). Praznina ostaje u skrbi izvan bolnica.').some((item) => item.text.startsWith('Praznina'))).toBe(true)
  })
  it('nacrt ovog pisanja ima prednost pred spremljenim, a vlastiti raniji dijelovi poglavlja ulaze', () => {
    const work = rad(sekcija('a', '3. Razrada', 1, 'Odabire se zapis od 9 s.'), sekcija('b', '4. Analiza rezultata', 2), sekcija('c', '5. Zaključak', 3, 'Odabire se 7 s.'))
    const texts = carriedItems(work, 'b', { a: PRORACUN, b: 'Najmanji razmak iznosi 7,04 Hz.' }).map((item) => item.text)
    expect(texts).toContain('Najmanji razmak iznosi 7,04 Hz.')
    expect(texts.some((text) => text.includes('9 s') || text.includes('7 s.'))).toBe(false)
  })
  it('u malom prostoru ostaju tablica i izračun, a teorija ne dobiva brojke', () => {
    const items = carriedFrom('3. Razrada', 'razrada', PRORACUN)
    const small = carriedBlock(items, 240)
    expect(small.length).toBeLessThanOrEqual(240)
    expect(small).toContain('88,13')
    expect(small).not.toContain('Odabire se')
    expect(carriedBlock(items, 0)).toBe('')
    expect(carriedFor('teorija', items).some((item) => item.kind === 'tablica' || item.kind === 'izracun')).toBe(false)
    expect(carriedBlock(items, 5000, 'f_r = 1475 / 60 = 24,5833 Hz')).not.toContain('24,5833')
  })
})

describe('vrijednost drukčija od ranije', () => {
  it('javlja pogrešan prijepis, a prihvaća točan i zaokružen', () => {
    expect(carriedConflicts(PRORACUN, 'Frekvencija vanjskog prstena iznosi 98,13 Hz.')).toMatchObject([{ found: '98,13 Hz', earlier: '88,13 Hz' }])
    expect(carriedConflicts(PRORACUN, 'BPFI = 113 Hz, što je najviša vrijednost.')).toHaveLength(1)
    expect(carriedConflicts(PRORACUN, 'Vanjski prsten ima 88 Hz, a unutarnji prsten 133,1 Hz.')).toEqual([])
  })
  it('ne javlja drugi uvjet, drugu veličinu ni tuđu vrijednost', () => {
    for (const text of ['Uz klizanje od 2 % vanjski prsten ima 86,4 Hz.', 'Razmak vanjskog prstena iznosi 10,21 Hz.', 'Kod drugog ležaja vanjski prsten ima 90,1 Hz [6].', 'Treći višekratnik za vanjski prsten je 264 Hz.']) expect(carriedConflicts(PRORACUN, text)).toEqual([])
  })
})
