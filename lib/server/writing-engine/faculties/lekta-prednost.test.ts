// Lekta uvijek ima prednost: sloj fakulteta samo dopunjuje ono o čemu profil šuti. Test prolazi kroz svaki sloj iz registra i
// svaki Lektin profil njegove jedinice, pa vrijedi i za sljedeće fakultete bez izmjene.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { detectDiscipline } from '../../../academic/disciplines'
import { packProfileHintOf, type PackProfile } from '../../../agents/pack-profile.server'
import type { WritingTask } from '../../../manuscript/ai-task-contract'
import type { LegacyWorkType } from '../../../manuscript/types'
import { buildTaskMessages, specFromProfile } from '../index'
import { abstractFromProfile, minBooksFromProfile, textNotes } from '../paper-spec/resolve'
import { parseWritingTaskRequest } from '../request'
import { FACULTY_OVERLAYS, type FacultyOverlay } from './index'

type Profile = PackProfile & { workTypes?: string[] }
const PACK = JSON.parse(readFileSync('public/katedra-pack.json', 'utf8')) as { profiles: Profile[] }
const WORK: Record<string, LegacyWorkType> = { seminar: 's', final: 'z', graduate: 'd', specialist: 'p', doctoral: 'r' }
const TITLE = 'Povjerenje građana u političke institucije'

const profilesOf = (overlay: FacultyOverlay) => PACK.profiles.filter((profile) => overlay.profileIds?.length ? overlay.profileIds.includes(profile.id) : profile.unitId === overlay.unitId)
const typesOf = (profile: Profile) => [...new Set((profile.workTypes ?? ['seminar']).map((type) => WORK[type]).filter(Boolean))]

/** Slobodan tekst sloja koji ulazi u upute. */
function freeText(overlay: FacultyOverlay): string[] {
  return [
    ...(overlay.houseStyle ?? []), ...(overlay.writingRules ?? []), ...(overlay.structureNotes ?? []), ...(overlay.mentorExpectations ?? []),
    ...(overlay.dataNotes?.withData ?? []), ...(overlay.dataNotes?.withoutData ?? []), ...Object.values(overlay.sectionProtocol ?? {}),
  ]
}

const NUMBER = String.raw`(?:\d[\d.]*|jedn\p{L}+|dv(?:a|ije)|tri|četiri|pet|deset|petnaest|dvadeset)`

/** Proturječja sloja i profila; prazno kad sloj samo dopunjuje profil. */
function contradictions(overlay: FacultyOverlay, profile: Profile, workType: LegacyWorkType): string[] {
  const out: string[] = []
  const hint = packProfileHintOf(profile)
  const texts = freeText(overlay)
  // Brojke o opsegu i izvorima smiju biti samo u poljima sloja, gdje ih profil nadjačava; u tekstu bi vrijedile za svaku vrstu rada.
  for (const text of texts) if (new RegExp(String.raw`(?:barem|najmanje|minimalno|najviše)\s+${NUMBER}\s+(?:\p{L}+\s+)?(?:knjig|izvor|jedinic|riječi|stranic|kartic)`, 'iu').test(text)) out.push(`brojka u tekstu sloja: ${text}`)

  const spec = specFromProfile({ profile: hint, overlay, discipline: detectDiscipline({ profileLabel: profile.label, unitId: profile.unitId }), workType, topic: TITLE })
  if (hint.wordMin && spec.totalWords.min !== hint.wordMin) out.push('najmanji opseg nije iz profila')
  if (hint.wordMax && spec.totalWords.max !== hint.wordMax) out.push('najveći opseg nije iz profila')
  if (hint.minReferences && spec.minSources.total !== hint.minReferences) out.push('najmanji broj izvora nije iz profila')
  if (spec.minSources.books !== minBooksFromProfile(hint)) out.push('broj knjiga nije iz profila')
  if (hint.citation && spec.citation.key !== hint.citation.toLowerCase()) out.push('citiranje nije iz profila')
  if (hint.citation && overlay.citation && overlay.citation !== hint.citation.toLowerCase()) out.push(`citiranje sloja: ${overlay.citation}`)

  const abstract = [...texts, ...Object.values(overlay.structure ?? {}).flat()].filter((text) => /sažet/iu.test(text))
  if (abstractFromProfile(hint)?.singleParagraph && abstract.some((text) => /(dva|tri|više) odlom/iu.test(text))) out.push('sažetak: broj odlomaka')
  const parts = (hint.sections ?? []).map((part) => part.toLowerCase())
  const at = parts.findIndex((part) => part.includes('sažetak')), intro = parts.indexOf('uvod')
  if (at >= 0 && intro >= 0) {
    const order = overlay.structure?.[workType] ?? []
    const layerAt = order.findIndex((part) => /^sažetak/iu.test(part)), layerIntro = order.findIndex((part) => /^uvod/iu.test(part))
    if (layerAt >= 0 && layerIntro >= 0 && (at < intro) !== (layerAt < layerIntro)) out.push('sažetak: mjesto u redoslijedu dijelova')
    const says = abstract.some((text) => /na (sam )?kraj/iu.test(text)) ? 'kraj' : abstract.some((text) => /na (sam )?počet/iu.test(text)) ? 'početak' : null
    if (says && says !== (at < intro ? 'početak' : 'kraj')) out.push('sažetak: mjesto u tekstu sloja')
  }
  return out
}

