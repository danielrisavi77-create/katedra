// Content import only: turns the text/structure of a student's own .docx into editable
// manuscript sections. It never inspects or certifies Word formatting; that stays with Lekta.
import { PREAMBLE_TITLE } from '../academic/section-roles'
import { footnoteNode, MAX_FOOTNOTE_CHARS } from './footnotes'
import { attachDisplayData } from './display-data'
import { tableData, tableNode } from './tables'
import { countDocumentWords, createSection, emptyDocument } from './model'
import type { ManuscriptSectionKind, ManuscriptSectionV1, ManuscriptV1, TiptapNode } from './types'

// Mirrors the material limits (lib/docx/validation.js and lib/materials/extractors.ts). They are
// repeated here because those modules pull in Node-only code that must not reach the browser bundle.
export const DOCX_IMPORT_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxTextChars: 250_000,
  maxSections: 80,
} as const

/** Gornja granica rukopisa iz `backup-validation.ts`; rukopis iznad nje se ne može ponovno učitati. */
export const MANUSCRIPT_MAX_SECTIONS = 100

/** Dodavanje ne smije prijeći granicu cijelog rukopisa, iako svaki uvoz zasebno prolazi. */
export function canAppendImportedSections(manuscript: ManuscriptV1, imported: ManuscriptSectionV1[]): boolean {
  return manuscript.sections.length + imported.length <= MANUSCRIPT_MAX_SECTIONS
}

export const DOCX_IMPORT_MEDIA_NOTE = 'Slike nisu uvezene; ostaju u tvom Word dokumentu.'
export const DOCX_IMPORT_NOTES_NOTE = 'Neke fusnote nisu uvezene jer im nedostaje tekst; provjeri ih u svom Word dokumentu.'
const FALLBACK_TITLE = 'Uvezeni tekst'

export type DocxImportFailure = 'extension' | 'too_large' | 'empty' | 'too_long' | 'too_many_sections' | 'unreadable'

export const DOCX_IMPORT_ERRORS: Record<DocxImportFailure, string> = {
  extension: 'Odaberi Word dokument u .docx formatu.',
  too_large: 'Word dokument mora biti manji od 20 MB.',
  empty: 'U dokumentu nema teksta koji bi se mogao uvesti.',
  too_long: 'Dokument je predug za uvoz (više od 250.000 znakova). Uvezi ga po dijelovima.',
  too_many_sections: 'Dokument ima previše poglavlja za uvoz (najviše 80 naslova prve razine).',
  unreadable: 'Word dokument nije moguće pročitati. Provjeri je li ispravan .docx.',
}

export type DocxImportResult =
  | { ok: true; sections: ManuscriptSectionV1[]; notes: string[]; wordCount: number; text: string }
  | { ok: false; reason: DocxImportFailure }

export function validateDocxImportFile(file: { name: string; size: number }): { ok: true } | { ok: false; reason: DocxImportFailure } {
  if (!/\.docx$/i.test(file.name)) return { ok: false, reason: 'extension' }
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > DOCX_IMPORT_LIMITS.maxBytes) return { ok: false, reason: 'too_large' }
  return { ok: true }
}

// Style names are matched on the English/Croatian names Word stores; unknown styles stay paragraphs.
export const DOCX_IMPORT_STYLE_MAP = [
  "p[style-name='Title'] => !",
  "p[style-name='Subtitle'] => !",
  "p[style-name='Naslov'] => !",
  "p[style-name='Podnaslov'] => !",
  "p[style-name='Naslov 1'] => h1:fresh",
  "p[style-name='Naslov 2'] => h2:fresh",
  "p[style-name='Naslov 3'] => h3:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh",
  "p[style-name='Block Text'] => blockquote > p:fresh",
  "p[style-name='Citat'] => blockquote > p:fresh",
  "p[style-name='Istaknuti citat'] => blockquote > p:fresh",
]

type MammothLike<T> = { images: { imgElement: (fn: () => Promise<{ src: string }>) => T } }

/** Options shared by the browser import and the tests, so both parse the same HTML shape. */
export function docxMammothOptions<T>(mammoth: MammothLike<T>) {
  return {
    styleMap: DOCX_IMPORT_STYLE_MAP,
    convertImage: mammoth.images.imgElement(async () => ({ src: '' })),
  }
}

function normalizeTitle(title: string): string {
  return title
    .toLocaleLowerCase('hr-HR')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/^\s*(?:\d+(?:\.\d+)*[.)]?|[ivxlc]+[.)])[\s\-–—]+(?=[a-z])/, '')
    .replace(/^\s*\d+(?:\.\d+)*[.)]?(?=[a-z])/, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const REFERENCES_TITLES = new Set(['literatura', 'bibliografija', 'popis literature', 'popis literature i izvora', 'literatura i izvori', 'izvori i literatura', 'izvori', 'reference', 'references', 'bibliography'])
