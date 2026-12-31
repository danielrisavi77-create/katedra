// Tvrde provjere nad Katedrinim radom: izvori, specifikacija, linter, opseg i curenje izvornika kroz popis literature.
import { lintCroatian, lintReport } from '../../language/croatian'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { AutopilotPlan } from '../../manuscript/autopilot'
import { checkerCitationStyle } from '../../academic/citation-style'
import { citationUsage, parseCitationCheckResponse, PROBLEM_LABEL } from '../../manuscript/citation-check'
import type { ManuscriptSectionV1, ManuscriptSourceV1 } from '../../manuscript/types'
import { measureCoverage, type AutopilotChecksV1 } from '../../agents/autopilot-checks'
import { matchExclusion, type SourceExclusion } from '../../server/sources/exclusion'
import { institutionName, splitName } from '../../server/sources/normalize'
import type { SourceCandidate } from '../../server/sources/types'
import { carriesPlannedScope, type ChapterEvidence, type CoveragePlanChapter } from '../../academic/evidence-coverage'
import { checkArgument } from '../argument'
import { checkNumbers } from '../numbers'
import { bandFromArtifacts, bodySections, countWords, deriveArtifacts, proseOnly, runRubric, type BandResult, type QualityManuscript, type QualitySource, type QualitySpec, type RubricArtifacts } from '../rubric'
import { checkStyle } from '../style'
import { lintableText, lintExemptSection } from '../lint-scope'
import { checkSummary } from '../summary'
import type { ObranjeniCase } from './case'

export interface ObranjeniSource extends QualitySource { verified?: boolean; doi?: string; url?: string; type?: string; abstract?: string }
export interface ObranjeniManuscript extends Omit<QualityManuscript, 'sources'> { sources: ObranjeniSource[]; /** Id-ovi izvora redom knjižnice: na taj poredak upućuju ključevi plana (I3), a `sources` je redom popisa. */ libraryOrder?: string[] }
export interface HardCheck { name: string; ok: boolean; detail: string }
/** SIGNAL nalaz determinističkih provjera: izvješće ga navodi, a tvrde provjere ga ne broje kao pad. */
export interface BenchmarkSignal { source: string; id: string; message: string }
/** Dodatni ulazi koje benchmark ima samo kad ih je korak proizveo (plan i odlomci punog teksta, artefakti pojasa). */
export interface HardChecksExtras {
  /** Plan poglavlja (AutopilotPlan.chapters); bez njega pokrivenost nije izmjerena i to se navodi u `skipped`. */
  plan?: { chapters: readonly CoveragePlanChapter[] } | null
  passages?: readonly EvidenceSnapshot[]
  /** Odlomci poslani uz pojedino poglavlje (ključ: naslov sekcije); s njima je pokrivenost ista kao pri pisanju. */
  chapterPassages?: Readonly<Record<string, readonly EvidenceSnapshot[]>>
  /** Stil citiranja kojim je rad pisan (manuscriptCitationStyle); zadano iz specifikacije. */
  citationStyle?: string
  /** Provjere po poglavlju i nalazi provjere citata iz pisanja: tvrdi nalaz koji ondje ostane ne smije ispasti iz broja. */
  chapters?: ReadonlyArray<{ title: string; checks: Pick<AutopilotChecksV1, 'hard'> | null }>
  /** Odgovori provjere citata po poglavlju (naslov sekcije, izlaz modela). */
  citationChecks?: Readonly<Record<string, string>>
  /** Artefakti koje rukopis sam ne daje (zadatak, predaja, evidence_gate...); spajaju se na izvedene. */
  artifacts?: RubricArtifacts
}
export interface HardChecksResult {
  ok: boolean
  checks: HardCheck[]
  counts: {
    /** `sources` je popis, `citedSources` izvori s popisa koje tekst tijela citira (autor-godina, brojevi, fusnote). */
    sources: number; citedSources: number; verifiedSources: number; sourcesWithLocator: number; words: number; lintTotal: number; lintErrors: number; rubricFails: number; leakedSources: number
    /** HARD i SIGNAL nalazi novih provjera (stil, brojke, argument, sazetak, pokrivenost). */
    hardFindings: number; signalFindings: number
  }
  /** Samo SIGNAL: ne obaraju slučaj, ali idu u izvješće. */
  signals: BenchmarkSignal[]
  /** Pojas rubrike iz artefakata; `nepoznato` kad ključni kriterij nema artefakt (to nije prolaz). */
  band: Pick<BandResult, 'pojas' | 'drzi' | 'razlog'>
  /** Presude pokrivenosti po poglavlju plana (prazno bez plana). */
  coverage: Array<Pick<ChapterEvidence, 'title' | 'verdict' | 'counts' | 'plannedWords' | 'recommendedWords'>>
  /** Provjere koje se nisu mogle provesti; preskočeno nikad nije prošlo. */
  skipped: string[]
}

