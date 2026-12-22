// Prikazi rada (tablice, grafikoni, dijagrami, slike) redom kojim ih Word izvoz numerira, i provjera da se svaki
// spominje u tekstu ("u tablici 2", "na grafikonu 3", "slika 1"). Kućno pravilo FPZG-a (glas_fpzg.md):
// svaki prikaz mora biti spomenut u tekstu. Čista funkcija nad rukopisom; ništa ne mijenja.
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
