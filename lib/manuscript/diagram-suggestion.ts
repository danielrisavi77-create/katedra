// Prijedlog dijagrama iz teksta rada. Model vraća samo strukturirane retke; ovdje se svaki redak provjerava prema tekstu
// sekcije: brojka koje u tekstu nema ili pretežno nepoznate riječi izbacuju redak. Provjera hvata izmišljene pojmove, ne i
// krivu vezu među stvarnima, pa prijedlog uvijek otvara dijalog za uređivanje i nikad ne ulazi u rad sam.
import { DIAGRAM_KINDS, DIAGRAM_LABEL, diagramRows, type DiagramKind } from './diagrams'

export interface DiagramSuggestion {
  kind: DiagramKind
  caption: string
  rows: string[][]
  /** Retci koje je model predložio, a nemaju potporu u tekstu; prikazuju se studentu, ne ulaze u dijagram. */
  dropped: string[]
}

/** Udio sadržajnih riječi retka koje moraju postojati u tekstu (po osnovi riječi, zbog padeža). */
const GROUNDED_SHARE = 0.7

const fold = (value: string) => value.toLocaleLowerCase('hr-HR').replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
const wordsOf = (value: string) => fold(value).match(/\p{L}{4,}/gu) ?? []
const stem = (word: string) => word.slice(0, Math.max(4, Math.min(6, word.length - 2)))
const numbersOf = (value: string) => value.match(/\d+(?:[.,]\d+)*/g) ?? []

export function isGrounded(row: readonly string[], source: string): boolean {
  const known = new Set(numbersOf(source))
  if (row.flatMap(numbersOf).some((number) => !known.has(number))) return false
  const words = row.flatMap(wordsOf)
  if (!words.length) return row.some((value) => value.trim() !== '' && fold(source).includes(fold(value.trim())))
  const all = [...new Set(wordsOf(source))]
  return words.filter((word) => all.some((item) => item.startsWith(stem(word)))).length / words.length >= GROUNDED_SHARE
}

/** Odgovor modela u prijedlog; null kad nije JSON zadanog oblika ili iza provjere ne ostane dovoljno redaka. */
export function parseDiagramSuggestion(answer: string, source: string): DiagramSuggestion | null {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0]
  if (!json) return null
  let value: unknown
  try { value = JSON.parse(json) } catch { return null }
  if (!value || typeof value !== 'object') return null
  const { kind, caption, rows } = value as Record<string, unknown>
  const found = DIAGRAM_KINDS.find((item) => item === kind)
  if (!found || !Array.isArray(rows)) return null
  const proposed = rows.filter(Array.isArray).slice(0, 40).map((row) => [0, 1].map((at) => (typeof row[at] === 'string' || typeof row[at] === 'number' ? String(row[at]).trim() : '')))
  // Razina hijerarhije je redni broj koji dodjeljuje model, a nazivi polja matrice (npr. "Snage") su okvir, ne tvrdnja.
  const claim = (row: string[]) => (found === 'hijerarhija' || found === 'matrica' ? [row[1]] : row)
  const dropped: string[] = []
  const kept = proposed.flatMap((row) => {
    if (found === 'matrica') {
      const items = row[1].split(';').map((item) => item.trim()).filter(Boolean)
      const good = items.filter((item) => isGrounded([item], source))
      dropped.push(...items.filter((item) => !good.includes(item)))
      return [[row[0], good.join('; ')]]
    }
    if (isGrounded(claim(row), source)) return [row]
    dropped.push(claim(row).filter(Boolean).join(': '))
    return []
  })
  const valid = diagramRows(found, kept)
  if (valid.length < DIAGRAM_LABEL[found].min || (found === 'matrica' && !valid.some((row) => row[1]))) return null
  return { kind: found, caption: typeof caption === 'string' ? caption.replace(/\s+/g, ' ').trim().slice(0, 200) : '', rows: valid, dropped: dropped.filter(Boolean) }
}
