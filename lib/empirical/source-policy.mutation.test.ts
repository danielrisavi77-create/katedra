// Mutacijski gard nad registrom politika izvora (sigurnost i pravo, WP-A2). Katedra nema konvenciju
// tests/gate-mutations* kao Lekta, pa je gard ovdje: svaka mutacija registra koja bi otvorila zabranjen
// ili neprovjeren izvor mora ili pasti na validateRegister ili biti odbijena u evaluateSourceAccess.
// Bez ovih provjera gard bi mogao tiho propustiti novinski portal s pridržajem rudarenja.
import { describe, expect, it } from 'vitest'

import {
  evaluateSourceAccess,
  SOURCE_DENY_ROWS,
  SOURCE_POLICY_ROWS,
  SOURCE_REGISTER,
  validateRegister,
  type SourcePolicyRow,
  type SourceRegister,
} from './source-policy'

const ON = { KATEDRA_EMPIRICAL_MODULE: 'true' }
const DAY = '2026-12-12'
const evaluate = (url: string, register: SourceRegister = SOURCE_REGISTER, mode: 'api' | 'file_download' | 'html' = 'html') =>
  evaluateSourceAccess(url, { mode, env: ON, asOf: DAY, register })

const NEWS_PORTALS = ['index.hr', 'jutarnji.hr', 'vecernji.hr', '24sata.hr', 'n1info.hr', 'tportal.hr', 'novilist.hr', 'hina.hr', 'dnevnik.hr', 'hrt.hr']
const row = (id: string) => SOURCE_POLICY_ROWS.find((r) => r.id === id)!

describe('novinski portali s pridržajem rudarenja', () => {
  it('svaki portal iz odjeljka 6.3 ima redak zabrane i odbijen je, i s poddomenom, velikim slovima i završnom točkom', () => {
    for (const portal of NEWS_PORTALS) {
      expect(SOURCE_DENY_ROWS.some((d) => d.category === 'tdm_reserved' && d.domains.includes(portal)), portal).toBe(true)
      for (const url of [`https://${portal}/vijesti/1`, `https://www.${portal}/a`, `https://m.${portal}/a`, `https://${portal.toUpperCase()}/a`, `https://${portal}./a`]) {
        expect(evaluate(url), url).toMatchObject({ allowed: false, reason: 'forbidden', denyCategory: 'tdm_reserved' })
      }
    }
  })

  it('Meta i FINA RGFI su izričito zabranjeni', () => {
    expect(evaluate('https://www.facebook.com/x')).toMatchObject({ allowed: false, reason: 'forbidden', denyCategory: 'platform_terms' })
    expect(evaluate('https://www.instagram.com/x')).toMatchObject({ allowed: false, reason: 'forbidden', denyCategory: 'platform_terms' })
    expect(evaluate('https://rgfi.fina.hr/JavnaObjava-web/')).toMatchObject({ allowed: false, reason: 'forbidden', denyCategory: 'terms_forbid_automation' })
  })

  it('granica domene: sličan host nije pogođen zabranom, ali je i dalje odbijen zadanim odbijanjem', () => {
    expect(evaluate('https://notindex.hr/a')).toMatchObject({ allowed: false, reason: 'not_in_policy' })
    expect(evaluate('https://index.hr.example.org/a')).toMatchObject({ allowed: false, reason: 'not_in_policy' })
  })
})

