import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { PackProfile } from '../../../agents/pack-profile.server'
import { caseSpec } from '../../../quality/obranjeni/spec'
import { formatSpecForPlan } from './format'
import { classifyResearch } from './research-kind'
import { resolvePaperSpec } from './resolve'

// Dva probna slučaja usporedbe s obranjenim radom (test-rad/cases): tema i pitanje kako ih slučaj zadaje.
const INTERGOV = {
  discipline: 'drustvene', workType: 'z' as const, citationStyle: 'fpzg',
  title: 'Intergovernmentalizam i uloga država članica u oblikovanju vanjske i sigurnosne politike Europske unije',
  topic: 'Koliko teorije intergovernmentalizma objašnjavaju način na koji se oblikuje zajednička vanjska i sigurnosna politika EU i kakvu ulogu u njoj imaju države članice nakon Lisabonskog ugovora.',
  researchQuestion: 'Djeluje li Europska unija u području vanjske i sigurnosne politike kao nadnacionalni akter ili ponajprije kao okvir u kojem odlučuju države članice?',
}
const POPULISM = {
  discipline: 'drustvene', workType: 'z' as const, citationStyle: 'fpzg',
  title: 'Populizam na parlamentarnim izborima u Hrvatskoj 2024. godine',
  topic: 'Prisutnost i intenzitet populizma u komunikaciji vodećih političara na društvenim mrežama tijekom kampanje za hrvatske parlamentarne izbore 2024., u okviru inkluzivnog pristupa populizmu.',
  researchQuestion: 'U kojoj su mjeri čelnici pet najrelevantnijih hrvatskih stranaka u predizbornoj kampanji 2024. koristili populistički stil i populizam kao ideologiju?',
}
const PACK = (JSON.parse(readFileSync(path.join(process.cwd(), 'public', 'katedra-pack.json'), 'utf8')) as { profiles: PackProfile[] }).profiles
const FPZG_Z = PACK.find((item) => item.id === 'fpzg-politologija-zavrsni') ?? null
const canonicalZ = [{ role: 'uvod', source: 'struka' }, { role: 'teorija', source: 'struka' }, { role: 'analiza', source: 'struka' }, { role: 'zakljucak', source: 'struka' }] as const

describe('vrsta istraživanja iz signala rada (metodologija.md §7)', () => {
  it('teorijski FPZG završni (intergovernmentalizam): pristup i građa u Uvodu, bez poglavlja Metodologija', () => {
    const spec = caseSpec(INTERGOV, FPZG_Z)
    expect(spec.method).toMatchObject({ kind: 'teorijski', title: 'Pristup i građa', placement: 'uvod' })
    expect(spec.sections.some((s) => s.role === 'metodologija')).toBe(false)
    const plan = formatSpecForPlan(spec)
    expect(plan).toContain('PRISTUP I GRAĐA [teorijski rad')
    expect(plan).toContain('ne izmišljaj metodu koju student nije proveo')
    expect(plan).not.toContain('METODOLOGIJA [rad s vlastitim istraživanjem')
  })

  it('empirijski FPZG završni (populizam na društvenim mrežama): Metodologija s osam odjeljaka ispred Analize', () => {
    const spec = caseSpec(POPULISM, FPZG_Z)
    expect(spec.method).toMatchObject({ kind: 'empirijski', title: 'Metodologija', placement: 'poglavlje' })
    expect(spec.method?.basis).toContain('društvene mreže ili objave')
    const titles = spec.sections.map((s) => s.title)
    expect(titles.indexOf('Metodologija')).toBe(titles.indexOf('Analiza') - 1)
  })

  it('negativna kontrola: isti teorijski slučaj s priloženim podacima postaje empirijski', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: INTERGOV.topic, researchQuestion: INTERGOV.researchQuestion, hasData: true })
    expect(spec.method).toMatchObject({ kind: 'empirijski', basis: 'student je priložio skup podataka' })
    expect(spec.sections.some((s) => s.role === 'metodologija')).toBe(true)
  })

  it('negativna kontrola: jedan empirijski signal ne čini rad empirijskim; dva jasna čine', () => {
    const one = classifyResearch({ discipline: 'drustvene', workType: 'z', topic: 'U kojoj mjeri teorija demokratskog deficita objašnjava legitimnost EU' }, canonicalZ)
    expect(one.kind).toBe('teorijski')
    const two = classifyResearch({ discipline: 'drustvene', workType: 'z', topic: 'Anketa među studentima: uzorak od 200 ispitanika' }, canonicalZ)
    expect(two.kind).toBe('empirijski')
  })

  it('bez signala: završni u društvenim znanostima je teorijski, diplomski zadržava strukturu struke', () => {
    expect(classifyResearch({ discipline: 'drustvene', workType: 'z', topic: 'Populizam' }, canonicalZ)).toMatchObject({ kind: 'teorijski' })
    const d = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: 'Populizam' })
    expect(d.method?.kind).toBe('empirijski')
    expect(d.sections.filter((s) => s.role === 'metodologija')).toHaveLength(1)
  })

  it('teorijski diplomski gubi Metodologiju struke, ali ne onu iz profila', () => {
    const d = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: INTERGOV.topic })
    expect(d.method?.kind).toBe('teorijski')
    expect(d.sections.some((s) => s.role === 'metodologija')).toBe(false)
    const withProfile = resolvePaperSpec({ profile: { status: 'verified', sections: ['Uvod', 'Teorijski okvir', 'Metodologija', 'Zaključak', 'Literatura'] }, discipline: 'drustvene', workType: 'd', research: 'teorijski' })
    expect(withProfile.sections.map((s) => s.title)).toContain('Metodologija')
  })

  it('signali teme ne mijenjaju struke s IMRaD strukturom (medicina ostaje empirijska)', () => {
    const spec = resolvePaperSpec({ discipline: 'medicina', workType: 'z', topic: 'Teorijski pregled literature o konceptu otpornosti' })
    expect(spec.method?.kind).toBe('empirijski')
  })
})
