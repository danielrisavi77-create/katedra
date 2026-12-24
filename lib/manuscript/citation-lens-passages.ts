// Odlomci pohranjenog izvora najbliži tvrdnji uz koju stoji citat. Blizina je podudarnost riječi (BM25 i rječnik prijevoda
// iz lib/evidence): kaže gdje u izvoru gledati, a ne podupire li izvor tvrdnju. Zato rezultat nema ocjenu ni presudu.
import { focusTokens, focusWeights } from '../evidence/focus'
import { materialPassages } from '../evidence/passages'
import { rankPassages } from '../evidence/rank'
import { clipAtWord } from '../evidence/text'
import type { EvidencePassage, EvidenceSourceRecord } from '../evidence/types'

export const LENS_PASSAGES = 3
const PASSAGE_CHARS = 900
/** Jedna zajednička riječ je slučajnost, ne blizina. */
const MIN_SHARED = 2

export interface LensPassage {
  id: string
  text: string
  /** Stranica za prikaz ili izričita oznaka da je nema. */
  page: string
  /** Odlomak je sa stranice navedene u citatu (samo tiskane oznake). */
  citedPage: boolean
  /** Navod iz rečenice pod navodnicima doslovno stoji u odlomku. */
  literal: boolean
}

export function pageText(passage: Pick<EvidencePassage, 'pageLabel' | 'pageKind'>): string {
  if (passage.pageLabel === null || passage.pageKind === 'none') return 'Bez oznake stranice'
  return passage.pageKind === 'printed' ? `Str. ${passage.pageLabel}` : `${passage.pageLabel}. stranica datoteke, tiskani broj nije poznat`
}

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Navodi pod navodnicima s barem četiri riječi. */
function quotes(sentence: string): string[] {
  return [...sentence.matchAll(/[„"“»]([^„"“”»«]{12,})[”"“«]/g)].map((match) => plain(match[1])).filter((quote) => quote.split(' ').length >= 4)
}

export function nearestPassages(input: { sentence: string; claim: string; record: EvidenceSourceRecord; pages?: readonly string[] }): LensPassage[] {
  const passages = materialPassages(input.record)
  const weights = focusWeights({ text: input.claim })
  const quoted = quotes(input.sentence)
  const cited = new Set(input.pages ?? [])
  const isCited = (passage: EvidencePassage) => passage.pageKind === 'printed' && passage.pageLabel !== null && cited.has(passage.pageLabel)
  const isLiteral = (passage: EvidencePassage) => quoted.some((quote) => ` ${plain(passage.text)} `.includes(` ${quote} `))
  // Srodnice (~) su slabiji trag od iste riječi pa same ne čine blizinu.
  const shared = (passage: EvidencePassage) => new Set(focusTokens(passage.text).filter((token) => !token.startsWith('~') && weights.has(token))).size
  const near = rankPassages(weights, passages, (passage) => focusTokens(passage.text)).map(({ passage }) => passage).filter((passage) => shared(passage) >= MIN_SHARED)
  const literal = passages.filter(isLiteral)
  const onPage = near.find(isCited)
  const chosen = [...new Set([...literal, ...near.slice(0, LENS_PASSAGES), ...(onPage ? [onPage] : [])])]
  const top = chosen.slice(0, LENS_PASSAGES)
  // Odlomak sa stranice iz citata ostaje vidljiv i kad po riječima nije među prvima.
  if (onPage && !top.includes(onPage)) top[top.length - 1] = onPage
  return top.map((passage) => ({ id: passage.id, text: clipAtWord(passage.text, PASSAGE_CHARS), page: pageText(passage), citedPage: isCited(passage), literal: isLiteral(passage) }))
}
