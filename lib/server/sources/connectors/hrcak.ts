// Hrčak (hrcak.srce.hr): pretraga lokalnog indeksa metapodataka skupljenog preko OAI-PMH
// (scripts/sources/hrcak-harvest.mjs). Hrčak nema API za pretragu po upitu (/pretraga je zabranjena u robots.txt),
// pa se ovdje ne zove mreža: upit se razlaže na pojmovne skupine teme (concepts.ts, hrvatski i engleski oblici) i
// uspoređuje s naslovom, ključnim riječima i sažetkom zapisa. Kandidati zatim idu kroz isti filter relevantnosti
// kao ostali registri (discover.ts: relevantnost bodova + conceptVerdict), pa hrvatski izvor ulazi samo ako pogađa temu.
// SAMO SERVER: indeks nikad ne ide u preglednički paket (vidi lib/server/sources/hrcak-bundle-guard.test.ts).
// Izvor metapodataka: Hrčak (https://hrcak.srce.hr/), uvjeti: https://hrcak.srce.hr/en/politike (poveznica i atribucija).
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

import { foldText, topicConcepts } from '../concepts'
import { baseCandidate, normalizeLanguage, registryVolume, splitName } from '../normalize'
import type { SearchContext, SourceCandidate, SourceConnector, SourceType } from '../types'

export const HRCAK_ATTRIBUTION = 'Izvor metapodataka: Hrčak'
export const HRCAK_HOME = 'https://hrcak.srce.hr/'
/** Zadani položaj indeksa (od korijena projekta); `KATEDRA_HRCAK_INDEX` ga može zamijeniti. */
export const HRCAK_INDEX_PATH = path.join('data', 'sources', 'hrcak-index.json.gz')

/** Zapis indeksa (scripts/sources/hrcak-oai.mjs, HrcakRecord + `set`). */
export interface HrcakIndexRecord {
  id: string
  set?: string
  title: string
  titleAlt: string | null
  authors: string[]
  year: number | null
  journalName: string | null
  doi: string | null
  url: string
  keywords: string[]
  abstract: string | null
  abstractAlt: string | null
  language: string | null
  type: string
  volume: string | null
  issue: string | null
  datestamp: string
}

export interface HrcakIndexFile {
  version: number
  harvestedAt: string
  source: { name: string; url: string; attribution: string }
  journals: Record<string, string>
  records: HrcakIndexRecord[]
}

interface Prepared { record: HrcakIndexRecord; titles: string[]; head: string; abstract: string }
export interface HrcakIndex { harvestedAt: string; prepared: Prepared[] }

export function prepareIndex(file: HrcakIndexFile): HrcakIndex {
  return {
    harvestedAt: file.harvestedAt,
    prepared: file.records.map((record) => ({
      record,
      titles: [record.title, record.titleAlt ?? ""].map(t => foldText(t).trim()).filter(Boolean),
      head: foldText([record.title, record.titleAlt ?? '', record.keywords.join(' ')].join(' . ')),
      abstract: foldText([record.abstract ?? '', record.abstractAlt ?? ''].join(' . ')),
    })),
  }
}

const TYPE_MAP: Record<string, SourceType> = { article: 'article', conferenceObject: 'conference', bookPart: 'chapter', book: 'book', report: 'report', thesis: 'thesis', doctoralThesis: 'thesis', masterThesis: 'thesis' }

export function hrcakCandidate(r: HrcakIndexRecord, now: Date): SourceCandidate {
  const c = baseCandidate('hrcak', r.id, now, {
    title: r.title,
    doi: r.doi,
    type: TYPE_MAP[r.type] ?? 'other',
    authors: r.authors.map(splitName),
    year: r.year,
    venue: r.journalName,
    url: r.url,
    abstract: r.abstract,
    volume: registryVolume(r.volume),
    issue: registryVolume(r.issue),
    language: normalizeLanguage(r.language),
    // Znanstveni članak u Hrčku ima sažetak; uvodnici, in memoriam i prikazi knjiga ga nemaju. Recenziju po članku Hrčak ne javlja.
    peerReviewed: r.type === 'article' && Boolean(r.abstract),
  })
  return { ...c, attribution: HRCAK_ATTRIBUTION }
}