describe('mutacije registra', () => {
  const sabor = row('sabor')

  it('M1: portal dodan u redak dopuštenja je odbijen jer zabrana ima prednost, a validator ga hvata', () => {
    const mutant: SourceRegister = { rows: [{ ...sabor, access: { ...sabor.access, domains: [...sabor.access.domains, 'index.hr'] } }], deny: SOURCE_DENY_ROWS }
    expect(validateRegister(mutant).join('\n')).toMatch(/preklapa se sa zabranom "index"/)
    expect(evaluate('https://index.hr/vijesti/1', mutant)).toMatchObject({ allowed: false, reason: 'forbidden' })
  })

  it('M2: uklonjena zabrana portala i dalje znači odbijanje (zadano odbijanje, portal nije u dopuštenjima)', () => {
    const mutant: SourceRegister = { rows: SOURCE_POLICY_ROWS, deny: SOURCE_DENY_ROWS.filter((d) => d.id !== 'index') }
    expect(evaluate('https://index.hr/vijesti/1', mutant)).toMatchObject({ allowed: false, reason: 'not_in_policy' })
  })

  it('M3: poddomena portala unutar retka dopuštenja je uhvaćena', () => {
    const mutant: SourceRegister = { rows: [{ ...sabor, access: { ...sabor.access, domains: ['m.jutarnji.hr'] } }], deny: SOURCE_DENY_ROWS }
    expect(validateRegister(mutant).join('\n')).toMatch(/preklapa se sa zabranom "jutarnji"/)
    expect(evaluate('https://m.jutarnji.hr/a', mutant).allowed).toBe(false)
  })

  it('M4: redak s pridržajem rudarenja ne može biti redak dopuštenja', () => {
    const reserved = { ...sabor, tdm: { reserved: true, basis: 'x' } } as unknown as SourcePolicyRow
    const mutant: SourceRegister = { rows: [reserved], deny: [] }
    expect(validateRegister(mutant).join('\n')).toMatch(/pridržaj rudarenja|nema provjerene uvjete/)
    expect(evaluate('https://sabor.hr/a', mutant)).toMatchObject({ allowed: false, reason: 'unverified_row' })
  })

  it('M5: studentov izvor prebačen na automatski pristup bez načina i putanje pada na validatoru i ne prolazi', () => {
    const ess = row('ess')
    const mutant: SourceRegister = { rows: [{ ...ess, access: { ...ess.access, automated: true } }], deny: [] }
    expect(validateRegister(mutant).join('\n')).toMatch(/bez putanje|bez načina/)
    expect(evaluate('https://europeansocialsurvey.org/data', mutant, 'file_download').allowed).toBe(false)
  })

  it('M6: redak bez adrese uvjeta ili licence ne vrijedi', () => {
    for (const broken of [{ ...sabor, termsUrl: '' }, { ...sabor, licence: ' ' }, { ...sabor, attribution: '' }, { ...sabor, verifiedAt: '12. 12. 2026.' }]) {
      const mutant: SourceRegister = { rows: [broken], deny: [] }
      expect(validateRegister(mutant).length).toBeGreaterThan(0)
      expect(evaluate('https://sabor.hr/a', mutant)).toMatchObject({ allowed: false, reason: 'unverified_row' })
    }
  })

  it('M7: redak iz budućnosti ne vrijedi prije svog datuma', () => {
    const mutant: SourceRegister = { rows: [{ ...sabor, verifiedAt: '2027-01-01' }], deny: [] }
    expect(evaluate('https://sabor.hr/a', mutant)).toMatchObject({ allowed: false, reason: 'unverified_row' })
  })

  it('M9: novi redak s pridržajem ne vraća izvor na stare, blaže uvjete (zatvoreno pri kvaru)', () => {
    const newer = { ...sabor, verifiedAt: '2026-12-10', tdm: { reserved: true, basis: 'novi pridržaj' } } as unknown as SourcePolicyRow
    const older = { ...sabor, verifiedAt: '2026-12-01' }
    const mutant: SourceRegister = { rows: [older, newer], deny: [] }
    expect(evaluate('https://sabor.hr/a', mutant)).toMatchObject({ allowed: false, reason: 'unverified_row' })
    // Isto za redak bez valjanog datuma uz stari valjani redak.
    const undated: SourceRegister = { rows: [older, { ...sabor, verifiedAt: '' }], deny: [] }
    expect(evaluate('https://sabor.hr/a', undated)).toMatchObject({ allowed: false, reason: 'unverified_row' })
    // Kontrola: samo stari redak vrijedi.
    expect(evaluate('https://sabor.hr/a', { rows: [older], deny: [] }).allowed).toBe(true)
  })

  it('M8: preniska učestalost i nekanonska domena padaju na validatoru', () => {
    expect(validateRegister({ rows: [{ ...sabor, access: { ...sabor.access, minIntervalMs: 0 } }], deny: [] }).join('\n')).toMatch(/ispod 1 s/)
    expect(validateRegister({ rows: [{ ...sabor, access: { ...sabor.access, domains: ['www.sabor.hr'] } }], deny: [] }).join('\n')).toMatch(/kanonskom/)
  })

  it('kontrola: nemutirani registar nema grešaka i dopušta provjeren izvor', () => {
    expect(validateRegister(SOURCE_REGISTER)).toEqual([])
    expect(evaluate('https://sabor.hr/hr/sjednice').allowed).toBe(true)
  })
})
