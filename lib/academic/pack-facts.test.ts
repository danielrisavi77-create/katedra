import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

import { PACK_UNIT_COUNT } from './pack-facts'

it('keeps the landing page faculty count in step with the catalog', () => {
  const pack = JSON.parse(readFileSync(resolve(process.cwd(), 'public/katedra-pack.json'), 'utf8')) as { units: unknown[]; meta: { counts: { units: number } } }
  expect(PACK_UNIT_COUNT).toBe(pack.units.length)
  expect(PACK_UNIT_COUNT).toBe(pack.meta.counts.units)
})
