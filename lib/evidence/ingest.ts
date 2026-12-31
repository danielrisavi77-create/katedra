// Ekstrakcija dokaza u pregledniku (PDF, txt, md, docx). Bajtovi izvora ne napustaju uredaj.
import { trimDoi } from '../academic/doi'
import { acceptTrackedMoves } from '../docx/tracked-changes.mjs'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { EVIDENCE_LIMITS, EvidenceIngestError, type EvidenceHints, type EvidencePassage, type EvidenceSourceRecord, type PageKind } from './types'
import { pageOffset } from './page-labels'
import { normalizeText, stableHash } from './text'

const MAX_PASSAGE_CHARS = 1200

export function passageId(sourceId: string, pageLabel: string | null, passage: number, text: string): string {
  return `ev_${stableHash(`${sourceId}|${pageLabel ?? ''}|${passage}|${text}`)}`
}

/** Dijeli normalizirani tekst na odlomke po praznim redcima; predugacke rezemo po recenicama (deterministicki). */
export function splitParagraphs(raw: string): string[] {
  const out: string[] = []
  for (const block of normalizeText(raw).split(/\n\s*\n/)) {
    const text = block.replace(/\s*\n\s*/g, ' ').replace(/ {2,}/g, ' ').trim()
    if (!text) continue
    if (text.length <= MAX_PASSAGE_CHARS) { out.push(text); continue }
    let chunk = ''
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      if (chunk && chunk.length + sentence.length + 1 > MAX_PASSAGE_CHARS) { out.push(chunk); chunk = '' }
      chunk = chunk ? `${chunk} ${sentence}` : sentence
      while (chunk.length > MAX_PASSAGE_CHARS * 1.5) { out.push(chunk.slice(0, MAX_PASSAGE_CHARS)); chunk = chunk.slice(MAX_PASSAGE_CHARS) }
    }
    if (chunk) out.push(chunk)
  }
  return out
}

interface PageInput { label: string | null; paragraphs: string[]; /** Naslovi odjeljaka web stranice, redom odlomaka. */ sections?: Array<string | null> }

function buildPassages(sourceId: string, pages: PageInput[], pageKind: PageKind): EvidencePassage[] {
  const passages: EvidencePassage[] = []
  let offset = 0
  let running = 0
  for (const page of pages) {
    let n = 0
    for (const [at, text] of page.paragraphs.entries()) {
      n += 1
      running += 1
      const number = page.label === null ? running : n
      const charStart = offset
      const charEnd = offset + text.length
      offset = charEnd + 2
      passages.push({ id: passageId(sourceId, page.label, number, text), sourceId, pageLabel: page.label, pageKind, passage: number, text, ...(page.sections ? { webSection: page.sections[at] ?? null } : {}), charStart, charEnd })
    }
  }
  return passages
}

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)/i
const YEAR_RE = /\b(19[5-9]\d|20[0-3]\d)\b/

export function extractHints(paragraphs: string[], meta?: { title?: string; author?: string }): EvidenceHints {
  const head = paragraphs.slice(0, 12)
  const joined = head.join('\n')
  const hints: EvidenceHints = {}
  const doi = DOI_RE.exec(joined)
  if (doi) hints.doi = trimDoi(doi[1])
  const year = YEAR_RE.exec(joined)
  if (year) hints.year = year[1]
  const metaTitle = meta?.title?.trim()
  const firstShort = head.find((p) => p.length >= 8 && p.length <= 220)
  const title = metaTitle && metaTitle.length >= 4 && !/\.(pdf|docx?|tex)$/i.test(metaTitle) ? metaTitle : firstShort
  if (title) hints.title = title.slice(0, 220)
  const metaAuthor = meta?.author?.trim()
  if (metaAuthor) hints.authors = metaAuthor.slice(0, 200)
  else {
    const idx = firstShort ? head.indexOf(firstShort) : -1
    const next = idx >= 0 ? head[idx + 1] : undefined
    if (next && next.length <= 120 && !/\d{3,}/.test(next)) hints.authors = next
  }
  return hints
}

