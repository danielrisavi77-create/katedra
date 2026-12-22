// Raspored odlomaka po stranicama A4 za prikaz "Cijeli rad". Čista funkcija nad izmjerenim visinama: preglednik mjeri
// retke, a ovdje se odlučuje što staje na koju stranicu. Pravila su Wordova zadana (najmanje dva retka odlomka na svakoj
// strani prijeloma, naslov ostaje uz sljedeći odlomak, fusnota na stranici svoje oznake). Prijelom je približan: konačni
// daje Word, jer on mjeri vlastitim fontom.

export interface FlowLine {
  height: number
  /** Redni brojevi fusnota čija je oznaka u ovom retku. */
  notes?: readonly number[]
}

export interface FlowBlock {
  id: string
  before: number
  after: number
  lines: readonly FlowLine[]
  keepNext?: boolean
  breakBefore?: boolean
  /** Najmanji broj redaka s obje strane prijeloma; 0 znači da se blok ne dijeli. */
  minLines: number
  /** Visina zaglavlja koje se ponavlja kad se tablica nastavlja na novoj stranici. */
  repeatHeader?: number
}

export interface PageSlice { id: string; from: number; to: number }
export interface FlowPage { slices: PageSlice[]; notes: number[] }

export interface PageBox {
  height: number
  noteHeight: (note: number) => number
  /** Crta i razmak iznad prve fusnote na stranici. */
  noteRule: number
}

const TOLERANCE = 0.5

export function paginate(blocks: readonly FlowBlock[], box: PageBox): FlowPage[] {
  const pages: FlowPage[] = []
  let page: FlowPage = { slices: [], notes: [] }
  let used = 0
  let after = 0
  let noteSpace = 0
  const flush = () => {
    if (!page.slices.length) return
    pages.push(page)
    page = { slices: [], notes: [] }
    used = 0
    after = 0
    noteSpace = 0
  }
  const notesOf = (lines: readonly FlowLine[]) => lines.flatMap((line) => [...(line.notes ?? [])])
  const notesCost = (notes: readonly number[]) => notes.length ? notes.reduce((sum, note) => sum + box.noteHeight(note), noteSpace ? 0 : box.noteRule) : 0
  /** Naslovi na dnu stranice idu zajedno s blokom koji ne stane; nikad ne ispražnjuju stranicu. */
  const pullKept = (index: number): number => {
    let keep = page.slices.length
    let back = index
    while (keep > 0 && back > 0 && blocks[back - 1].keepNext && page.slices[keep - 1].id === blocks[back - 1].id && page.slices[keep - 1].from === 0) { keep -= 1; back -= 1 }
    if (keep === 0 || back === index) return index
    page.slices.length = keep
    return back
  }

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (block.breakBefore) flush()
    let from = 0
    let moved = false
    while (from < block.lines.length) {
      const top = page.slices.length === 0
      // Na vrhu stranice nakon prirodnog prijeloma razmak ispred odlomka otpada; iza prijeloma stranice ostaje.
      const gap = top ? (block.breakBefore && from === 0 ? block.before : 0) : after + (from === 0 ? block.before : 0)
      const header = from > 0 ? block.repeatHeader ?? 0 : 0
      let height = gap + header
      let count = 0
      const total = block.lines.length - from
      while (count < total) {
        const next = height + block.lines[from + count].height
        const notes = notesOf(block.lines.slice(from, from + count + 1))
        if (used + next + noteSpace + notesCost(notes) > box.height + TOLERANCE) break
        height = next
        count += 1
      }
      if (count < total) {
        if (block.minLines === 0) count = 0
        else {
          if (total - count < block.minLines) count = total - block.minLines
          if (count < block.minLines) count = 0
        }
      }
      if (count <= 0) {
        if (!top) {
          const back = from === 0 ? pullKept(index) : index
          flush()
          if (back !== index) { index = back - 1; moved = true; break }
          continue
        }
        // Blok viši od cijele stranice: ide sam, da petlja uvijek napreduje.
        count = block.minLines === 0 ? total : Math.max(1, count)
      }
      const taken = block.lines.slice(from, from + count)
      const notes = notesOf(taken)
      noteSpace += notesCost(notes)
      used += gap + header + taken.reduce((sum, line) => sum + line.height, 0)
      page.slices.push({ id: block.id, from, to: from + count })
      page.notes.push(...notes)
      from += count
      if (from < block.lines.length) flush()
      else after = block.after
    }
    if (moved) continue
  }
  flush()
  return pages
}
