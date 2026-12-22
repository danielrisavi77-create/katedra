import { sectionRole } from '../academic/section-roles'
import { chartData, parseNumber } from '../manuscript/charts'
import { DIAGRAM_NODE } from '../manuscript/diagrams'
import { FIGURE_NODE } from '../manuscript/figures'
import { tableData } from '../manuscript/tables'
import type { ManuscriptV1, TiptapNode } from '../manuscript/types'
import { sampleMismatches } from '../quality/numbers/inventory'
import { citationsIn } from '../quality/style/citation-refs'
import { sentences } from '../quality/style/text'

/**
 * Brojke empirijskog rada (Val 6, deterministički dio): slaže li se brojka u rečenici koja poziva tablicu ili grafikon
 * s vrijednostima u tom prikazu, je li navedena veličina uzorka i navodi li rad dvije različite ukupne veličine uzorka.
 * Izvor istine je prikaz, ne rečenica; alat pita, ne presuđuje (SIGNAL). Brojke iz citiranih rečenica i godine ne ulaze.
 */

export type DisplayKind = 'tablica' | 'grafikon'

export interface DisplayNumberMismatch {
  kind: DisplayKind
  number: number
  /** Brojke iz rečenice kojih u prikazu nema; prazno kad prikaz s tim brojem ne postoji. */
  missing: string[]
  exists: boolean
  sentence: string
  sectionTitle: string
}

interface Display { kind: DisplayKind; number: number; values: number[] }
interface Prose { text: string; sectionTitle: string }

const REFERENCE = /\b(tabli[cč]\p{L}*|tabel\p{L}*|grafikon\p{L}*|grafi[cč]k\p{L}* prikaz\p{L}*)\s*(?:br\.\s*)?(\d{1,3})\b/giu
const NUMBER = /(?<![\p{L}\d.,])(-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:[,.]\d+)?)(\s?%)?(?![\p{L}\d])/gu
const SAMPLE_STATED = /\bN\s*=\s*\d+|\b\d+\s+(?:ispitanik|ispitanic|sudionik|sudionic|student|osob|respondent|građan|gradan|učenik|ucenik|roditelj|nastavnik|zaposlenik|anketiran|intervju)\p{L}*/iu
const EMPIRICAL_METHOD = /\b(anket\p{L}*|upitnik\p{L}*|intervju\p{L}*|ispitanik\p{L}*|sudionik\p{L}*|uzor\p{L}*|fokus\s+grup\p{L}*)/iu

function walk(manuscript: Pick<ManuscriptV1, 'sections'>): { displays: Display[]; prose: Prose[] } {
  const counts: Record<DisplayKind, number> = { tablica: 0, grafikon: 0 }
  const displays: Display[] = []
  const prose: Prose[] = []
  const inline = (node: TiptapNode): string => (typeof node.text === 'string' ? node.text : '') + (node.content || []).map(inline).join('')
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    const role = sectionRole(section.title, section.kind)
    const visit = (node: TiptapNode) => {
      const table = tableData(node)
      const chart = table ? null : chartData(node)
      if (table || chart) {
        const kind: DisplayKind = table ? 'tablica' : 'grafikon'
        const rows = (table ?? chart)!.rows
        const values = rows.slice(1).flatMap((row) => row.slice(chart ? 1 : 0).map(parseNumber)).filter((value): value is number => value !== null)
        displays.push({ kind, number: ++counts[kind], values })
        return
      }
      if (node.type === FIGURE_NODE || node.type === DIAGRAM_NODE) return
      if (node.type === 'paragraph') {
        const text = inline(node).trim()
        if (text && role !== 'literatura' && !/^\s*(?:Tablica|Tabela|Grafikon|Dijagram|Slika|Izvor)\s*\d*[.:]/.test(text)) prose.push({ text, sectionTitle: section.title })
        return
      }
      ;(node.content || []).forEach(visit)
    }
    visit(section.content)
  }
  return { displays, prose }
}

const decimals = (raw: string): number => (raw.match(/[,.](\d+)$/)?.[1].length ?? 0)

/** Ima li vrijednost iz rečenice u prikazu: jednaka, ili vrijednost prikaza zaokružena na decimale rečenice. */
function inDisplay(raw: string, values: readonly number[]): boolean {
  const value = parseNumber(raw)
  if (value === null) return true
  const places = /^-?\d{1,3}(\.\d{3})+$/.test(raw) ? 0 : decimals(raw)
  const factor = 10 ** places
  return values.some((candidate) => Math.abs(candidate - value) < 1e-9 || Math.abs(Math.round(candidate * factor) / factor - value) < 1e-9)
}

