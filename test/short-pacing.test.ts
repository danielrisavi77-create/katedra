import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { skipStudioHold, STUDIO_HOLD_MS } from './short-pacing'

const elapsed = async (ms: number) => {
  const started = performance.now()
  await new Promise((done) => setTimeout(done, ms))
  return performance.now() - started
}

afterEach(() => vi.restoreAllMocks())

describe('skipStudioHold', () => {
  it('skraćuje istu odgodu koju studio stvarno koristi', () => {
    const studio = readFileSync(resolve(process.cwd(), 'app/pisi/components/live-writing/use-chat-live-writing.ts'), 'utf8')
    expect(studio).toContain(`const HOLD_MS = ${STUDIO_HOLD_MS}\n`)
  })

  it('preskače samo tu odgodu; druge odgode i dalje traju (negativna kontrola)', async () => {
    skipStudioHold()
    expect(await elapsed(STUDIO_HOLD_MS)).toBeLessThan(STUDIO_HOLD_MS - 100)
    expect(await elapsed(120)).toBeGreaterThanOrEqual(100)
  })
})
