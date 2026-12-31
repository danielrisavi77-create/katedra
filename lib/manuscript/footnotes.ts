// Fusnote u rukopisu: čvor `footnote` (inline, atom) s tekstom bilješke u `attrs.text`.
// U tekstualnom obliku rukopisa (documentText, prijedlozi modela, polje za uređivanje) fusnota
// se piše kao ^[tekst bilješke] odmah iza riječi ili interpunkcije, kao inline bilješka u Pandocu.
// Isti zapis se pri pretvorbi teksta u rukopis vraća u čvor, pa obilazak tekst > rukopis > tekst
// ne gubi bilješke. Word izvoz od čvora radi pravu Wordovu fusnotu (docx-document.ts).
import type { ManuscriptSectionV1, TiptapNode } from './types'

export const FOOTNOTE_NODE = 'footnote'
/** Isto kao gornja granica atributa u backup-validation.ts: dulja bilješka ne bi prošla ponovno učitavanje. */
export const MAX_FOOTNOTE_CHARS = 2_000

const INLINE_NOTE = /\^\[([^[\]\n]+)\]/g

export function footnoteNode(text: string): TiptapNode {
  return { type: FOOTNOTE_NODE, attrs: { text: text.trim().slice(0, MAX_FOOTNOTE_CHARS) } }
}

export function isFootnote(node: TiptapNode | null | undefined): boolean {
  return node?.type === FOOTNOTE_NODE
}

/** Tekst bilješke; prazan kad čvor nije fusnota ili nema teksta. */
export function footnoteText(node: TiptapNode | null | undefined): string {
  if (!isFootnote(node)) return ''
  const text = node?.attrs?.text
  return typeof text === 'string' ? text.trim() : ''
}

/** Tekstualni zapis fusnote za documentText i prijedloge modela. */
export function inlineFootnote(text: string): string {
  return `^[${text.replace(/[[\]\n]/g, ' ').trim()}]`
}

/**
 * Tekst odlomka u inline čvorove: ^[...] postaje fusnota, ostalo tekst s istim oznakama.
 * Prazna bilješka ^[ ] ostaje običan tekst, da se ništa tiho ne izgubi.
 */
export function inlineNodesWithFootnotes(text: string, marks?: TiptapNode['marks']): TiptapNode[] {
  const out: TiptapNode[] = []
  const pushText = (value: string) => {
    if (!value) return
    out.push(marks?.length ? { type: 'text', text: value, marks } : { type: 'text', text: value })
  }
  let last = 0
  for (const match of text.matchAll(INLINE_NOTE)) {
    const note = match[1].trim()
    if (!note) continue
    pushText(text.slice(last, match.index))
    out.push(footnoteNode(note))
    last = (match.index ?? 0) + match[0].length
  }
  pushText(text.slice(last))
  return out
}

/** Tekst razdijeljen na obične dijelove i bilješke ^[...], za prikaz teksta koji tek nastaje. */
export function splitInlineFootnotes(text: string): Array<{ text: string; note?: undefined } | { text?: undefined; note: string }> {
  return inlineNodesWithFootnotes(text).map((node) => isFootnote(node) ? { note: footnoteText(node) } : { text: node.text || '' })
}

/** Tekst bez zapisa fusnota ^[...], npr. za prepoznavanje brojčanog stupca tablice. */
export function withoutFootnotes(text: string): string {
  return splitInlineFootnotes(text).map((chunk) => chunk.text ?? '').join('')
}

/** Bilješke u ćelijama i retku izvora prikaza (tablica, grafikon, dijagram, slika), gdje stoje kao zapis ^[...] u atributima. */
function displayFootnotes(attrs: TiptapNode['attrs']): string[] {
  const cells = Array.isArray(attrs?.rows) ? attrs.rows.flat() : []
  return [...cells, attrs?.source].flatMap((value) => (typeof value === 'string' ? splitInlineFootnotes(value).flatMap((chunk) => (chunk.note !== undefined ? [chunk.note] : [])) : []))
}

/** Sve bilješke dokumenta redom kojim se pojavljuju. */
export function collectFootnotes(node: TiptapNode | null | undefined): string[] {
  if (!node) return []
  if (isFootnote(node)) return [footnoteText(node)].filter(Boolean)
  if (!node.content && typeof node.attrs?.source === 'string') return displayFootnotes(node.attrs)
  return (node.content || []).flatMap(collectFootnotes)
}

/**
 * Fusnote rada ispred zadane sekcije, redom sekcija. Za sekciju s novim nacrtom (`drafts`, tekst sa zapisom ^[...])
 * vrijedi nacrt, inače spremljeni sadržaj. Služi provjeri "prvo puni pa skraćeni oblik" preko granice poglavlja.
 */
export function priorFootnotes(
  sections: readonly Pick<ManuscriptSectionV1, 'id' | 'order' | 'content'>[],
  sectionId: string,
  drafts: Readonly<Record<string, string>> = {},
): string[] {
  const ordered = [...sections].sort((a, b) => a.order - b.order)
  const index = ordered.findIndex((section) => section.id === sectionId)
  if (index < 0) return []
  return ordered.slice(0, index).flatMap((section) => {
    const draft = drafts[section.id]
    if (draft === undefined) return collectFootnotes(section.content)
    return splitInlineFootnotes(draft).flatMap((chunk) => (chunk.note !== undefined ? [chunk.note] : []))
  })
}

/**
 * Izgleda li bilješka kao navod izvora, a ne kao objašnjenje: "Prezime, Ime, Naslov, 2020", "ibid.", "nav. dj.". Služi samo
 * upozorenju u dijalogu kad rad citira u tekstu; ne mijenja bilješku i ne sprječava spremanje.
 */
export function looksLikeCitation(note: string): boolean {
  const text = note.trim()
  if (/^(?:ibid|isto\b)|\b(?:nav\.\s*dj|op\.\s*cit)\./iu.test(text)) return true
  return text.length <= 300 && /^\p{Lu}[\p{L}'’-]+(?:,\s+(?:\p{Lu}[\p{L}.]*|i\b|str\.)|\s*\(\s*(?:1[5-9]|20)\d{2})/u.test(text) && /\b(?:1[5-9]|20)\d{2}[a-z]?\b/.test(text)
}