/** Uvezeni rukopis nosi urlOrDoi, a knjižnica DOI i URL u zasebnim poljima. */
function sourceLocator(s: ObranjeniSource): string | undefined {
  return s.doi?.trim() ? 'https://doi.org/' + s.doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    : s.url?.trim() || s.urlOrDoi?.trim() || undefined
}

function toCandidate(s: ObranjeniSource): SourceCandidate {
  const authors = (s.authors ?? '').split(';').flatMap((a) => (institutionName(a) ? [a] : a.split('&'))).map((a) => a.trim()).filter(Boolean).map(splitName)
  return {
    id: s.id ?? `ms:${s.title ?? ''}`, title: s.title ?? '', authors, year: s.year ? Number(s.year) || null : null, venue: null, type: 'other', doi: s.doi ?? null,
    url: s.url || sourceLocator(s) || null, oaPdfUrl: s.urlOrDoi?.trim() || null, abstract: null, language: null, citedBy: null, provider: [], peerReviewed: false, retrievedAt: '',
  }
}

const clip = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, max - 1)}…`)
const MAX_LISTED = 8

/** Pad rubrike po dimenziji, poruci i dokazu: izvješće mora reći što je palo, ne samo koliko. */
export function rubricFailDetail(findings: ReadonlyArray<{ dimension: string; severity: string; message: string; evidence?: string }>): string {
  const fails = findings.filter((f) => f.severity === 'fail')
  const listed = fails.slice(0, MAX_LISTED).map((f) => `${f.dimension}: ${f.message}${f.evidence ? ` [${clip(f.evidence, 160)}]` : ''}`)
  return `${fails.length} nalaza razine fail${listed.length ? ` (${listed.join('; ')}${fails.length > listed.length ? `; još ${fails.length - listed.length}` : ''})` : ''}`
}

/** Greške lintera po pravilu, poglavlju i odlomku teksta (poglavlja su spojena s dva prijeloma retka, kao u `text`). */
export function lintErrorDetail(sections: ReadonlyArray<{ title: string; text: string }>): string {
  // Sažetak na stranom jeziku, Summary i Literatura ne idu kroz hrvatski lektor (vidi lint-scope.ts).
  const lintable = sections.filter((s) => !lintExemptSection(s.title))
  const joined = lintable.map((s) => s.text).join('\n\n')
  const errors = lintCroatian(joined).filter((f) => f.severity === 'greska')
  const starts: number[] = []
  let at = 0
  for (const section of lintable) { starts.push(at); at += section.text.length + 2 }
  const where = (offset: number) => {
    let index = 0
    for (let i = 0; i < starts.length; i += 1) if (starts[i] <= offset) index = i
    return lintable[index]?.title.trim() ?? '?'
  }
  const listed = errors.slice(0, MAX_LISTED).map((f) => `${f.ruleId} [${where(f.start)}] „${clip(joined.slice(f.start, f.end), 60)}”`)
  return `${errors.length} grešaka${listed.length ? ` (${listed.join('; ')}${errors.length > listed.length ? `; još ${errors.length - listed.length}` : ''})` : ''}`
}

/** Drugi sloj zastite od curenja: izvornik se ne smije pojaviti u popisu literature gotovog rada. */
export function leakedSources(sources: readonly ObranjeniSource[], exclusion: SourceExclusion): ObranjeniSource[] {
  return sources.filter((s) => matchExclusion(toCandidate(s), exclusion) !== null)
}

interface RawFinding { id: string; level: 'HARD' | 'SIGNAL'; message: string; excerpt?: string; chapter?: string }

const normTitle = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^[\d.\s]+/, '').replace(/\s+/g, ' ').trim()
/** Najmanji broj riječi poglavlja koje se računa kao "napisano" uz presudu treba_autora. */
export const WRITTEN_CHAPTER_MIN_WORDS = 100

/**
 * Tvrdnja bez potpore obara rad kad je kritična ili važna. Brojka kojoj provjera nije našla mjesto samo kad je kritična: provjera
 * vidi izabrane odlomke, ne cijeli izvor. Važna oznaka je [TREBA IZVOR] ili [PODATAK: ...]: bilježi je kod, a AI provjera je ne ponavlja.
 */
export const UNSUPPORTED: Readonly<Record<string, ReadonlySet<string>>> = {
  bez_izvora: new Set(['kriticno', 'vazno']), izvor_ne_podupire: new Set(['kriticno', 'vazno']), izvor_nije_na_popisu: new Set(['kriticno', 'vazno']), brojka_nije_u_izvoru: new Set(['kriticno']),
  oznaka: new Set(['kriticno', 'vazno']),
}

/** Nalazi AI provjere citata u obliku tvrdih provjera; nečitljiv odgovor je pad provjere, ne "bez nalaza". */
export function citationCheckFindings(outputs: Readonly<Record<string, string>>, sections: ReadonlyArray<{ title: string; text: string }>, sources: readonly ManuscriptSourceV1[]): RawFinding[] {
  return Object.entries(outputs).flatMap(([title, raw]) => {
    const parsed = parseCitationCheckResponse(raw, sections.find((section) => section.title === title)?.text ?? '', sources)
    if (parsed.ok === false) throw new Error(`${title}: ${parsed.reason}`)
    // Stranica je zadatak studenta uz oznaku koja već stoji u tekstu: jedan redak po poglavlju, ne redak po rečenici.
    const pages = parsed.findings.filter((item) => item.problem === 'provjeri_stranicu')
    const rest = pages.length > 1 ? parsed.findings.filter((item) => item.problem !== 'provjeri_stranicu') : parsed.findings
    const together: RawFinding[] = pages.length > 1 ? [{ id: 'citat-provjeri_stranicu', level: 'SIGNAL', chapter: title, message: `${title}: ${pages.length} citata čeka potvrdu stranice u izvoru` }] : []
    return [...together, ...rest.map((item): RawFinding => ({
      id: `citat-${item.problem}`, level: UNSUPPORTED[item.problem]?.has(item.severity) ? 'HARD' : 'SIGNAL', chapter: title,
      message: `${PROBLEM_LABEL[item.problem]}${item.sourceKey ? ` (${item.sourceKey})` : ''}: "${clip(item.quote, 120)}". ${clip(item.note, 200)}`,
    }))]
  })
}

export function manuscriptMarkdown(manuscript: Pick<ObranjeniManuscript, 'sections'>): string {
  return manuscript.sections.map((s) => `# ${s.title.trim()}\n\n${s.text}`).join('\n\n')
}

