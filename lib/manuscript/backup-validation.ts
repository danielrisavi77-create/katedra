import type { ManuscriptSectionV1, ManuscriptV1, TiptapNode } from './types'
import { parseStudentData } from '../empirical/data/student-data'
import { isValidTableNode } from './tables'
import { isValidChartNode } from './charts'
import { isValidDiagramNode } from './diagrams'
import { parseDisplayStyle } from './palette'
import { isValidFigureNode } from './figures'
import { isSafeManuscriptHref } from './links'
import { validScreening } from './source-verdict'

const MAX_NODE_DEPTH = 20
/** Granice za rukopis koji stiže na poslužitelj. */
const SERVER_LIMITS = { sections: 100, sources: 500, title: 500, sectionTitle: 300, nodes: 5_000, text: 250_000, field: 5_000, attribute: 2_000 }
type Limits = typeof SERVER_LIMITS
/**
 * Rad s ovog uređaja provjerava se samo po obliku. Veličina nije kvar: poglavlje iznad granice inače bi se spremilo, a
 * nakon osvježavanja se rad ne bi otvorio.
 */
export const LOCAL_LIMITS: Limits = { sections: Infinity, sources: Infinity, title: Infinity, sectionTitle: Infinity, nodes: Infinity, text: Infinity, field: Infinity, attribute: Infinity }
const SECTION_KINDS = new Set(['frontmatter', 'chapter', 'conclusion', 'references'])
const SECTION_STATUSES = new Set(['empty', 'draft', 'review', 'approved'])
const WORK_TYPES = new Set(['s', 'z', 'd', 'p', 'r'])
const NODE_TYPES = new Set(['doc', 'paragraph', 'heading', 'text', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak', 'footnote', 'dataTable', 'dataChart', 'dataDiagram', 'figureImage'])
const MARK_TYPES = new Set(['bold', 'italic', 'link'])

type BackupFailureReason = 'invalid' | 'project_mismatch' | 'too_large'
type BackupResult =
  | { ok: true; value: ManuscriptV1 }
  | { ok: false; reason: BackupFailureReason; error: string }

function failure(reason: BackupFailureReason, error: string): BackupResult {
  return { ok: false, reason, error }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function validString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength
}

function nonEmptyString(value: unknown, maxLength: number): value is string {
  return validString(value, maxLength) && value.trim().length > 0
}

function validateAttributes(value: unknown, limits: Limits): boolean {
  if (value === undefined) return true
  if (!isRecord(value)) return false
  const entries = Object.entries(value)
  if (entries.length > 20) return false
  return entries.every(([, item]) => {
    if (typeof item === 'string') return item.length <= limits.attribute
    if (typeof item === 'number') return Number.isFinite(item)
    return typeof item === 'boolean' || item === null
  })
}

function validateNode(value: unknown, counters: { count: number; text: number }, limits: Limits, depth = 0): value is TiptapNode {
  if (!isRecord(value) || typeof value.type !== 'string' || !NODE_TYPES.has(value.type)) return false
  if (depth > MAX_NODE_DEPTH || ++counters.count > limits.nodes) return false
  if (value.marks !== undefined) {
    if (!Array.isArray(value.marks) || value.marks.some((mark) => {
      if (!isRecord(mark) || typeof mark.type !== 'string' || !MARK_TYPES.has(mark.type) || !validateAttributes(mark.attrs, limits)) return true
      if (mark.type !== 'link') return false
      return !isRecord(mark.attrs) || !isSafeManuscriptHref(mark.attrs.href)
    })) return false
  }
  if (value.type === 'text') {
    if (!validString(value.text, limits.text)) return false
    counters.text += value.text.length
    return counters.text <= limits.text
  }
  if (value.text !== undefined) return false
  if (value.type === 'dataTable' || value.type === 'dataChart' || value.type === 'dataDiagram') {
    // Tablica, grafikon i dijagram: ćelije su niz nizova teksta, pa ne prolaze opću provjeru atributa (tables.ts, charts.ts, diagrams.ts).
    if (!(value.type === 'dataTable' ? isValidTableNode(value) : value.type === 'dataChart' ? isValidChartNode(value) : isValidDiagramNode(value))) return false
    const attrs = value.attrs as { caption: string; source: string; rows: string[][] }
    counters.text += attrs.caption.length + attrs.source.length + attrs.rows.flat().reduce((sum, item) => sum + item.length, 0)
    return counters.text <= limits.text
  }
  if (!validateAttributes(value.attrs, limits)) return false
  if (value.type === 'figureImage' && !isValidFigureNode(value)) return false
  if (value.content !== undefined && (!Array.isArray(value.content) || value.content.some((child) => !validateNode(child, counters, limits, depth + 1)))) return false
  if (value.type === 'footnote') {
    // Fusnota: tekst bilješke u attrs.text, bez djece (lib/manuscript/footnotes.ts).
    if (value.content !== undefined || !isRecord(value.attrs) || !nonEmptyString(value.attrs.text, limits.attribute)) return false
    counters.text += value.attrs.text.length
    if (counters.text > limits.text) return false
  }
  if (value.type === 'heading') {
    const level = isRecord(value.attrs) ? value.attrs.level : undefined
    if (level !== 1 && level !== 2 && level !== 3) return false
  }
  return true
}

function validateSection(value: unknown, limits: Limits): value is ManuscriptSectionV1 {
  if (!isRecord(value)) return false
  if (!nonEmptyString(value.id, 200) || !validString(value.title, limits.sectionTitle)) return false
  if (typeof value.order !== 'number' || !Number.isInteger(value.order) || value.order < 0) return false
  if (typeof value.kind !== 'string' || !SECTION_KINDS.has(value.kind)) return false
  if (typeof value.status !== 'string' || !SECTION_STATUSES.has(value.status)) return false
  if (value.targetWords !== undefined && (typeof value.targetWords !== 'number' || !Number.isInteger(value.targetWords) || value.targetWords < 0 || value.targetWords > 2_000_000)) return false
  if (!validString(value.updatedAt, 100)) return false
  return validateNode(value.content, { count: 0, text: 0 }, limits)
}

function validateSource(value: unknown, limits: Limits): boolean {
  if (!isRecord(value) || !nonEmptyString(value.id, 200) || !validString(value.title, limits.sectionTitle) || typeof value.verified !== 'boolean') return false
  if (value.origin !== undefined && value.origin !== 'registry' && value.origin !== 'student') return false
  return ['authors', 'year', 'urlOrDoi', 'notes', 'venue', 'type', 'abstract', 'firstPage', 'volume', 'issue', 'pages', 'place', 'bookEditors', 'publisher'].every((field) => value[field] === undefined || validString(value[field], limits.field))
}

function validateMeta(value: unknown, limits: Limits): boolean {
  if (!isRecord(value)) return false
  return ['institution', 'program', 'mentor', 'citationStyle', 'deadline', 'unitId', 'profileId'].every((field) => value[field] === undefined || validString(value[field], limits.field)) && (value.researchKind === undefined || value.researchKind === 'empirijski' || value.researchKind === 'teorijski')
}

/**
 * Presuda probira (source-verdict.ts) je neobavezna: stari rukopisi je nemaju. Oštećen ili nepoznat oblik se ne odbija
 * (rukopis se mora otvoriti), nego ispada, pa je izvor neprovjeren i Katedra ga ne koristi dok se ponovno ne provjeri.
 */
function withValidScreening(source: Record<string, unknown>): Record<string, unknown> {
  if (source.screening === undefined || validScreening(source.screening)) return source
  const rest = { ...source }
  delete rest.screening
  return rest
}

/** Izgled prikaza je neobavezan; oštećen zapis ispada i rad se crta dosadašnjim izgledom, umjesto da se rukopis odbije. */
function withValidDisplayStyle(meta: Record<string, unknown>): Record<string, unknown> {
  if (meta.displayStyle === undefined) return meta
  const { displayStyle, ...rest } = meta
  const style = parseDisplayStyle(displayStyle)
  return style ? { ...rest, displayStyle: style } : rest
}

/** Oštećeni rezultati studentovih podataka ispadaju: rad se otvara, a brojke se moraju ponovno izračunati. */
function withValidStudentData(meta: Record<string, unknown>): Record<string, unknown> {
  if (meta.studentData === undefined) return meta
  const { studentData, ...rest } = meta
  const data = parseStudentData(studentData)
  return data ? { ...rest, studentData: data } : rest
}

export function validateManuscriptBackup(value: unknown, projectId: string, limits: Limits = SERVER_LIMITS): BackupResult {
  if (!isRecord(value)) return failure('invalid', 'Backup nije objekt.')
  if (value.projectId !== projectId) return failure('project_mismatch', 'Backup pripada drugom projektu.')
  if (value.schemaVersion !== 1 || !validString(value.projectId, 200) || typeof value.title !== 'string' || typeof value.workType !== 'string' || !WORK_TYPES.has(value.workType)) {
    return failure('invalid', 'Backup ima neispravan osnovni oblik.')
  }
  if (value.title.length > limits.title) return failure('too_large', 'Naslov backupa je prevelik.')
  if (!Array.isArray(value.sections) || value.sections.length === 0) return failure('invalid', 'Backup nema sekcije.')
  if (value.sections.length > limits.sections || (value.sections as unknown[]).some((section) => !validateSection(section, limits))) return failure('too_large', 'Backup ima previše ili prevelike sekcije.')
  const sections = value.sections as Array<{ id: string }>
  if (new Set(sections.map((section) => section.id)).size !== sections.length) return failure('invalid', 'Backup ima duplicirane ID-jeve sekcija.')
  if (!validString(value.activeSectionId, 200) || !sections.some((section) => section.id === value.activeSectionId)) return failure('invalid', 'Aktivna sekcija nije valjana.')
  if (!Array.isArray(value.sources) || value.sources.length > limits.sources || value.sources.some((source) => !validateSource(source, limits))) return failure('too_large', 'Backup ima previše ili prevelike izvore.')
  const sources = value.sources as Array<{ id: string }>
  if (new Set(sources.map((source) => source.id)).size !== sources.length) return failure('invalid', 'Backup ima duplicirane ID-jeve izvora.')
  if (!validateMeta(value.meta, limits) || !validString(value.createdAt, 100) || !validString(value.updatedAt, 100)) return failure('invalid', 'Backup ima neispravne metapodatke.')

  // Evidencija AI-ja i unos za izjavu putuju u kopiji uz rukopis (backup-file.ts), a nisu njegov dio.
  const manuscript = { ...value }
  delete manuscript.aiLedger
  delete manuscript.aiStatement
  return {
    ok: true,
    value: {
      ...manuscript,
      meta: withValidStudentData(withValidDisplayStyle(value.meta as Record<string, unknown>)),
      sections: [...value.sections].sort((a, b) => a.order - b.order),
      sources: (value.sources as Array<Record<string, unknown>>).map(withValidScreening),
    } as unknown as ManuscriptV1,
  }
}
