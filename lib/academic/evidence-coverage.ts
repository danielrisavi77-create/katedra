// Dokazna pokrivenost poglavlja prije pisanja (RP1). Port katedra-pkg pravila, bez novog poziva modela:
// - pisanje_dokazi.md §2.1 i evidence_gate.py: tvrdnja bez potpore (`unsupported`) blokira strict gate, a izvor
//   kojem je dokaz iz `conflict/invalid` ne nosi tvrdnju;
// - pisanje.md §4 prva stavka: potpoglavlje nije napisano dok strict gate ne prođe;
// - fpzg-diplomski stranice-i-izvori.md §2 i §5: kad je dostupan samo sažetak, tvrdnja se svodi na ono što
//   stoji u sažetku (prva stranica članka), a šira interpretacija ide bez stranice;
// - plan_gate.py: poglavlje bez planiranih izvora ne prolazi plan.
// Čista funkcija nad planom poglavlja, popisom izvora i odlomcima; ništa ne zapisuje i ne logira tekst.
//
// Živi izvan lib/server/writing-engine (gard bundle-guard.test.ts) jer je trebaju i autopilot na serveru i autopilot
// u pregledniku: obje strane mjere pokrivenost istom funkcijom nad istim odlomcima koje model dobiva. Upute modelu
// (kako se iz odlomaka citira) ostaju na serveru; ovdje je samo mjerenje.
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { sourceQualityClass, type QualityClass } from '../server/sources/screen'
import { foldDiacritics } from '../evidence/text'
import { sectionRole, type SectionRole } from './section-roles'
import { citationKeyOf } from './legal-source'
import { cleanAbstract, familyNames } from './source-names'

/** Riječi po stranici plana (PlanChapter.pages * 300). */
export const COVERAGE_WORDS_PER_PAGE = 300

/** Razina građe izvora: puni tekst s odlomcima, samo sažetak, ili samo metapodaci. */
export type EvidenceLevel = 'odlomci' | 'sazetak' | 'metapodaci'

export type CoverageVerdict = 'dovoljno' | 'smanjen_opseg' | 'treba_autora'

/** Dio plana koji pokrivenost čita: AutopilotPlan.chapters[n] i RP4 `sources` (id-ovi izvora ili [I3] ključevi). */
export interface CoveragePlanChapter {
  title: string
  content?: string
  pages?: number
  /** Ciljani opseg u riječima; bez njega pages * 300. */
  words?: number
  /** Planirani izvori poglavlja: id izvora ili ključ iz konteksta ("I3"). Bez njih se čitaju iz `content`. */
  sources?: readonly string[]
  /** Uloga iz plana (AutopilotPlan.chapters[n].role); bez nje se izvodi iz naslova (sectionRole). */
  role?: string
}

/**
 * Dijelovi bez vlastitih izvora, na koje se pokrivenost ne primjenjuje: sažetak i summary (katedra-pkg
 * pisanje_dokument.md §3.0b: sažetak se provjerava protiv rada, ne protiv izvora, i ne uvodi citate), popis literature
 * i prilozi. Isti skup kao aparat u PLAN GATE-u (plan-gate.ts APPARATUS_ROLES), koji im ne traži izvore. Prvi živi test
 * (fpzg-populizam-2024): benchmark je Sažetak i Summary proglasio HARD "treba_autora" jer im plan ne navodi izvore.
 */
export const COVERAGE_EXEMPT_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])

/** Vrijedi li pokrivenost za dio: uloga iz plana ima prednost, inače se izvodi iz naslova i vrste sekcije. */
export function coverageExempt(part: { title: string; role?: string | null; kind?: Parameters<typeof sectionRole>[1] }): boolean {
  const role = part.role?.trim() || sectionRole(part.title, part.kind)
  return COVERAGE_EXEMPT_ROLES.has(role as SectionRole)
}

/**
 * Uvod i zaključak sintetiziraju rad: tvrdnje nose ranija poglavlja, pa se opseg ne mjeri brojem odlomaka ni duljinom
 * sažetaka (test engina 2026-12-22, pravo: "građa nosi 351 od 950 riječi" za zaključak). Pravila za izvore vrijede i ondje:
 * bez ijednog upotrebljivog izvora poglavlje i dalje čeka autora.
 */
export const SYNTHESIS_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['uvod', 'zakljucak'])

export interface SourceCoverage {
  /** Id izvora iz popisa rada, ili zapis iz plana koji se ne nalazi na popisu. */
  id: string
  /** Ključ iz konteksta ("I3"); null za izvor koji nije na popisu. */
  key: string | null
  /** Autor i godina za poruku studentu. */
  label: string
  level: EvidenceLevel
  /** Broj odlomaka punog teksta za taj izvor. */
  passages: number
  /** Riječi sažetka iz registra (0 bez sažetka). */
  abstractWords: number
  /** Klasa A do X samo kad je dokazana. */
  qualityClass: QualityClass | null
  /** Izvor ne smije nositi tvrdnju (klasa E ili X, ili ga nema na popisu). */
  blocked: boolean
}

