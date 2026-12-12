// Mutacijski gard nad registrom politika izvora (sigurnost i pravo, WP-A2). Katedra nema konvenciju
// tests/gate-mutations* kao Lekta, pa je gard ovdje: svaka mutacija registra koja bi otvorila zabranjen
// ili neprovjeren izvor mora ili pasti na validateRegister ili biti odbijena u evaluateSourceAccess.
// Bez ovih provjera gard bi mogao tiho propustiti novinski portal s pridržajem rudarenja.
import { describe, expect, it } from 'vitest'

import { createHttpClient, createThrottleState } from '../server/sources/http'
import {
  evaluateSourceAccess,
  SourceAccessRefusedError,
  sourceAccessGuard,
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
    for (const domain of ['Sabor.HR', 'sabor.hr.', 'sabor.hr/x', 'sabor.hr:443', '*.sabor.hr']) {
      expect(validateRegister({ rows: [{ ...sabor, access: { ...sabor.access, domains: [domain] } }], deny: [] }).join('\n'), domain).toMatch(/kanonskom/)
    }
  })

  it('kontrola: nemutirani registar nema grešaka i dopušta provjeren izvor', () => {
    expect(validateRegister(SOURCE_REGISTER)).toEqual([])
    expect(evaluate('https://sabor.hr/hr/sjednice').allowed).toBe(true)
  })
})

describe('zaobilaženje prefiksa putanje (nalaz pregleda PR-a 126)', () => {
  const prefix = 'https://ec.europa.eu/eurostat/api/dissemination/'

  it('kodirani izlaz iz prefiksa je odbijen: dvostruko kodiranje, kodirana kosa i obrnuta kosa crta, NUL, segment s parametrom', () => {
    for (const url of [
      `${prefix}%252e%252e/%252e%252e/web/x`,
      `${prefix}..%2f..%2f..%2fweb/x`,
      `${prefix}..%2F..%2Fweb/x`,
      `${prefix}..%5c..%5cweb`,
      `${prefix}x%00/`,
      `${prefix}..;/..;/web/x`,
      `${prefix}..%3b/web/x`,
      'https://curia.europa.eu/juris/..;/admin',
      'https://sabor.hr/sites/default/files/uploads/inline-files/DIP_x%2f..%2f..%2fuser',
    ]) {
      const mode = url.includes('curia') ? 'html' : url.includes('sabor') ? 'file_download' : 'api'
      expect(evaluate(url, SOURCE_REGISTER, mode), url).toMatchObject({ allowed: false, reason: 'path_not_allowed' })
    }
    // Negativna kontrola: ista putanja bez kodiranih segmenata prolazi.
    expect(evaluate(`${prefix}statistics/1.0/data/nama_10_gdp`, SOURCE_REGISTER, 'api').allowed).toBe(true)
    expect(evaluate('https://curia.europa.eu/juris/liste.jsf', SOURCE_REGISTER, 'html').allowed).toBe(true)
  })
})