const CONCLUSION_TITLES = new Set(['zakljucak', 'zakljucna razmatranja', 'zakljucna rasprava', 'zakljucna razmatranja i preporuke', 'conclusion'])
const FRONTMATTER_TITLES = new Set(['uvod', 'sazetak', 'uvodna rijec', 'predgovor', 'introduction', 'abstract', 'summary'])

/** Same defaults as createManuscript: Uvod is 'frontmatter', Zaključak 'conclusion', Literatura 'references'. */
export function sectionKindForTitle(title: string): ManuscriptSectionKind {
  const key = normalizeTitle(title)
  if (REFERENCES_TITLES.has(key)) return 'references'
  if (CONCLUSION_TITLES.has(key)) return 'conclusion'
  if (FRONTMATTER_TITLES.has(key)) return 'frontmatter'
  return 'chapter'
}

type Mark = { type: 'bold' | 'italic' }
type Draft = { title: string; blocks: TiptapNode[]; kind?: ManuscriptSectionKind }
/** `notes`: barem jedna bilješka nije uvezena; `noteTexts`: tekst bilježaka po id-u sidra (footnote-1, endnote-2). */
type ParseState = { media: boolean; images: number; notes: boolean; noteTexts: Map<string, string> }

const NBSP = / /g

function inlineNodes(node: Node, marks: Mark[], state: ParseState): TiptapNode[] {
  const out: TiptapNode[] = []
  node.childNodes.forEach((child) => {
    if (child.nodeType === 3) {
      const text = (child.textContent || '').replace(NBSP, ' ')
      if (text) out.push(marks.length ? { type: 'text', text, marks: marks.map((mark) => ({ type: mark.type })) } : { type: 'text', text })
      return
    }
    if (child.nodeType !== 1) return
    const el = child as Element
    const tag = el.tagName.toLowerCase()
    if (tag === 'img') { state.images += 1; return }
    if (tag === 'br') { out.push({ type: 'hardBreak' }); return }
    if (tag === 'sup' && el.querySelector('a[href^="#footnote"], a[href^="#endnote"]')) {
      // Wordova fusnota ili bilješka na kraju postaje fusnota rukopisa; bez teksta ostaje napomena.
      const id = (el.querySelector('a[href^="#footnote"], a[href^="#endnote"]')?.getAttribute('href') || '').slice(1)
      const text = state.noteTexts.get(id)
      if (text) out.push(footnoteNode(text))
      else state.notes = true
      return
    }
    const next = tag === 'strong' || tag === 'b' ? withMark(marks, 'bold')
      : tag === 'em' || tag === 'i' ? withMark(marks, 'italic')
        : marks
    out.push(...inlineNodes(el, next, state))
  })
  return mergeText(out)
}

function withMark(marks: Mark[], type: Mark['type']): Mark[] {
  return marks.some((mark) => mark.type === type) ? marks : [...marks, { type }]
}

function mergeText(nodes: TiptapNode[]): TiptapNode[] {
  const merged: TiptapNode[] = []
  for (const node of nodes) {
    const last = merged[merged.length - 1]
    if (last && last.type === 'text' && node.type === 'text' && JSON.stringify(last.marks || []) === JSON.stringify(node.marks || [])) {
      last.text = `${last.text}${node.text}`
    } else merged.push({ ...node })
  }
  return merged
}

function trimInline(nodes: TiptapNode[]): TiptapNode[] {
  const result = nodes.map((node) => ({ ...node }))
  while (result.length && result[0].type === 'text' && !(result[0].text || '').trimStart()) result.shift()
  while (result.length && result[result.length - 1].type === 'text' && !(result[result.length - 1].text || '').trimEnd()) result.pop()
  if (result[0]?.type === 'text') result[0].text = (result[0].text || '').trimStart()
  const last = result[result.length - 1]
  if (last?.type === 'text') last.text = (last.text || '').trimEnd()
  return result
}

function paragraphFrom(el: Element, state: ParseState): TiptapNode | null {
  const content = trimInline(inlineNodes(el, [], state))
  return content.length ? { type: 'paragraph', content } : null
}