export function ingestText(sourceId: string, fileName: string, raw: string, now = new Date()): EvidenceSourceRecord {
  const paragraphs = splitParagraphs(raw)
  if (!paragraphs.length) throw new EvidenceIngestError('empty', 'Izvor ne sadrzi tekst.')
  const textChars = paragraphs.reduce((sum, p) => sum + p.length, 0)
  if (textChars > EVIDENCE_LIMITS.maxTextChars) throw new EvidenceIngestError('too_much_text', 'Izvor je preopsezan (preko 2 MB teksta).')
  const passages = buildPassages(sourceId, [{ label: null, paragraphs }], 'none')
  return { sourceId, fileName, pageCount: 0, pageKind: 'none', hints: extractHints(paragraphs), passages, textChars, ingestedAt: now.toISOString() }
}

/**
 * Web stranica: odlomci s naslovom odjeljka, bez stranica (pageKind none). Čuvaju se samo odlomci i metapodaci, ne HTML.
 * `blocks` daje lib/server/sources/html-text.ts.
 */
export function recordFromWebPage(
  sourceId: string,
  page: { url: string; title: string | null; blocks: ReadonlyArray<{ section: string | null; text: string }> },
  options: { now?: Date; maxTextChars?: number } = {},
): EvidenceSourceRecord {
  const paragraphs: string[] = []
  const sections: Array<string | null> = []
  for (const block of page.blocks) for (const text of splitParagraphs(block.text)) { paragraphs.push(text); sections.push(block.section) }
  if (!paragraphs.length) throw new EvidenceIngestError('empty', 'Stranica ne sadrzi tekst.')
  const textChars = paragraphs.reduce((sum, p) => sum + p.length, 0)
  if (textChars > Math.min(options.maxTextChars ?? EVIDENCE_LIMITS.maxTextChars, EVIDENCE_LIMITS.maxTextChars)) throw new EvidenceIngestError('too_much_text', 'Stranica je preopsezna.')
  const accessedAt = (options.now ?? new Date()).toISOString()
  return {
    sourceId, fileName: 'web-stranica.html', pageCount: 0, pageKind: 'none',
    hints: page.title ? { title: page.title.slice(0, 220) } : {},
    passages: buildPassages(sourceId, [{ label: null, paragraphs, sections }], 'none'),
    textChars, ingestedAt: accessedAt, web: { url: page.url, title: page.title, accessedAt },
  }
}

export interface PdfTextItem { str: string; transform?: number[]; hasEOL?: boolean; height?: number; width?: number }

/** Slaze stavke jedne PDF stranice u odlomke: novi redak po promjeni y, novi odlomak kad je razmak veci od 1.5x tipicnog. */
export function pdfItemsToParagraphs(items: PdfTextItem[]): string[] {
  const lines: Array<{ y: number; text: string; endX: number | null }> = []
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    const y = item.transform?.[5] ?? 0
    const x = item.transform?.[4]
    const endX = typeof x === 'number' && typeof item.width === 'number' ? x + item.width : null
    const last = lines[lines.length - 1]
    if (last && Math.abs(last.y - y) <= 2) {
      const size = Math.abs(item.transform?.[3] ?? item.height ?? 0) || 10
      const hasWhitespace = /\s$/.test(last.text) || /^\s/.test(item.str)
      // Razmak samo kad je prazan hod izmedu stavki > ~0.2 x velicina fonta (inace je rijec razlomljena na stavke).
      const gapped = last.endX !== null && typeof x === 'number' ? x - last.endX > 0.2 * size : true
      last.text += (last.text && item.str && !hasWhitespace && gapped ? ' ' : '') + item.str
      last.endX = endX
    } else if (item.str.trim() || !last) lines.push({ y, text: item.str, endX })
  }
  const cleaned = lines.map((l) => ({ y: l.y, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text)
  if (!cleaned.length) return []
  const gaps: number[] = []
  for (let i = 1; i < cleaned.length; i += 1) { const g = Math.abs(cleaned[i - 1].y - cleaned[i].y); if (g > 0) gaps.push(g) }
  const sorted = [...gaps].sort((a, b) => a - b)
  const quartile = sorted.length ? sorted[Math.floor(sorted.length / 4)] : 0
  const sizes = items.map((i) => Math.abs(i.transform?.[3] ?? i.height ?? 0)).filter((h) => h > 0).sort((a, b) => a - b)
  const fontSize = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0
  // Tipican razmak redaka: nizi kvartil razmaka, ogranicen visinom fonta (za odlomke od po jednog retka).
  const typical = fontSize > 0 && quartile > 0 ? Math.min(quartile, fontSize * 1.6) : quartile
  let text = cleaned[0].text
  for (let i = 1; i < cleaned.length; i += 1) {
    const gap = Math.abs(cleaned[i - 1].y - cleaned[i].y)
    if (typical > 0 && gap > typical * 1.5) text += `\n\n${cleaned[i].text}`
    else if (text.endsWith('-') && /^[a-zà-žđ]/i.test(cleaned[i].text)) text = text.slice(0, -1) + cleaned[i].text
    else text += ` ${cleaned[i].text}`
  }
  return splitParagraphs(text)
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
let pdfjsPromise: Promise<PdfJs> | null = null

function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((mod) => {
      // U pregledniku worker ide kao zaseban modul (Turbopack/webpack ga bundlaju preko new URL).
      // U Nodeu/jsdomu pdfjs sam koristi "fake worker" u istoj niti.
      if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && !mod.GlobalWorkerOptions.workerSrc) {
        mod.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString()
      }
      return mod
    })
  }
  return pdfjsPromise
}

