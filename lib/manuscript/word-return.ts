// Vraćeni Word prema izvezenom (katedra-pkg rad-docx/provjeri_povratak.py, povratak.md): što je student ili mentor promijenio po
// odlomcima i jesu li nestali citati ili brojke. Uspoređuje se tekst, ne izgled. Vraćena datoteka se samo čita; u rukopis ulazi
// isključivo ono što student odabere. Izgled dokumenta i citatnu mehaniku provjerava samo Lekta.
import { keyGroups } from './citation-keys'
import { zipEntry } from './display-data'
import { stripHeadingNumber } from './docx-document'
import { documentText } from './model'
import { withCitedReferences } from './reference-list'
import type { ReferenceFormatOptions } from './reference-format'
import { sectionRole } from '../academic/section-roles'
import type { ManuscriptSectionV1, ManuscriptV1, TiptapNode } from './types'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

export interface ExportRecord {
  at: string
  /** Rukopis u trenutku izvoza. */
  sections: ManuscriptSectionV1[]
  /** Isti rukopis kakav je otišao u Word (citati iz ključeva, popunjena literatura). */
  rendered: ManuscriptSectionV1[]
}

const MAX_RECORD_CHARS = 1_500_000
const recordKey = (projectId: string) => `katedra_last_export_v1:${projectId}`

export function exportRecord(manuscript: ManuscriptV1, options: ReferenceFormatOptions = {}, at = new Date().toISOString()): ExportRecord {
  const sections = [...manuscript.sections].sort((a, b) => a.order - b.order)
  return { at, sections, rendered: withCitedReferences(manuscript, options).sections }
}

/** Pamti zadnji izvoz na uređaju. Lažno kad je rad prevelik ili spremište puno: usporedba tada ide prema trenutnom rukopisu. */
export function rememberExport(storage: Storage | null | undefined, manuscript: ManuscriptV1, options: ReferenceFormatOptions = {}): boolean {
  try {
    const body = JSON.stringify(exportRecord(manuscript, options))
    if (!storage || body.length > MAX_RECORD_CHARS) return false
    storage.setItem(recordKey(manuscript.projectId), body)
    return true
  } catch {
    return false
  }
}

export function readExport(storage: Storage | null | undefined, projectId: string): ExportRecord | null {
  try {
    const value = JSON.parse(storage?.getItem(recordKey(projectId)) ?? 'null') as ExportRecord | null
    return value && typeof value.at === 'string' && Array.isArray(value.sections) && Array.isArray(value.rendered) ? value : null
  } catch {
    return null
  }
}

export interface RevisionMarks {
  insertions: number
  deletions: number
  /** Premješteni tekst čitač ne prikazuje na novom mjestu; student mora izmjene riješiti u Wordu. */
  moves: number
  /** Lažno kad se dokument nije mogao pregledati: tada se ne tvrdi da izmjena nema. */
  checked: boolean
}

/** Praćene izmjene u vraćenom dokumentu. Čitač teksta ih vidi kao prihvaćene; datoteka se ne mijenja. */
export async function readRevisionMarks(bytes: Uint8Array): Promise<RevisionMarks> {
  const xml = await zipEntry(bytes, 'word/document.xml', 40_000_000).catch(() => null)
  const count = (tag: string) => xml?.match(new RegExp(`<w:${tag}[\\s/>]`, 'g'))?.length ?? 0
  return { insertions: count('ins'), deletions: count('del'), moves: count('moveTo'), checked: xml !== null }
}

export interface ReturnChange {
  id: string
  kind: 'izmijenjeno' | 'dodano' | 'uklonjeno'
  sectionId: string
  section: string
  before?: string
  after?: string
  /** Tekst bloka rukopisa koji se mijenja, odnosno iza kojeg se dodaje; null: dodaje se na početak poglavlja. */
  anchor: string | null
  node?: TiptapNode
}