export interface ChapterEvidence {
  title: string
  verdict: CoverageVerdict
  /**
   * Odakle su planirani izvori: iz plana (`sources`), iz imena autora u opisu poglavlja, ili (samo uz
   * `chapterPassages`) iz odlomaka izabranih za poglavlje kad ih plan ne imenuje.
   */
  plannedFrom: 'plan' | 'opis' | 'odlomci' | 'nema'
  planned: SourceCoverage[]
  counts: Record<EvidenceLevel, number>
  /** Ciljani opseg poglavlja iz plana; null kad ga plan ne daje. */
  plannedWords: number | null
  /** Preporučeni opseg razmjeran građi; samo za `smanjen_opseg` i kad je opseg plana poznat. */
  recommendedWords: number | null
  /** Planirani izvori bez punog teksta: student ih treba pročitati (ili priložiti) da poglavlje dobije puni opseg. */
  toRead: Array<{ id: string; key: string | null; label: string; level: EvidenceLevel }>
  reasons: string[]
}

const fold = foldDiacritics
const words = (text: string) => (text.match(/\S+/g) ?? []).length

function labelOf(source: ManuscriptSourceV1): string {
  return `${citationKeyOf(source) ?? 'autor nepoznat'} (${source.year?.trim() || 'godina nepoznata'})`
}

/** Razina građe jednog izvora iz podataka (ne iz proračuna upute). */
export function sourceEvidenceLevel(source: Pick<ManuscriptSourceV1, 'abstract'>, passageCount: number): EvidenceLevel {
  if (passageCount > 0) return 'odlomci'
  return cleanAbstract(source.abstract) ? 'sazetak' : 'metapodaci'
}

function wordPattern(word: string): RegExp {
  return new RegExp(`(?:^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z0-9]|$)`)
}

/**
 * Planirani izvori iz opisa poglavlja: prvo prezime izvora kao cijela riječ (bez dijakritika). Kad isto prvo
 * prezime ima više izvora, uzimaju se oni čija godina stoji u opisu; ako nijedna ne stoji, svi.
 */
function sourcesNamedIn(content: string, sources: readonly ManuscriptSourceV1[]): number[] {
  const text = fold(content)
  const byFamily = new Map<string, number[]>()
  sources.forEach((source, index) => {
    const first = familyNames(source.authors)[0]
    const family = first ? fold(first).trim() : ''
    if (family.length < 3) return
    const list = byFamily.get(family) ?? []
    list.push(index)
    byFamily.set(family, list)
  })
  const out: number[] = []
  for (const [family, indexes] of byFamily) {
    if (!wordPattern(family).test(text)) continue
    const dated = indexes.filter((index) => { const year = sources[index].year?.trim(); return year ? wordPattern(fold(year)).test(text) : false })
    out.push(...(indexes.length > 1 && dated.length ? dated : indexes))
  }
  return out.sort((a, b) => a - b)
}

/**
 * Presuda pokrivenosti za jedno poglavlje plana.
 * - `treba_autora`: plan ne navodi izvore (plan_gate), ili nijedan planirani izvor nema ni sažetak ni odlomke
 *   (svaka tvrdnja bila bi bez potpore i strict gate bi je blokirao).
 * - `dovoljno`: svaki planirani izvor ima odlomke punog teksta; za uvod i zaključak (SYNTHESIS_ROLES) dovoljan je i sažetak.
 * - `smanjen_opseg`: ostalo. Preporučeni opseg: svakom planiranom izvoru jednak dio opsega plana; izvor s
 *   odlomcima nosi cijeli dio, izvor sa samo sažetkom najviše onoliko riječi koliko ima sažetak (stranice-i-izvori
 *   §5: tvrdnja stoji u sažetku), a izvor bez građe ništa.
 */
export interface CoverageOptions {
  /**
   * Odlomci su izabrani upravo za ovo poglavlje (lib/evidence/snapshot, po relevantnosti dijela). Plan nastao prije
   * koraka izvora ne može imenovati izvore koje je taj korak tek pronašao (u planu stoje samo `additionalSources`).
   * Tada izvori tih odlomaka postaju planirani skup (`plannedFrom: 'odlomci'`), ali presuda je najviše
   * `smanjen_opseg`: plan ih nije imenovao, pa poglavlje nije provjereno dok ih student ne upiše u plan. Bez opcije
   * (npr. odlomci cijelog rada) ništa se ne izvodi iz odlomaka.
   */
  chapterPassages?: boolean
}

/** Građa nosi cijeli planirani opseg ("750 od 750"): opseg nije smanjen, iako dio izvora ima samo sažetak. */
export function carriesPlannedScope(coverage: { plannedWords: number | null; recommendedWords: number | null }): boolean {
  return coverage.plannedWords !== null && coverage.recommendedWords !== null && coverage.recommendedWords >= coverage.plannedWords
}

const UNNAMED_IN_PLAN = 'plan ne imenuje izvore za ovo poglavlje; građa je izabrana po relevantnosti nakon plana, pa poglavlje nije provjereno dok izvore ne upišeš u plan'

