import { describe, expect, it } from 'vitest'

import { splitSentences } from './segment'

/**
 * Zamrznuti izlaz `recenice()` iz katedra-pkg katedra-lite/scripts/hr_text.py (f01e234),
 * izveden jednom lokalno nad istim ulazima. Prijenos mora dati iste rečenice.
 */
const PYTHON_PARITY: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "Istraživačko pitanje rada glasi: u kojoj su mjeri i u kojim oblicima (usmjerenost na narod, antielitizam, isključivanje drugih) objave odabranih političkih aktera na društvenim mrežama u službenoj kampanji za parlamentarne izbore 2024. sadržavale populističke elemente te razlikuju li se po tome etablirane stranke i stranke izazivači? Cilj rada je dvojak. Prvo, rad opisuje oblike.",
    [
      "Istraživačko pitanje rada glasi: u kojoj su mjeri i u kojim oblicima (usmjerenost na narod, antielitizam, isključivanje drugih) objave odabranih političkih aktera na društvenim mrežama u službenoj kampanji za parlamentarne izbore 2024. sadržavale populističke elemente te razlikuju li se po tome etablirane stranke i stranke izazivači?",
      "Cilj rada je dvojak.",
      "Prvo, rad opisuje oblike."
    ]
  ],
  [
    "Izbori su održani 2024. Bila je to kampanja bez presedana. Rezultati su objavljeni 17. travnja 2024. godine.",
    [
      "Izbori su održani 2024.",
      "Bila je to kampanja bez presedana.",
      "Rezultati su objavljeni 17. travnja 2024. godine."
    ]
  ],
  [
    "Prema članku 5. Zakona o porezu na dobit obveznik je svaki poduzetnik. Vidi tablicu 3. Rezultati su jasni.",
    [
      "Prema članku 5. Zakona o porezu na dobit obveznik je svaki poduzetnik.",
      "Vidi tablicu 3.",
      "Rezultati su jasni."
    ]
  ],
  [
    "To propisuje čl. 28.a Zakona o radu. Usp. Čavlek (1998: 41) i dr. Marić. Prof. Ivić tvrdi suprotno.",
    [
      "To propisuje čl. 28.a Zakona o radu.",
      "Usp. Čavlek (1998: 41) i dr. Marić.",
      "Prof. Ivić tvrdi suprotno."
    ]
  ],
  [
    "Autor je N. Čavlek. Iznos je 1.234,56 kuna, a razdoblje 2019.–2023. obuhvaća pet godina. Npr. ovo je primjer, tj. ilustracija.",
    [
      "Autor je N. Čavlek.",
      "Iznos je 1.234,56 kuna, a razdoblje 2019.–2023. obuhvaća pet godina.",
      "Npr. ovo je primjer, tj. ilustracija."
    ]
  ],
  [
    "Ona kaže: \"To je važno.\" Sljedeća rečenica počinje ovdje. (Ovo je zagrada.) Kraj!",
    [
      "Ona kaže: \"To je važno.\"",
      "Sljedeća rečenica počinje ovdje.",
      "(Ovo je zagrada.)",
      "Kraj!"
    ]
  ],
  [
    "U točki 4. MRS-a 12 piše drukčije. Stranice str. 627–650 i sl. Novi odlomak.",
    [
      "U točki 4. MRS-a 12 piše drukčije.",
      "Stranice str. 627–650 i sl. Novi odlomak."
    ]
  ],
  [
    "Ur. Marić, prev. Horvat, 2. izd. Zagreb: Školska knjiga. Sljedeće.",
    [
      "Ur. Marić, prev. Horvat, 2. izd. Zagreb: Školska knjiga.",
      "Sljedeće."
    ]
  ],
  [
    "Pitanje glasi? odgovor je malim slovom. Ovo je nova.",
    [
      "Pitanje glasi? odgovor je malim slovom.",
      "Ovo je nova."
    ]
  ]
]

describe('splitSentences (prijenos hr_text.recenice)', () => {
  it.each(PYTHON_PARITY.map(([input, expected], index) => [index, input, expected] as const))('paritet s Pythonom, slučaj %i', (_index, input, expected) => {
    expect(splitSentences(input)).toEqual(expected)
  })

  it('redni broj iza godine ne reže istraživačko pitanje (negativna kontrola: stari regex reže)', () => {
    const text = PYTHON_PARITY[0][0]
    const old = text.split(/(?<=[.!?])\s+/)
    expect(old[0].endsWith('izbore 2024.')).toBe(true)
    const first = splitSentences(text)[0]
    expect(first.endsWith('stranke izazivači?')).toBe(true)
    expect(first).toContain('2024. sadržavale')
  })

  it('godina na kraju rečenice ispred velikog slova ostaje granica', () => {
    expect(splitSentences('Izbori su održani 2024. Bila je to kampanja.')).toEqual(['Izbori su održani 2024.', 'Bila je to kampanja.'])
  })

  it('prazan tekst nema rečenica', () => {
    expect(splitSentences('   ')).toEqual([])
  })
})