export interface WordComparison {
  changes: ReturnChange[]
  /** Citati i brojke kojih u vraćenoj datoteci ima manje nego u izvezenoj. */
  lost: Array<{ kind: 'citat' | 'brojka'; value: string; section: string; count: number }>
  /** Poglavlja izvezenog rada kojih u vraćenoj datoteci nema pod istim naslovom. */
  missingSections: string[]
  /** Naslovi vraćene datoteke koji nisu uspoređeni (naslovnica, popisi, nova ili preimenovana poglavlja). */
  extraSections: string[]
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const nodeText = (node: TiptapNode) => flat(documentText({ type: 'doc', content: [node] }))
const titleKey = (title: string) => flat(stripHeadingNumber(title)).toLocaleLowerCase('hr-HR')

interface Block { text: string; node: TiptapNode; index: number }
const blocks = (section: ManuscriptSectionV1): Block[] => (section.content.content ?? [])
  // Slika se pri uvozu ne čita, pa njezin izostanak nije promjena.
  .map((node, index) => ({ node, index, text: node.type === 'figure' ? '' : nodeText(node) }))
  .filter((block) => block.text)

const wordSet = (text: string) => new Set(text.toLocaleLowerCase('hr-HR').match(/[\p{L}\p{N}]+/gu) ?? [])
function alike(a: string, b: string): boolean {
  const x = wordSet(a)
  const y = wordSet(b)
  let shared = 0
  for (const word of x) if (y.has(word)) shared += 1
  return shared >= 0.4 * Math.max(x.size, y.size)
}

/** Parovi jednakih odlomaka (najdulji zajednički podniz). */
function matches(before: readonly Block[], after: readonly Block[]): Array<[number, number]> {
  const table = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0))
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) table[i][j] = before[i].text === after[j].text ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  }
  const out: Array<[number, number]> = []
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (before[i].text === after[j].text) { out.push([i, j]); i += 1; j += 1 } else if (table[i + 1][j] >= table[i][j + 1]) i += 1
    else j += 1
  }
  return out
}

/** Vraćeni citati natrag u ključeve izvora, da brojčani stil i dalje sam numerira. */
function restoreKeys(node: TiptapNode, raw: string, rendered: string): TiptapNode {
  const keys = keyGroups(raw, []).map((group) => group.raw)
  if (!keys.length) return node
  const pairs: Array<[string, string]> = []
  let from = 0
  let rest = raw
  keys.forEach((key) => {
    const at = rest.indexOf(key)
    const lead = rest.slice(0, at)
    const start = rendered.indexOf(lead, from) + lead.length
    rest = rest.slice(at + key.length)
    const next = keys[pairs.length + 1]
    const tail = next ? rest.slice(0, rest.indexOf(next)) : rest
    const end = tail ? rendered.indexOf(tail, start) : rendered.length
    if (start >= lead.length && end > start) pairs.push([rendered.slice(start, end), key])
    from = Math.max(start, end)
  })
  const swap = (value: TiptapNode): TiptapNode => ({
    ...value,
    ...(typeof value.text === 'string' ? { text: pairs.reduce((text, [shown, key]) => text.replace(shown, key), value.text) } : {}),
    ...(value.content ? { content: value.content.map(swap) } : {}),
  })
  return swap(node)
}

const NUMBER = /(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)*(?:\s?%)?/gu
/** Fusnota, brojčana uputnica, narativni citat "Horvat (2020)" i zagrada s godinom, cijela sa stranicom. */
const CITATION = /\^\[(?:[^[\]]|\[[^\]]*\])*\]|\[\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*[^\]]{0,30}\]|\p{Lu}[\p{L}-]+(?: i sur\.| et al\.)? \((?:1[89]|20)\d{2}[a-z]?[^()]*\)|\([^()]*(?<!\d)(?:1[89]|20)\d{2}[a-z]?(?!\d)[^()]*\)/gu

/** Citati i brojke izvan citata, s brojem pojavljivanja. */
function inventory(text: string) {
  const citations = (text.match(CITATION) ?? []).map(flat)
  const prose = text.replace(CITATION, ' ')
  const count = (values: readonly string[]) => values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>())
  return { citat: count(citations), brojka: count((prose.match(NUMBER) ?? []).map((value) => value.replace(/\s/g, ''))) }
}

