import { describe, expect, it } from 'vitest'

import { DEFAULT_LEVEL } from '../agents/doctrine'
import { LEVEL_FOR_WORK_TYPE, LEVEL_REGISTRY, levelGuidance, levelPromptLines, theoryShare } from './level-registry'

describe('registar razine (razina.json)', () => {
  it('omjeri, doprinos i minimalna kvaliteta izvora kao u paketu', () => {
    expect(Object.keys(LEVEL_REGISTRY.razine)).toEqual(['preddiplomski-1-2', 'preddiplomski-3', 'diplomski', 'poslijediplomski'])
    expect(Object.values(LEVEL_REGISTRY.razine).map((entry) => entry.omjer_teorija_analiza)).toEqual([[0.65, 0.35], [0.5, 0.5], [0.35, 0.65], [0.3, 0.7]])
    expect(Object.values(LEVEL_REGISTRY.razine).map((entry) => entry.izvori.minimalna_kvaliteta)).toEqual(['C', 'C', 'B', 'A'])
    expect(LEVEL_REGISTRY.razine['preddiplomski-1-2'].doprinos).toContain('vlastiti izračun nije očekivan')
    expect(Object.keys(LEVEL_REGISTRY.citatelji)).toEqual(['nositelj', 'mentor', 'komisija', 'sira-publika'])
    expect(theoryShare('diplomski')).toBe(0.35)
  })

  it('prijedlog razine po vrsti rada odgovara zadanoj razini doktrine', () => {
    expect(LEVEL_FOR_WORK_TYPE).toEqual(DEFAULT_LEVEL)
  })

  it('niže razine traže primjer samo za nejasan pojam, ne uz svaku definiciju', () => {
    const text = JSON.stringify(LEVEL_REGISTRY)
    expect(text).not.toContain('jedan konkretan primjer')
    expect(text).toContain('najviše dva u potpoglavlju')
    // Definicija svakog pojma davala je i 27 oznaka [TREBA IZVOR] u jednom seminarskom.
    expect(text).not.toContain('svaki stručni pojam pri prvom pojavljivanju')
    expect(text).toContain('pojam koji analiza ne koristi ne uvodi')
  })

  it('upute (razina.py) nose čitatelja samo kad je zadan', () => {
    expect(levelGuidance('diplomski').citatelj).toBeNull()
    expect(levelGuidance('diplomski', 'komisija')).toMatchObject({ citatelj_naziv: 'Povjerenstvo za obranu', izvori_minimalna_kvaliteta: 'B' })
  })
})

describe('levelPromptLines: obveza podataka samo uz priložene podatke', () => {
  it('bez podataka plan traži metodologiju i plan analize, ne rezultate', () => {
    const text = levelPromptLines('preddiplomski-3', { hasData: false }).join('\n')
    expect(text).toContain('student nije priložio skup podataka')
    expect(text).toContain('ne rezultate ni brojke')
    expect(text).not.toContain('student je priložio podatke')
  })

  it('negativna kontrola: s podacima se traži vlastiti prikaz ili izračun', () => {
    const text = levelPromptLines('preddiplomski-3', { hasData: true }).join('\n')
    expect(text).toContain('student je priložio podatke')
    expect(text).not.toContain('nije priložio')
  })

  it('1. do 2. godina ne traži vlastiti izračun ni s podacima ni bez njih', () => {
    for (const hasData of [true, false]) expect(levelPromptLines('preddiplomski-1-2', { hasData }).join('\n')).not.toContain('PODACI:')
    expect(levelPromptLines('preddiplomski-1-2', { hasData: false }).join('\n')).toContain('65:35')
  })
})
