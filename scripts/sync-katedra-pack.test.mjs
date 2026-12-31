import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { PACK_PROFILE_COUNT, PACK_REVISION, PACK_SHA256, PACK_UNIT_COUNT } from '../lib/academic/pack-facts'
import { validatePack, changes } from './sync-katedra-pack.mjs'

const source = readFileSync('public/katedra-pack.json')
const fixture = () => ({
  meta:{ schemaVersion:1, counts:{ units:1, profiles:1 } },
  units:[{ id:'u', name:'U', profiles:['p'] }],
  profiles:[{ id:'p', label:'P', unitId:'u', status:'partial', wordMin:100, wordMax:200 }],
})
describe('projekcija Lekte', () => {
  it('provjerava sve veze i otisak izdanja', () => {
    const pack = JSON.parse(source)
    expect(validatePack(pack).size).toBe(PACK_PROFILE_COUNT)
    expect(pack.units.length).toBe(PACK_UNIT_COUNT)
    expect(PACK_REVISION).toMatch(/^[a-f0-9]{40}$/)
    expect(createHash('sha256').update(source).digest('hex')).toBe(PACK_SHA256)
  })
  it.each([
    p => { p.meta.schemaVersion++ },
    p => { p.meta.counts.units++ },
    p => { p.profiles.push(p.profiles[0]); p.meta.counts.profiles++ },
    p => { p.units[0].profiles = [] },
    p => { p.profiles[0].unitId = 'x' },
    p => { p.profiles[0].wordMax = 50 },
  ])('odbija neispravan paket %#', mutate => {
    const pack = fixture()
    mutate(pack)
    expect(() => validatePack(pack)).toThrow()
  })
  it('prikazuje izmjene i uklanjanja prije pisanja', () => {
    const next = fixture()
    next.profiles[0].wordMax++
    const base = validatePack(fixture())
    expect(changes(base,validatePack(next)).changed).toEqual([{id:'p',fields:['wordMax']}])
    expect(changes(base,new Map()).removed).toEqual(['p'])
  })
})