function listNode(el: Element, state: ParseState): TiptapNode | null {
  const items: TiptapNode[] = []
  el.childNodes.forEach((child) => {
    if (child.nodeType !== 1 || (child as Element).tagName.toLowerCase() !== 'li') return
    const li = child as Element
    const inline = document_fragment_inline(li, state)
    const content: TiptapNode[] = []
    const lead = trimInline(inline)
    if (lead.length) content.push({ type: 'paragraph', content: lead })
    li.querySelectorAll(':scope > ul, :scope > ol').forEach((nested) => {
      const list = listNode(nested, state)
      if (list) content.push(list)
    })
    if (content.length) items.push({ type: 'listItem', content })
  })
  if (!items.length) return null
  return { type: el.tagName.toLowerCase() === 'ol' ? 'orderedList' : 'bulletList', content: items }
}

// Inline content of an <li>, skipping nested lists (handled separately).
function document_fragment_inline(li: Element, state: ParseState): TiptapNode[] {
  const clone = li.cloneNode(true) as Element
  clone.querySelectorAll('ul, ol').forEach((nested) => nested.remove())
  // mammoth can wrap list text in <p>; flatten so it is one paragraph.
  return inlineNodes(clone, [], state)
}

/** Tekst bilježaka iz mammothovih popisa na kraju (li#footnote-N, li#endnote-N), bez povratne poveznice. */
function collectNoteTexts(body: HTMLElement): Map<string, string> {
  const texts = new Map<string, string>()
  body.querySelectorAll('li[id^="footnote-"], li[id^="endnote-"]').forEach((li) => {
    const clone = li.cloneNode(true) as Element
    clone.querySelectorAll('a[href^="#footnote-ref"], a[href^="#endnote-ref"]').forEach((back) => back.remove())
    const text = (clone.textContent || '').replace(NBSP, ' ').replace(/\s+/g, ' ').trim()
    if (text) texts.set(li.getAttribute('id') || '', text.slice(0, MAX_FOOTNOTE_CHARS))
  })
  return texts
}

function isNotesList(el: Element): boolean {
  const id = el.querySelector('li')?.getAttribute('id') || ''
  return /^(footnote|endnote)-/.test(id)
}

function blocksFrom(el: Element, state: ParseState, push: (block: TiptapNode) => void, startSection: (title: string) => void): void {
  const tag = el.tagName.toLowerCase()
  if (tag === 'h1') {
    const title = (el.textContent || '').replace(NBSP, ' ').replace(/\s+/g, ' ').trim()
    if (title) startSection(title)
    return
  }
  if (/^h[2-6]$/.test(tag)) {
    const content = trimInline(inlineNodes(el, [], state))
    if (content.length) push({ type: 'heading', attrs: { level: tag === 'h2' ? 2 : 3 }, content })
    return
  }
  if (tag === 'p') {
    const paragraph = paragraphFrom(el, state)
    if (paragraph) push(paragraph)
    return
  }
  if (tag === 'ul' || tag === 'ol') {
    // Popis bilježaka je već pretvoren u fusnote uz svoja sidra.
    if (isNotesList(el)) return
    const list = listNode(el, state)
    if (list) push(list)
    return
  }
  if (tag === 'blockquote') {
    const content: TiptapNode[] = []
    el.querySelectorAll(':scope > p').forEach((p) => { const paragraph = paragraphFrom(p, state); if (paragraph) content.push(paragraph) })
    if (!content.length) { const paragraph = paragraphFrom(el, state); if (paragraph) content.push(paragraph) }
    if (content.length) push({ type: 'blockquote', content })
    return
  }
  if (tag === 'table') {
    // Wordova tablica postaje tablica rukopisa (tekst ćelija); natpis i izvor oko nje spaja attachTableCaptions.
    const rows = Array.from(el.querySelectorAll('tr')).map((tr) => Array.from(tr.querySelectorAll('th, td')).map((td) => (td.textContent || '').replace(NBSP, ' ')))
    const node = rows.length ? tableNode({ caption: '', source: '', rows }) : null
    if (node && tableData(node)) push(node)
    else state.media = true
    return
  }
  if (tag === 'img') { state.images += 1; return }
  // Unknown wrapper: descend so no text is silently lost.
  Array.from(el.children).forEach((child) => blocksFrom(child, state, push, startSection))
}

const inlineTextOf = (node: TiptapNode | undefined): string => (node?.content || []).map((child) => child.text || '').join('').trim()

/**
 * Natpis iznad tablice ("Tablica 3. Udio ...") i redak izvora ispod nje ("Izvor: DZS") postaju dio tablice,
 * da se u izvozu ne udvostruče. Odlomci koji tako ne izgledaju ostaju gdje jesu.
 */
