// Prikazi rada (tablice, grafikoni, dijagrami, slike) redom kojim ih Word izvoz numerira, i provjera da se svaki
// spominje u tekstu ("u tablici 2", "na grafikonu 3", "slika 1"). Kućno pravilo FPZG-a (glas_fpzg.md):
// svaki prikaz mora biti spomenut u tekstu. Čista funkcija nad rukopisom; ništa ne mijenja.
import { withoutApparatus } from '../academic/section-roles'
import { chartData } from './charts'
import { DIAGRAM_NODE, diagramData } from './diagrams'
import { FIGURE_NODE, figureData } from './figures'
import { tableData } from './tables'
import type { ManuscriptV1, TiptapNode } from './types'

export type DisplayKind = 'tablica' | 'grafikon' | 'dijagram' | 'slika'

export interface DisplayItem {
  kind: DisplayKind
  /** Broj kakav dobiva u Wordu: tablice, grafikoni, dijagrami i slike broje se svaki zasebno. */
  number: number
  caption: string
  sectionTitle: string
}

const STEMS: Record<DisplayKind, string> = { tablica: 'tabli[cč]|tabel', grafikon: 'grafikon|grafi[cč]k\\p{L}* prikaz', dijagram: 'dijagram|shem', slika: 'slik' }
const LABEL: Record<DisplayKind, string> = { tablica: 'Tablica', grafikon: 'Grafikon', dijagram: 'Dijagram', slika: 'Slika' }

/** Prikazi rukopisa redom sekcija i blokova, s brojevima kakve daje izvoz. */
export function manuscriptDisplays(manuscript: Pick<ManuscriptV1, 'sections'>): DisplayItem[] {
  const counts: Record<DisplayKind, number> = { tablica: 0, grafikon: 0, dijagram: 0, slika: 0 }
  const out: DisplayItem[] = []
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    const visit = (node: TiptapNode) => {
      const table = tableData(node)
      const chart = table ? null : chartData(node)
      const diagram = table || chart ? null : diagramData(node)
      const figure = table || chart || diagram || node.type !== FIGURE_NODE ? null : figureData(node)
      const found = table ? { kind: 'tablica' as const, caption: table.caption } : chart ? { kind: 'grafikon' as const, caption: chart.caption } : diagram ? { kind: 'dijagram' as const, caption: diagram.caption } : figure ? { kind: 'slika' as const, caption: figure.caption } : null
      if (found) { out.push({ ...found, number: ++counts[found.kind], sectionTitle: section.title }); return }
      ;(node.content || []).forEach(visit)
    }
    visit(section.content)
  }
  return out
}

/** Tekst rada bez samih prikaza: samo odlomci, naslovi i fusnote, gdje se prikaz poziva. */
function proseText(manuscript: Pick<ManuscriptV1, 'sections'>): string {
  const parts: string[] = []
  const inline = (node: TiptapNode): string => (typeof node.text === 'string' ? node.text : '')
    + (node.type === 'footnote' && typeof node.attrs?.text === 'string' ? ` ${node.attrs.text} ` : '')
    + (node.content || []).map(inline).join('')
  const visit = (node: TiptapNode) => {
    if (tableData(node) || chartData(node) || node.type === DIAGRAM_NODE || node.type === FIGURE_NODE) return
    if (node.type === 'paragraph' || node.type === 'heading') {
      const text = inline(node)
      // Studentov vlastiti natpis ("Tablica 2. Udio ...") nije poziv na prikaz.
      if (!/^\s*(?:Tablica|Tabela|Grafikon|Dijagram|Slika)\s+\d+(?:\.\d+)*\.?(?=[\s:]|$)/.test(text)) parts.push(text)
      return
    }
    ;(node.content || []).forEach(visit)
  }
  manuscript.sections.forEach((section) => visit(section.content))
  return parts.join('\n')
}

/** Prikazi koje tekst nigdje ne spominje brojem (npr. "tablica 2", "u tablici 2", "(grafikon 3)"). */
export function unreferencedDisplays(manuscript: Pick<ManuscriptV1, 'sections'>): DisplayItem[] {
  const text = proseText(manuscript)
  return manuscriptDisplays(manuscript).filter((item) => {
    const pattern = new RegExp(`(?:${STEMS[item.kind]})\\p{L}*\\.?\\s+${item.number}(?![\\d])`, 'iu')
    return !pattern.test(text)
  })
}

/** Napomena za dijalog izvoza; prazno kad je sve spomenuto ili rad nema prikaza. */
export function displayReferenceNotes(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const missing = unreferencedDisplays(manuscript)
  if (!missing.length) return []
  const list = missing.map((item) => `${LABEL[item.kind]} ${item.number}${item.caption ? ` (${item.caption})` : ''}`).join('; ')
  return [`Tekst ne spominje: ${list}. Svaki prikaz treba pozvati u tekstu malim slovom i brojem, npr. "u tablici 2" ili "na grafikonu 1".`]
}