/** Sirove stavke teksta PDF-a (po stranici), oznake stranica i metapodaci: ulaz za recordFromPdfPages. */
export interface PdfPagesInput {
  pages: PdfTextItem[][]
  labels: string[] | null
  meta?: { title?: string; author?: string }
}

/**
 * Cista obrada izvucenih stavki u EvidenceSourceRecord. Dijele je preglednik (ingestPdf) i posluzitelj,
 * gdje pdfjs radi u izoliranoj niti (lib/materials/extraction-worker.mjs) pa ovamo stizu samo stavke.
 */
export function recordFromPdfPages(
  sourceId: string,
  fileName: string,
  input: PdfPagesInput,
  options: { now?: Date; maxTextChars?: number } = {},
): EvidenceSourceRecord {
  const numPages = input.pages.length
  if (numPages > EVIDENCE_LIMITS.maxPages) throw new EvidenceIngestError('too_many_pages', `PDF ima vise od ${EVIDENCE_LIMITS.maxPages} stranica.`)
  const maxText = Math.min(options.maxTextChars ?? EVIDENCE_LIMITS.maxTextChars, EVIDENCE_LIMITS.maxTextChars)
  const labels = input.labels
  const hasLabels = Array.isArray(labels) && labels.length === numPages
  const pages: PageInput[] = []
  let total = 0
  for (let i = 0; i < numPages; i += 1) {
    const paragraphs = pdfItemsToParagraphs(input.pages[i])
    total += paragraphs.reduce((s, p) => s + p.length, 0)
    if (total > maxText) throw new EvidenceIngestError('too_much_text', `Izvor je preopsezan (preko ${Math.round(maxText / 1_000_000 * 10) / 10} MB teksta).`)
    pages.push({ label: hasLabels ? (labels as string[])[i] || String(i + 1) : String(i + 1), paragraphs })
  }
  // PDF bez oznaka stranica: tiskani broj iz zaglavlja ili podnožja, kad ga nosi većina stranica.
  const offset = hasLabels ? null : pageOffset(pages.map((page) => page.paragraphs))
  if (offset !== null) pages.forEach((page, index) => { page.label = String(index + 1 + offset) })
  const pageKind: PageKind = hasLabels || offset !== null ? 'printed' : 'physical'
  if (!total) throw new EvidenceIngestError('empty', 'PDF nema tekstualni sloj (skeniran?). OCR nije podrzan.')
  const firstParagraphs = pages.slice(0, 2).flatMap((p) => p.paragraphs)
  return {
    sourceId, fileName, pageCount: numPages, pageKind,
    hints: extractHints(firstParagraphs, input.meta ?? {}),
    passages: buildPassages(sourceId, pages, pageKind),
    textChars: total, ingestedAt: (options.now ?? new Date()).toISOString(),
  }
}

