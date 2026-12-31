// Ožičenje provjera u autopilot (RP7). Port katedra-pkg rad-orchestrator v1.3.0 (tvrdi gate: korak se zatvara po
// izlazu provjere, ne po samoprijavi), kategorija nalaza mehanicko / strukturno / treba_autora (pravilo 2), pravila 5
// (alat koji je pukao nije provjera koja je prošla) i deadlock guarda, pisanje.md §1.2 (jedno potpoglavlje po ciklusu)
// i §4 (self-check nakon potpoglavlja), plan_state.py odstupanje i service/gate_mapping.py (preslikavanje stanja).
//
// Čisto: bez modela, mreže i I/O. Isti modul koriste autopilot na serveru (lib/agents/autopilot-run) i u pregledniku
// (use-chat-live-writing), pa ne smije uvoziti lib/server/writing-engine (gard bundle-guard.test.ts). Pokrivenost
// dokazima (RP1) mjeri čisti lib/academic/evidence-coverage nad odlomcima koje model dobiva (measureCoverage), isto na
// serveru i u pregledniku. Tijek koji odlomke ne zna izmjeriti to kaže: "nije izmjerena" nikad nije "prošla".
//
// Granica Lekte: ovo su sadržajne provjere teksta (stil, brojke, argument, oznake, plan). Ne tvrde ništa o formi
// dokumenta (margine, fontovi, stilovi, polja, citatna mehanika); to provjerava samo Lekta.
import { checkerCitationStyle } from '../academic/citation-style'
import { MIN_PART_CEILING_WORDS, MIN_TABLE_PART_WORDS } from './length-budget'
import { noDataFindings, studentDataFindings } from '../empirical/data/check'
import { studentResults, type StudentDataV1 } from '../empirical/data/student-data'
import { lintCroatian } from '../language/croatian'
import type { LanguageFinding } from '../language/types'
import { INTERNAL_LOCATOR, INTERNAL_LOCATOR_NOTE } from '../manuscript/citation-check'
import { citedFamilies } from '../manuscript/footnote-citations'
import { carriedConflicts } from '../manuscript/carry-over'
import { documentText } from '../manuscript/model'
import { splitInlineFootnotes } from '../manuscript/footnotes'
import { legalCitationKey } from '../academic/legal-source'
import { checkFootnotes, sourceSurname } from '../quality/footnotes/check'
import { checkField } from '../quality/field/check'
import type { DisciplineId } from '../academic/disciplines'
import { carriesPlannedScope, chapterEvidence, COVERAGE_EXEMPT_ROLES } from '../academic/evidence-coverage'
import { MARKERS } from '../academic/markers'
import { sectionRole, type SectionRole } from '../academic/section-roles'
import { pagesToWords, planChapterFor, type AutopilotPlan, type PlanChapter } from '../manuscript/autopilot'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { ManuscriptSectionV1, ManuscriptSourceV1 } from '../manuscript/types'
import { checkArgument } from '../quality/argument'
import { checkHypotheses, checkNumbers, checkStatistics, paperTextFromMarkdown } from '../quality/numbers'
import { needsNoSources } from '../quality/source-roles'
import { checkStyle, type CitationStyle } from '../quality/style'
import { sentences, withoutFootnoteBodies } from '../quality/style/text'
import { lengthWarning, proseWords, type LengthTrace } from './length-budget'
import { numberTokens, verifyRewrite, type RewriteReport } from '../quality/verify-rewrite'

export const AUTOPILOT_CHECKS_SCHEMA_VERSION = 1
/** plan_state.py cmd_mark: ispod 70 % ili iznad 140 % planiranog opsega traži zapisano odstupanje. */
export const DEVIATION_LOW = 0.7
export const DEVIATION_HIGH = 1.4
/** gate_mapping.MAX_ATTEMPTS i rad-orchestrator MAX_POSJETA_PO_FAZI: treći neuspjeh istog koraka je blokada. */
export const MAX_CHECK_ATTEMPTS = 3
/** Kraj prethodnog dijela koji ide uz sljedeći poziv (isti broj kao za prethodno poglavlje). */
export const PREVIOUS_PART_TAIL = 1_400
/** Najviše nalaza u popisu za jedan ciljani popravak (ugovor zadatka: fixFindings). */
export const MAX_FIX_FINDINGS = 20

const FRAME_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['uvod', 'cilj', 'zakljucak'])
const UNNUMBERED_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])
/** Dimenzije check_argument koje imaju smisla nad jednim poglavljem (teza, pitanje i krug traže cijeli rad). */
const CHAPTER_ARGUMENT_IDS: ReadonlySet<string> = new Set(['argument-deskriptivnost', 'argument-citatna-gustoca'])

export type FindingCategory = 'mehanicko' | 'strukturno' | 'treba_autora'
export type CheckSource = 'stil' | 'brojke' | 'argument' | 'oznake' | 'plan' | 'pokrivenost' | 'dio' | 'jezik' | 'fusnote' | 'struka'

export interface AutopilotCheckFinding {
  id: string
  source: CheckSource
  level: 'HARD' | 'SIGNAL'
  /** Samo za HARD: tko ga smije riješiti (rad-orchestrator AUDIT_SCHEMA.kategorija). */
  category?: FindingCategory
  message: string
  advice?: string
  /** Kratak isječak (do 160 znakova); nikad cijeli odlomak. */
  excerpt?: string
  /** Potpoglavlje (1..n) kad se nalaz odnosi na jedno. */
  part?: number
}

/** Dio presude RP1 (ChapterEvidence) koji provjere čitaju; strukturno isti oblik, bez uvoza iz lib/server. */
export interface CoverageInput {
  verdict: 'dovoljno' | 'smanjen_opseg' | 'treba_autora'
  reasons: string[]
  plannedWords: number | null
  recommendedWords: number | null
  toRead: ReadonlyArray<{ label: string; key: string | null; level: string }>
}

/** `null`: pokrivenost se za ovaj dio ne traži (okvir rada bez planiranih izvora, kao plan_gate). */
export type CoverageState = CoverageInput | null | 'nije_izmjereno'

/**
 * Ishod provjera jednog poglavlja. `delivered` (isporučeno) znači da korak ima čitljiv tekst; `verified`
 * (provjereno) znači da su sve sadržajne provjere izvedene i nijedna ne blokira, uz prošlu pokrivenost.
 */
export type ChecksStatus = 'provjereno' | 'isporuceno' | 'mehanicko' | 'strukturno' | 'treba_autora'

