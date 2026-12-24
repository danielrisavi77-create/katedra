// Stranica uz citat, bez modela: potvrda iz dohvaćenog odlomka, inače uklanjanje samo gdje stil stranicu ne traži.
import type { CitationFinding } from '../citation-check'
import type { ManuscriptSourceV1 } from '../types'
import { pageSlots, withoutPage, withPage, type PageSlot } from './citations'
import { claimOf, confirmPage, directQuotes, usesPages, withoutPagination, type Candidate, type RepairMaterial } from './evidence'
import type { RepairAction, RepairStyle } from './types'

export interface PageResult {
  text: string
  action: Extract<RepairAction, 'stranica_potvrdena' | 'stranica_ispravljena' | 'stranica_uklonjena'>
  page?: string
  candidate?: Candidate
  sourceId: string
  /** Izvor je web stranica bez paginacije. */
  web?: true
}

/** Mjesta stranice koja čekaju potvrdu: oznake, a upisani broj samo kad ga nalaz provjere osporava. */
export function openSlots(sentence: string, finding: Pick<CitationFinding, 'problem' | 'origin' | 'sourceKey'>, sources: readonly ManuscriptSourceV1[]): PageSlot[] {
  const slots = pageSlots(sentence, sources)
  const key = /^I(\d+)$/.exec(finding.sourceKey ?? '')
  const named = key ? sources[Number(key[1]) - 1]?.id : undefined
  return slots.filter((slot) => {
    if (slot.page === null) return true
    if (finding.problem !== 'provjeri_stranicu' || finding.origin === 'local' || (named && slot.piece.sourceId !== named)) return false
    // Broj uz oznaku iza istog citata rješava se kroz oznaku.
    return !slots.some((other) => other.trailing && other.piece.start === slot.piece.start)
  })
}

/** Izvor čiju stranicu treba potvrditi, kad ga popis nedvojbeno određuje i kad se citira stranicom. */
export const slotSource = (slot: PageSlot, sources: readonly ManuscriptSourceV1[]): ManuscriptSourceV1 | null => {
  const source = sources.find((item) => item.id === slot.piece.sourceId)
  return source && usesPages(source) ? source : null
}

/** Rečenica bez nepotvrđene stranice tog citata: i oznaka iza citata i broj u njemu. */
function dropPage(sentence: string, slot: PageSlot, sources: readonly ManuscriptSourceV1[]): string {
  const bare = withoutPage(sentence, slot)
  if (!slot.trailing) return bare
  const inside = pageSlots(bare, sources).find((item) => !item.trailing && item.piece.start === slot.piece.start)
  return inside ? withoutPage(bare, inside) : bare
}

export function setPage(sentence: string, slot: PageSlot, page: string, style: RepairStyle, sources: readonly ManuscriptSourceV1[]): string | null {
  const next = withPage(sentence, slot, page, style.key, sources)
  if (next === null) return null
  // Upis ne smije promijeniti na koji izvor citat upućuje.
  const same = (text: string): string => pageSlots(text, sources).map((item) => item.piece.sourceId).join('|')
  return same(next).includes(slot.piece.sourceId as string) ? next : null
}

/** Sve što se o stranicama rečenice može riješiti kodom. Prazan popis: ništa nije potvrđeno ni uklonjeno. */
export function repairPages(sentence: string, finding: Pick<CitationFinding, 'problem' | 'origin' | 'sourceKey'>, material: RepairMaterial, style: RepairStyle): PageResult[] {
  const claim = claimOf(sentence, material.sources)
  const out: PageResult[] = []
  let text = sentence
  // Od kraja prema početku: izmjena ne pomiče mjesta ispred sebe.
  for (const slot of openSlots(sentence, finding, material.sources).sort((a, b) => b.start - a.start)) {
    const source = slotSource(slot, material.sources)
    if (!source) continue
    const confirmed = confirmPage(claim, source.id, material)
    const next = confirmed ? setPage(text, slot, confirmed.page, style, material.sources) : null
    if (confirmed && next !== null) {
      const written = slot.page ?? pageSlots(sentence, material.sources).find((item) => !item.trailing && item.piece.start === slot.piece.start)?.page ?? null
      out.unshift({ text: next, action: written && written !== confirmed.page ? 'stranica_ispravljena' : 'stranica_potvrdena', page: confirmed.page, candidate: confirmed.candidate, sourceId: source.id })
      text = next
      continue
    }
    const web = withoutPagination(source.id, material)
    if (!web && (style.pages !== 'navod' || directQuotes(claim).length)) continue
    // Upisani broj može biti točan iako nije potvrđen: miče se samo prazna oznaka, a broj ostaje otvoren.
    if (!web && (slot.page !== null || pageSlots(sentence, material.sources).some((item) => !item.trailing && item.page !== null && item.piece.start === slot.piece.start))) continue
    text = dropPage(text, slot, material.sources)
    out.unshift({ text, action: 'stranica_uklonjena', sourceId: source.id, ...(web ? { web: true as const } : {}) })
  }
  return out.map((item) => ({ ...item, text }))
}
