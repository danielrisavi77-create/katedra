/**
 * Primjedbe mentora s fotografije (zadatak mentor_photo kroz /api/chat): granice, strogo čitanje odgovora modela i
 * pretvorba u postojeće mentorove zadatke. Bez uputa modelu: one su u lib/server/writing-engine/mentor-photo.ts.
 */
import { anchorStatus, locateFeedback, MAX_FEEDBACK_CHARS, type MentorFeedbackItem } from './mentor-feedback'
import type { ManuscriptV1 } from './types'

export const MENTOR_PHOTO_LIMITS = {
  /** Dulja stranica slike poslane modelu. */
  maxEdge: 2_048,
  /** Znakova base64 (oko 1,5 MB slike); jedna slika po zahtjevu. */
  base64Chars: 2_000_000,
  /** Slika odabranih odjednom i najveća ulazna datoteka prije smanjivanja. */
  photos: 10,
  fileBytes: 40 * 1024 * 1024,
  remarks: 30,
  suggestionChars: 500,
  anchorChars: 300,
} as const

export const UNREADABLE = '[nečitko]'
export const WORDLESS = '[oznaka bez riječi]'

export type ReadingConfidence = 'visoka' | 'srednja' | 'niska'

export interface PhotoRemark {
  /** Doslovno što piše; nečitki dijelovi su UNREADABLE. */
  text: string
  /** Tiskani tekst uz primjedbu, kako ga je model pročitao. */
  printed: string
  sectionId: string
  suggestion: string
  confidence: ReadingConfidence
}

export class MentorPhotoError extends Error {}

const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const marked = (text: string) => text.replace(/[[(<]\s*ne[čc]itk\p{L}*\s*[\])>]/giu, UNREADABLE).replace(/^ne[čc]itk\p{L}*[.!]?$/iu, UNREADABLE)

/** Primjedba bez ijednog pročitanog slova: ne može na popis dok je student ne upiše. */
export const isUnread = (text: string) => !text.split(UNREADABLE).join('').replace(/[\s.,;:!…-]/g, '')

/** Unaprijed je odabrano samo sigurno i potpuno pročitano. */
export const isPreselected = (remark: PhotoRemark) => remark.confidence === 'visoka' && !remark.text.includes(UNREADABLE) && !remark.text.includes(WORDLESS)

/**
 * Odgovor modela za jednu sliku. Dio rada određuje najprije tiskani tekst nađen u rukopisu, zatim oznaka modela (P1..Pn,
 * redom sekcija), zatim sama primjedba. Nepoznata sigurnost je niska; uz nečitko nema ni visoke sigurnosti ni zadatka.
 */
export function parsePhotoRemarks(raw: string, manuscript: Pick<ManuscriptV1, 'sections'>): { remarks: PhotoRemark[]; more: boolean } {
  let value: unknown
  try { value = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) } catch { value = null }
  const answer = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  if (!Array.isArray(answer.primjedbe)) throw new MentorPhotoError('Odgovor nije potpun. Pokušaj ponovno ili slikaj manji dio stranice.')
  const remarks: PhotoRemark[] = []
  for (const entry of answer.primjedbe) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const text = marked(line(row.tekst, MAX_FEEDBACK_CHARS))
    if (!text) continue
    const uncertain = text.includes(UNREADABLE)
    const printed = line(row.uz_tekst, MENTOR_PHOTO_LIMITS.anchorChars)
    const key = typeof row.dio === 'string' ? /^P(\d{1,3})$/.exec(row.dio.trim()) : null
    const byPrinted = anchorStatus(manuscript, { anchor: printed }) === 'nepromijenjeno' ? locateFeedback(manuscript, { text: '', anchor: printed }) : undefined
    const confidence = row.sigurnost === 'visoka' || row.sigurnost === 'srednja' ? row.sigurnost : 'niska'
    remarks.push({
      text,
      printed,
      sectionId: byPrinted ?? (key ? manuscript.sections[Number(key[1]) - 1]?.id : undefined) ?? locateFeedback(manuscript, { text }) ?? '',
      suggestion: uncertain || text === WORDLESS ? '' : line(row.zadatak, MENTOR_PHOTO_LIMITS.suggestionChars),
      confidence: uncertain ? 'niska' : confidence,
    })
  }
  return { remarks: remarks.slice(0, MENTOR_PHOTO_LIMITS.remarks), more: answer.ima_jos === true || remarks.length > MENTOR_PHOTO_LIMITS.remarks }
}

/**
 * Potvrđena primjedba za postojeći popis. Tiskani tekst ide kao sidro samo kad stvarno stoji u rukopisu: krivo pročitano
 * sidro inače bi odmah javilo da je tekst izmijenjen. Prazan sectionId znači da je student ostavio bez poglavlja.
 */
export function remarkToFeedback(remark: PhotoRemark, manuscript: Pick<ManuscriptV1, 'sections'>): MentorFeedbackItem {
  const suggestion = remark.suggestion.trim()
  return {
    text: remark.text.trim().slice(0, MAX_FEEDBACK_CHARS),
    origin: 'slika',
    sectionId: remark.sectionId,
    ...(suggestion ? { suggestion } : {}),
    ...(anchorStatus(manuscript, { anchor: remark.printed }) === 'nepromijenjeno' ? { anchor: remark.printed } : {}),
  }
}

/** Modelu idu samo naslov rada i naslovi dijelova; tekst rada, izvori i podaci o studentu i mentoru ne idu uz sliku. */
export function manuscriptForPhoto(manuscript: ManuscriptV1): ManuscriptV1 {
  return { ...manuscript, sources: [], meta: {}, sections: manuscript.sections.map((section) => ({ ...section, content: { type: 'doc', content: [] } })) }
}
