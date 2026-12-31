import { it, expect } from 'vitest'
import fixtures from './fixtures/numeric-context.json'
import { numericReasons } from './numeric-context'

it.each(fixtures)('checks the local measurement in $claim against $excerpt', ({claim,excerpt,reasons}) => {
  expect(numericReasons(claim,excerpt)).toEqual(reasons)
})