export function compareReturned(base: Pick<ExportRecord, 'sections' | 'rendered'>, returned: readonly ManuscriptSectionV1[]): WordComparison {
  const changes: ReturnChange[] = []
  const missingSections: string[] = []
  const used = new Set<ManuscriptSectionV1>()
  const compared: Array<{ section: string; before: string; after: string }> = []
  const rawById = new Map(base.sections.map((section) => [section.id, section]))

  for (const section of base.rendered) {
    // Popis literature slaže izvoz iz zapisa izvora; ispravlja se u Izvorima, ne u tekstu.
    if (sectionRole(section.title, section.kind) === 'literatura') {
      for (const item of returned) if (titleKey(item.title) === titleKey(section.title)) used.add(item)
      continue
    }
    const before = blocks(section)
    const other = returned.find((item) => !used.has(item) && titleKey(item.title) === titleKey(section.title))
    if (!other) {
      if (before.length) { missingSections.push(section.title); compared.push({ section: section.title, before: before.map((block) => block.text).join('\n'), after: '' }) }
      continue
    }
    used.add(other)
    const after = blocks(other)
    compared.push({ section: section.title, before: before.map((block) => block.text).join('\n'), after: after.map((block) => block.text).join('\n') })
    const raw = rawById.get(section.id)?.content.content ?? []
    const rawText = (block: Block) => (raw[block.index] ? nodeText(raw[block.index]) : block.text)
    const add = (change: Omit<ReturnChange, 'id' | 'sectionId' | 'section'>) => changes.push({ id: `${section.id}:${changes.length}`, sectionId: section.id, section: section.title, ...change })
    let i = 0
    let j = 0
    let anchor: string | null = null
    for (const [x, y] of [...matches(before, after), [before.length, after.length] as [number, number]]) {
      // Razmak između dvaju jednakih odlomaka: slični se sparuju kao izmjena, ostalo je uklonjeno ili dodano.
      while (i < x || j < y) {
        if (i < x && j < y && alike(before[i].text, after[j].text)) {
          add({ kind: 'izmijenjeno', before: before[i].text, after: after[j].text, anchor: rawText(before[i]), node: restoreKeys(after[j].node, rawText(before[i]), before[i].text) })
          anchor = rawText(before[i]); i += 1; j += 1
        } else if (i < x && (j >= y || !after.slice(j + 1, y).some((block) => alike(before[i].text, block.text)))) {
          add({ kind: 'uklonjeno', before: before[i].text, anchor: rawText(before[i]) })
          anchor = rawText(before[i]); i += 1
        } else {
          add({ kind: 'dodano', after: after[j].text, anchor, node: after[j].node })
          j += 1
        }
      }
      if (x < before.length) anchor = rawText(before[x])
      i = x + 1
      j = y + 1
    }
  }

  const after = inventory(compared.map((item) => item.after).join('\n'))
  const lost: WordComparison['lost'] = []
  const total = inventory(compared.map((item) => item.before).join('\n'))
  for (const kind of ['citat', 'brojka'] as const) {
    for (const [value, count] of total[kind]) {
      const missing = count - (after[kind].get(value) ?? 0)
      if (missing <= 0) continue
      const where = compared.find((item) => (inventory(item.before)[kind].get(value) ?? 0) > (inventory(item.after)[kind].get(value) ?? 0))
      lost.push({ kind, value, count: missing, section: where?.section ?? '' })
    }
  }

  return { changes, lost, missingSections, extraSections: returned.filter((section) => !used.has(section)).map((section) => section.title) }
}

/**
 * Unosi samo odabrane promjene. `skipped`: mjesto je u međuvremenu promijenjeno u Katedri ili se ne može jednoznačno naći,
 * pa se ne dira.
 */
export function applyReturnChanges(manuscript: ManuscriptV1, selected: readonly ReturnChange[], now = new Date().toISOString()): { manuscript: ManuscriptV1; applied: string[]; skipped: string[] } {
  const applied: string[] = []
  const skipped: string[] = []
  const sections = manuscript.sections.map((section) => {
    const own = selected.filter((change) => change.sectionId === section.id)
    if (!own.length) return section
    const nodes = [...(section.content.content ?? [])]
    // Dodani odlomci istog sidra ulaze redom: svaki iza prethodno dodanog.
    const last = new Map<string | null, TiptapNode>()
    const find = (anchor: string) => {
      const hits = nodes.flatMap((node, index) => (nodeText(node) === anchor ? [index] : []))
      return hits.length === 1 ? hits[0] : -1
    }
    // Najprije dodavanja: njihova sidra su odlomci koje druge promjene mogu zamijeniti.
    for (const change of [...own].sort((a, b) => Number(a.kind !== 'dodano') - Number(b.kind !== 'dodano'))) {
      if (change.kind === 'dodano') {
        const previous = last.get(change.anchor)
        const at = previous ? nodes.indexOf(previous) : change.anchor === null ? -1 : find(change.anchor)
        if (!change.node || (change.anchor !== null && at < 0)) { skipped.push(change.id); continue }
        nodes.splice(at + 1, 0, change.node)
        last.set(change.anchor, change.node)
      } else {
        const at = change.anchor === null ? -1 : find(change.anchor)
        if (at < 0 || (change.kind === 'izmijenjeno' && !change.node)) { skipped.push(change.id); continue }
        if (change.kind === 'uklonjeno') nodes.splice(at, 1)
        else nodes[at] = change.node as TiptapNode
      }
      applied.push(change.id)
    }
    if (!own.some((change) => applied.includes(change.id))) return section
    return { ...section, content: { type: 'doc', content: nodes.length ? nodes : [{ type: 'paragraph' }] }, updatedAt: now }
  })
  return { manuscript: applied.length ? { ...manuscript, sections, updatedAt: now } : manuscript, applied, skipped }
}
