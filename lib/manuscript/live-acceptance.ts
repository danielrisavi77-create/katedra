/**
 * Prihvat poglavlja iz rada uzivo u rukopis, idempotentno po sekciji.
 *
 * Isto poglavlje moze se ponuditi dvaput: drugi uredaj sa starim rukopisom, ponovno otvoren studio
 * ili run koji isporuci sekciju koja je u meduvremenu dobila tekst. Prihvat zato ne dodaje slijepo
 * na kraj sekcije nego za svaku stavku odlucuje:
 *   - tekst je vec u sekciji             -> vec prihvaceno, nista se ne dodaje;
 *   - sekcija ima tekst i druga je revizija od one iz koje je poglavlje pisano -> sukob, nista se ne sprema;
 *   - inace                              -> dodaje se.
 * Cisto: bez I/O; isti ulaz daje isti rezultat, pa ga pozivatelj smije ponoviti nad najnovijim rukopisom.
 */

import { appendPlainText, countDocumentWords, documentText } from './model'
import type { ManuscriptV1 } from './types'

export interface LiveAcceptanceItem {
  sectionId: string
  text: string
  /** Revizija sekcije (updatedAt) u rukopisu iz kojeg je poglavlje pisano; samo autopilot na serveru. */
  baseRevision?: string
}

export type LiveAcceptanceOutcome =
  | { ok: true; manuscript: ManuscriptV1; appended: string[]; already: string[] }
  | { ok: false; reason: 'missing' | 'changed'; sectionIds: string[] }

const normalize = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()

export function acceptLiveChaptersInto(manuscript: ManuscriptV1, items: readonly LiveAcceptanceItem[], now: string): LiveAcceptanceOutcome {
  const missing: string[] = []
  const changed: string[] = []
  const appended = new Map<string, string>()
  const already: string[] = []
  for (const item of items) {
    const text = item.text.trim()
    if (!text || appended.has(item.sectionId) || already.includes(item.sectionId)) continue
    const section = manuscript.sections.find((entry) => entry.id === item.sectionId)
    if (!section) { missing.push(item.sectionId); continue }
    const hasText = countDocumentWords(section.content) > 0
    if (hasText && normalize(documentText(section.content)).includes(normalize(text))) { already.push(item.sectionId); continue }
    if (hasText && item.baseRevision !== undefined && section.updatedAt !== item.baseRevision) { changed.push(item.sectionId); continue }
    appended.set(item.sectionId, text)
  }
  if (missing.length) return { ok: false, reason: 'missing', sectionIds: missing }
  if (changed.length) return { ok: false, reason: 'changed', sectionIds: changed }
  if (!appended.size) return { ok: true, manuscript, appended: [], already }
  return {
    ok: true,
    manuscript: {
      ...manuscript,
      sections: manuscript.sections.map((section) => {
        const text = appended.get(section.id)
        return text === undefined ? section : { ...section, content: appendPlainText(section.content, text), status: section.status === 'empty' ? 'draft' as const : section.status, updatedAt: now }
      }),
    },
    appended: [...appended.keys()],
    already,
  }
}

export type LiveAcceptancePlan =
  | { ok: true; appended: string[]; already: string[]; apply: (latest: ManuscriptV1) => ManuscriptV1 }
  | { ok: false; reason: 'missing' | 'changed' | 'snapshot' }

/**
 * Prihvat iza tocke vracanja. Odluka se donosi dvaput: prije spremanja tocke vracanja (da se ne
 * sprema bez potrebe) i ponovno nad najnovijim rukopisom nakon nje, jer student za to vrijeme moze
 * pisati u istu sekciju. Sukob tada vraca neuspjeh; poziv nikad ne javlja prihvat koji nije usao u rukopis.
 */
export async function planLiveAcceptance(input: {
  read: () => ManuscriptV1 | null
  items: readonly LiveAcceptanceItem[]
  now: string
  snapshot: (current: ManuscriptV1) => Promise<void>
}): Promise<LiveAcceptancePlan> {
  const current = input.read()
  if (!current) return { ok: false, reason: 'missing' }
  const planned = acceptLiveChaptersInto(current, input.items, input.now)
  if (planned.ok === false) return { ok: false, reason: planned.reason }
  const apply = (latest: ManuscriptV1) => {
    const applied = acceptLiveChaptersInto(latest, input.items, input.now)
    return applied.ok ? applied.manuscript : latest
  }
  if (!planned.appended.length) return { ok: true, appended: [], already: planned.already, apply }
  try {
    await input.snapshot(current)
  } catch {
    return { ok: false, reason: 'snapshot' }
  }
  const final = acceptLiveChaptersInto(input.read() ?? current, input.items, input.now)
  if (final.ok === false) return { ok: false, reason: final.reason }
  return { ok: true, appended: final.appended, already: final.already, apply }
}
