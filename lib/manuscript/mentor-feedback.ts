import { acceptTrackedMoves } from '../docx/tracked-changes.mjs'
import JSZip from 'jszip'

import { headingNumbers } from './consistency'
import { documentText } from './model'
import type { ManuscriptV1 } from './types'

/**
 * Mentorove povratne informacije kao zadaci (Val 9). Sve ostaje na uređaju (mentorovi komentari se ne sinkroniziraju,
 * vidi MentorTaskSyncCandidate u lib/academic-suite/contracts.ts). Katedra komentar ne tumači modelom: rastavlja ga,
 * pronalazi poglavlje na koje se odnosi i javlja je li se tekst ispod komentara u međuvremenu promijenio. Oznaku
 * "riješeno" uvijek stavlja student.
 */

export interface MentorFeedbackItem {
  text: string
  /** Tekst rada na koji je komentar u Wordu bio vezan (do MAX_ANCHOR_CHARS). */
  anchor?: string
  author?: string
  /** Prazan niz: student je ostavio bez poglavlja, pa se ne traži. */
  sectionId?: string
  /** Predloženi zadatak uz primjedbu sa slike, nakon studentova pregleda. */
  suggestion?: string
  origin: 'word' | 'tekst' | 'slika'
}

export interface MentorTaskV1 {
  id: string
  text: string
  done: boolean
  sectionId?: string
  anchor?: string
  author?: string
  suggestion?: string
  origin?: 'word' | 'tekst' | 'rucno' | 'slika'
}

export const MAX_FEEDBACK_ITEMS = 200
export const MAX_FEEDBACK_CHARS = 2000
const MAX_ANCHOR_CHARS = 400
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

const clean = (value: string): string => value.replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').trim()
const fold = (value: string): string => clean(value).toLocaleLowerCase('hr').normalize('NFD').replace(/\p{M}/gu, '')

// ---------------------------------------------------------------- e-mail ili zalijepljeni tekst

const GREETING = /^(poštovan|postovan|draga?\b|dragi\b|bok\b|pozdrav\b|zdravo\b|hvala\b|evo\b.*(komentar|primjedb|napomen))/i
const SIGN_OFF = /^(lp\b|l\.p\.|lijep pozdrav|srdačan pozdrav|srdacan pozdrav|srdačno|s poštovanjem|s postovanjem|pozdrav\b|--\s*$|sent from|poslano s)/i
const QUOTE_HEADER = /^(on .+ wrote:|dana .+ (je )?napisa|-----\s*original message|from:\s|šalje:|od:\s)/i
const MARKER = /^\s*(?:\d{1,2}[.)]|[a-z][.)]|[-*•–])\s+/i

/** Rastavlja mentorov e-mail ili zalijepljene napomene na pojedinačne primjedbe. Pozdrav, potpis i citirani odgovor ispadaju. */
export function parseFeedbackText(raw: string): string[] {
  const lines: string[] = []
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim()
    if (QUOTE_HEADER.test(trimmed)) break
    if (SIGN_OFF.test(trimmed)) break
    if (trimmed.startsWith('>')) continue
    lines.push(trimmed)
  }
  while (lines.length && (!lines[0] || GREETING.test(lines[0]))) lines.shift()

  const items: string[] = []
  if (lines.some((line) => MARKER.test(line))) {
    let current: string | null = null
    for (const line of lines) {
      if (MARKER.test(line)) {
        if (current) items.push(current)
        current = line.replace(MARKER, '')
      } else if (current !== null && line) {
        current += ` ${line}`
      } else if (current !== null) {
        items.push(current)
        current = null
      } else if (line) {
        items.push(line)
      }
    }
    if (current) items.push(current)
  } else {
    for (const paragraph of lines.join('\n').split(/\n\s*\n/)) items.push(paragraph.replace(/\n/g, ' '))
  }
  return items.map(clean).filter((item) => item.length >= 8).map((item) => item.slice(0, MAX_FEEDBACK_CHARS)).slice(0, MAX_FEEDBACK_ITEMS)
}

// ---------------------------------------------------------------- komentari iz Worda

function textOf(element: Element): string {
  const parts: string[] = []
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI !== W_NS) { walk(child); continue }
      if (child.localName === 't') parts.push(child.textContent || '')
      else if (child.localName === 'tab') parts.push(' ')
      else if (child.localName === 'br' || child.localName === 'cr') parts.push('\n')
      else if (child.localName === 'p') { walk(child); parts.push('\n') } else walk(child)
    }
  }
  walk(element)
  return clean(parts.join('').replace(/\n+/g, '\n'))
}

