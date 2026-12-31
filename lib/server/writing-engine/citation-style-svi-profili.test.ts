// Jedan citatni stil za pisca, provjeru, popis i izvoz, nad svim profilima paketa.
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import { checkerCitationStyle, CITATION_LAYOUTS, citationLayout, FACULTY_CITATION, knownCitationKey, manuscriptCitationStyle } from '../../academic/citation-style'
import { detectDiscipline } from '../../academic/disciplines'
import { resolveDocumentFormat } from '../../academic/document-format'
import { loadCitationLayer, loadDocumentFacts } from '../../academic/profile-hint-client'
import { CITATION_DIALECTS } from '../../agents/doctrine'
import { packProfileHintOf, type PackProfile } from '../../agents/pack-profile.server'
import { verifierProfile } from '../../agents/verifier-citation.server'
import { numericFamily } from '../../manuscript/citation-keys'
import { citationDirective, resolveCitationChoice } from './citation-choice'
import { engineOverlay, resolveEngineProfile } from './index'

const RAW = readFileSync('public/katedra-pack.json', 'utf8')
const PACK = JSON.parse(RAW) as { units: Array<{ id: string; name: string; inst?: string }>; profiles: PackProfile[] }

describe('jedan izbor citatnog stila', () => {
  it('poznati stilovi izbora i dijalekti upute su isti skup', () => {
    expect(Object.keys(CITATION_LAYOUTS).sort()).toEqual(Object.keys(CITATION_DIALECTS).sort())
  })
  for (const student of [undefined, 'APA 7', 'IEEE']) {
    it(`svi profili (student: ${student ?? 'bez unosa'}): pisac, provjera, popis i izvoz isti stil`, async () => {
      vi.stubGlobal('fetch', async () => new Response(RAW))
      expect(PACK.profiles.length).toBeGreaterThanOrEqual(498)
      const bad: string[] = []
      for (const profile of PACK.profiles) {
        const unitId = String(profile.unitId)
        const meta = { unitId, profileId: String(profile.id), institution: PACK.units.find((unit) => unit.id === unitId)?.name, ...(student ? { citationStyle: student } : {}) }
        const hint = packProfileHintOf(profile)
        const { overlay } = await resolveEngineProfile({ profileId: meta.profileId, unitId })
        // Pisac: isti ulaz kao writing-brief, section-prompt i paper-spec.
        const writer = resolveCitationChoice({ profile: hint, student: meta.citationStyle, overlay: overlay?.citation, discipline: detectDiscipline({ profileLabel: hint.label, unitId, institution: meta.institution }), unitId: overlay?.unitId || unitId })
        const checks = manuscriptCitationStyle(meta, hint, overlay)
        const format = resolveDocumentFormat(await loadDocumentFacts(meta.profileId, unitId), meta).citation.value
        const exported = format.key ?? 'nepoznat'
        if (writer.key !== checks.key || (writer.known ? writer.key : 'nepoznat') !== exported) bad.push(`${profile.id}: pisac ${writer.key}, provjera ${checks.key}, izvoz ${exported}`)
        const facts = await loadDocumentFacts(meta.profileId, unitId)
        const client = manuscriptCitationStyle(meta, facts.hint, await loadCitationLayer(meta.profileId, unitId))
        if (client.key !== writer.key) bad.push(`${profile.id}: preglednik ${client.key}, pisac ${writer.key}`)
        if (new Set([writer.pages, checks.pages, client.pages]).size > 1) bad.push(`${profile.id}: stranica pisac ${writer.pages}, provjera ${checks.pages}, preglednik ${client.pages}`)
        if (writer.numeric !== Boolean(numericFamily(exported)) || writer.numeric !== ['ieee', 'vancouver'].includes(checkerCitationStyle(writer.key))) bad.push(`${profile.id}: brojčano ${writer.numeric}`)
        if (writer.footnotes !== (format.layout === 'biljeske') || writer.footnotes !== (checkerCitationStyle(writer.key) === 'legal-footnote')) bad.push(`${profile.id}: fusnote ${writer.footnotes}`)
        if (writer.numeric && !citationDirective(writer).includes('[@')) bad.push(`${profile.id}: uputa bez ključa izvora`)
      }
      expect(bad).toEqual([])
      vi.unstubAllGlobals()
    })
  }
  it('stranica uz citat: APA, Harvard, Vancouver i IEEE samo uz doslovni navod, FPZG i iznimke uvijek', () => {
    const pages = (style: string, unitId?: string, id?: string) => manuscriptCitationStyle({ citationStyle: style, unitId }, id ? { id } : null).pages
    expect(['APA 7', 'Harvard', 'Vancouver', 'IEEE'].map((style) => pages(style))).toEqual(['navod', 'navod', 'navod', 'navod'])
    expect([pages('APA 7', 'fpzg'), pages('APA 7', 'bak', 'bak-zavrsni')]).toEqual(['svaki', 'svaki'])
  })
  it('ustanova bez profila za vrstu rada: opće pravilo ustanove vrijedi i u izvozu', async () => {
    vi.stubGlobal('fetch', async () => new Response(RAW))
    let shared = 0
    for (const unit of PACK.units) {
      const { overlay } = await resolveEngineProfile({ unitId: unit.id })
      const meta = { unitId: unit.id, institution: unit.name }
      const writer = resolveCitationChoice({ overlay: overlay?.citation, discipline: detectDiscipline({ unitId: unit.id, institution: unit.name }), unitId: unit.id })
      if (writer.origin === 'sloj') shared += 1
      expect(resolveDocumentFormat(await loadDocumentFacts(null, unit.id), meta).citation.value.key, unit.id).toBe(writer.key)
    }
    expect(shared).toBeGreaterThan(1)
    vi.unstubAllGlobals()
  })
  it('sloj fakulteta: preglednik i server isti ključ', () => {
    for (const unit of PACK.units) expect(FACULTY_CITATION[unit.id] ?? undefined, unit.id).toBe(engineOverlay({ unitId: unit.id }, unit.id)?.citation)
  })
  it('priznaje svaku konkretnu oznaku stila u paketu', () => {
    const keys = new Set(PACK.profiles.map((profile) => profile.citation))
    for (const key of keys) {
      if (typeof key === 'string' && key && key !== 'custom') expect(knownCitationKey(key), key).toBe(key)
    }
  })
  it('APA 6 zadržava izdanje, a BAK traži stranicu i uz parafrazu', () => {
    const choice = manuscriptCitationStyle({ citationStyle: 'APA 7' }, { citation: 'apa6', id: 'bak-zavrsni', status: 'verified' })
    expect(choice).toMatchObject({ key: 'apa6', known: true, pages: 'svaki', confirmed: true })
    expect(citationDirective(choice)).toContain('APA 6')
    expect(checkerCitationStyle(choice.key)).toBe('apa')
    expect(manuscriptCitationStyle({ citationStyle: 'APA 6' }).pages).toBe('navod')
    expect(knownCitationKey('APA 8')).toBeNull()
  })
  it('servis dobiva i oznaku fakulteta i odabrani stil ako fakultet ne navodi dijalekt', async () => {
    await expect(verifierProfile({ citationStyle: 'Chicago (fusnote)' }, { citation: 'custom' }))
      .resolves.toMatchObject({ citation: 'custom', citationChoice: 'chicago-notes', citationOrigin: 'student' })
    await expect(verifierProfile({ citationStyle: 'APA 7' }, { citation: 'pravo-fusnote' }))
      .resolves.toEqual({ citation: 'pravo-fusnote' })
  })
  it('slobodan unos', () => {
    expect(['APA 7', 'Chicago', 'Chicago (fusnote)', 'OSCOLA', 'Harvard', 'autor-godina', 'nešto treće'].map(knownCitationKey)).toEqual(['apa7', 'chicago-author', 'chicago-notes', 'oscola', 'harvard', 'autor-godina', null])
    expect(citationLayout('nešto treće')).toBe('nepoznato')
  })
})
