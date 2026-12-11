import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'app/page.jsx'), 'utf8')

it('merges the loop and the how-it-works steps into one section', () => {
  expect(source).not.toContain('Kako radi: 3 koraka')
  expect(source).not.toContain('landing-step-grid')
  expect(source.match(/landing-loop-list/g)).toHaveLength(1)
})

it('describes the real guided onboarding instead of promising a chat step', () => {
  expect(source).toContain('Odgovoriš na nekoliko pitanja o radu')
  expect(source).not.toContain('Odgovori na par pitanja u chatu:')
})