export interface AutopilotChecksV1 {
  schemaVersion: 1
  status: ChecksStatus
  delivered: boolean
  verified: boolean
  /** Blokirajući nalazi koji su ostali (nakon jedinog popravka). */
  hard: AutopilotCheckFinding[]
  /** RUČNO PROVJERI: signali, oznake, odstupanja od plana; ne blokiraju. */
  manual: AutopilotCheckFinding[]
  /** Pitanja za autora kad korak čeka autora (rad-orchestrator pitanja_za_autora). */
  questions: string[]
  /** Provjere koje su pukle (naredbe_pale, pravilo 5): nikad se ne računaju kao prošle. */
  failed: string[]
  /** Provjere koje se nisu izvele (npr. dijalekt citiranja nije prenesen, pokrivenost nije izmjerena). */
  notRun: string[]
  /** Provjere koje ne vrijede za ovaj tekst (npr. nema p-vrijednosti). */
  notApplicable: string[]
  coverage: { verdict: CoverageInput['verdict'] | 'nije_izmjereno' | 'ne_trazi_se'; recommendedWords: number | null; toRead: string[] }
  parts: Array<{ title: string; words: number; plannedWords: number | null }>
  fix: { attempted: boolean; applied: boolean; reasons: string[] } | null
  /**
   * Ciljana revizija (dio B): pokušaj nakon blokirajućeg nalaza prepisao je samo potpoglavlja s nalazom, a ostala
   * preuzeo iz prethodnog pokušaja. Bez polja poglavlje je napisano cijelo.
   */
  /** Granice opsega dijelova i ishod skraćivanja (length-budget); bez polja nijedan dio nije mjeren prema granici. */
  length?: LengthTrace[]
  revision?: { fromAttempt: number; kept: number[]; rewritten: Array<{ part: number; applied: boolean; reasons: string[] }> }
}

// ------------------------------------------------------------------ potpoglavlja (pisanje.md §1.2)

export interface DraftPart {
  /** 1-based redni broj potpoglavlja u planu poglavlja. */
  index: number
  title: string
  /** Redak naslova u složenom poglavlju ("2.1. Naslov"). */
  heading: string
  plannedWords: number
  /** Najmanji opseg proze potpoglavlja (s tablicom više). */
  minWords?: number
}

/** Broj poglavlja u radu: iz naslova sekcije ("2. Analiza"), inače redom plana bez nenumeriranih dijelova. */
export function chapterNumber(plan: AutopilotPlan, chapter: PlanChapter, section: Pick<ManuscriptSectionV1, 'title'>): string {
  const fromTitle = /^\s*(\d+)\.?\s/.exec(section.title)
  if (fromTitle) return fromTitle[1]
  let number = 0
  for (const item of plan.chapters) {
    if (UNNUMBERED_ROLES.has(item.role)) continue
    number += 1
    if (item === chapter) return String(number)
  }
  return String(number || 1)
}

/** Potpoglavlje s tablicom traži više proze uz nju (isto prepoznavanje kao uputa potpoglavlja). */
const TABLE_PART = /tablic|operacionalizacij/i

/** Potpoglavlja iz plana za ovu sekciju, redom; null kad plan poglavlja nema potpoglavlja (piše se cijelo poglavlje). */
export function draftParts(plan: AutopilotPlan | null | undefined, section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>): DraftPart[] | null {
  const chapter = planChapterFor(plan, section)
  if (!plan || !chapter?.subchapters?.length) return null
  const number = chapterNumber(plan, chapter, section)
  return chapter.subchapters.map((sub, position) => ({
    index: position + 1,
    title: sub.title,
    heading: `${number}.${position + 1}. ${sub.title}`.replace(/\s+/g, ' ').trim(),
    plannedWords: sub.words > 0 ? sub.words : 0,
    minWords: TABLE_PART.test(`${sub.title} ${sub.content}`) ? MIN_TABLE_PART_WORDS : MIN_PART_CEILING_WORDS,
  }))
}

