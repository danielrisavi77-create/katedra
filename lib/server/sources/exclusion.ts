// Zaštita od curenja: popis izuzeća izvora (npr. izvorni obranjeni rad koji se mjeri). Izvor se izbacuje
// ako se podudara naslovom (sličnost), autorom uz sličan naslov, DOI-jem, handleom/URN-om ili
// poveznicom repozitorija (host + putanja). Čista funkcija: bez mreže, bez stanja.
import { cleanDoi } from './normalize'
import type { SourceCandidate } from './types'

export interface SourceExclusion {
  /** Naslovi koji se ne smiju pojaviti kao izvor. */
  titles?: string[]
  /** Autori u obliku "Prezime, Ime" ili "Ime Prezime". */
  authors?: string[]
  /** DOI, handle ili URN (npr. "urn:nbn:hr:...", "hdl.handle.net/11142/123", "10.1000/x"). */
  identifiers?: string[]
  /** Poveznice repozitorija; podudara se host i početak putanje. */
  repositoryUrls?: string[]
}

export const TITLE_EXCLUDE_SIMILARITY = 0.8
export const TITLE_WITH_AUTHOR_SIMILARITY = 0.5

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
const tokens = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((t) => t.length > 2)

/** Diceov koeficijent nad skupovima rijeci naslova (0 do 1). */
export function titleSimilarity(a: string, b: string): number {
  const x = new Set(tokens(a))
  const y = new Set(tokens(b))
  if (!x.size || !y.size) return 0
  let shared = 0
  for (const t of x) if (y.has(t)) shared += 1
  return (2 * shared) / (x.size + y.size)
}

function familyOf(name: string): string {
  const trimmed = name.trim()
  if (trimmed.includes(',')) return fold(trimmed.split(',')[0]).replace(/[^a-z0-9]+/g, '')
  const parts = trimmed.split(/\s+/)
  return fold(parts[parts.length - 1] ?? '').replace(/[^a-z0-9]+/g, '')
}

function hostPath(raw: string): { host: string; path: string } | null {
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`)
    return { host: url.hostname.toLowerCase().replace(/^www\./, ''), path: url.pathname.replace(/\/+$/, '').toLowerCase() }
  } catch { return null }
}

const idKey = (raw: string) => fold(raw).replace(/^https?:\/\/(dx\.)?(doi\.org\/)?/, '').replace(/\/+$/, '')

export interface ExclusionMatch { reason: 'doi' | 'identifikator' | 'repozitorij' | 'naslov' | 'autor+naslov'; detail: string }

export function matchExclusion(candidate: SourceCandidate, exclusion: SourceExclusion | undefined): ExclusionMatch | null {
  if (!exclusion) return null
  const urls = [candidate.url, candidate.oaPdfUrl].filter((u): u is string => Boolean(u))
  const haystack = [candidate.id, candidate.doi ?? '', ...urls].map((s) => fold(s))

  for (const raw of exclusion.identifiers ?? []) {
    const doi = cleanDoi(raw)
    if (doi && candidate.doi && fold(candidate.doi) === fold(doi)) return { reason: 'doi', detail: doi }
    const key = idKey(raw)
    if (key.length >= 6 && haystack.some((h) => h.includes(key))) return { reason: 'identifikator', detail: raw }
  }
  for (const raw of exclusion.repositoryUrls ?? []) {
    const wanted = hostPath(raw)
    if (!wanted) continue
    for (const url of urls) {
      const got = hostPath(url)
      if (got && got.host === wanted.host && (wanted.path === '' ? false : got.path === wanted.path || got.path.startsWith(`${wanted.path}/`))) return { reason: 'repozitorij', detail: raw }
    }
  }
  const families = (exclusion.authors ?? []).map(familyOf).filter(Boolean)
  const candFamilies = new Set(candidate.authors.map((a) => fold(a.family).replace(/[^a-z0-9]+/g, '')))
  const sameAuthor = families.some((f) => candFamilies.has(f))
  for (const title of exclusion.titles ?? []) {
    const sim = titleSimilarity(candidate.title, title)
    if (sim >= TITLE_EXCLUDE_SIMILARITY) return { reason: 'naslov', detail: title }
    if (sameAuthor && sim >= TITLE_WITH_AUTHOR_SIMILARITY) return { reason: 'autor+naslov', detail: title }
  }
  return null
}

export function applyExclusion<T extends SourceCandidate>(candidates: readonly T[], exclusion: SourceExclusion | undefined): { kept: T[]; excluded: Array<{ id: string; title: string; match: ExclusionMatch }> } {
  const kept: T[] = []
  const excluded: Array<{ id: string; title: string; match: ExclusionMatch }> = []
  for (const c of candidates) {
    const match = matchExclusion(c, exclusion)
    if (match) excluded.push({ id: c.id, title: c.title, match })
    else kept.push(c)
  }
  return { kept, excluded }
}
