'use client'

import { useEffect, useMemo, useState } from 'react'

import { cityFromInstitution, resolveDocumentFormat, type DocumentFacts, type DocumentFormat } from '../../../../lib/academic/document-format'
import { loadDocumentFacts } from '../../../../lib/academic/profile-hint-client'
import type { TitlePageInfo } from '../../../../lib/manuscript/docx-document'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'

const EMPTY: DocumentFacts = { profileFound: false }

export interface StudioFormat { facts: DocumentFacts; format: DocumentFormat; ready: boolean; titlePage: TitlePageInfo }

/** Izgled rada iz profila fakulteta, istim razrješenjem kao Word izvoz. Dok se profil učitava ili ga nema, vrijede zadane vrijednosti. */
export function useDocumentFormat(manuscript: ManuscriptV1 | undefined): StudioFormat {
  const profileId = manuscript?.meta.profileId
  const unitId = manuscript?.meta.unitId
  const key = `${profileId ?? ''}|${unitId ?? ''}`
  const [loaded, setLoaded] = useState<{ key: string; facts: DocumentFacts } | null>(null)
  useEffect(() => {
    if (!profileId && !unitId) return
    let alive = true
    loadDocumentFacts(profileId, unitId)
      .catch((): DocumentFacts => ({ profileFound: false, packUnavailable: true }))
      .then((facts) => { if (alive) setLoaded({ key, facts }) })
    return () => { alive = false }
  }, [key, profileId, unitId])
  const none = !profileId && !unitId
  const facts = loaded?.key === key ? loaded.facts : EMPTY
  const citationStyle = manuscript?.meta.citationStyle
  const format = useMemo(() => resolveDocumentFormat(facts, { citationStyle }), [facts, citationStyle])
  const titlePage: TitlePageInfo = {
    institution: facts.institution,
    unitName: facts.unitName || manuscript?.meta.institution,
    program: manuscript?.meta.program,
    mentor: manuscript?.meta.mentor,
    city: cityFromInstitution(facts.institution),
    year: String(new Date().getFullYear()),
  }
  return { facts, format, ready: none || loaded?.key === key, titlePage }
}

const FACULTY_FONTS: Record<string, string> = {
  'times new roman': "'Katedra Times', 'Times New Roman', Times, serif",
  arial: "'Katedra Arial', Arial, Helvetica, sans-serif",
  calibri: "'Katedra Calibri', Calibri, sans-serif",
}
const SERIF = /antiqua|cambria|merriweather|garamond|georgia|serif/i

/** Font iz profila za zaslon; za tri najčešća fonta uređaj bez njih dobiva zamjenu iste širine (faculty-fonts.css). */
export function fontStack(font: string): string {
  return FACULTY_FONTS[font.trim().toLowerCase()] ?? `'${font.replace(/['"\\;{}]/g, '')}', ${SERIF.test(font) ? 'Georgia, serif' : 'system-ui, sans-serif'}`
}
export const hasScreenFont = (font: string) => Object.hasOwn(FACULTY_FONTS, font.trim().toLowerCase())

/** Wordov prored je višekratnik prirodne visine retka fonta (oko 1,15 veličine), a ne same veličine slova. */
export const cssLineHeight = (spacing: number) => Math.round(spacing * 1.15 * 1000) / 1000
export const ptToPx = (pt: number) => pt * 96 / 72
export const cmToPx = (cm: number) => cm * 96 / 2.54