export function attachTableCaptions(blocks: TiptapNode[]): TiptapNode[] {
  const out: TiptapNode[] = []
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    const data = tableData(block)
    if (!data) { out.push(block); continue }
    const previous = out[out.length - 1]
    const caption = previous?.type === 'paragraph' ? /^(?:Tablica|Tabela)\s+\d+(?:\.\d+)*\.?\s*[:.]?\s*(.*)$/.exec(inlineTextOf(previous)) : null
    if (caption) out.pop()
    const next = blocks[index + 1]
    const source = next?.type === 'paragraph' ? /^Izvor\s*:\s*(.*)$/.exec(inlineTextOf(next)) : null
    if (source) index += 1
    out.push(tableNode({ ...data, caption: caption?.[1] ?? data.caption, source: source?.[1] ?? data.source }))
  }
  return out
}

/** Pure conversion of mammoth HTML into manuscript sections (Tiptap JSON content). */
export function docxHtmlToImport(html: string, { now = new Date().toISOString(), displays = new Map() }: { now?: string; displays?: ReadonlyMap<string, TiptapNode> } = {}): DocxImportResult {
  let body: HTMLElement
  try {
    body = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body
  } catch {
    return { ok: false, reason: 'unreadable' }
  }

  const state: ParseState = { media: false, images: 0, notes: false, noteTexts: collectNoteTexts(body) }
  const drafts: Draft[] = []
  const preamble: TiptapNode[] = []
  let current: Draft | null = null
  const push = (block: TiptapNode) => { if (current) current.blocks.push(block); else preamble.push(block) }
  const startSection = (title: string) => { current = { title, blocks: [] }; drafts.push(current) }

  Array.from(body.children).forEach((el) => blocksFrom(el, state, push, startSection))

  if (preamble.length && !drafts.length) drafts.push({ title: FALLBACK_TITLE, blocks: preamble })
  else if (preamble.length) drafts.unshift({ title: PREAMBLE_TITLE, blocks: preamble, kind: 'frontmatter' })

  if (drafts.length > DOCX_IMPORT_LIMITS.maxSections) return { ok: false, reason: 'too_many_sections' }

  let restored = 0
  const sections = drafts.map((draft, order): ManuscriptSectionV1 => {
    const kind = draft.kind ?? sectionKindForTitle(draft.title)
    const section = createSection({ title: draft.title, order, kind, now })
    if (draft.blocks.length) {
      const attached = attachDisplayData(attachTableCaptions(draft.blocks), displays)
      restored += attached.restored
      section.content = { type: 'doc', content: attached.blocks }
      section.status = 'draft'
    } else section.content = emptyDocument()
    return section
  })

  const text = sections.map((section) => `${section.title}\n${textOf(section.content)}`).join('\n\n').trim()
  const wordCount = sections.reduce((sum, section) => sum + countDocumentWords(section.content), 0)
  if (!wordCount) return { ok: false, reason: 'empty' }
  if (text.length > DOCX_IMPORT_LIMITS.maxTextChars) return { ok: false, reason: 'too_long' }

  const notes: string[] = []
  // Grafikon i dijagram iz Katedre vraćaju se iz podataka, pa njihova slika nije izgubljena.
  if (state.media || state.images > restored) notes.push(DOCX_IMPORT_MEDIA_NOTE)
  if (state.notes) notes.push(DOCX_IMPORT_NOTES_NOTE)
  return { ok: true, sections, notes, wordCount, text }
}

function textOf(node: TiptapNode): string {
  if (typeof node.text === 'string') return node.text
  const separator = node.type === 'doc' || node.type === 'listItem' || node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'blockquote' ? '\n' : ''
  return (node.content || []).map(textOf).join(separator)
}

export type ImportMode = 'replace' | 'append'

export function manuscriptHasContent(manuscript: ManuscriptV1): boolean {
  return manuscript.sections.some((section) => countDocumentWords(section.content) > 0)
}

/** Replace swaps all sections; append adds them after the existing ones. Sources and meta are kept. */
export function applyImportedSections(
  manuscript: ManuscriptV1,
  imported: ManuscriptSectionV1[],
  mode: ImportMode,
  now = new Date().toISOString(),
): ManuscriptV1 {
  if (!imported.length) return manuscript
  if (mode === 'append' && !canAppendImportedSections(manuscript, imported)) return manuscript
  if (mode === 'replace') {
    const sections = imported.map((section, order) => ({ ...section, order }))
    return { ...manuscript, sections, activeSectionId: sections[0].id, updatedAt: now }
  }
  const taken = new Set(manuscript.sections.map((section) => section.kind))
  const appended = imported.map((section, index) => ({
    ...section,
    // One conclusion/references section is enough; extra ones become ordinary chapters.
    kind: (section.kind === 'conclusion' || section.kind === 'references') && taken.has(section.kind) ? 'chapter' as const : section.kind,
    order: manuscript.sections.length + index,
  }))
  return { ...manuscript, sections: [...manuscript.sections, ...appended], activeSectionId: appended[0].id, updatedAt: now }
}