/** Najviše `limit` zapisa koji pogađaju pojmove upita, redom podudaranja (naslov i ključne riječi vrijede više od sažetka). */
export function searchHrcakIndex(index: HrcakIndex, query: string, opts: { limit: number; yearFrom?: number; now: Date }): SourceCandidate[] {
  // An exact title can be bilingual or contain only weak topic terms.
  // This changes ranking only. It never authenticates the citation.
  const key = foldText(query).trim()
  const citation = /^([a-z]+) ((?:19|20)\d{2}) (.+)$/.exec(key)
  const concepts = topicConcepts(query)
  const scored: Array<{ p: Prepared; score: number }> = []
  const tokens = concepts.groups.length ? [] : [...new Set(foldText(query).split(' ').filter((t) => t.length >= 4).map((t) => t.slice(0, Math.max(4, t.length - 2))))]
  if (!key) return []
  const hasStrong = concepts.groups.some((c) => c.strong)
  for (const p of index.prepared) {
    if (opts.yearFrom !== undefined && p.record.year !== null && p.record.year < opts.yearFrom) continue
    if (p.titles.includes(key) || (citation && p.record.year === Number(citation[2])
      && p.titles.includes(citation[3])
      && p.record.authors.some(a => foldText(a.split(',')[0]).trim() === citation[1]))) {
      scored.push({ p, score: Number.MAX_SAFE_INTEGER })
      continue
    }
    if (!concepts.groups.length && !tokens.length) continue
    let score = 0
    if (concepts.groups.length) {
      const inHead = concepts.groups.filter((c) => c.re.test(p.head))
      const inAbstract = concepts.groups.filter((c) => !inHead.includes(c) && c.re.test(p.abstract))
      const all = [...inHead, ...inAbstract]
      const strong = all.filter((c) => c.strong)
      // Jedan slab pojam (npr. samo "EU") nije pogodak; potreban je jak pojam teme ili bar dva pojma.
      if (!(hasStrong ? strong.length >= 1 : all.length >= 2)) continue
      score = 3 * inHead.length + inAbstract.length + 2 * strong.length
    } else {
      const text = `${p.head} ${p.abstract}`
      const hit = tokens.filter((t) => text.includes(` ${t}`))
      if (hit.length < Math.min(tokens.length, 2) || hit.length < Math.ceil(tokens.length * 0.6)) continue
      score = hit.length + tokens.filter((t) => p.head.includes(` ${t}`)).length
    }
    scored.push({ p, score })
  }
  scored.sort((a, b) => b.score - a.score || (b.p.record.year ?? 0) - (a.p.record.year ?? 0) || Number(b.p.record.id) - Number(a.p.record.id))
  return scored.slice(0, opts.limit).map((s) => hrcakCandidate(s.p.record, opts.now))
}

let cached: { file: string; mtimeMs: number; index: HrcakIndex } | null = null

/** Učita (i pamti) indeks s diska; null kad ga nema (konektor tada javlja da indeks nedostaje, ne baca). */
export function loadHrcakIndex(env: Record<string, string | undefined> = process.env): HrcakIndex | null {
  const file = path.resolve(env.KATEDRA_HRCAK_INDEX?.trim() || HRCAK_INDEX_PATH)
  if (!existsSync(file)) return null
  const mtimeMs = statSync(file).mtimeMs
  if (cached && cached.file === file && cached.mtimeMs === mtimeMs) return cached.index
  const parsed = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as HrcakIndexFile
  cached = { file, mtimeMs, index: prepareIndex(parsed) }
  return cached.index
}

export function createHrcakConnector(load: (env: Record<string, string | undefined>) => HrcakIndex | null = loadHrcakIndex): SourceConnector {
  return {
    id: 'hrcak',
    label: 'Hrčak',
    async search(query: string, ctx: SearchContext) {
      const index = load(ctx.env)
      if (!index) return { candidates: [], manualLink: HRCAK_HOME, note: 'Lokalni indeks Hrčka nije dostupan (npm run hrcak:harvest); pretraži ručno.' }
      return { candidates: searchHrcakIndex(index, query, { limit: ctx.limit, yearFrom: ctx.yearFrom, now: ctx.now }), note: `${HRCAK_ATTRIBUTION} (${HRCAK_HOME}), indeks od ${index.harvestedAt.slice(0, 10)}.` }
    },
  }
}

export const hrcak = createHrcakConnector()