const normLine = (value: string) => value.replace(/^#+\s*/, '').replace(/^\d+(?:\.\d+)*\.?\s+/, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('hr')

/** Tekst jednog dijela bez naslova koji je model ponovio na početku (naslov upisuje slaganje, ne model). */
export function cleanPartText(text: string, part: Pick<DraftPart, 'title' | 'heading'>): string {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n')
  const first = normLine(lines[0] ?? '')
  if (first && (first === normLine(part.title) || first === normLine(part.heading))) lines.shift()
  return lines.join('\n').trim()
}

/** Determinističko slaganje: naslov potpoglavlja kao vlastiti odlomak, zatim tekst dijela; isti ulaz daje isti tekst. */
export function stitchParts(parts: ReadonlyArray<{ part: Pick<DraftPart, 'title' | 'heading'>; text: string }>): string {
  return parts.map(({ part, text }) => {
    const body = cleanPartText(text, part)
    return body ? `${part.heading}\n\n${body}` : part.heading
  }).join('\n\n')
}

/** Kraj dosad složenog teksta kao kontekst sljedećeg dijela. */
export function previousPartTail(stitched: string): string {
  return stitched.trim().slice(-PREVIOUS_PART_TAIL)
}

// ------------------------------------------------------------------ provjere

export interface ChapterCheckInput {
  /** Složeni tekst poglavlja (s naslovima potpoglavlja kao retcima). */
  text: string
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  plan: AutopilotPlan | null
  /** Napisani dijelovi; null kad je poglavlje pisano u jednom pozivu. */
  parts: ReadonlyArray<{ part: DraftPart; text: string }> | null
  coverage: CoverageState
  /** Ključ iz manuscriptCitationStyle (isti izbor kao u uputi piscu), ne sirov studentov unos. */
  citationStyle?: string
  /** Fusnote ranijih poglavlja, redom; bez njih "prvo puni pa skraćeni oblik" nije izveden. */
  priorFootnotes?: readonly string[]
  /**
   * Tekst ranijih poglavlja. Razina značajnosti, naziv testa, presude hipotezama i oznake jednadžbi svojstva su cijelog rada:
   * bez ovoga se u jednom poglavlju ne prosuđuju, nego navode kao neprimjenjive.
   */
  priorText?: string
  /** Izvori rada: prezimena autora za razrješavanje fusnota. */
  sources?: readonly (Pick<ManuscriptSourceV1, 'authors'> & Partial<Pick<ManuscriptSourceV1, 'title' | 'year' | 'type' | 'urlOrDoi' | 'venue'>>)[]
  /** Studentovi podaci (meta.studentData): brojke poglavlja uspoređuju se s izračunatim rezultatima. */
  studentData?: StudentDataV1
  /** Struka rada (disciplineFor); bez nje provjere po struci ne rade. */
  discipline?: DisciplineId
}

/** Riječi bez teksta fusnota: isti opseg kao pri pisanju (length-budget proseWords). */
const wordCount = (text: string) => (withoutFootnoteBodies(text).match(/\S+/g) ?? []).length
const clip = (text: string | undefined, max = 160) => {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

/** Poglavlje za provjeravače: "# naslov", naslovi potpoglavlja kao "## " (strukturni retci, ne proza). */
export function checkerMarkdown(input: Pick<ChapterCheckInput, 'text' | 'section' | 'parts'>): string {
  const headings = new Set((input.parts ?? []).map(({ part }) => part.heading))
  const body = input.text.replace(/\r\n?/g, '\n').split('\n').map((line) => headings.has(line.trim()) ? `## ${line.trim()}` : line).join('\n')
  return `# ${input.section.title.replace(/^\s*\d+\.?\s+/, '').trim() || input.section.title}\n\n${body}`
}

function partOf(excerpt: string | undefined, parts: ChapterCheckInput['parts']): number | undefined {
  if (!excerpt || !parts?.length) return undefined
  // Isječak stilske provjere nema oznake citata ni fusnote, pa se tako uspoređuje i tekst dijela.
  const bare = (value: string) => withoutFootnoteBodies(value).replace(/\s?\[(?:@|\d)[^\]]*\]/g, '').replace(/\s+/g, ' ')
  const needle = bare(excerpt.replace(/…$/, '')).trim().slice(0, 80)
  if (!needle) return undefined
  const hits = parts.filter(({ text }) => bare(text).includes(needle))
  return hits.length === 1 ? hits[0].part.index : undefined
}

/** plan_state.py odstupanje kao provjera: opseg napisanog prema planu i potpoglavlje iz plana koje nije napisano. */
export function planDeviation(input: Pick<ChapterCheckInput, 'parts' | 'plan' | 'section' | 'text'>): AutopilotCheckFinding[] {
  const findings: AutopilotCheckFinding[] = []
  const chapter = planChapterFor(input.plan, input.section)
  // Nacrt analize bez podataka smije biti kraći od plana (uputa poglavlja nema donju granicu), pa kratkoća ondje nije odstupanje.
  const draft = (chapter?.role === 'analiza' || chapter?.role === 'rezultati') && input.text.includes('[PODATAK:')
  const ratio = (written: number, planned: number, label: string, part?: number) => {
    if (planned <= 0 || written <= 0) return
    const share = written / planned
    if ((share < DEVIATION_LOW && !draft) || share > DEVIATION_HIGH) {
      findings.push({
        id: share < DEVIATION_LOW ? 'odstupanje-kratko' : 'odstupanje-dugo', source: 'plan', level: 'SIGNAL', part,
        message: `${label}: planirano oko ${planned} riječi, napisano ${written} (${Math.round(share * 100)} %)`,
        advice: share < DEVIATION_LOW ? 'Ili dopiši, ili zapiši odstupanje od plana s razlogom.' : 'Prekoračenje ide na račun drugog dijela; zapiši odstupanje od plana s razlogom.',
      })
    }
  }
  if (input.parts) {
    for (const { part, text } of input.parts) {
      const body = cleanPartText(text, part)
      if (!wordCount(body)) {
        findings.push({ id: 'potpoglavlje-nije-napisano', source: 'plan', level: 'HARD', category: 'strukturno', part: part.index,
          message: `potpoglavlje iz plana nije napisano: ${part.heading}`, advice: 'Rad ne prati plan; dio se piše ponovno.' })
        continue
      }
      ratio(proseWords(body), part.plannedWords, part.heading, part.index)
    }
    return findings
  }
  if (chapter && chapter.pages > 0) ratio(proseWords(input.text), pagesToWords(chapter.pages), input.section.title)
  return findings
}

/** Retci koji smiju stati bez zavrsnog znaka: naslov, popis, tablica, izvor i oznaka uz prikaz, kljucne rijeci. */
const OPEN_ENDED_LINE = /^(?:[#|>*•\-–]|\d+[.)]\s|(?:izvor|napomena|tablica|slika|grafikon|klju[cč]ne rije[cč]i|keywords)\b)/i

/**
 * Tekst koji stane usred recenice (model je dosegnuo granicu izlaza ili je veza pukla). Trazi se samo dug prozni zadnji redak koji
 * zavrsava slovom, brojkom, zarezom ili otvorenom zagradom; oznaka ili citat na kraju nisu odrezan tekst.
 */
export function endsMidSentence(text: string): boolean {
  const last = text.trimEnd().split('\n').at(-1)?.trim() ?? ''
  return !OPEN_ENDED_LINE.test(last) && (last.match(/\S+/g) ?? []).length >= 8 && /[\p{L}\p{N},;(–-]$/u.test(last)
}

function truncationFindings(input: Pick<ChapterCheckInput, 'parts' | 'plan' | 'section' | 'text'>): AutopilotCheckFinding[] {
  if (UNNUMBERED_ROLES.has(planChapterFor(input.plan, input.section)?.role ?? sectionRole(input.section.title, input.section.kind))) return []
  const pieces = input.parts?.length ? input.parts.map(({ part, text }) => ({ part: part.index as number | undefined, label: part.heading, text })) : [{ part: undefined, label: input.section.title, text: input.text }]
  return pieces.filter((piece) => endsMidSentence(piece.text)).map((piece) => ({
    id: 'tekst-prekinut', source: 'dio' as const, level: 'HARD' as const, category: 'strukturno' as const, part: piece.part,
    message: `${piece.label}: tekst staje usred rečenice`, advice: 'Odgovor modela je prekinut; dio se piše ponovno.', excerpt: clip(piece.text.trim().slice(-120)),
  }))
}

/** Interni broj odlomka ("odl. 374") u citatu: izgleda kao točan navod, a u izvoru ne postoji. */
function internalLocatorFindings(text: string): AutopilotCheckFinding[] {
  const hits = [...text.matchAll(INTERNAL_LOCATOR)]
  if (!hits.length) return []
  const shown = [...new Set(hits.map(([hit]) => hit.trim()))].slice(0, 5).join(', ')
  return [{ id: 'interni-lokator', source: 'oznake', level: 'SIGNAL', message: `${hits.length} × interni broj odlomka u citatu (${shown})`, advice: `Takav broj ${INTERNAL_LOCATOR_NOTE} Zamijeni ga stranicom, a u sudskoj odluci brojem točke; dok ih ne potvrdiš, stavi [PROVJERI STR.].`, excerpt: clip(text.slice(Math.max(0, (hits[0].index ?? 0) - 100), (hits[0].index ?? 0) + 40)) }]
}

function markerFindings(text: string): AutopilotCheckFinding[] {
  const out: AutopilotCheckFinding[] = []
  for (const marker of Object.values(MARKERS)) {
    const times = text.split(marker).length - 1
    if (times) out.push({ id: 'oznaka', source: 'oznake', level: 'SIGNAL', message: `${times} × ${marker} u tekstu`, advice: 'Oznaka ostaje u tekstu dok je autor ne riješi; ide u RUČNO PROVJERI (rad-orchestrator, autopilot).' })
  }
  return out
}

function coverageFindings(coverage: CoverageState, title: string): { findings: AutopilotCheckFinding[]; questions: string[]; notRun: string[] } {
  if (coverage === null) return { findings: [], questions: [], notRun: [] }
  if (coverage === 'nije_izmjereno') return { findings: [], questions: [], notRun: ['pokrivenost dokazima: nije izmjerena za ovaj tijek pisanja'] }
  if (coverage.verdict === 'dovoljno') return { findings: [], questions: [], notRun: [] }
  const read = coverage.toRead.map((item) => item.key ? `[${item.key}] ${item.label}` : item.label)
  if (coverage.verdict === 'treba_autora') {
    const question = read.length
      ? `${title}: nijedan planirani izvor nema ni sažetak ni puni tekst. Priloži ili pročitaj: ${read.join('; ')}. Bez toga bi svaka tvrdnja bila bez potpore.`
      : `${title}: ${coverage.reasons[0] ?? 'nema planiranih izvora'}. Dopuni plan izvorima koje imaš pa pokreni pisanje ponovno.`
    return {
      findings: [{ id: 'pokrivenost-treba-autora', source: 'pokrivenost', level: 'HARD', category: 'treba_autora', message: clip(coverage.reasons.join('; '), 300), advice: 'Samo autor može dati građu; automatsko ponavljanje to ne rješava.' }],
      questions: [question],
      notRun: [],
    }
  }
  if (carriesPlannedScope(coverage)) {
    return { findings: [{ id: 'pokrivenost-samo-sazetak', source: 'pokrivenost', level: 'SIGNAL', message: 'pokrivenost: građa nosi planirani opseg, ali dio izvora poznat je samo iz sažetka', advice: read.length ? `Za provjereno poglavlje pročitaj ili priloži: ${read.join('; ')}.` : coverage.reasons[0] }], questions: [], notRun: [] }
  }
  return {
    findings: [{
      id: 'pokrivenost-smanjen-opseg', source: 'pokrivenost', level: 'SIGNAL',
      message: `pokrivenost: smanjen opseg${coverage.recommendedWords !== null ? ` (građa nosi oko ${coverage.recommendedWords} od ${coverage.plannedWords ?? '?'} riječi)` : ''}`,
      advice: read.length ? `Za puni opseg pročitaj ili priloži: ${read.join('; ')}.` : coverage.reasons[0],
    }],
    questions: [],
    notRun: [],
  }
}

/** Presuda pokrivenosti prije pisanja: true kad bi poglavlje čekalo autora (pisanje se ne pokreće, bez troška). */
export function coverageBlocks(coverage: CoverageState): boolean {
  return coverage !== null && coverage !== 'nije_izmjereno' && coverage.verdict === 'treba_autora'
}

/** Treba li ovaj dio pokrivenost: okvir rada (uvod, cilj, zaključak) bez planiranih izvora ne treba, kao u plan_gate. */
export function coverageApplies(plan: AutopilotPlan | null | undefined, section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>): boolean {
  const chapter = planChapterFor(plan, section)
  const role = chapter?.role ?? sectionRole(section.title, section.kind)
  if (COVERAGE_EXEMPT_ROLES.has(role)) return false
  const planned = [...(chapter?.sources ?? []), ...(chapter?.subchapters ?? []).flatMap((sub) => sub.sources)].filter((item) => item.trim())
  return !(FRAME_ROLES.has(role) && planned.length === 0) && !needsNoSources(section.title, role, planned.length)
}

/** Izvori koje pokrivenost čita za poglavlje: izvori poglavlja i svih njegovih potpoglavlja (bez ponavljanja). */
export function coveragePlanChapter(plan: AutopilotPlan | null | undefined, section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>): { title: string; content?: string; pages?: number; words?: number; sources?: string[] } | null {
  const chapter = planChapterFor(plan, section)
  if (!chapter) return null
  const sources = [...new Set([...(chapter.sources ?? []), ...(chapter.subchapters ?? []).flatMap((sub) => sub.sources)].map((item) => item.trim()).filter(Boolean))]
  const words = (chapter.subchapters ?? []).reduce((sum, sub) => sum + (sub.words > 0 ? sub.words : 0), 0)
  return { title: chapter.title, content: chapter.content, pages: chapter.pages, ...(words > 0 ? { words } : {}), ...(sources.length ? { sources } : {}) }
}

/**
 * Pokrivenost dokazima jednog poglavlja (RP1) nad odlomcima koje model za to poglavlje dobiva. `null` kad se ne traži
 * (okvir bez planiranih izvora) ili plan nema poglavlje. Isti poziv koriste server i preglednik, pa ista građa daje
 * istu presudu, a poglavlje s punim tekstom svih planiranih izvora može biti "provjereno" na obje strane.
 */
export function measureCoverage(
  plan: AutopilotPlan | null | undefined,
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>,
  sources: readonly ManuscriptSourceV1[],
  passages: readonly EvidenceSnapshot[],
): CoverageState {
  if (!coverageApplies(plan, section)) return null
  const planChapter = coveragePlanChapter(plan, section)
  return planChapter ? chapterEvidence(planChapter, sources, passages, { chapterPassages: true }) : null
}

/** Tekst poglavlja ispred zadanog: nacrt ovog pisanja kad postoji, inače spremljeni sadržaj. */
export function priorChapterText(sections: readonly Pick<ManuscriptSectionV1, 'id' | 'order' | 'title' | 'kind' | 'content'>[], sectionId: string, drafts: Readonly<Record<string, string>> = {}): string {
  const ordered = [...sections].sort((a, b) => a.order - b.order)
  return ordered.slice(0, Math.max(0, ordered.findIndex((section) => section.id === sectionId)))
    .filter((section) => !UNNUMBERED_ROLES.has(sectionRole(section.title, section.kind)))
    .map((section) => drafts[section.id] ?? documentText(section.content)).filter((text) => text.trim()).join('\n\n')
}

const BEFORE_METHOD: ReadonlySet<string> = new Set(['uvod', 'cilj', 'teorija', 'pregled_literature'])
/** Nalazi o cijelom radu: u jednom poglavlju prag, test ili presuda s pravom ne stoje. */
const PAPER_SCOPE_IDS: ReadonlySet<string> = new Set(['statistika-alfa-nedeklarirana', 'statistika-test-neimenovan', 'hipoteza-bez-presude', 'hipoteza-rupa-numeracije'])

/**
 * Prag i test: traže se u ranijim poglavljima i ovom, čim poglavlje prijavi p-vrijednost. Presude hipotezama: tek u zaključku, kad
 * rad ima sve dijelove. Bez teksta ranijih poglavlja nema što reći, pa provjera to kaže umjesto lažnog signala.
 */
function paperScopeFindings(input: ChapterCheckInput, own: ReturnType<typeof checkNumbers>): { findings: ReturnType<typeof checkNumbers>['findings']; notApplicable: string[] } {
  const role = planChapterFor(input.plan, input.section)?.role ?? sectionRole(input.section.title, input.section.kind)
  const wanted = new Set<string>()
  const notApplicable: string[] = []
  if (own.statistics.status === 3) notApplicable.push('check_statistika: poglavlje ne prijavljuje nijednu p-vrijednost')
  else if (input.priorText === undefined) notApplicable.push('razina značajnosti i naziv testa: ranija poglavlja nisu predana provjeri')
  // Prag se deklarira u Metodi: ranije poglavlje ga još ne može imati, a njegove p-vrijednosti pripadaju izvorima.
  else if (BEFORE_METHOD.has(role)) notApplicable.push('razina značajnosti i naziv testa: provjeravaju se od Metode nadalje')
  else for (const id of ['statistika-alfa-nedeklarirana', 'statistika-test-neimenovan']) wanted.add(id)
  if (role !== 'zakljucak') notApplicable.push('check_hipoteze: presude hipotezama provjeravaju se u zaključku, nad cijelim radom')
  else if (input.priorText === undefined) notApplicable.push('check_hipoteze: ranija poglavlja nisu predana provjeri')
  else for (const id of ['hipoteza-bez-presude', 'hipoteza-rupa-numeracije']) wanted.add(id)
  if (!wanted.size) return { findings: [], notApplicable }
  const paper = paperTextFromMarkdown(`${input.priorText}\n\n${input.text}`)
  const hypotheses = checkHypotheses(paper)
  if (role === 'zakljucak' && hypotheses.status === 3) notApplicable.push('check_hipoteze: rad nema numerirane hipoteze (H1, H2...)')
  return { findings: [...checkStatistics(paper).findings, ...hypotheses.findings].filter((item) => wanted.has(item.id)), notApplicable }
}

/** Sve sadržajne provjere jednog nacrta. Ne baca: provjera koja pukne ide u `failed` (pravilo 5). */
export function runChapterChecks(input: ChapterCheckInput): { findings: AutopilotCheckFinding[]; questions: string[]; failed: string[]; notRun: string[]; notApplicable: string[] } {
  const findings: AutopilotCheckFinding[] = []
  const failed: string[] = []
  const notRun: string[] = []
  const notApplicable: string[] = []
  const markdown = checkerMarkdown(input)
  const style = checkerCitationStyle(input.citationStyle)
  const guard = (name: string, run: () => void) => {
    try { run() } catch (error) {
      failed.push(`${name}: ${clip(error instanceof Error ? error.message : String(error), 120)}`)
    }
  }
  // Provjere čitaju hrvatski; na tekstu rada na engleskom bile bi lažni nalazi (i "mehanicko" bi pokrenulo dotjerivanje).
  const english = input.plan?.language === 'en' && (planChapterFor(input.plan, input.section)?.role ?? sectionRole(input.section.title, input.section.kind)) !== 'sazetak'
  const croatian = english ? (name: string) => { notApplicable.push(`${name}: rad je na engleskom`) } : guard
  croatian('check_ai_style / provjeri_zamke_proze / check_repetition', () => {
    const report = checkStyle(markdown, { citationStyle: style, rhythm: { discipline: input.discipline } })
    notRun.push(...report.skipped)
    for (const item of report.findings) {
      findings.push({ id: item.id, source: 'stil', level: item.level, ...(item.level === 'HARD' ? { category: 'mehanicko' as const } : {}),
        message: item.message, advice: item.advice, excerpt: clip(item.excerpt), part: partOf(item.excerpt, input.parts) })
    }
  })
  croatian('duljina rečenice', () => {
    for (const sentence of longSentences(markdown).slice(0, 3)) {
      findings.push({ id: 'recenica-preduga', source: 'stil', level: 'HARD', category: 'mehanicko', message: `Rečenica ima više od ${LONG_SENTENCE_WORDS} riječi.`,
        advice: 'Prelomi je na mjestu prelaska s jedne tvrdnje na drugu; brojke i citate ne mijenjaj.', excerpt: clip(sentence), part: partOf(sentence, input.parts) })
    }
  })
  croatian('brojke (check_statistika, check_hipoteze, check_tablice, provjeri_tvrdnje)', () => {
    const report = checkNumbers(markdown)
    notApplicable.push(...report.notApplicable.filter((item) => !/^(?:check_hipoteze|check_statistika):/.test(item)))
    const paper = paperScopeFindings(input, report)
    notApplicable.push(...paper.notApplicable)
    for (const item of [...report.findings.filter((found) => !PAPER_SCOPE_IDS.has(found.id)), ...paper.findings]) {
      // Brojka izvan dopuštenog raspona (p > 1) je pogreška nacrta, ne autorova odluka: popravak je mehanički, a
      // verify-rewrite ga odbija ako mijenja brojku, pa ostaje za ponovno pisanje.
      findings.push({ id: item.id, source: 'brojke', level: item.level, ...(item.level === 'HARD' ? { category: 'mehanicko' as const } : {}),
        message: item.message, advice: item.advice, excerpt: clip(item.excerpt), part: partOf(item.excerpt, input.parts) })
    }
  })
  croatian('check_argument', () => {
    if (!wordCount(input.text)) { notApplicable.push('check_argument: poglavlje nema proznog teksta'); return }
    const report = checkArgument(markdown, { citationStyle: style })
    notRun.push(...report.preskoceno)
    for (const item of report.findings) {
      if (!CHAPTER_ARGUMENT_IDS.has(item.id)) continue
      findings.push({ id: item.id, source: 'argument', level: item.level, ...(item.level === 'HARD' ? { category: 'mehanicko' as const } : {}),
        message: item.message, advice: item.advice, excerpt: clip(item.excerpt) })
    }
  })
  croatian('lektor (lintCroatian)', () => {
    // Summary je engleski tekst: hrvatska pravopisna i tipografska pravila (decimalni zarez, rednička točka uz godine)
    // na njemu bi bila lažni nalazi.
    const role = planChapterFor(input.plan, input.section)?.role ?? sectionRole(input.section.title, input.section.kind)
    if (role === 'sazetak_strani') { notApplicable.push('lektor (lintCroatian): sažetak na stranom jeziku nije hrvatski tekst'); return }
    if (role === 'summary') { notApplicable.push('lektor (lintCroatian): Summary je engleski tekst'); return }
    // Literatura je popis doslovnih naslova izvora: pravila koja mijenjaju riječi ("sa odrednicom") na njima daju lažne nalaze.
    if (role === 'literatura') { notApplicable.push('lektor (lintCroatian): Literatura je popis izvora s doslovnim naslovima'); return }
    // Pravopis i tipografija (val 5): jedan nalaz po pravilu, s prvom pojavom kao isječkom; stilske sitnice ostaju lektori.
    const byRule = new Map<string, { count: number; first: LanguageFinding }>()
    for (const item of lintCroatian(input.text)) {
      if (item.severity === 'stil') continue
      const entry = byRule.get(item.ruleId)
      if (entry) entry.count += 1
      else byRule.set(item.ruleId, { count: 1, first: item })
    }
    for (const { count, first } of byRule.values()) {
      findings.push({ id: `jezik-${first.ruleId}`, source: 'jezik', level: 'SIGNAL',
        message: count > 1 ? `${first.message} (${count} mjesta)` : first.message,
        advice: first.fix !== null ? 'Gumb Lektura u uređivaču ovo ispravlja automatski.' : 'Ispravi ručno na označenom mjestu.',
        excerpt: clip(first.quote), part: partOf(first.quote, input.parts) })
    }
  })
  croatian('fusnote (provjeri_fusnote)', () => {
    const notes = splitInlineFootnotes(input.text).flatMap((chunk) => (chunk.note !== undefined ? [chunk.note] : []))
    if (!notes.length) return
    const surnames = (input.sources ?? []).map((item) => sourceSurname(item.authors)).filter((name): name is string => Boolean(name))
    // Pravni akti bez autora (OUZP, ZR, UEU) razrješavaju se po ključu akta, ne po prezimenu.
    const legalKeys = (input.sources ?? []).flatMap((item) => (item.title ? [legalCitationKey({ title: item.title, authors: item.authors, year: item.year, type: item.type, urlOrDoi: item.urlOrDoi, venue: item.venue })] : [])).filter((key): key is string => Boolean(key))
    const report = checkFootnotes(notes, { prior: input.priorFootnotes, sourceSurnames: surnames, legalKeys, sourcesGiven: input.sources !== undefined })
    notRun.push(...report.notRun)
    for (const item of report.findings) {
      findings.push({ id: item.id, source: 'fusnote', level: 'SIGNAL', message: item.message, advice: item.advice, excerpt: clip(item.excerpt) })
    }
  })
  croatian('brojke prema podacima studenta', () => {
    const results = studentResults({ studentData: input.studentData })
    // Bez odgovora na "Imaš li podatke?" se ne pogađa: stariji radovi se provjeravaju kao i dosad.
    if (!input.studentData) return
    const role = planChapterFor(input.plan, input.section)?.role ?? sectionRole(input.section.title, input.section.kind)
    for (const item of results ? studentDataFindings({ text: input.text, role, results, authors: (input.sources ?? []).flatMap((item) => citedFamilies(item.authors)) }) : noDataFindings({ text: input.text, role })) {
      // Pogrešna brojka traži novo pisanje dijela: mehanički popravak ne smije mijenjati brojke (verify-rewrite).
      findings.push({ id: item.id, source: 'brojke', level: item.level, ...(item.level === 'HARD' ? { category: 'strukturno' as const } : {}), message: item.message, advice: item.advice, excerpt: item.excerpt, part: partOf(item.excerpt, input.parts) })
    }
  })
  croatian('provjere po struci (Val 4)', () => {
    if (!input.discipline) return
    const role = sectionRole(input.section.title, input.section.kind)
    for (const item of checkField({ text: input.text, discipline: input.discipline, role, sectionTitle: input.section.title, priorText: input.priorText })) {
      findings.push({ id: item.id, source: 'struka', level: 'SIGNAL', message: item.message, advice: item.advice, ...(item.excerpt ? { excerpt: clip(item.excerpt) } : {}), part: partOf(item.excerpt, input.parts) })
    }
  })
  croatian('vrijednosti iz ranijih poglavlja', () => {
    for (const item of carriedConflicts(input.priorText ?? '', input.text)) {
      findings.push({ id: 'vrijednost-drukcija-od-ranije', source: 'brojke', level: 'SIGNAL', message: `"${item.label}" ovdje iznosi ${item.found}, a u ranijem dijelu rada ${item.earlier}`, advice: 'Prepiši vrijednost iz tablice ili izračuna u kojem je nastala; ako je razlika namjerna (drugi uvjet), napiši uvjet u istoj rečenici.', excerpt: clip(item.sentence), part: partOf(item.sentence, input.parts) })
    }
  })
  findings.push(...markerFindings(input.text), ...internalLocatorFindings(input.text))
  findings.push(...truncationFindings(input))
  findings.push(...planDeviation(input))
  const coverage = coverageFindings(input.coverage, input.section.title)
  findings.push(...coverage.findings)
  notRun.push(...coverage.notRun)
  return { findings, questions: coverage.questions, failed, notRun, notApplicable }
}

/** Najteža kategorija preostalih HARD nalaza (treba_autora pa strukturno pa mehanicko). */
export function worstCategory(findings: readonly AutopilotCheckFinding[]): FindingCategory | null {
  const hard = findings.filter((item) => item.level === 'HARD')
  if (hard.some((item) => item.category === 'treba_autora')) return 'treba_autora'
  if (hard.some((item) => item.category === 'strukturno')) return 'strukturno'
  return hard.length ? 'mehanicko' : null
}

/** Signali o dijelovima koji su i nakon (neuspjelog ili neprihvaćenog) skraćivanja iznad granice; ne blokiraju. */
export function lengthFindings(traces: readonly LengthTrace[], titleOf: (part: number) => string): AutopilotCheckFinding[] {
  const out: AutopilotCheckFinding[] = []
  for (const trace of traces) {
    const message = lengthWarning(trace, titleOf(trace.part))
    if (message) out.push({ id: 'opseg-preko-granice', source: 'plan', level: 'SIGNAL', ...(trace.part ? { part: trace.part } : {}), message, advice: 'Skrati ručno ili zapiši odstupanje od plana s razlogom; prekoračenje ide na račun ukupnog opsega rada.' })
  }
  return out
}

/**
 * Poglavlje kraće od donje granice specifikacije (wordMin, ne cilj). Granice izlaza paze samo da poglavlje ne bude
 * predugo, pa bi prekratko poglavlje inače prošlo bez traga. Signal, ne blokada: kratko poglavlje može biti
 * opravdano (malo građe), ali student to mora vidjeti i odlučiti.
 */
export function shortChapterFindings(words: number, floor: number, title: string): AutopilotCheckFinding[] {
  if (!(floor > 0) || words >= floor) return []
  return [{ id: 'opseg-ispod-granice', source: 'plan', level: 'SIGNAL', message: `poglavlje "${title}" ima ${words} riječi, ispod donje granice od ${floor} riječi`, advice: 'Dopiši ono što plan poglavlja traži ili zapiši odstupanje od plana s razlogom; manjak ide na račun ukupnog opsega rada.' }]
}

export function summarizeChecks(input: {
  text: string
  run: ReturnType<typeof runChapterChecks>
  coverage: CoverageState
  parts: ChapterCheckInput['parts']
  fix: AutopilotChecksV1['fix']
  revision?: AutopilotChecksV1['revision']
  length?: LengthTrace[]
}): AutopilotChecksV1 {
  const bounded = (item: AutopilotCheckFinding): AutopilotCheckFinding => ({ ...item, message: clip(item.message, 400), ...(item.advice ? { advice: clip(item.advice, 400) } : {}) })
  const rank: Record<FindingCategory, number> = { treba_autora: 0, strukturno: 1, mehanicko: 2 }
  const hard = input.run.findings.filter((item) => item.level === 'HARD')
    .sort((a, b) => rank[a.category ?? 'mehanicko'] - rank[b.category ?? 'mehanicko']).slice(0, 50).map(bounded)
  const manual = input.run.findings.filter((item) => item.level === 'SIGNAL').slice(0, 150).map(bounded)
  const delivered = wordCount(input.text) > 0
  const worst = worstCategory(hard)
  const coverageOk = input.coverage === null || (input.coverage !== 'nije_izmjereno' && input.coverage.verdict === 'dovoljno')
  const verified = delivered && !worst && !input.run.failed.length && !input.run.notRun.length && coverageOk
  const status: ChecksStatus = worst ?? (verified ? 'provjereno' : 'isporuceno')
  const coverage = input.coverage === null
    ? { verdict: 'ne_trazi_se' as const, recommendedWords: null, toRead: [] }
    : input.coverage === 'nije_izmjereno'
      ? { verdict: 'nije_izmjereno' as const, recommendedWords: null, toRead: [] }
      : { verdict: input.coverage.verdict, recommendedWords: input.coverage.recommendedWords, toRead: input.coverage.toRead.map((item) => item.key ? `[${item.key}] ${item.label}` : item.label) }
  return {
    schemaVersion: AUTOPILOT_CHECKS_SCHEMA_VERSION,
    status,
    delivered,
    verified,
    hard,
    manual,
    questions: input.run.questions.slice(0, 20).map((item) => clip(item, 900)),
    failed: input.run.failed.slice(0, 20),
    notRun: input.run.notRun.slice(0, 40).map((item) => clip(item, 400)),
    notApplicable: input.run.notApplicable.slice(0, 40).map((item) => clip(item, 400)),
    coverage,
    parts: (input.parts ?? []).map(({ part, text }) => ({ title: part.heading, words: wordCount(cleanPartText(text, part)), plannedWords: part.plannedWords || null })),
    fix: input.fix,
    ...(input.revision ? { revision: input.revision } : {}),
    ...(input.length?.length ? { length: input.length } : {}),
  }
}

/** Uputa piscu dopušta 45 riječi; popravak (dodatni poziv) plaća se tek za rečenicu koja je očito preduga. */
const LONG_SENTENCE_WORDS = 50

/** Preduge rečenice proze; naslovi, tablice, popisi i tekst fusnota se ne mjere. */
function longSentences(markdown: string): string[] {
  return withoutFootnoteBodies(markdown).split('\n')
    .filter((line) => !/^\s*(?:#|\||[-*] |\d+\. |>)/.test(line))
    .flatMap((line) => sentences(line))
    .filter((sentence) => sentence.split(/\s+/).length > LONG_SENTENCE_WORDS)
}

// ------------------------------------------------------------------ jedan ciljani mehanički popravak

/** Nalazi za popravak: samo HARD mehanicko, kao kratki podatkovni retci (bez teksta uputa; upute gradi server). */
export function fixFindings(findings: readonly AutopilotCheckFinding[]): string[] {
  return findings
    .filter((item) => item.level === 'HARD' && item.category === 'mehanicko')
    .slice(0, MAX_FIX_FINDINGS)
    .map((item) => clip(`${item.message}${item.excerpt ? ` | mjesto: "${item.excerpt}"` : ''}${item.advice ? ` | ${item.advice}` : ''}`, 480))
}

/**
 * Jedinica popravka: jedno potpoglavlje kad su svi mehanički nalazi u njemu (manji izlaz), inače cijelo poglavlje.
 * `part` null znači cijelo poglavlje.
 */
export function fixUnit(findings: readonly AutopilotCheckFinding[], parts: ChapterCheckInput['parts']): { part: number | null } {
  const targets = findings.filter((item) => item.level === 'HARD' && item.category === 'mehanicko')
  if (!parts?.length || !targets.length) return { part: null }
  const indexes = new Set(targets.map((item) => item.part))
  if (indexes.size !== 1) return { part: null }
  const [only] = [...indexes]
  return { part: typeof only === 'number' ? only : null }
}

/**
 * Prihvat popravka (verify_rewrite.py --zahvat stil): brojke, citati, oznake i naslovi moraju ostati, inače se
 * popravak odbija i ostaje izvorni tekst. Naslovi potpoglavlja ulaze kao markeri.
 */
export function acceptFix(before: string, after: string, options: { citationStyle?: string; headings?: readonly string[] }): RewriteReport {
  if (!after.trim()) {
    return { safe: false, blocking: 1, findings: [{ level: 'x', check: 'prazno', message: 'popravak nije vratio tekst', details: [] }] }
  }
  return verifyRewrite(before, after, { mode: 'stil', citationStyle: checkerCitationStyle(options.citationStyle), headings: options.headings })
}

/** Kratki razlozi odbijanja popravka za trag uz poglavlje (bez teksta rada). */
export function rewriteReasons(report: RewriteReport): string[] {
  return report.findings.filter((item) => item.level === 'x').map((item) => item.message).slice(0, 8)
}

// ------------------------------------------------------------------ ciljana revizija (dio B)

/**
 * Obrnuto od stitchParts: tekst svakog potpoglavlja iz složenog poglavlja. Naslovi se traže kao cijeli retci, redom;
 * null kad složeni tekst nije točno ono što bi stitchParts dao (ručno uređen ili tuđi tekst), pa se tada ne pogađa.
 */
export function splitStitched(text: string, parts: readonly DraftPart[]): Array<{ part: DraftPart; text: string }> | null {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n')
  const starts: number[] = []
  let from = 0
  for (const part of parts) {
    const at = lines.findIndex((line, index) => index >= from && line === part.heading)
    if (at < 0) return null
    starts.push(at)
    from = at + 1
  }
  if (starts[0] !== 0) return null
  const out = parts.map((part, index) => ({ part, text: lines.slice(starts[index] + 1, index + 1 < starts.length ? starts[index + 1] : lines.length).join('\n').trim() }))
  return stitchParts(out) === lines.join('\n') ? out : null
}

export interface RevisionPart {
  part: DraftPart
  /** Nalazi prethodnog pokušaja za ovo potpoglavlje (podaci za model). */
  findings: string[]
  /** Prethodni tekst potpoglavlja (prazno kad nije napisano). */
  previous: string
  /** Brojke koje nalaz izričito označava (verify-rewrite --namjerno): samo njih revizija smije promijeniti. */
  intended: Record<string, string>
}

export interface RevisionPlanV1 {
  fromAttempt: number
  /** Potpoglavlja bez nalaza: tekst iz prethodnog pokušaja, bez poziva modela i bez naplate. */
  kept: Map<number, string>
  /** Potpoglavlja s nalazom: jedan poziv modela po potpoglavlju, uz nalaze i prethodni tekst kao podatke. */
  rewrite: Map<number, RevisionPart>
}

/**
 * Plan ciljane revizije iz prethodnog pokušaja koraka. Vrijedi samo kad je svaki blokirajući nalaz mehanički ili
 * strukturni i vezan uz jedno potpoglavlje, a prethodni tekst se dade točno rastaviti na potpoglavlja plana. Inače
 * null: poglavlje se piše cijelo (nalaz bez mjesta ne kaže koji dio treba prepisati).
 */
export function revisionPlan(parts: readonly DraftPart[] | null, previous: { attempt: number; text: string; checks: AutopilotChecksV1 } | null): RevisionPlanV1 | null {
  if (!parts?.length || !previous) return null
  const hard = previous.checks.hard.filter((item) => item.level === 'HARD')
  if (!hard.length) return null
  if (hard.some((item) => (item.category !== 'mehanicko' && item.category !== 'strukturno') || typeof item.part !== 'number' || item.part < 1 || item.part > parts.length)) return null
  const split = splitStitched(previous.text, parts)
  if (!split) return null
  const kept = new Map<number, string>()
  const rewrite = new Map<number, RevisionPart>()
  for (const { part, text } of split) {
    const own = hard.filter((item) => item.part === part.index)
    if (!own.length) { kept.set(part.index, text); continue }
    const intended: Record<string, string> = {}
    for (const item of own) {
      if (item.source !== 'brojke' || !item.excerpt) continue
      for (const token of numberTokens(item.excerpt).keys()) intended[token] = clip(item.message, 200)
    }
    rewrite.set(part.index, { part, previous: text, intended, findings: own.slice(0, MAX_FIX_FINDINGS).map((item) => clip(`${item.message}${item.excerpt ? ` | mjesto: "${item.excerpt}"` : ''}${item.advice ? ` | ${item.advice}` : ''}`, 480)) })
  }
  return { fromAttempt: previous.attempt, kept, rewrite }
}

/** Razlog u tragu revizije za potpoglavlje koje revizija nije stigla prepisati. */
export const REVISION_NOT_FINISHED = 'revizija nije dovršena, ostao je prethodni tekst'

/**
 * Revizija koja stane usred poglavlja (pad poziva nakon plaćenog dijela): potpoglavlja od `from` dalje dobivaju tekst
 * prethodnog pokušaja (preuzeti tekst ili prethodni tekst cilja), redom plana, da isporuka ne izgubi dijelove koji
 * već postoje. Prazan tekst znači da ga ni prethodni pokušaj nije imao.
 */
export function revisionRemainder(revision: Pick<RevisionPlanV1, 'kept' | 'rewrite'>, parts: readonly DraftPart[], from: number): Array<{ part: DraftPart; text: string; rewrite: boolean }> {
  return parts.slice(from).map((part) => {
    const target = revision.rewrite.get(part.index)
    return { part, text: revision.kept.get(part.index) ?? target?.previous ?? '', rewrite: Boolean(target) }
  })
}

/**
 * Prihvat revizije potpoglavlja (verify_rewrite.py --zahvat stil --namjerno): ne smije izgubiti ni dodati brojku,
 * citat, oznaku ni naslov, osim brojki koje nalaz izričito označava. Nenapisano potpoglavlje nema što izgubiti.
 */
export function acceptRevision(revision: Pick<RevisionPart, 'previous' | 'intended'>, after: string, options: { citationStyle?: string }): RewriteReport {
  if (!after.trim()) return { safe: false, blocking: 1, findings: [{ level: 'x', check: 'prazno', message: 'revizija nije vratila tekst', details: [] }] }
  if (!revision.previous.trim()) return { safe: true, blocking: 0, findings: [] }
  // Ispravak brojke iz nalaza mijenja jedan token drugim: nova brojka smije doći samo umjesto izgubljene označene,
  // i najviše onoliko puta koliko je označenih nestalo (verify_rewrite --namjerno za oba tokena zamjene).
  const before = numberTokens(revision.previous)
  const now = numberTokens(after)
  const delta = (a: Map<string, number>, b: Map<string, number>) => [...a].map(([key, n]) => [key, n - (b.get(key) ?? 0)] as const).filter(([, n]) => n > 0)
  const lost = delta(before, now)
  const added = delta(now, before)
  const replaced = lost.filter(([key]) => key in revision.intended).reduce((sum, [, n]) => sum + n, 0)
  const intended = { ...revision.intended }
  if (lost.every(([key]) => key in revision.intended) && added.reduce((sum, [, n]) => sum + n, 0) <= replaced) {
    for (const [key] of added) intended[key] ??= `ispravak brojke iz nalaza (${lost.map(([item]) => item).join(', ')})`
  }
  return verifyRewrite(revision.previous, after, { mode: 'stil', citationStyle: checkerCitationStyle(options.citationStyle), intended })
}

// ------------------------------------------------------------------ oblik za pohranu i studio

const STATUSES: ReadonlySet<string> = new Set(['provjereno', 'isporuceno', 'mehanicko', 'strukturno', 'treba_autora'])
const isStrings = (value: unknown, max: number) => Array.isArray(value) && value.length <= max && value.every((item) => typeof item === 'string' && item.length <= 1_000)
const isFinding = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && typeof item.message === 'string' && item.message.length <= 1_000
    && (item.level === 'HARD' || item.level === 'SIGNAL') && typeof item.source === 'string'
}

/** Strukturna provjera zapisa provjera (pohrana rezultata i studio); nepoznat oblik se odbacuje, ne pogađa. */
export function isAutopilotChecks(value: unknown): value is AutopilotChecksV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const checks = value as Record<string, unknown>
  return checks.schemaVersion === AUTOPILOT_CHECKS_SCHEMA_VERSION && typeof checks.status === 'string' && STATUSES.has(checks.status)
    && typeof checks.delivered === 'boolean' && typeof checks.verified === 'boolean'
    && Array.isArray(checks.hard) && checks.hard.length <= 200 && checks.hard.every(isFinding)
    && Array.isArray(checks.manual) && checks.manual.length <= 400 && checks.manual.every(isFinding)
    && isStrings(checks.questions, 20) && isStrings(checks.failed, 20) && isStrings(checks.notRun, 40) && isStrings(checks.notApplicable, 40)
}
