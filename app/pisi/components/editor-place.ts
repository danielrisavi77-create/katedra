// Prijelaz s nalaza pregleda na mjesto u uređivaču. Tekst se od pregleda mogao promijeniti, pa se rečenica najprije traži u svom bloku,
// zatim u ostalima; kad je više nema, pokazivač dolazi na početak bloka.
import type { Node } from '@tiptap/pm/model'
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'

import type { PlaceJump } from '../../../lib/quality/review/blocks'

/** Položaj traženog teksta u bloku; razmaci se svode na jedan, a fusnote i prijelomi retka preskaču. */
function rangeIn(node: Node, start: number, find: string): { from: number; to: number } | null {
  let text = ''
  const at: number[] = []
  const push = (char: string, position: number) => { if (char !== ' ' || (text && !text.endsWith(' '))) { text += char; at.push(position) } }
  node.descendants((child, offset) => {
    if (child.isText) for (let index = 0; index < (child.text ?? '').length; index += 1) push(/\s/.test(child.text![index]) ? ' ' : child.text![index], start + 1 + offset + index)
    else if (child.type.name === 'hardBreak' || child.isTextblock) push(' ', start + 1 + offset)
  })
  const hit = text.indexOf(find)
  return hit < 0 ? null : { from: at[hit], to: at[hit + find.length - 1] + 1 }
}

export function placeSelection(doc: Node, place: PlaceJump): Selection {
  const blocks: Array<{ node: Node; start: number }> = []
  doc.forEach((node, start) => { blocks.push({ node, start }) })
  const own = blocks[place.block]
  const find = place.find.replace(/…$/, '').trim()
  if (find) {
    for (const block of own ? [own, ...blocks.filter((item) => item !== own)] : blocks) {
      const range = rangeIn(block.node, block.start, find)
      if (range) return TextSelection.create(doc, range.from, range.to)
    }
  }
  if (!own) return Selection.atStart(doc)
  return own.node.isAtom ? NodeSelection.create(doc, own.start) : Selection.near(doc.resolve(own.start + 1))
}
