import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  contentTypeAllowed,
  effectivePolicy,
  evaluateSourceAccess,
  SOURCE_POLICY_ROWS,
  SOURCE_REGISTER,
  validateRegister,
  type SourcePolicyRow,
  type SourceRegister,
} from './source-policy'

const ON = { KATEDRA_EMPIRICAL_MODULE: 'true' }
const DAY = '2026-12-12'
const ask = (url: string, mode: 'api' | 'file_download' | 'html' = 'html', extra: { register?: SourceRegister; asOf?: string; env?: Record<string, string | undefined> } = {}) =>
  evaluateSourceAccess(url, { mode, env: ON, asOf: DAY, ...extra })

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}
const fingerprint = (row: SourcePolicyRow) => createHash('sha256').update(canonical(row)).digest('hex').slice(0, 16)

// Promjena uvjeta je novi redak s novim datumom. Postojeći redak se ne prepisuje: njegov otisak je
// zaključan ovdje. Novi redak dodaje novi otisak; izmjena starog retka ruši ovaj test.
const LOCKED: Record<string, string> = {
  'curia@2026-12-12': '7f223b433330302e',
  'dip@2026-12-12': '23e39ffac75f7596',
  'dzs@2026-12-12': '0ad1ed50ff3f985c',
  'ess@2026-12-12': '7d926f24e4abfe8f',
  'eurlex@2026-12-12': '0b90a06e1ea9b85e',
  'eurostat@2026-12-12': 'e57b0815e7d3d115',
  'gesis@2026-12-12': '933c00546b5d3554',
  'hrwac@2026-12-12': 'aad879de65057054',
  'narodne-novine@2026-12-22': '59bdedeb35bb600f',
  'odluke-sudovi@2026-12-22': 'afb3329dd6dcef65',
  'oecd@2026-12-12': 'ea50a8544ca86edd',
  'pubmed@2026-12-12': '02b9f0db19fab6f0',
  'sabor@2026-12-12': '2c9fbc00806a8411',
  'vlada@2026-12-12': 'f629051555d35a8c',
  'who@2026-12-12': 'd5c00b3ece566f56',
  'worldbank@2026-12-12': 'e2e50315ad16a1c5',
}