const ANNOUNCED = /(?<!\p{L})(tabli[cč]|tabel|grafikon|dijagram|shem|slik)\p{L}{0,3}\.?\s+(\d{1,2}(?:\.\d{1,2}){0,2})(?![\d%\p{L}]|\.\p{Ll}(?!\p{L})|\.\d|,\d)/giu
/** Natpis na početku odlomka: "Slika 3. Trg", "Grafikon 2: udio", "Tablica 4"; "Slika 3 prikazuje trg" je rečenica. */
const CAPTION = /^\s*(Tablica|Tabela|Grafikon|Dijagram|Shema|Slika|TABLICA|TABELA|GRAFIKON|DIJAGRAM|SHEMA|SLIKA)\s+(\d{1,2}(?:\.\d{1,2}){0,2})(?![\d\p{L}])(?:\.?\s*$|\.?\s*[:–-]|\.?\s*[\p{Lu}„"(\d])/u
const KIND_NAME: ReadonlyArray<readonly [RegExp, string]> = [[/^tab/i, 'Tablica'], [/^graf/i, 'Grafikon'], [/^dij/i, 'Dijagram'], [/^shem/i, 'Shema'], [/^slik/i, 'Slika']]

const nameOf = (kind: string, number: string): string => `${KIND_NAME.find(([re]) => re.test(kind))![1]} ${number}`
const plain = (node: TiptapNode): string => (typeof node.text === 'string' ? node.text : (node.content || []).map(plain).join(''))
/** Odlomci rada u kojima se prikazi najavljuju: bez literature, popisa i naslovnice (ondje je "Popis slika 47" broj stranice). */
function displayParagraphs(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const out: string[] = []
  const visit = (node: TiptapNode) => {
    if (tableData(node) || chartData(node) || node.type === DIAGRAM_NODE || node.type === FIGURE_NODE) return
    if (node.type !== 'paragraph') { (node.content || []).forEach(visit); return }
    out.push(plain(node))
  }
  const sections = manuscript.sections.filter((section) => section.kind !== 'references')
  withoutApparatus(sections, (section) => plain(section.content).length).forEach((section) => visit(section.content))
  return out
}

/** Prikazi čiji natpis stoji u rukopisu kao običan odlomak. */
export function captionedDisplays(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  return [...new Set(displayParagraphs(manuscript).flatMap((text) => { const match = CAPTION.exec(text); return match ? [nameOf(match[1], match[2])] : [] }))]
}

/**
 * Prikazi koje tekst najavljuje brojem, a rukopis ih nema ("Shema 1 prikazuje korake" bez sheme). Prikaz iz tuđeg rada (u zagradi
 * s godinom ili u fusnoti) ne broji se. Slika, shema, dijagram i grafikon smiju se zamijeniti: shema je u rukopisu i slika i dijagram.
 */
export function missingDisplays(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const existing = manuscriptDisplays(manuscript)
  const has = (name: string) => existing.some((item) => `${LABEL[item.kind]} ${item.number}` === name)
  const named = new Set<string>()
  for (const paragraph of displayParagraphs(manuscript)) {
    const text = paragraph.replace(/\([^()]*(?:19|20)\d{2}[^()]*\)/g, ' ')
    for (const match of text.matchAll(ANNOUNCED)) {
      // Redak sadržaja ("Popis slika 47", "Izrada tablice 21") završava brojem stranice, a rečenica točkom; "tablice 0 do 9" je raspon.
      const contents = match.index > 0 && !text.slice(match.index + match[0].length).trim()
      if (!contents && match[2] !== '0') named.add(nameOf(match[1], match[2]))
    }
  }
  // Prikaz bez istoimenog para smije zauzeti preostali (shema umetnuta kao slika, "Tablica 2.1"); tek višak znači da ga nema.
  const isTable = (name: string) => name.startsWith('Tablica')
  return [true, false].flatMap((tables) => {
    const names = [...named].filter((name) => isTable(name) === tables)
    const open = names.filter((name) => !has(name))
    const spare = existing.filter((item) => (item.kind === 'tablica') === tables).length - (names.length - open.length)
    return open.slice(Math.max(0, spare))
  })
}

/** Napomena za dijalog izvoza: natpis bez prikaza u Wordu ostaje prazan. */
export function missingDisplayNotes(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const missing = missingDisplays(manuscript)
  return missing.length ? [`Tekst najavljuje prikaz kojeg u rukopisu nema: ${missing.join('; ')}. Umetni ga ili makni natpis i rečenicu o njemu, jer će u Wordu ostati samo natpis.`] : []
}