export function chapterEvidence(planChapter: CoveragePlanChapter, sources: readonly ManuscriptSourceV1[], passages: readonly EvidenceSnapshot[] = [], options: CoverageOptions = {}): ChapterEvidence {
  const passageCount = new Map<string, number>()
  for (const passage of passages) passageCount.set(passage.sourceId, (passageCount.get(passage.sourceId) ?? 0) + 1)
  const indexById = new Map<string, number>()
  sources.forEach((source, index) => { if (!indexById.has(source.id)) indexById.set(source.id, index) })

  const coverageOf = (index: number): SourceCoverage => {
    const source = sources[index]
    const count = passageCount.get(source.id) ?? 0
    const qualityClass = sourceQualityClass({ title: source.title, authors: source.authors, urls: [source.urlOrDoi], type: source.type, verified: source.verified })
    return {
      id: source.id, key: `I${index + 1}`, label: labelOf(source), level: sourceEvidenceLevel(source, count), passages: count,
      abstractWords: words(cleanAbstract(source.abstract)), qualityClass, blocked: qualityClass === 'E' || qualityClass === 'X',
    }
  }

  const planned: SourceCoverage[] = []
  let plannedFrom: ChapterEvidence['plannedFrom'] = 'nema'
  const listed = (planChapter.sources ?? []).map((item) => item.trim()).filter(Boolean)
  if (listed.length) {
    plannedFrom = 'plan'
    const seen = new Set<string>()
    for (const item of listed) {
      const byKey = /^\[?I(\d+)\]?$/.exec(item)
      const index = indexById.get(item) ?? (byKey ? Number(byKey[1]) - 1 : -1)
      const entry: SourceCoverage = index >= 0 && index < sources.length
        ? coverageOf(index)
        : { id: item, key: null, label: item, level: 'metapodaci', passages: 0, abstractWords: 0, qualityClass: null, blocked: true }
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      planned.push(entry)
    }
  } else {
    const named = sourcesNamedIn(`${planChapter.title} ${planChapter.content ?? ''}`, sources)
    if (named.length) plannedFrom = 'opis'
    planned.push(...named.map(coverageOf))
    if (!named.length && options.chapterPassages) {
      const selected = [...new Set(passages.map((passage) => indexById.get(passage.sourceId)).filter((index): index is number => index !== undefined))]
      if (selected.length) plannedFrom = 'odlomci'
      planned.push(...selected.map(coverageOf))
    }
  }

  const counts: Record<EvidenceLevel, number> = { odlomci: 0, sazetak: 0, metapodaci: 0 }
  for (const entry of planned) counts[entry.level] += 1
  const plannedWords = planChapter.words && planChapter.words > 0
    ? Math.round(planChapter.words)
    : planChapter.pages && planChapter.pages > 0 ? Math.round(planChapter.pages * COVERAGE_WORDS_PER_PAGE) : null
  const usable = planned.filter((entry) => !entry.blocked && entry.level !== 'metapodaci')
  const toRead = planned.filter((entry) => entry.level !== 'odlomci' && !entry.blocked).map(({ id, key, label, level }) => ({ id, key, label, level }))
  const reasons: string[] = []
  for (const entry of planned.filter((item) => item.blocked)) {
    reasons.push(entry.key ? `${entry.label} ne smije nositi tvrdnju (klasa ${entry.qualityClass})` : `planirani izvor "${entry.label}" nije na popisu izvora rada`)
  }

  const synthesis = SYNTHESIS_ROLES.has((planChapter.role?.trim() || sectionRole(planChapter.title)) as SectionRole)
  let verdict: CoverageVerdict
  let recommendedWords: number | null = null
  if (!planned.length) {
    verdict = 'treba_autora'
    reasons.push('plan ne navodi izvore za ovo poglavlje')
  } else if (!usable.length) {
    verdict = 'treba_autora'
    reasons.push('nijedan planirani izvor nema ni sažetak ni odlomke punog teksta: svaka tvrdnja bila bi bez potpore')
  } else if (synthesis && plannedFrom !== 'odlomci' && usable.length === planned.length) {
    verdict = 'dovoljno'
  } else if (plannedFrom !== 'odlomci' && usable.length === planned.length && planned.every((entry) => entry.level === 'odlomci')) {
    verdict = 'dovoljno'
  } else {
    verdict = 'smanjen_opseg'
    reasons.push(plannedFrom === 'odlomci' ? UNNAMED_IN_PLAN : `puni tekst ima ${counts.odlomci} od ${planned.length} planiranih izvora; ostali nose samo ono što stoji u sažetku ili nisu pročitani`)
    if (plannedWords !== null && synthesis) recommendedWords = plannedWords
    else if (plannedWords !== null) {
      const share = plannedWords / planned.length
      const total = usable.reduce((sum, entry) => sum + (entry.level === 'odlomci' ? share : Math.min(share, entry.abstractWords)), 0)
      recommendedWords = Math.min(plannedWords, Math.round(total))
    }
  }

  return { title: planChapter.title, verdict, plannedFrom, planned, counts, plannedWords, recommendedWords, toRead, reasons }
}
