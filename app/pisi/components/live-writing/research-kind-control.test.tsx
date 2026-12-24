// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { ManuscriptV1 } from '../../../../lib/manuscript/types'
import { ResearchKindControl } from './research-kind-control'

afterEach(cleanup)
const show = (kind: 'empirijski' | 'teorijski', sources: Array<{ type: string }>) => render(<ResearchKindControl research={{ kind, basis: 'tema' }} sources={sources as unknown as ManuscriptV1['sources']} canChange onChange={() => true} />)

describe('upozorenje o podacima prije odobrenja plana', () => {
  it('empirijski rad bez podataka: što će student dobiti i koji izbor ima', () => {
    show('empirijski', [{ type: 'article' }])
    expect(screen.getByTestId('nedostaju-podaci').textContent).toMatch(/nacrt istraživanja.*pregledni rad.*mentorom/)
  })
  it('uz skup podataka ili za teorijski rad upozorenja nema', () => {
    show('empirijski', [{ type: 'dataset' }])
    expect(screen.queryByTestId('nedostaju-podaci')).toBeNull()
    cleanup()
    show('teorijski', [])
    expect(screen.queryByTestId('nedostaju-podaci')).toBeNull()
  })
})