export function runHardChecks(manuscript: ObranjeniManuscript, testCase: ObranjeniCase, spec: QualitySpec & { minSources?: { total: number; books?: number | null } }, exclusion: SourceExclusion, extras: HardChecksExtras = {}): HardChecksResult {
  const bodyText = bodySections(manuscript as QualityManuscript).map((s) => s.text).join('\n\n')
  const words = countWords(proseOnly(bodyText))
  const sources = manuscript.sources
  // Sažetak i vrsta izvora ulaze kao u pisanju (pipeline.ts): bez njih bi izvor sa sažetkom ispao "bez građe".
  const msources: ManuscriptSourceV1[] = sources.map((s, i) => ({ id: s.id ?? `ms:${i}`, title: s.title ?? '', authors: s.authors, year: s.year, verified: Boolean(s.verified), urlOrDoi: sourceLocator(s), ...(s.venue ? { venue: s.venue } : {}), ...(s.type ? { type: s.type } : {}), ...(s.abstract ? { abstract: s.abstract } : {}) }))
  // Popis literature nije citiranje: čita se samo tijelo rada.
  const citedIndexes = new Set(citationUsage(bodyText, msources).cited)
  const cited = sources.filter((_, i) => citedIndexes.has(i))
  const uncited = sources.filter((_, i) => !citedIndexes.has(i))
  const uncitedList = uncited.slice(0, MAX_LISTED).map((s) => clip(s.title ?? s.authors ?? '?', 80)).join(' | ') + (uncited.length > MAX_LISTED ? ` | još ${uncited.length - MAX_LISTED}` : '')
  const sourceTally = `izvora citirano ${cited.length} od ${sources.length} na popisu${uncited.length ? `; necitirani: ${uncitedList}` : ''}`
  const verified = sources.filter((s) => s.verified).length
  const located = sources.filter(sourceLocator).length
  const rubric = runRubric(manuscript as QualityManuscript, { spec })
  const rubricFails = rubric.findings.filter((f) => f.severity === 'fail').length
  const lint = lintReport(lintableText(manuscript.sections))
  const leaks = leakedSources(sources, exclusion)
  const checks: HardCheck[] = []
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail: ok ? '' : detail })
  const min = spec.minSources?.total ?? 0
  add('izvori: najmanji broj', cited.length >= min, `${cited.length} < ${min} (${sourceTally})`)
  // Izricit zahtjev profila ("najmanje tri knjige"). Rukopis bez ijedne vrste izvora ne moze se izmjeriti: nema provjere, ne pad.
  const minBooks = spec.minSources?.books ?? 0
  if (minBooks > 0 && sources.some((s) => s.type)) {
    const isBook = (s: ObranjeniSource) => s.type === 'book' || s.type === 'chapter'
    const books = cited.filter(isBook).length
    add('izvori: najmanji broj knjiga (profil)', books >= minBooks, `knjige ${books} od ${minBooks} citiranih (knjiga na popisu ${sources.filter(isBook).length}; ${sourceTally})`)
  }
  add('izvori: svi provjereni', sources.length > 0 && verified === sources.length, `${verified} od ${sources.length} provjereno`)
  add('izvori: svaki ima DOI ili poveznicu', sources.length > 0 && located === sources.length, `${located} od ${sources.length} ima lokator`)
  add('opseg unutar raspona slucaja', words >= testCase.wordCount.min && words <= testCase.wordCount.max, `${words} izvan ${testCase.wordCount.min} do ${testCase.wordCount.max}`)
  add('specifikacija: bez pada rubrike', rubricFails === 0, rubricFailDetail(rubric.findings))
  add('linter: bez grešaka', lint.bySeverity.greska === 0, lint.bySeverity.greska === 0 ? '' : lintErrorDetail(manuscript.sections))
  add('curenje: izvornik nije u literaturi', leaks.length === 0, `${leaks.length} izvora odgovara izvorniku`)

  // Nove determinističke provjere (RP5, RP6, RP1): HARD nalaz obara slučaj, SIGNAL ide u izvješće.
  const markdown = manuscriptMarkdown(manuscript)
  const signals: BenchmarkSignal[] = []
  const skipped: string[] = []
  let hardFindings = 0
  if (uncited.length) signals.push({ source: 'izvori', id: 'izvori-necitirani', message: sourceTally })
  const take = (source: string, label: string, findings: readonly RawFinding[]) => {
    const hard = findings.filter((f) => f.level === 'HARD')
    hardFindings += hard.length
    for (const f of findings) if (f.level === 'SIGNAL') signals.push({ source, id: f.id, message: f.message })
    add(`${label}: bez HARD nalaza`, hard.length === 0, hard.map((f) => `${f.id}${f.chapter ? ` [${f.chapter}]` : ''}: ${f.message}`).join('; '))
  }
  // Provjera koja se nije mogla izvesti nije prošla: pad s razlogom, ne tiho zeleno.
  const attempt = (source: string, label: string, run: () => readonly RawFinding[]) => {
    try { take(source, label, run()) } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      skipped.push(`${label}: ${reason}`)
      add(`${label}: provedena`, false, reason)
    }
  }
  // Isti dijalekt citiranja kao pri pisanju: bez njega rad s brojčanim citatima ispada "bez citata".
  const citationStyle = checkerCitationStyle(extras.citationStyle ?? spec.citation?.key)
  attempt('stil', 'stil', () => { const report = checkStyle(markdown, { citationStyle }); skipped.push(...report.skipped); return report.findings })
  attempt('brojke', 'brojke', () => checkNumbers(markdown).findings)
  attempt('argument', 'argument', () => { const report = checkArgument(markdown, { citationStyle }); skipped.push(...report.preskoceno); return report.findings })
  attempt('sazetak', 'sazetak', () => checkSummary(markdown).findings)

  // Tvrdi nalazi pojedinog poglavlja (npr. brojka izvan studentovih podataka): cijeli rad ih bez toga nije brojao.
  if (extras.chapters) take('poglavlja', 'poglavlja', extras.chapters.flatMap(({ title, checks: own }) => (own?.hard ?? []).map((item) => ({ id: item.id, level: 'HARD' as const, chapter: title, message: `${item.message}${item.excerpt ? ` (${clip(item.excerpt, 100)})` : ''}` }))))
  // Provjera citata: tvrdnja bez potpore i brojka koje u izvoru nema su HARD; ostalo je za pregled.
  if (extras.citationChecks) attempt('citati', 'provjera citata', () => citationCheckFindings(extras.citationChecks ?? {}, manuscript.sections, msources))

  const coverage: HardChecksResult['coverage'] = []
  if (extras.plan?.chapters?.length) {
    const written = new Map(manuscript.sections.map((s) => [normTitle(s.title), countWords(proseOnly(s.text))]))
    const stopped: RawFinding[] = []
    const plan = extras.plan as unknown as AutopilotPlan
    // Ključ plana I5 je peti izvor knjižnice, ne peti na popisu: prenumeriran popis inače mjeri građu krivih izvora.
    const byId = new Map(msources.map((source) => [source.id, source]))
    const inOrder = (manuscript.libraryOrder ?? []).flatMap((id) => byId.get(id) ?? [])
    const librarySources = inOrder.length === msources.length ? inOrder : msources
    for (const chapter of plan.chapters) {
      const own = manuscript.sections.find((s) => chapter.sectionId && s.id === chapter.sectionId)
        ?? manuscript.sections.find((s) => normTitle(s.title) === normTitle(chapter.title))
      const title = own?.title ?? chapter.title
      const section = { id: own?.id ?? chapter.sectionId ?? chapter.title, title, kind: (own?.role === 'zakljucak' ? 'conclusion' : 'chapter') as ManuscriptSectionV1['kind'] }
      // Ista funkcija i ista građa kao pri pisanju (autopilot i pipeline.ts): jedan broj za tablicu i signal.
      // Bez odlomaka po poglavlju zbirni odlomci vrijede samo uz izvore koje plan imenuje, da se iz njih ne izvede popis.
      const named = [...(chapter.sources ?? []), ...(chapter.subchapters ?? []).flatMap((sub) => sub.sources)].some((item) => item.trim())
      const passages = extras.chapterPassages?.[title] ?? (named ? extras.passages ?? [] : [])
      const evidence = measureCoverage(plan, section, librarySources, passages) as ChapterEvidence | 'nije_izmjereno' | null
      if (!evidence || evidence === 'nije_izmjereno') continue
      coverage.push({ title: evidence.title, verdict: evidence.verdict, counts: evidence.counts, plannedWords: evidence.plannedWords, recommendedWords: evidence.recommendedWords })
      const wrote = written.get(normTitle(chapter.title)) ?? 0
      if (evidence.verdict === 'treba_autora' && wrote >= WRITTEN_CHAPTER_MIN_WORDS) {
        stopped.push({ id: 'pokrivenost-treba-autora', level: 'HARD', chapter: chapter.title, message: `poglavlje je napisano (${wrote} riječi) iako presuda glasi treba_autora: ${evidence.reasons[0] ?? 'nema građe'}` })
      } else if (evidence.verdict === 'smanjen_opseg' && !carriesPlannedScope(evidence)) {
        const over = evidence.recommendedWords !== null && wrote > evidence.recommendedWords * 1.25
        stopped.push({ id: over ? 'pokrivenost-opseg-iznad-gradje' : 'pokrivenost-smanjen-opseg', level: 'SIGNAL', chapter: chapter.title, message: `${chapter.title}: smanjen opseg${evidence.recommendedWords !== null ? `, građa nosi oko ${evidence.recommendedWords} od ${evidence.plannedWords ?? '?'} riječi` : ''}${over ? `, napisano ${wrote}` : ''}` })
      }
    }
    take('pokrivenost', 'pokrivenost', stopped)
  } else {
    skipped.push('pokrivenost: nema plana poglavlja, presude nisu izmjerene')
  }

  const artifacts: RubricArtifacts = { ...deriveArtifacts(manuscript as QualityManuscript), ...(extras.artifacts ?? {}) }
  const band = bandFromArtifacts(artifacts)
  const signalFindings = signals.length
  signals.push({ source: 'rubrika', id: 'rubrika-pojas', message: `pojas ${band.pojas}${band.drzi.length ? ` (drži: ${band.drzi.join(', ')})` : ''}: ${band.razlog}` })

  return {
    ok: checks.every((c) => c.ok), checks,
    counts: { sources: sources.length, citedSources: cited.length, verifiedSources: verified, sourcesWithLocator: located, words, lintTotal: lint.total, lintErrors: lint.bySeverity.greska, rubricFails, leakedSources: leaks.length, hardFindings, signalFindings },
    signals,
    band: { pojas: band.pojas, drzi: band.drzi, razlog: band.razlog },
    coverage,
    skipped,
  }
}