describe('izbor izvora prije provjere uvjeta (nalaz pregleda PR-a 126)', () => {
  const dip = row('dip')
  const sabor = row('sabor')
  const dipUrl = 'https://sabor.hr/sites/default/files/uploads/inline-files/DIP_Konacni_rezultati_parl_izbora_29_4_2024.pdf'

  it('postroženi DIP (novi redak samo za studenta) ne pada natrag na Saborov "/" s tuđom licencom', () => {
    const tightened: SourcePolicyRow = { ...dip, verifiedAt: '2026-12-13', access: { ...dip.access, automated: false } }
    const register: SourceRegister = { rows: [...SOURCE_POLICY_ROWS, tightened], deny: SOURCE_DENY_ROWS }
    expect(validateRegister(register)).toEqual([])
    expect(evaluateSourceAccess(dipUrl, { mode: 'file_download', env: ON, asOf: '2026-12-13', register })).toMatchObject({ allowed: false, reason: 'student_only', sourcePolicyId: 'dip' })
    // I bez putanje u novom retku: stariji redak DIP-a i dalje određuje komu putanja pripada.
    const noPath: SourcePolicyRow = { ...tightened, access: { ...tightened.access, pathPrefixes: [] } }
    expect(evaluateSourceAccess(dipUrl, { mode: 'file_download', env: ON, asOf: '2026-12-13', register: { rows: [...SOURCE_POLICY_ROWS, noPath], deny: [] } }))
      .toMatchObject({ allowed: false, reason: 'student_only', sourcePolicyId: 'dip' })
  })

  it('nepotpun novi redak DIP-a ruši DIP, ne propušta ga pod Saborom', () => {
    const broken = { ...dip, verifiedAt: '2026-12-13', licence: '' }
    const register: SourceRegister = { rows: [...SOURCE_POLICY_ROWS, broken], deny: [] }
    expect(evaluateSourceAccess(dipUrl, { mode: 'file_download', env: ON, asOf: '2026-12-13', register })).toMatchObject({ allowed: false, reason: 'unverified_row', sourcePolicyId: 'dip' })
    // Kontrola: ostale Saborove stranice i dalje prolaze pod Saborom, a izvorni DIP pod DIP-om.
    expect(evaluateSourceAccess('https://sabor.hr/hr/sjednice', { mode: 'html', env: ON, asOf: '2026-12-13', register })).toMatchObject({ allowed: true, sourcePolicyId: 'sabor' })
    expect(evaluate(dipUrl, SOURCE_REGISTER, 'file_download')).toMatchObject({ allowed: true, sourcePolicyId: 'dip' })
  })

  it('dva izvora s istim prefiksom na istom hostu: izbor nije jednoznačan, odbijeno', () => {
    const twin: SourcePolicyRow = { ...sabor, id: 'vlada' }
    expect(evaluate('https://sabor.hr/hr/sjednice', { rows: [sabor, twin], deny: [] })).toMatchObject({ allowed: false, reason: 'path_not_allowed' })
    expect(evaluate('https://sabor.hr/hr/sjednice', { rows: [sabor], deny: [] }).allowed).toBe(true)
  })
})

describe('hostovi: "www." i poddomene se ne podrazumijevaju', () => {
  it('www. ispred API hosta nije dopušten; izričito navedeni www hostovi jesu', () => {
    for (const url of ['https://www.api.worldbank.org/v2/country/HR', 'https://www.ec.europa.eu/eurostat/api/dissemination/x', 'https://www.data.who.int/x', 'https://www.sdmx.oecd.org/public/rest/x', 'https://www.eutils.ncbi.nlm.nih.gov/entrez/eutils/x']) {
      expect(evaluate(url, SOURCE_REGISTER, 'api'), url).toMatchObject({ allowed: false, reason: 'not_in_policy' })
    }
    expect(evaluate('https://www.sabor.hr/hr/sjednice').allowed).toBe(true)
    // clarin.si preusmjerava na www.clarin.si, gdje su datoteke hrWaC-a.
    expect(evaluate('https://www.clarin.si/repository/xmlui/bitstream/handle/11356/1064/hrWaC2.1.01.xml.gz?sequence=3&isAllowed=y', SOURCE_REGISTER, 'file_download'))
      .toMatchObject({ allowed: true, sourcePolicyId: 'hrwac' })
  })
})

describe('preusmjeravanja: registar na svakom skoku (ugovor za WP-C1 i WP-C2)', () => {
  const start = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp'
  const client = (location: string) => {
    const seen: string[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input)
      seen.push(url)
      if (url === start) return new Response(null, { status: 302, headers: { location } })
      return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    return { seen, http: createHttpClient({ fetchImpl, env: {}, throttleState: createThrottleState(), sleep: async () => undefined }) }
  }
  const guard = sourceAccessGuard({ mode: 'api', env: ON, asOf: DAY })

  it('preusmjeravanje na http, drugi host, portal ili kodiranu putanju ruši dohvat prije zahtjeva', async () => {
    for (const location of [
      'http://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp',
      'https://attacker.example/x',
      'https://index.hr/vijesti/1',
      '/eurostat/web/main/home',
      '/eurostat/api/dissemination/..%2f..%2fweb/x',
    ]) {
      const { seen, http } = client(location)
      await expect(http.getJson(start, { guard }), location).rejects.toBeInstanceOf(SourceAccessRefusedError)
      expect(seen, location).toEqual([start])
    }
  })

  it('kontrola: preusmjeravanje unutar dopuštenog prefiksa prolazi', async () => {
    const { seen, http } = client('/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp?format=JSON')
    await expect(http.getJson(start, { guard })).resolves.toEqual({ ok: true })
    expect(seen).toHaveLength(2)
  })
})