/** Tekst rada između commentRangeStart i commentRangeEnd za svaki komentar, redom kako stoji u dokumentu. */
function commentAnchors(documentXml: Document): Map<string, string> {
  const open = new Set<string>()
  const anchors = new Map<string, string>()
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI === W_NS && child.localName === 'commentRangeStart') {
        const id = child.getAttributeNS(W_NS, 'id') ?? child.getAttribute('w:id')
        if (id !== null) { open.add(id); anchors.set(id, anchors.get(id) ?? '') }
      } else if (child.namespaceURI === W_NS && child.localName === 'commentRangeEnd') {
        const id = child.getAttributeNS(W_NS, 'id') ?? child.getAttribute('w:id')
        if (id !== null) open.delete(id)
      } else if (child.namespaceURI === W_NS && child.localName === 't') {
        for (const id of open) anchors.set(id, `${anchors.get(id)}${child.textContent || ''}`)
      } else if (child.namespaceURI === W_NS && child.localName === 'p') {
        walk(child)
        for (const id of open) anchors.set(id, `${anchors.get(id)} `)
      } else {
        walk(child)
      }
    }
  }
  walk(documentXml.documentElement)
  return anchors
}

export class FeedbackImportError extends Error {}

/** Komentari iz .docx-a koji je mentor vratio (word/comments.xml), s tekstom rada na koji se odnose. Bez komentara: prazno. */
export async function parseDocxComments(data: ArrayBuffer | Uint8Array): Promise<MentorFeedbackItem[]> {
  let zip: JSZip
  // Premješteni tekst uz komentar čita se jednom, na novom mjestu.
  try { zip = await JSZip.loadAsync((await acceptTrackedMoves(data)).data) } catch { throw new FeedbackImportError('Datoteka nije ispravan .docx.') }
  const document = zip.file('word/document.xml')
  if (!document) throw new FeedbackImportError('Datoteka nije ispravan .docx.')
  const comments = zip.file('word/comments.xml')
  if (!comments) return []
  const parser = new DOMParser()
  const commentsXml = parser.parseFromString(await comments.async('string'), 'application/xml')
  const documentXml = parser.parseFromString(await document.async('string'), 'application/xml')
  if (commentsXml.getElementsByTagName('parsererror').length || documentXml.getElementsByTagName('parsererror').length) throw new FeedbackImportError('Komentare u ovoj datoteci nije moguće pročitati.')
  const anchors = commentAnchors(documentXml)
  const items: MentorFeedbackItem[] = []
  for (const comment of Array.from(commentsXml.getElementsByTagNameNS(W_NS, 'comment'))) {
    const text = textOf(comment).replace(/\n/g, ' ')
    if (!text) continue
    const id = comment.getAttributeNS(W_NS, 'id') ?? ''
    const anchor = clean(anchors.get(id) ?? '').slice(0, MAX_ANCHOR_CHARS)
    const author = clean(comment.getAttributeNS(W_NS, 'author') ?? '')
    items.push({ text: text.slice(0, MAX_FEEDBACK_CHARS), origin: 'word', ...(anchor ? { anchor } : {}), ...(author ? { author } : {}) })
    if (items.length >= MAX_FEEDBACK_ITEMS) break
  }
  return items
}

// ---------------------------------------------------------------- poglavlje i stanje teksta

function sectionTexts(manuscript: Pick<ManuscriptV1, 'sections'>): Array<{ id: string; title: string; text: string }> {
  return [...manuscript.sections].sort((a, b) => a.order - b.order).map((section) => ({ id: section.id, title: section.title, text: fold(documentText(section.content)) }))
}

/**
 * Poglavlje na koje se primjedba odnosi: prvo po tekstu iz Worda (anchor), zatim po broju ("poglavlje 2", "2.1")
 * ili naslovu poglavlja spomenutom u primjedbi. Nejasno ostaje bez poglavlja.
 */
export function locateFeedback(manuscript: Pick<ManuscriptV1, 'sections'>, item: Pick<MentorFeedbackItem, 'text' | 'anchor'>): string | undefined {
  const sections = sectionTexts(manuscript)
  if (item.anchor) {
    const anchor = fold(item.anchor)
    const probe = anchor.length > 80 ? anchor.slice(0, 80) : anchor
    const hits = sections.filter((section) => probe.length >= 4 && section.text.includes(probe))
    if (hits.length === 1) return hits[0].id
  }
  const text = fold(item.text)
  const number = text.match(/\b(?:poglavlj\w*|potpoglavlj\w*|odjeljak\w*|dio\w*)\s+(\d+(?:\.\d+)*)|\b(\d+(?:\.\d+)*)\.?\s+(?:poglavlj|potpoglavlj)/)
  if (number) {
    const chapter = (number[1] || number[2]).split('.')[0]
    const title = headingNumbers(manuscript).get(chapter)
    const hit = title ? manuscript.sections.find((section) => section.title === title) : undefined
    if (hit) return hit.id
  }
  const titled = sections
    .map((section) => ({ id: section.id, title: fold(section.title).replace(/^\d+(\.\d+)*\.?\s*/, '') }))
    .filter((section) => section.title.length >= 4 && new RegExp(`(?<![\\p{L}])${section.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 30)}`, 'u').test(text))
    .sort((a, b) => b.title.length - a.title.length)
  return titled[0]?.id
}

