// Zajednički ulazi testova kodiranja (samo za testove; nije dio cjevovoda).
import { validateCodebook, type Codebook } from './codebook'

export const SOURCES = new Set(['I1', 'I2'])

export function rawCodebook(): Record<string, unknown> {
  return {
    schema: 'katedra-codebook-v1',
    design: 'D1',
    unitDefinition: 'Odlomak službenog priopćenja stranke.',
    variables: [
      {
        id: 'antielitizam',
        label: 'Antielitizam',
        definition: 'Jedinica suprotstavlja narod korumpiranoj eliti.',
        source: { sourceId: 'I1', page: '543' },
        decisionRules: ['Prisutno kad se elita opisuje kao moralno korumpirana.'],
        example: 'Elita nas je izdala.',
        counterExample: 'Vlada je donijela proračun.',
        level: 'nominal',
        conclusion: true,
        values: [
          { code: 'prisutno', label: 'prisutno' },
          { code: 'odsutno', label: 'odsutno' },
          { code: 'ne_moze_se_odrediti', label: 'ne može se odrediti' },
        ],
      },
      {
        id: 'intenzitet',
        label: 'Intenzitet',
        definition: 'Koliko je izražena populistička retorika.',
        source: { sourceId: 'I2', page: null },
        decisionRules: ['Nizak bez emocionalnih izraza, visok uz poziv na mobilizaciju.'],
        example: 'Ustanimo protiv njih!',
        counterExample: 'Predlažemo izmjenu zakona.',
        level: 'ordinal',
        conclusion: false,
        values: [
          { code: 'nizak', label: 'nizak' },
          { code: 'srednji', label: 'srednji' },
          { code: 'visok', label: 'visok' },
          { code: 'ne_moze_se_odrediti', label: 'ne može se odrediti' },
        ],
      },
    ],
  }
}

export function codebook(): Codebook {
  const result = validateCodebook(rawCodebook(), { knownSourceIds: SOURCES })
  if (result.ok === false) throw new Error(result.problems.join('; '))
  return result.codebook
}

/** Lažni SHA-256 id (64 hex) iz broja, za testove. */
export function hexId(n: number): string {
  return n.toString(16).padStart(64, '0')
}

export const VERSION = 'a'.repeat(64)