function prompts(overlay: FacultyOverlay, profile: Profile, workType: LegacyWorkType): Record<'plan' | 'chapter' | 'summary', string> {
  const hint = packProfileHintOf(profile)
  const section = (id: string, title: string, text: string) => ({ id, title, kind: 'chapter', text })
  const manuscript = { title: TITLE, workType, sources: [], meta: { unitId: profile.unitId, profileId: profile.id }, sections: [section('u', 'Uvod', 'Uvodni tekst.'), section('r', 'Institucije i povjerenje', ''), section('s', 'Sažetak', '')] }
  const prompt = (task: WritingTask): string => {
    const parsed = parseWritingTaskRequest({ projectId: 'p', task, context: { manuscript } })
    if (!parsed.ok) throw new Error(JSON.stringify(parsed))
    return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: hint, overlay }).map((message) => message.content).join('\n')
  }
  return { plan: prompt({ kind: 'plan' }), chapter: prompt({ kind: 'chapter_draft', sectionId: 'r' }), summary: prompt({ kind: 'summary', sectionId: 's' }) }
}

describe.each(FACULTY_OVERLAYS.map((overlay) => [overlay.id, overlay] as const))('sloj %s i Lekta', (_id, overlay) => {
  const cases = profilesOf(overlay).flatMap((profile) => typesOf(profile).map((type) => [`${profile.id}:${type}`, profile, type] as const))

  it('jedinica ima profile u Lekti', () => { expect(cases.length).toBeGreaterThan(0) })

  it.each(cases)('%s: sloj ne proturječi profilu', (_key, profile, type) => {
    expect(contradictions(overlay, profile, type)).toEqual([])
  })

  it.each(cases)('%s: svaka napomena iz Lekte stiže do modela i ima prednost', (_key, profile, type) => {
    const built = prompts(overlay, profile, type)
    for (const note of profile.manualChecks ?? []) expect(built.plan).toContain(note)
    expect(built.plan).toContain('vrijedi Lekta.')
    // Poglavlja i sažetak zajedno nose svaku napomenu o tekstu; oblikovanje dokumenta ne ide u tekst.
    for (const note of textNotes(packProfileHintOf(profile))) expect(`${built.chapter}\n${built.summary}`).toContain(note)
    if (textNotes(packProfileHintOf(profile)).some((note) => !/sažet|ključne riječi/iu.test(note))) expect(built.chapter).toContain('imaju prednost pred kućnim stilom')
    const abstract = abstractFromProfile(packProfileHintOf(profile))
    if (abstract?.singleParagraph) {
      expect(built.summary).toContain('točno jedan odlomak')
      expect(built.summary).not.toMatch(/jedan do dva odlomka/i)
    }
    if (abstract?.keywords) {
      expect(built.summary).toContain('"Ključne riječi:"')
      expect(built.summary).not.toContain('bez ključnih riječi')
    }
  })
})

describe('provjera proturječja', () => {
  const fpzg = FACULTY_OVERLAYS.find((overlay) => overlay.id === 'fpzg')!
  const profile = (id: string) => PACK.profiles.find((item) => item.id === id)!
  const wrong = (over: Partial<FacultyOverlay>, id = 'fpzg-politologija-diplomski', type: LegacyWorkType = 'd') => contradictions({ ...fpzg, ...over }, profile(id), type).join(' | ')

  it('hvata stara proturječja FPZG sloja', () => {
    expect(wrong({ structureNotes: ['Literatura: među izvorima barem 3 knjige.'] })).toContain('brojka u tekstu sloja')
    expect(wrong({ sectionProtocol: { sazetak: 'Sažetak ima jedan do dva odlomka.' } })).toContain('sažetak: broj odlomaka')
    expect(wrong({ structureNotes: ['Sažetak ide na kraj rada.'] }, 'fpzg-doktorski-politologija', 'r')).toContain('sažetak: mjesto u tekstu sloja')
    expect(wrong({ structure: { d: ['Sažetak', 'Uvod', 'Zaključak'] } })).toContain('sažetak: mjesto u redoslijedu')
    expect(wrong({ citation: 'apa7' })).toContain('citiranje sloja')
  })

  it('knjige traži samo profil koji ih propisuje', () => {
    expect(minBooksFromProfile(packProfileHintOf(profile('fpzg-politologija-diplomski')))).toBe(3)
    expect(minBooksFromProfile(packProfileHintOf(profile('fpzg-politologija-zavrsni')))).toBeNull()
    expect(minBooksFromProfile(packProfileHintOf(profile('fpzg-opci-akademski-rad')))).toBeNull()
  })
})
