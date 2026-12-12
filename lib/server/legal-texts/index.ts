// Službeni tekst članaka pravnih izvora kao građa u uputi modelu (samo server). Izvor teksta je snimka
// eu-treaties-hr-2016.json koju generira scripts/legal-texts/eu-treaties.mjs iz službenog XHTML-a Ureda za
// publikacije (Cellar), s podrijetlom (poveznica, verzija, datum preuzimanja, uvjeti ponovne uporabe). Tekst se
// nikad ne piše rukom ni po sjećanju; akt bez snimke ne dobiva odlomke (model tada ne tvrdi što članak kaže).
//
// Odlomak ima lokator "čl. N" (pageKind `article`), pa ga model citira člankom, a provjera citata uspoređuje
// tvrdnju s tekstom članka. Dug stavak dijeli se na granici rečenice da stane u izvadak odlomka upute.
import { legalActOf, type LegalSourceLike } from '../../academic/legal-source'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import { rankPassages } from '../../evidence/rank'
import { tokenize } from '../../evidence/text'
import snapshot from './eu-treaties-hr-2016.json'

export interface LegalTextParagraph { n: number | null; text: string }
export interface LegalTextArticle { number: number; former?: string; paragraphs: LegalTextParagraph[] }
export interface LegalTextAct {
  celex: string
  key: string
  title: string
  language: string
  version: string
  manifestation: string | null
  sourceUrl: string
  eurlexUrl: string
  obtainedAt: string
  licence: string
  attribution: string
  articles: LegalTextArticle[]
}

export const LEGAL_TEXTS: readonly LegalTextAct[] = (snapshot as { acts: LegalTextAct[] }).acts

/** Najviše znakova u jednom odlomku (izvadak odlomka u uputi je 700 znakova, source-context PASSAGE_QUOTE_CHARS). */
export const LEGAL_PASSAGE_CHARS = 650
/** Najviše odlomaka službenog teksta po zadatku pisanja (rangirani po dijelu). */
export const LEGAL_PASSAGES_MAX = 4
/** Najviše odlomaka članaka koje poglavlje citira (provjera citata). */
export const LEGAL_CITED_MAX = 8

export function legalTextFor(source: LegalSourceLike): LegalTextAct | null {
  const act = legalActOf(source)
  return act ? LEGAL_TEXTS.find((item) => item.celex === act.celex) ?? null : null
}

/** Stavak u dijelove do `max` znakova, na granici rečenice (rečenica dulja od granice ostaje cijela). */
export function chunkParagraph(text: string, max: number = LEGAL_PASSAGE_CHARS): string[] {
  if (text.length <= max) return [text]
  const sentences = text.split(/(?<=[.;:])\s+(?=[\p{Lu}(\d—–-])/u)
  const out: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (current && current.length + 1 + sentence.length > max) { out.push(current); current = sentence }
    else current = current ? `${current} ${sentence}` : sentence
  }
  if (current) out.push(current)
  return out
}

/** Članci koje izvadak izvora navodi kao relevantne za temu (primary.ts: "Relevantni članci za temu: 18, 21, ..."). */
function abstractArticles(abstract: string | undefined): number[] {
  const match = /Relevantni članci za temu:\s*([\d,\s]+)/.exec(abstract ?? '')
  return match ? match[1].split(',').map((item) => Number(item.trim())).filter((n) => Number.isInteger(n) && n > 0) : []
}

/** Članci koje tekst citira uz ključ akta: (UEU, 2016: čl. 24), (UEU, čl. 24. st. 2), UEU (2016: čl. 31). */
export function citedArticles(text: string, key: string): number[] {
  const out = new Set<number>()
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${escaped}[^()]{0,20}?čl\\.\\s*(\\d{1,3})(?:\\.?\\s*(?:[,i]|i)\\s*(\\d{1,3}))?`, 'gu')
  for (const match of text.matchAll(pattern)) {
    out.add(Number(match[1]))
    if (match[2]) out.add(Number(match[2]))
  }
  return [...out]
}

interface Candidate { snapshot: EvidenceSnapshot; article: number }

function candidatesOf(sourceId: string, act: LegalTextAct): Candidate[] {
  const out: Candidate[] = []
  let passage = 0
  for (const article of act.articles) {
    for (const paragraph of article.paragraphs) {
      for (const text of chunkParagraph(paragraph.text)) {
        passage += 1
        out.push({ article: article.number, snapshot: { sourceId, pageLabel: String(article.number), pageKind: 'article', passage, text } })
      }
    }
  }
  return out
}

export interface LegalEvidenceInput {
  sources: ReadonlyArray<LegalSourceLike & { id: string; abstract?: string }>
  /** Tekst dijela (naslov, plan poglavlja, naslov rada) za rangiranje članaka. */
  query: string
  /** Tekst poglavlja (provjera citata): odlomci članaka koje citira idu prvi. */
  cited?: string
  max?: number
}

/**
 * Odlomci službenog teksta za izvore s poznatim aktom u snimci. Provjera citata: svi odlomci citiranih članaka
 * (do LEGAL_CITED_MAX). Pisanje: najrelevantniji odlomci za dio (BM25), samo iz članaka koje izvor navodi za temu
 * kad ih navodi. Izvor bez snimke ne daje ništa.
 */
export function legalEvidence(input: LegalEvidenceInput): EvidenceSnapshot[] {
  const out: EvidenceSnapshot[] = []
  const max = input.max ?? (input.cited ? LEGAL_CITED_MAX : LEGAL_PASSAGES_MAX)
  for (const source of input.sources) {
    const act = legalTextFor(source)
    if (!act) continue
    const all = candidatesOf(source.id, act)
    if (input.cited !== undefined) {
      const wanted = new Set(citedArticles(input.cited, act.key))
      out.push(...all.filter((item) => wanted.has(item.article)).map((item) => item.snapshot))
      continue
    }
    const topical = new Set(abstractArticles(source.abstract))
    const pool = topical.size ? all.filter((item) => topical.has(item.article)) : all
    const query = tokenize(input.query)
    if (!query.length) continue
    const ranked = rankPassages(query, pool.map((item, index) => ({ id: String(index).padStart(6, '0'), sourceId: item.snapshot.sourceId, pageLabel: item.snapshot.pageLabel, pageKind: 'none' as const, passage: item.snapshot.passage, text: item.snapshot.text, charStart: 0, charEnd: 0 })))
    out.push(...ranked.slice(0, max).map(({ passage }) => pool[Number(passage.id)].snapshot))
  }
  return out.slice(0, max)
}
