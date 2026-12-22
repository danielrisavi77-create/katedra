import { describe, expect, it } from 'vitest'

import { createTabLock } from './tab-lock'
import { fakeLocks } from '../../test/fake-locks'

describe('jedna kartica po radu', () => {
  it('druga kartica ne dobiva bravu dok je prva drži, a dobiva je kad se prva zatvori', async () => {
    const locks = fakeLocks()
    const [a, b] = [createTabLock('p:', locks), createTabLock('p:', locks)]
    expect(await a.acquire('rad')).toBe(true)
    expect(await b.acquire('rad')).toBe(false)
    expect(await b.acquire('drugi-rad')).toBe(true)
    const waiting = b.acquire('rad', 1000)
    a.release()
    expect(await waiting).toBe(true)
    expect(a.holds('rad')).toBe(false)
  })

  it('odustajanje dok se čeka ne ostavlja bravu zaključanu', async () => {
    const locks = fakeLocks()
    const [a, b, c] = [createTabLock('p:', locks), createTabLock('p:', locks), createTabLock('p:', locks)]
    await a.acquire('rad')
    const waiting = b.acquire('rad', 1000)
    b.release()
    a.release()
    expect(await waiting).toBe(false)
    expect(await c.acquire('rad', 200)).toBe(true)
  })

  it('bez Web Locks radi kao prije', async () => {
    const [a, b] = [createTabLock('p:', null), createTabLock('p:', null)]
    expect(await a.acquire('rad')).toBe(true)
    expect(await b.acquire('rad')).toBe(true)
  })
})