/** Brojke iz rečenice koje se uspoređuju s prikazom (bez broja samog prikaza, godina, citata i rednih brojeva). */
function claimNumbers(sentence: string, ownNumbers: ReadonlySet<string>): string[] {
  // Rečenica s citatom pripisuje brojke literaturi, ne prikazu (isto pravilo kao brojke_iz_rasprave).
  if (citationsIn(sentence).length) return []
  const text = sentence.replace(new RegExp(REFERENCE.source, 'giu'), ' ')
  const found: string[] = []
  for (const match of text.matchAll(NUMBER)) {
    const raw = match[1]
    const value = parseNumber(raw)
    if (value === null) continue
    if (!match[2] && /^\d{4}$/.test(raw) && value >= 1800 && value <= 2100) continue
    if (!match[2] && !raw.includes(',') && !raw.includes('.') && value < 10) continue
    if (/^\d+$/.test(raw) && /^\.\s+\p{Ll}/u.test(text.slice((match.index ?? 0) + raw.length))) continue
    if (ownNumbers.has(raw)) continue
    found.push(raw)
  }
  return found
}

/** Rečenice koje pozivaju tablicu ili grafikon i navode brojku koje u tom prikazu nema. */
export function displayNumberMismatches(manuscript: Pick<ManuscriptV1, 'sections'>): DisplayNumberMismatch[] {
  const { displays, prose } = walk(manuscript)
  const out: DisplayNumberMismatch[] = []
  for (const paragraph of prose) {
    for (const sentence of sentences(paragraph.text)) {
      const references = Array.from(sentence.matchAll(new RegExp(REFERENCE.source, 'giu')), (match) => ({ kind: (/^graf/i.test(match[1]) ? 'grafikon' : 'tablica') as DisplayKind, number: Number(match[2]) }))
      if (!references.length) continue
      const numbers = claimNumbers(sentence, new Set(references.map((reference) => String(reference.number))))
      for (const reference of references) {
        const display = displays.find((item) => item.kind === reference.kind && item.number === reference.number)
        if (!display) {
          out.push({ ...reference, missing: [], exists: false, sentence: sentence.trim(), sectionTitle: paragraph.sectionTitle })
          continue
        }
        // Rečenica koja poziva više prikaza: brojka mora biti u barem jednom od njih.
        const pool = references.length > 1 ? displays.filter((item) => references.some((r) => r.kind === item.kind && r.number === item.number)).flatMap((item) => item.values) : display.values
        const missing = numbers.filter((raw) => !inDisplay(raw, pool))
        if (missing.length && references[0] === reference) out.push({ ...reference, missing, exists: true, sentence: sentence.trim(), sectionTitle: paragraph.sectionTitle })
      }
    }
  }
  return out
}

/** Je li rad empirijski po potvrdi studenta ili po opisu metode, i je li tada navedena veličina uzorka. */
export function sampleSizeStatus(manuscript: Pick<ManuscriptV1, 'sections' | 'meta'>): { empirical: boolean; stated: boolean; mismatches: ReturnType<typeof sampleMismatches> } {
  const { prose } = walk(manuscript)
  const all = prose.flatMap((paragraph) => sentences(paragraph.text))
  const methodText = manuscript.sections.filter((section) => sectionRole(section.title, section.kind) === 'metodologija').map((section) => prose.filter((paragraph) => paragraph.sectionTitle === section.title).map((paragraph) => paragraph.text).join(' ')).join(' ')
  const empirical = manuscript.meta.researchKind === 'empirijski' || (manuscript.meta.researchKind !== 'teorijski' && EMPIRICAL_METHOD.test(methodText))
  return { empirical, stated: all.some((sentence) => SAMPLE_STATED.test(sentence)), mismatches: sampleMismatches(all) }
}

const LABEL: Record<DisplayKind, string> = { tablica: 'Tablica', grafikon: 'Grafikon' }
const short = (text: string): string => (text.length > 140 ? `${text.slice(0, 139)}…` : text)

/** Napomene za izvoz: brojke koje se ne slažu s prikazom i veličina uzorka. */
export function empiricalNotes(manuscript: Pick<ManuscriptV1, 'sections' | 'meta'>): string[] {
  const notes: string[] = []
  for (const item of displayNumberMismatches(manuscript).slice(0, 8)) {
    notes.push(item.exists
      ? `${LABEL[item.kind]} ${item.number} nema vrijednost ${item.missing.join(', ')} iz rečenice „${short(item.sentence)}” (${item.sectionTitle}). Provjeri brojku ili prikaz.`
      : `Tekst poziva ${LABEL[item.kind].toLowerCase()} ${item.number}, a u radu ne postoji (${item.sectionTitle}).`)
  }
  const sample = sampleSizeStatus(manuscript)
  if (sample.empirical && !sample.stated) notes.push('Rad je empirijski, a nigdje ne navodi veličinu uzorka (npr. "N = 120" ili "120 ispitanika").')
  for (const mismatch of sample.mismatches.slice(0, 3)) notes.push(`Rad navodi različite ukupne veličine uzorka (${mismatch.vrijednosti.join(' i ')}) za pojam "${mismatch.pojam}". Provjeri koja je točna ili objasni razliku.`)
  return notes
}
