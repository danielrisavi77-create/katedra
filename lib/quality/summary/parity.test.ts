// Paritetni test RP6 (sazetak): `checkSummary` i `checkEnglish` moraju dati isto kao izvorni `provjeri_sazetak.py` i
// `provjeri_engleski.py` na fiksnim tekstovima. Ocekivani JSON zamrznut je `fixtures/gen-expected.py`.
// Pozitivan primjer: sazetak tvrdi "sest poglavlja", a rad ima osam naslova prve razine. Negativan: uredan sazetak.

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkEnglish } from './english'
import { checkSummary } from './summary'

const DIR = path.join(__dirname, 'fixtures')
const NAMES = ['sazetak-sest-naspram-osam', 'sazetak-uredan', 'sazetak-strukturiran', 'bez-sazetka', 'engleski-ostaci'] as const
const PROFILI = { bez: {}, trazi: { struktura: { obavezni_dijelovi: ['Summary'] } } } as const

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const md = (n: string) => fs.readFileSync(path.join(DIR, `${n}.md`), 'utf8').replace(/\r\n?/g, '\n')
const exp = (n: string) => JSON.parse(fs.readFileSync(path.join(DIR, 'expected', `${n}.expected.json`), 'utf8')) as Json

const STANJA: Record<string, string> = { '❌': 'greska', '⚠️': 'upozorenje', '✅': 'ok' }
const json = (x: unknown) => JSON.parse(JSON.stringify(x))
const kodovi = (x: Json[]) => x.map((n) => ({ ...n, stanje: STANJA[n.stanje] ?? n.stanje }))

describe.each(NAMES)('paritet sazetka: %s', (name) => {
  const py = exp(name)

  it('sazetak protiv rada (provjeri_sazetak)', () => {
    const { findings, ...ts } = checkSummary(md(name))
    void findings
    // Izvornik u slucaju greske vraca samo {greska}; port uz nju ima prazna polja istog oblika.
    if (py.sazetak.greska) expect(ts.greska).toBe(py.sazetak.greska)
    else expect(json(ts)).toEqual(py.sazetak)
  })

  it.each(Object.keys(PROFILI) as Array<keyof typeof PROFILI>)('engleski sazetak (provjeri_engleski), profil %s', (profil) => {
    const { findings, ...ts } = checkEnglish(md(name), PROFILI[profil])
    void findings
    const e = py.engleski[profil]
    expect(json({ ...ts, nalazi: ts.nalazi })).toEqual({ ...e, nalazi: kodovi(e.nalazi) })
  })
})

describe('pozitivni i negativni primjeri', () => {
  it('"sest poglavlja" naspram osam naslova je nalaz, uredan sazetak ga nema', () => {
    const lose = checkSummary(md('sazetak-sest-naspram-osam'))
    const struktura = lose.nalazi.filter((n) => n.vrsta === 'struktura')
    expect(struktura).toHaveLength(1)
    expect(struktura[0].poruka).toContain('rad ima 8 naslova prve razine')
    const uredno = checkSummary(md('sazetak-uredan'))
    expect(uredno.nalazi.filter((n) => n.vrsta === 'struktura')).toEqual([])
  })

  it('strukturiran sazetak (puno brojki) je nalaz, deskriptivan nije', () => {
    expect(checkSummary(md('sazetak-strukturiran')).nalazi.some((n) => n.vrsta === 'vrsta sažetka')).toBe(true)
    expect(checkSummary(md('sazetak-uredan')).nalazi.some((n) => n.vrsta === 'vrsta sažetka')).toBe(false)
  })

  it('bez sazetka provjera nije izvedena: greska i SIGNAL, ne prolaz', () => {
    const r = checkSummary(md('bez-sazetka'))
    expect(r.greska).toBeTruthy()
    expect(r.findings.map((f) => f.level)).toEqual(['SIGNAL'])
  })

  it('profil koji trazi engleski sazetak, a rad ga nema, daje gresku', () => {
    const r = checkEnglish(md('bez-sazetka'), PROFILI.trazi)
    expect(r.nalazi[0]).toMatchObject({ provjera: 'postoji', stanje: 'greska' })
  })

  it('svi nalazi su SIGNAL', () => {
    for (const n of NAMES) {
      for (const f of checkSummary(md(n)).findings) expect(f.level).toBe('SIGNAL')
      for (const f of checkEnglish(md(n), PROFILI.trazi).findings) expect(f.level).toBe('SIGNAL')
    }
  })
})
