// Lektor nad rukopisom (val 5): isti deterministički linter (lintCroatian) nad odlomcima, naslovima i
// fusnotama Tiptap dokumenta. Sigurni ispravci primjenjuju se samo kad cijeli nalaz leži unutar jednog
// odsječka teksta, pa oznake (kurziv, podebljano, poveznica) i fusnote ostaju gdje jesu.
// Bez modela i mreže; tehničku provjeru dokumenta i dalje radi samo Lekta.
import { FOOTNOTE_NODE, footnoteText } from '../manuscript/footnotes'
import type { TiptapNode } from '../manuscript/types'
import { lintCroatian, SAFE_RULE_IDS } from './croatian'
import type { LanguageFinding, LintOptions } from './types'

export interface DocumentLintFinding extends LanguageFinding {
  /** Je li nalaz u tekstu fusnote. */
  inFootnote: boolean
  /** Sigurni ispravak koji se može primijeniti bez diranja oznaka (nalaz je unutar jednog odsječka). */
  applicable: boolean
}

export interface DocumentLintReport {
  findings: DocumentLintFinding[]
  /** Broj nalaza koje "Primijeni sigurne ispravke" stvarno mijenja. */
  applicable: number
}

const INLINE_CONTAINERS = new Set(['paragraph', 'heading'])

type Segment = { index: number; start: number; end: number }

function inlineText(node: TiptapNode): { text: string; segments: Segment[] } {
  let text = ''
  const segments: Segment[] = []
  ;(node.content || []).forEach((child, index) => {
    if (typeof child.text === 'string') {
      segments.push({ index, start: text.length, end: text.length + child.text.length })
      text += child.text
    } else {
      // Fusnota, prijelom retka i slično: granica koju nijedan ispravak ne prelazi.
      text += '\n'
    }
  })
  return { text, segments }
}

const safe = (finding: LanguageFinding) => finding.fix !== null && SAFE_RULE_IDS.has(finding.ruleId)
const within = (finding: LanguageFinding, segments: readonly Segment[]) =>
  segments.find((segment) => finding.start >= segment.start && finding.end <= segment.end)

function visit(node: TiptapNode, unit: (text: string, segments: Segment[] | null, inFootnote: boolean) => void): void {
  if (node.type === FOOTNOTE_NODE) {
    const text = footnoteText(node)
    if (text) unit(text, [{ index: 0, start: 0, end: text.length }], true)
    return
  }
  if (node.type && INLINE_CONTAINERS.has(node.type)) {
    const { text, segments } = inlineText(node)
    if (text.trim()) unit(text, segments, false)
    for (const child of node.content || []) if (child.type === FOOTNOTE_NODE) visit(child, unit)
    return
  }
  for (const child of node.content || []) visit(child, unit)
}

/** Nalazi lektora za cijeli dokument sekcije, redom pojavljivanja. */
export function lintDocument(doc: TiptapNode, options: LintOptions = {}): DocumentLintReport {
  const findings: DocumentLintFinding[] = []
  visit(doc, (text, segments, inFootnote) => {
    for (const finding of lintCroatian(text, options)) {
      const applicable = safe(finding) && Boolean(segments && within(finding, segments))
      findings.push({ ...finding, inFootnote, applicable })
    }
  })
  return { findings, applicable: findings.filter((finding) => finding.applicable).length }
}

/** Primjenjuje ispravke iz nalaza na tekst jednog odsječka; nalazi se ne preklapaju (lintCroatian ih je poredao). */
function applyWithin(text: string, offset: number, findings: readonly LanguageFinding[]): string {
  let out = ''
  let cursor = 0
  for (const finding of findings) {
    const start = finding.start - offset
    if (start < cursor) continue
    out += text.slice(cursor, start) + (finding.fix as string)
    cursor = finding.end - offset
  }
  return out + text.slice(cursor)
}

function fixInline(node: TiptapNode, options: LintOptions): { node: TiptapNode; applied: number } {
  let current = node
  let applied = 0
  // Do stabilnog stanja kao fixCroatian: ispravak može otkriti sljedeći (npr. razmak pa interpunkcija).
  for (let round = 0; round < 4; round++) {
    const { text, segments } = inlineText(current)
    const usable = lintCroatian(text, options).filter((finding) => safe(finding) && within(finding, segments))
    if (!usable.length) break
    const content = (current.content || []).map((child, index) => {
      const segment = segments.find((item) => item.index === index)
      if (!segment) return child
      const mine = usable.filter((finding) => finding.start >= segment.start && finding.end <= segment.end)
      return mine.length ? { ...child, text: applyWithin(child.text as string, segment.start, mine) } : child
    })
    applied += usable.length
    current = { ...current, content }
  }
  return { node: current, applied }
}

function fixNode(node: TiptapNode, options: LintOptions): { node: TiptapNode; applied: number } {
  if (node.type === FOOTNOTE_NODE) {
    const text = footnoteText(node)
    if (!text) return { node, applied: 0 }
    const fixed = fixInline({ type: 'paragraph', content: [{ type: 'text', text }] }, options)
    const next = fixed.node.content?.[0]?.text ?? text
    return fixed.applied ? { node: { ...node, attrs: { ...node.attrs, text: next } }, applied: fixed.applied } : { node, applied: 0 }
  }
  let applied = 0
  let current = node
  if (node.type && INLINE_CONTAINERS.has(node.type)) {
    const fixed = fixInline(node, options)
    current = fixed.node
    applied += fixed.applied
  }
  if (!current.content?.length) return { node: current, applied }
  const content = current.content.map((child) => {
    // Odsječci teksta su već obrađeni na razini odlomka; ulazi se samo u blokove i fusnote.
    if (typeof child.text === 'string') return child
    const fixed = fixNode(child, options)
    applied += fixed.applied
    return fixed.node
  })
  return { node: { ...current, content }, applied }
}

/** Dokument sa svim sigurnim ispravcima; isti ulaz daje isti izlaz, a drugi poziv nad izlazom ne mijenja ništa. */
export function applySafeFixesToDocument(doc: TiptapNode, options: LintOptions = {}): { doc: TiptapNode; applied: number } {
  const { node, applied } = fixNode(doc, options)
  return { doc: applied ? node : doc, applied }
}
