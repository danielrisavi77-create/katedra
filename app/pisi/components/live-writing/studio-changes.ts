import { MARKERS } from '../../../../lib/academic/markers'
import { splitMarkers } from '../../../../lib/manuscript/citation-check'
import { splitInlineFootnotes } from '../../../../lib/manuscript/footnotes'
import type { WritingTaskKind } from '../../../../lib/manuscript/ai-task-contract'

/** Što student može tražiti u prozoru "Promijeni" (mobilno). Ključevi su stabilni, nazivi su vidljivi tekst. */
export const CHANGE_KEYS = ['shorter', 'longer', 'simpler', 'formal', 'sources', 'table', 'rewrite'] as const
export type ChangeKey = typeof CHANGE_KEYS[number]

export const CHANGE_OPTIONS: ReadonlyArray<{ key: ChangeKey; label: string; hint: string }> = [
  { key: 'shorter', label: 'Kraće', hint: 'citati ostaju' },
  { key: 'longer', label: 'Dulje', hint: 'iz tvojih izvora' },
  { key: 'simpler', label: 'Jednostavnije', hint: '' },
  { key: 'formal', label: 'Formalnije', hint: '' },
  { key: 'sources', label: 'Više izvora', hint: '' },
  { key: 'table', label: 'Tablica ili grafikon', hint: '' },
  { key: 'rewrite', label: 'Napiši ponovno', hint: 'nova verzija' },
]

export type ChangeScope = 'chapter' | 'work' | 'plan'
export const CHANGE_SCOPES: ReadonlyArray<{ key: ChangeScope; label: string }> = [
  { key: 'chapter', label: 'Poglavlje' },
  { key: 'work', label: 'Cijeli rad' },
  { key: 'plan', label: 'Plan' },
]

/** Jedan korak slijeda: vrsta zadatka za server i, ako treba, studentova želja (naziv opcije ili njegove riječi). */
export interface ChangeStep {
  kind: Extract<WritingTaskKind, 'chapter_draft' | 'expand' | 'shorten' | 'improve'>
  /** Radnja za AI evidenciju (ledger). */
  action: 'draft' | 'expand' | 'shorten' | 'improve'
  instruction?: string
  label: string
}

const STEP_FOR: Record<ChangeKey, Omit<ChangeStep, 'label'>> = {
  rewrite: { kind: 'chapter_draft', action: 'draft' },
  shorter: { kind: 'shorten', action: 'shorten' },
  longer: { kind: 'expand', action: 'expand' },
  simpler: { kind: 'improve', action: 'improve', instruction: 'Jednostavnije' },
  formal: { kind: 'improve', action: 'improve', instruction: 'Formalnije' },
  sources: { kind: 'improve', action: 'improve', instruction: 'Više izvora' },
  table: { kind: 'improve', action: 'improve', instruction: 'Tablica ili grafikon' },
}

/** Slijed koraka: "Napiši ponovno" uvijek prvo (ostalo djeluje na novu verziju), zatim redom kako su popisane; slobodan tekst zadnji. */
export function planChangeSteps(selected: readonly ChangeKey[], note: string): ChangeStep[] {
  const unique = CHANGE_KEYS.filter((key) => selected.includes(key))
  const ordered = [...unique.filter((key) => key === 'rewrite'), ...unique.filter((key) => key !== 'rewrite')]
  const steps: ChangeStep[] = ordered.map((key) => ({ ...STEP_FOR[key], label: CHANGE_OPTIONS.find((option) => option.key === key)?.label ?? key }))
  const wish = note.trim()
  if (wish) steps.push({ kind: 'improve', action: 'improve', instruction: wish, label: 'Tvoja želja' })
  return steps
}

/** "Primijeni 1 izmjenu", "2 izmjene", "5 izmjena". */
export function applyLabel(count: number): string {
  if (count <= 0) return 'Odaberi izmjenu'
  const mod10 = count % 10
  const mod100 = count % 100
  const noun = count === 1 ? 'izmjenu' : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14) ? 'izmjene' : 'izmjena'
  return `Primijeni ${count} ${noun}`
}

/** Opis plana u studentovim riječima: nazivi odabranih opcija i slobodan tekst. Šalje se kao zahtjev za izmjenu plana. */
export function planChangeRequest(selected: readonly ChangeKey[], note: string): string {
  const labels = CHANGE_OPTIONS.filter((option) => selected.includes(option.key)).map((option) => option.label.toLowerCase())
  return [labels.join(', '), note.trim()].filter(Boolean).join('. ')
}

const MARKER_FOOTNOTE: Record<string, string> = {
  [MARKERS.needsSource]: 'Za ovu tvrdnju nema izvora. Dodaj izvor ili je ublaži.',
  [MARKERS.checkPage]: 'Provjeri broj stranice u samom izvoru.',
  [MARKERS.checkArticle]: 'Provjeri broj članka u propisu.',
  [MARKERS.checkGazette]: 'Provjeri broj Narodnih novina.',
}

export type FootnoteSegment = { text: string; note?: never } | { text?: never; note: number }

/**
 * Odlomci poglavlja kao tekst i brojevi bilježaka: svaka oznaka ([TREBA IZVOR] ...) i svaka fusnota ^[...]
 * postaje gornji indeks, a objašnjenje ili tekst fusnote ide u popis bilježaka ispod teksta. Brojevi teku kroz cijelo poglavlje.
 */
export function chapterFootnotes(text: string): { paragraphs: FootnoteSegment[][]; notes: string[] } {
  const notes: string[] = []
  const paragraphs = text.split(/\n{2,}/).map((part) => part.replace(/\n/g, ' ').trim()).filter(Boolean).map((paragraph) => {
    const segments: FootnoteSegment[] = []
    for (const piece of splitInlineFootnotes(paragraph).flatMap((chunk) => chunk.note !== undefined
      ? [{ text: chunk.note, footnote: true, marker: false }]
      : splitMarkers(chunk.text).map((part) => ({ ...part, footnote: false })))) {
      if (piece.footnote) {
        notes.push(piece.text)
        segments.push({ note: notes.length })
        continue
      }
      if (!piece.text) continue
      if (piece.marker) {
        notes.push(MARKER_FOOTNOTE[piece.text] ?? 'Ovdje treba tvoju provjeru.')
        segments.push({ note: notes.length })
        // Oznaka stoji uz rečenicu: razmak ispred nje se briše da broj prione uz riječ.
        const last = segments[segments.length - 2]
        if (last && last.text !== undefined) segments[segments.length - 2] = { text: last.text.replace(/\s+$/, '') }
      } else {
        segments.push({ text: piece.text })
      }
    }
    return segments
  })
  return { paragraphs, notes }
}

/** Broj oznaka koje čekaju studenta u tekstu. */
export function countOpenMarkers(text: string): number {
  return splitMarkers(text).filter((piece) => piece.marker).length
}