/** Kratke primjedbe sa slike ("?", "Izvor!") ponavljaju se na više mjesta, pa ih razlikuje i mjesto. */
const sameKey = (item: Pick<MentorTaskV1, 'text' | 'origin' | 'anchor' | 'sectionId' | 'suggestion'>): string => (item.origin === 'slika'
  ? JSON.stringify([item.text, item.anchor, item.sectionId, item.suggestion].map((part) => fold(part ?? '')))
  : fold(item.text))

/** Novi zadaci iz primjedbi; primjedba koja već postoji među zadacima (isti tekst, za sliku i isto mjesto) se preskače. */
export function feedbackToTasks(manuscript: Pick<ManuscriptV1, 'sections'>, items: readonly MentorFeedbackItem[], existing: readonly MentorTaskV1[], now = Date.now()): MentorTaskV1[] {
  const seen = new Set(existing.map(sameKey))
  const tasks: MentorTaskV1[] = []
  items.forEach((item, index) => {
    const key = sameKey(item)
    if (seen.has(key) || existing.length + tasks.length >= MAX_FEEDBACK_ITEMS) return
    seen.add(key)
    const sectionId = item.sectionId ?? locateFeedback(manuscript, item)
    tasks.push({ id: `mentor-${now.toString(36)}-${index}`, text: item.text, done: false, origin: item.origin, ...(sectionId ? { sectionId } : {}), ...(item.anchor ? { anchor: item.anchor } : {}), ...(item.author ? { author: item.author } : {}), ...(item.suggestion ? { suggestion: item.suggestion } : {}) })
  })
  return tasks
}

/**
 * Je li se tekst na koji je komentar vezan promijenio: 'izmijenjeno' kad ga u radu više nema (znak da je student
 * na tom mjestu radio, ne dokaz da je primjedba riješena), 'nepromijenjeno' kad je još tu, null bez teksta iz Worda.
 */
export function anchorStatus(manuscript: Pick<ManuscriptV1, 'sections'>, task: Pick<MentorTaskV1, 'anchor'>): 'izmijenjeno' | 'nepromijenjeno' | null {
  if (!task.anchor || fold(task.anchor).length < 4) return null
  const anchor = fold(task.anchor)
  return sectionTexts(manuscript).some((section) => section.text.includes(anchor)) ? 'nepromijenjeno' : 'izmijenjeno'
}

/**
 * Uputa za Katedrin prijedlog izmjene po jednoj primjedbi (Val 9, provedba po zamjerci). Ide u polje za pitanje kao
 * "Poboljšaj"; student je može urediti, zahtjev šalje sam, a prijedlog ulazi u rad tek kad ga prihvati.
 */
export function mentorFixInstruction(task: Pick<MentorTaskV1, 'text' | 'anchor' | 'suggestion'>): string {
  const anchor = task.anchor ? ` Odnosi se na dio: "${task.anchor.length > 200 ? `${task.anchor.slice(0, 200)}…` : task.anchor}".` : ''
  return `Mentorova primjedba: "${task.text}".${task.suggestion ? ` Zadatak: "${task.suggestion}".` : ''}${anchor} Promijeni samo ono što primjedba traži, ostatak teksta ostavi kako jest.`
}

/** Učitani zadaci iz pohrane: neispravni zapisi ispadaju, poznata polja se zadržavaju. */
export function readMentorTasks(value: unknown): MentorTaskV1[] {
  if (!Array.isArray(value)) return []
  const tasks: MentorTaskV1[] = []
  for (const entry of value.slice(0, MAX_FEEDBACK_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    if (typeof record.id !== 'string' || typeof record.text !== 'string' || !record.text.trim()) continue
    const origin = record.origin === 'word' || record.origin === 'tekst' || record.origin === 'rucno' || record.origin === 'slika' ? record.origin : undefined
    tasks.push({
      id: record.id,
      text: record.text.slice(0, MAX_FEEDBACK_CHARS),
      done: record.done === true,
      ...(typeof record.sectionId === 'string' ? { sectionId: record.sectionId } : {}),
      ...(typeof record.anchor === 'string' && record.anchor ? { anchor: record.anchor.slice(0, MAX_ANCHOR_CHARS) } : {}),
      ...(typeof record.author === 'string' && record.author ? { author: record.author.slice(0, 200) } : {}),
      ...(typeof record.suggestion === 'string' && record.suggestion ? { suggestion: record.suggestion.slice(0, 500) } : {}),
      ...(origin ? { origin } : {}),
    })
  }
  return tasks
}