export interface IngestProgress { page: number; total: number }

export async function ingestPdf(
  sourceId: string,
  fileName: string,
  bytes: ArrayBuffer | Uint8Array,
  options: { onProgress?: (p: IngestProgress) => void; now?: Date } = {},
): Promise<EvidenceSourceRecord> {
  const pdfjs = await loadPdfJs()
  const data = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes.slice(0))
  let doc: Awaited<ReturnType<PdfJs['getDocument']>['promise']>
  try {
    doc = await pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false, disableFontFace: true }).promise
  } catch {
    throw new EvidenceIngestError('unreadable', 'PDF se ne moze otvoriti.')
  }
  try {
    if (doc.numPages > EVIDENCE_LIMITS.maxPages) throw new EvidenceIngestError('too_many_pages', `PDF ima vise od ${EVIDENCE_LIMITS.maxPages} stranica.`)
    let labels: string[] | null = null
    try { labels = await doc.getPageLabels() } catch { labels = null }
    const pages: PdfTextItem[][] = []
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      pages.push(content.items as PdfTextItem[])
      options.onProgress?.({ page: i, total: doc.numPages })
    }
    let meta: { title?: string; author?: string } = {}
    try {
      const info = (await doc.getMetadata()).info as Record<string, unknown> | undefined
      meta = { title: typeof info?.Title === 'string' ? info.Title : undefined, author: typeof info?.Author === 'string' ? info.Author : undefined }
    } catch { /* metapodaci nisu obvezni */ }
    return recordFromPdfPages(sourceId, fileName, { pages, labels, meta }, { now: options.now })
  } finally {
    await doc.destroy()
  }
}

export async function ingestDocx(sourceId: string, fileName: string, bytes: ArrayBuffer): Promise<EvidenceSourceRecord> {
  const mammoth = (await import('mammoth')).default
  const { data } = await acceptTrackedMoves(new Uint8Array(bytes))
  let value: string
  try { value = (await mammoth.extractRawText(typeof window === 'undefined' ? { buffer: Buffer.from(data) } : { arrayBuffer: data.slice().buffer as ArrayBuffer })).value } catch { throw new EvidenceIngestError('unreadable', 'DOCX se ne moze otvoriti.') }
  return ingestText(sourceId, fileName, value)
}

export function newSourceId(fileName: string, size: number, now = Date.now()): string {
  return `src_${stableHash(`${fileName}|${size}|${now}`).slice(0, 10)}`
}

export async function ingestFile(file: File, sourceId = newSourceId(file.name, file.size), onProgress?: (p: IngestProgress) => void): Promise<EvidenceSourceRecord> {
  if (file.size > EVIDENCE_LIMITS.maxFileBytes) throw new EvidenceIngestError('too_large', 'Datoteka je prevelika.')
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return ingestPdf(sourceId, file.name, await file.arrayBuffer(), { onProgress })
  if (name.endsWith('.docx')) return ingestDocx(sourceId, file.name, await file.arrayBuffer())
  if (name.endsWith('.txt') || name.endsWith('.md') || file.type.startsWith('text/')) return ingestText(sourceId, file.name, await file.text())
  throw new EvidenceIngestError('unsupported', 'Podrzani su PDF, DOCX, TXT i MD.')
}

/** Predlozak ManuscriptSourceV1 iz detektiranih podataka; verified je uvijek false (Lekta/student potvrduju). */
export function hintsToSource(sourceId: string, hints: EvidenceHints, fileName: string): ManuscriptSourceV1 {
  return {
    id: sourceId,
    title: hints.title ?? fileName.replace(/\.[^.]+$/, ''),
    authors: hints.authors,
    year: hints.year,
    urlOrDoi: hints.doi ? `https://doi.org/${hints.doi}` : undefined,
    origin: 'student',
    verified: false,
  }
}