describe('registar politika izvora', () => {
  it('stvarni registar zadovoljava sve invarijante', () => {
    expect(validateRegister(SOURCE_REGISTER)).toEqual([])
  })

  it('postojeći redci nisu prepisani (otisci zaključani)', () => {
    const actual = Object.fromEntries(SOURCE_POLICY_ROWS.map((row) => [`${row.id}@${row.verifiedAt}`, fingerprint(row)]))
    expect(actual).toEqual(LOCKED)
  })

  it('svaki redak nosi adresu uvjeta, datum provjere, licencu, navod te stanje robots.txt i pridržaja', () => {
    for (const row of SOURCE_POLICY_ROWS) {
      expect(row.termsUrl, row.id).toMatch(/^https:\/\//)
      expect(row.verifiedAt, row.id).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(row.licence.trim(), row.id).not.toBe('')
      expect(row.attribution.trim(), row.id).not.toBe('')
      expect(['allowed', 'not_found', 'unchecked'], row.id).toContain(row.robots.state)
      expect(row.tdm.reserved, row.id).toBe(false)
    }
  })

  it('dopušta samo provjerene izvore, točnom putanjom i načinom', () => {
    const eurostat = ask('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp', 'api')
    expect(eurostat).toMatchObject({ allowed: true, sourcePolicyId: 'eurostat', requiresRobotsCheck: true })
    expect(ask('https://www.sabor.hr/hr/sjednice', 'html')).toMatchObject({ allowed: true, sourcePolicyId: 'sabor' })
    expect(ask('https://vlada.gov.hr/vijesti/1', 'html')).toMatchObject({ allowed: true, sourcePolicyId: 'vlada' })
    // Najdulji prefiks: DIP datoteka na sabor.hr pripada retku DIP-a, s njegovom licencom.
    expect(ask('https://sabor.hr/sites/default/files/uploads/inline-files/DIP_Konacni_rezultati_parl_izbora_29_4_2024.pdf', 'file_download'))
      .toMatchObject({ allowed: true, sourcePolicyId: 'dip' })
  })

  it('odbija URL izvan registra (zadano odbijanje)', () => {
    for (const url of ['https://example.org/data.csv', 'https://hdz.hr/vijesti', 'https://data.gov.hr/ckan/dataset/x']) {
      expect(ask(url)).toMatchObject({ allowed: false, reason: 'not_in_policy' })
    }
  })

  it('odbija putanju i način koje redak ne dopušta', () => {
    expect(ask('https://ec.europa.eu/eurostat/web/main/home', 'api')).toMatchObject({ allowed: false, reason: 'path_not_allowed' })
    expect(ask('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/x', 'html')).toMatchObject({ allowed: false, reason: 'mode_not_allowed' })
    // Prefiks se uspoređuje nakon normalizacije putanje: ".." i "%2e%2e" ne izlaze iz dopuštenog prefiksa.
    expect(ask('https://ec.europa.eu/eurostat/api/dissemination/../../web/x', 'api')).toMatchObject({ allowed: false, reason: 'path_not_allowed' })
    expect(ask('https://ec.europa.eu/eurostat/api/dissemination/%2e%2e/%2e%2e/web/x', 'api')).toMatchObject({ allowed: false, reason: 'path_not_allowed' })
  })

  it('studentove izvore (ESS, GESIS, DZS do potvrde API-ja) Katedra ne dohvaća', () => {
    expect(ask('https://www.europeansocialsurvey.org/data', 'file_download')).toMatchObject({ allowed: false, reason: 'student_only', sourcePolicyId: 'ess' })
    expect(ask('https://www.gesis.org/en/eurobarometer', 'file_download')).toMatchObject({ allowed: false, reason: 'student_only', sourcePolicyId: 'gesis' })
    expect(ask('https://podaci.dzs.hr/hr/podaci', 'file_download')).toMatchObject({ allowed: false, reason: 'student_only', sourcePolicyId: 'dzs' })
  })

  it('odbija oblike URL-a kojima bi se zaobišla domena', () => {
    for (const url of [
      'http://sabor.hr/',
      'https://user:pass@sabor.hr/',
      'https://sabor.hr:8443/',
      'https://sabor.hr.attacker.example/',
      'https://attacker.example/sabor.hr/',
      'https://notsabor.hr/',
      'https://193.198.1.1/',
      'nije url',
    ]) {
      expect(ask(url).allowed, url).toBe(false)
    }
    // Poddomena nije podrazumijevana za redak dopuštenja.
    expect(ask('https://edoc.sabor.hr/x')).toMatchObject({ allowed: false, reason: 'not_in_policy' })
  })

  it('isključena zastavica odbija i inače dopušten izvor', () => {
    const url = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/nama_10_gdp'
    for (const env of [{}, { KATEDRA_EMPIRICAL_MODULE: '1' }, { KATEDRA_EMPIRICAL_MODULE: 'TRUE' }, { KATEDRA_EMPIRICAL_MODULE: '' }]) {
      expect(ask(url, 'api', { env })).toMatchObject({ allowed: false, reason: 'module_disabled' })
    }
    // Negativna kontrola: s uključenom zastavicom isti URL prolazi, pa gornje odbijanje dolazi od zastavice.
    expect(ask(url, 'api').allowed).toBe(true)
  })

  it('redak bez verifiedAt je odbijen', () => {
    const base = SOURCE_POLICY_ROWS.find((row) => row.id === 'eurostat')!
    const register: SourceRegister = { rows: [{ ...base, verifiedAt: '' }], deny: [] }
    const url = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/x'
    expect(ask(url, 'api', { register })).toMatchObject({ allowed: false, reason: 'unverified_row' })
    expect(validateRegister(register).join('\n')).toMatch(/nema provjerene uvjete/)
    // Negativna kontrola: isti redak s datumom prolazi.
    expect(ask(url, 'api', { register: { rows: [base], deny: [] } }).allowed).toBe(true)
  })

  it('promjena uvjeta je novi redak: stari ostaje, važeći je najnoviji do danog dana', () => {
    const old = SOURCE_POLICY_ROWS.find((row) => row.id === 'worldbank')!
    const changed: SourcePolicyRow = { ...old, verifiedAt: '2027-03-01', licence: 'CC BY 4.0 (novi uvjeti)', access: { ...old.access, pathPrefixes: [] , automated: false } }
    const register: SourceRegister = { rows: [old, changed], deny: SOURCE_REGISTER.deny }
    expect(validateRegister(register)).toEqual([])
    expect(effectivePolicy('worldbank', { register, asOf: '2027-02-28' })?.licence).toBe(old.licence)
    expect(effectivePolicy('worldbank', { register, asOf: '2027-03-01' })?.licence).toBe('CC BY 4.0 (novi uvjeti)')
    const url = 'https://api.worldbank.org/v2/country/HR/indicator/NY.GDP.MKTP.CD'
    expect(ask(url, 'api', { register, asOf: '2027-02-28' }).allowed).toBe(true)
    expect(ask(url, 'api', { register, asOf: '2027-03-01' })).toMatchObject({ allowed: false, reason: 'student_only' })
    // Prepisivanje istog dana nije promjena uvjeta nego dvostruki redak.
    expect(validateRegister({ rows: [old, { ...old, licence: 'drukčije' }], deny: [] }).join('\n')).toMatch(/dvostruki redak/)
  })

  it('provjerava vrstu sadržaja odgovora', () => {
    const vlada = SOURCE_POLICY_ROWS.find((row) => row.id === 'vlada')!
    expect(contentTypeAllowed(vlada, 'text/html; charset=utf-8')).toBe(true)
    expect(contentTypeAllowed(vlada, 'image/jpeg')).toBe(false)
  })
})
