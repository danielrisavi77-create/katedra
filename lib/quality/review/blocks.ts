// Blokovi studentova teksta s mjestom u radu: poglavlje, redni broj odlomka i položaj u uređivaču. Provjere iz njih čitaju tekst, a
// nalaz dobiva mjesto na koje student može skočiti.
import { sectionRole, type SectionRole } from '../../academic/section-roles'
import { documentText } from '../../manuscript/model'
import type { ManuscriptV1, TiptapNode } from '../../manuscript/types'
import { withoutFootnoteBodies } from '../style/text'

export interface TextBlock {
  sectionId: string
  section: string
  role: SectionRole
  /** Položaj bloka u sadržaju sekcije (od 0). */
  block: number
  /** Redni broj odlomka u poglavlju, od 1; naslovi se ne broje. */
  paragraph: number
  node: TiptapNode
  /** Tekst bloka, fusnote kao ^[...]. */
  text: string
}

/** Mjesto za prijelaz u uređivač. `find` je tekst bez fusnota; prazan znači cijeli blok. */
export interface PlaceJump { sectionId: string; block: number; find: string }

export interface ReviewPlace { section: string; text: string; paragraph?: number; jump?: PlaceJump }

export const flat = (text: string): string => withoutFootnoteBodies(text).replace(/\s+/g, ' ').trim()

export function textBlocks(sections: ManuscriptV1['sections']): TextBlock[] {
  return [...sections].sort((a, b) => a.order - b.order).flatMap((section) => {
    const role = sectionRole(section.title, section.kind)
    let paragraph = 0
    return (section.content.content ?? []).flatMap((node, block): TextBlock[] => {
      if (node.type === 'heading') return []
      const text = documentText({ type: 'doc', content: [node] }).trim()
      if (!text) return []
      paragraph += 1
      return [{ sectionId: section.id, section: section.title, role, block, paragraph, node, text }]
    })
  })
}

export function placeOf(block: TextBlock, text: string, find = flat(text)): ReviewPlace {
  return { section: block.section, text, paragraph: block.paragraph, jump: { sectionId: block.sectionId, block: block.block, find } }
}

/** Isto mjesto s odlomkom, kad se isječak nalaza može naći u tekstu poglavlja; inače nepromijenjeno. */
export function located(place: ReviewPlace, blocks: ReadonlyArray<TextBlock & { flat: string }>): ReviewPlace {
  if (place.jump) return place
  const needle = flat(place.text.split('^[')[0].replace(/^…|…$/g, '')).slice(0, 80)
  if (needle.length < 12) return place
  const block = blocks.find((item) => item.section === place.section && item.flat.includes(needle))
  return block ? placeOf(block, place.text, needle) : place
}
