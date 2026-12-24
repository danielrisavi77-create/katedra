// Pregled cijelog rada očima recenzenta. Prijenos katedra-pkg katedra-lite/scripts/reviewer_simulation.py: leće nad postojećim provjerama,
// svaka vraća pitanja koja bi recenzent otvorio. Ne glumi mentora ni recenziju, ne daje ocjenu i ne mijenja tekst. Leća koja nije
// izvedena ostaje "nije_provjereno" (paket: not_run), nikad "bez nalaza". Sve radi u pregledniku, bez modela i bez slanja teksta.
//
// Iznad leća paketa (argument, dokazi, dosljednost, mentor) stoje dvije koje paket ima kao zasebne provjere: sažetak naspram rada
// (provjeri_sazetak.py, provjeri_engleski.py) i razina po vrsti rada (razina.json, rasprava.md §1).
// Granica Lekte: samo sadržaj; oblik dokumenta, popis literature i citatna mehanika nisu ovdje.
import { MARKERS } from '../../academic/markers'
import { normalizeSectionTitle, sectionRole, withoutApparatus, type SectionRole } from '../../academic/section-roles'
import { WORK_TYPE_EXPECTATIONS } from '../../academic/work-type-expectations'
import type { EvidenceSourceRecord } from '../../evidence/types'
import type { LegacyWorkType, ManuscriptSourceV1 } from '../../manuscript/types'
import { checkArgument } from '../argument'
import { claimConflicts, collectClaims } from '../numbers'
import { sampleMismatches } from '../numbers/inventory'
import { citationsIn } from '../style/citation-refs'
import { py, sentences as splitSentences, words } from '../style/text'
import { checkEnglish, checkSummary, rowsFromSections } from '../summary'
import { flat, located, type ReviewPlace, type TextBlock } from './blocks'
import { checkConclusionStrength } from './conclusion-strength'
import { checkNumberConflicts } from './number-conflicts'
import { checkQuotes } from './quotes'
import { checkSelfReport } from './self-report'
import { clip, reviewSentences, type ReviewSection } from './text'
import { calculationIssues, footnoteIssues, statisticsIssues } from './text-checks'

export type { ReviewSection } from './text'

export type ReviewLensId = 'argument' | 'zakljucak' | 'brojke' | 'sazetak' | 'razina' | 'opis' | 'dokazi' | 'navodi' | 'fusnote' | 'tablice' | 'statistika' | 'mentor'
/** risk, watch, clear, not_run iz paketa. */
export type ReviewLensStatus = 'rizik' | 'pogledaj' | 'bez_nalaza' | 'nije_provjereno'

export interface ReviewIssue {
  lens: ReviewLensId
  priority: 'visok' | 'srednji'
  code: string
  question: string
  advice?: string
  places: ReviewPlace[]
}

export interface ReviewLens {
  id: ReviewLensId
  label: string
  status: ReviewLensStatus
  /** Što leća nije mogla ili ne može provjeriti. */
  note?: string
  issues: ReviewIssue[]
}

export interface PaperReview {
  lenses: ReviewLens[]
  /** Pitanja svih leća, važnija prva. */
  questions: ReviewIssue[]
  high: number
  medium: number
}

export interface ReviewMentorTask {
  text: string
  done: boolean
  section?: string
  /** Tekst uz komentar u Wordu je isti kao kad je komentar napisan. */
  unchanged?: boolean
}

export interface ReviewInput {
  workType: LegacyWorkType
  /** Poglavlja redom; potpoglavlja su retci "## Naslov". */
  sections: readonly ReviewSection[]
  citationStyle?: string
  /** `undefined`: mentorovi zadaci nisu dostupni. */
  mentorTasks?: readonly ReviewMentorTask[]
  /**
   * Blokovi studentova teksta: nalazi dobivaju odlomak, a pregled i provjere navoda, fusnota, tablica i statistike. Bez njih
   * (slabe točke u pripremi obrane) te provjere ne ulaze.
   */
  text?: {
    blocks: readonly TextBlock[]
    sources: readonly ManuscriptSourceV1[]
    /** Tekst izvora na ovom uređaju; `null` kad ga nije moguće pročitati. */
    records: readonly EvidenceSourceRecord[] | null
    /** Prikazi koje tekst najavljuje, a rukopis ih nema. */
    missingDisplays?: readonly string[]
    /** Prikazi koji u rukopisu imaju natpis ("Slika 3. Trg"). */
    captions?: readonly string[]
  }
}

const LABEL: Record<ReviewLensId, string> = {
  argument: 'Teza i argument', zakljucak: 'Zaključak prema nalazima', brojke: 'Brojke među poglavljima', sazetak: 'Sažetak prema radu',
  razina: 'Razina i doprinos', opis: 'Što rad kaže o sebi', dokazi: 'Dokazi i izvori', navodi: 'Doslovni navodi',
  fusnote: 'Fusnote', tablice: 'Tablice i postoci', statistika: 'Statistika', mentor: 'Mentorove primjedbe',
}
/** Provjere koje čitaju blokove teksta (`ReviewInput.text`). */
const TEXT_LENSES: ReadonlySet<ReviewLensId> = new Set<ReviewLensId>(['opis', 'navodi', 'fusnote', 'tablice', 'statistika'])
const ORDER = Object.keys(LABEL) as ReviewLensId[]

const NUMERIC_STYLES: ReadonlySet<string> = new Set(['ieee', 'vancouver'])
const FOOTNOTE_STYLES: ReadonlySet<string> = new Set(['legal-footnote', 'pravo-fusnote', 'pravo-fusnota', 'chicago-notes'])
const styleFor = (value: string | undefined): string => {
  const style = (value ?? '').trim().toLowerCase()
  return NUMERIC_STYLES.has(style) ? style : FOOTNOTE_STYLES.has(style) ? 'legal-footnote' : 'autor-godina'
}

type Draft = Omit<ReviewIssue, 'lens'>
/** `notRun`: nalaza nema jer se nije imalo što usporediti; razlog je u `note`. */
type LensResult = { issues: Draft[]; note?: string; notRun?: boolean } | null

/**
 * Bilo kakav trag citata: godina u zagradi (i "(Autor 2024, str. 5)" bez zareza, koji zajednički parser ne čita), fusnota ili broj u
 * zagradi. Služi samo da se poglavlju s citatima u drukčijem obliku ne pripiše da ih nema.
 */
const ANY_CITATION = /\([^()]*\b(?:19|20)\d{2}[a-z]?\b[^()]*\)|\^\[|[[(]\d{1,3}(?:\s*[,–-]\s*\d{1,3})*[\])]/
/**
 * Dimenzije koje pregled studentu ne prikazuje: opisne odlomke provjera nalazi u gotovo svakom obranjenom radu (60 od 68), a duljine
 * poglavlja pregled računa sam (proportionIssue). Autopilot ih i dalje čita iz checkArgument.
 */
const HIDDEN_DIMENSIONS: ReadonlySet<string> = new Set(['deskriptivnost', 'proporcije poglavlja'])

/** Dimenzije argumenta kao pitanja recenzenta; tekst nalaza ostaje iz provjere. */
const ARGUMENT_QUESTION: Record<string, string> = {
  teza: 'Koja je teza rada i gdje u uvodu piše?',
  'istraživačko pitanje': 'Na koje istraživačko pitanje rad odgovara?',
  'zaključak zatvara krug': 'Odgovara li zaključak na pitanje postavljeno u uvodu?',
  'vlastiti doprinos': 'Što je u radu vaš vlastiti doprinos?',
  'citatna gustoća': 'Na čemu počivaju tvrdnje u poglavljima bez citata?',
}

/** Poruka provjere kao rečenica. */
const sentence = (text: string) => `${text.slice(0, 1).toLocaleUpperCase('hr')}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`
/** Okolina oznake, od početka cijele riječi. */
const around = (text: string, marker: string) => {
  const at = text.indexOf(marker)
  const start = Math.max(0, at - 140)
  return clip(`${start ? '…' : ''}${start ? text.slice(start, at).replace(/^\S*\s+/, '') : text.slice(0, at)}${marker}`)
}
const ARGUMENT_ADVICE: Record<string, string> = {
  'zaključak zatvara krug': 'Zaključak se slabo vraća na pojmove iz uvoda. Odgovori na istraživačko pitanje istim riječima kojima je postavljeno.',
  'istraživačko pitanje': 'U uvodu nema prepoznatljivog istraživačkog pitanja. Napiši ga u jednoj rečenici.',
}

/** Početak poglavlja kao mjesto nalaza koji govori o cijelom poglavlju. */
function chapterPlace(sections: readonly ReviewSection[], match: (section: ReviewSection) => boolean): ReviewPlace[] {
  const section = sections.find(match)
  const first = section?.text.split(/\n+/).find((line) => line.trim() && !/^\s*[#|>]/.test(line))
  return section && first ? [{ section: section.title, text: clip(first, 120) }] : []
}

function argumentPlaces(sections: readonly ReviewSection[], dimension: string): ReviewPlace[] {
  const name = dimension.toLowerCase()
  if (name === 'teza' || name === 'istraživačko pitanje') return chapterPlace(sections, (section) => sectionRole(section.title) === 'uvod')
  if (name === 'zaključak zatvara krug') return chapterPlace(sections, (section) => sectionRole(section.title) === 'zakljucak')
  return []
}

/** Redni broj iz naslova: "4. Razvoj" je "4", "4. 1. Početci" je "4.1". */
const numberOf = (title: string) => /^\s*(\d+(?:\s*\.\s*\d+)*)(?=[\s.)])/.exec(title)?.[1].replace(/\s/g, '') ?? ''
/** Potpoglavlja koja u uvezenom radu stoje kao zasebna poglavlja: "4. 1." iza "4." pripada njemu. */
function subsections(sections: readonly ReviewSection[], at: number): ReviewSection[] {
  const parent = numberOf(sections[at]?.title ?? '')
  const rest = parent ? sections.slice(at + 1) : []
  const end = rest.findIndex((section) => !numberOf(section.title).startsWith(`${parent}.`))
  return end < 0 ? rest : rest.slice(0, end)
}

/** Cilj rada rečen drugim riječima od popisa u provjeri: "Cilj je ovog diplomskog rada", "Namjera je ovoga rada", "Svrha istraživanja". */
const GOAL = /(?<!\p{L})(?:cilj|svrh|namjer|nakan|zadać|zadatak)\p{L}*\s+(?:(?:je|su|bio|bila)\s+)?(?:\p{L}+\s+){0,2}?(?:rad|istraživanj)(?:a|u|om)?(?!\p{L})|(?<!\p{L})(?:cilj|svrh|namjer)\p{L}*\s+(?:(?:je|su|bio|bila|mi|mu|nam|joj|također|pritom)\s+){1,3}\p{L}{3,}(?:[aeiu]ti|ći)(?!\p{L})|(?<!\p{L})za\s+cilj\s+(?:\p{L}+\s+)?\p{L}{3,}(?:[aeiu]ti|ći)(?!\p{L})|(?<!\p{L})pitanj\p{L}*\s+na\s+koj\p{L}+\s+(?:\p{L}+\s+){0,3}odgovor\p{L}*/iu
/** Cilj, problem ili hipoteze stoje u uvodu ili u vlastitom poglavlju (psihologija, empirijski radovi). */
const statesGoal = (sections: readonly ReviewSection[]) => sections.some((section) => {
  const role = sectionRole(section.title)
  return role === 'uvod' ? GOAL.test(section.text) : role === 'cilj' && words(section.text).length >= 15
})
/** Dijelovi koji nisu razrada, pa im duljina nije mjerilo. */
const BETWEEN: ReadonlySet<SectionRole> = new Set<SectionRole>(['uvod', 'cilj', 'metodologija', 'zakljucak', 'prilozi', 'literatura'])
/** Granice prema prosječnom poglavlju razrade i najmanji broj poglavlja za usporedbu. */
const SHORT = 0.2
const LONG = 4
const MIN_CHAPTERS = 3
const MAX_NAMED = 5
/** Naslov s rečenicom ili dvije još nije napisano poglavlje. */
const MIN_CHAPTER_WORDS = 20

/** Poglavlje razrade koje je višestruko kraće ili dulje od prosjeka; potpoglavlja se broje uz svoje poglavlje. */
function proportionIssue(sections: readonly ReviewSection[]): Draft | null {
  const inside = new Set(sections.flatMap((_, at) => subsections(sections, at)))
  // Iza zaključka su prilozi: pitanje iz upitnika nije kratko poglavlje.
  const end = sections.map((section) => sectionRole(section.title)).lastIndexOf('zakljucak')
  const chapters = (end > 0 ? sections.slice(0, end) : sections).map((section, at) => ({ section, words: [section, ...subsections(sections, at)].reduce((sum, item) => sum + words(item.text.replace(/^#+\s.*$/gm, '')).length, 0) }))
    .filter(({ section, words: length }) => !inside.has(section) && length >= MIN_CHAPTER_WORDS && !BETWEEN.has(sectionRole(section.title)) && !/^(?:predgovor|pogovor)/.test(normalizeSectionTitle(section.title)) && !isGoalChapter(section.title))
  if (chapters.length < MIN_CHAPTERS) return null
  const mean = chapters.reduce((sum, item) => sum + item.words, 0) / chapters.length
  const off = chapters.filter((item) => item.words < SHORT * mean || item.words > LONG * mean)
  if (!off.length) return null
  const named = off.slice(0, MAX_NAMED).map((item) => `„${item.section.title}” (${item.words})`).join(', ') + (off.length > MAX_NAMED ? ` i još ${off.length - MAX_NAMED}` : '')
  return {
    priority: 'srednji', code: 'argument:proporcije poglavlja', question: off.length === 1 ? `Zašto je poglavlje „${off[0].section.title}” toliko ${off[0].words < mean ? 'kraće' : 'dulje'} od ostalih?` : 'Zašto su ova poglavlja toliko kraća ili dulja od ostalih?',
    advice: `Prosječno poglavlje razrade ima ${Math.round(mean)} riječi. Izdvajaju se: ${named}. Ako je to namjerno, pripremi razlog; inače prerasporedi tekst.`,
    places: off.slice(0, MAX_NAMED).flatMap((item) => chapterPlace([item.section, ...subsections(sections, sections.indexOf(item.section))].filter((section) => section.text.trim()).slice(0, 1), () => true)),
  }
}
/** Dijelovi koji su po prirodi kratki ili ne tumače izvore: kratkoća i izostanak citata nisu pitanje. */
const isGoalChapter = (title: string) => sectionRole(title) === 'cilj' || /^istrazivack\w* pitanj|^(?:problem|hipotez)\w*(?: \w+)?(?:,| i| te) .*(?:cilj|problem|hipotez)/.test(normalizeSectionTitle(title))

function argumentLens(input: ReviewInput, markdown: string, outline: readonly ReviewSection[]): { issues: Draft[]; note?: string } | null {
  const report = checkArgument(markdown, { citationStyle: styleFor(input.citationStyle) })
  const issues: Draft[] = []
  const notes = [...report.preskoceno]
  for (const dimension of report.dimenzije) {
    if (dimension.stanje === 'ok') continue
    if (HIDDEN_DIMENSIONS.has(dimension.dimenzija)) continue
    if (dimension.dimenzija === 'istraživačko pitanje' && statesGoal(input.sections)) continue
    // Bez prepoznatog uvoda ili zaključka nema usporedbe, pa ni tvrdnje da se zaključak slabo vraća na uvod.
    if (dimension.dimenzija === 'zaključak zatvara krug' && report.zakljucak?.udio === undefined) {
      notes.push('Uvod ili zaključak nije prepoznat po naslovu, pa nisu uspoređeni.')
      continue
    }
    if (dimension.dimenzija === 'citatna gustoća' && !report.citati.ukupno) {
      notes.push('Citati nisu prepoznati u navedenom stilu, pa gustoća citata nije mjerena.')
      continue
    }
    if (dimension.dimenzija === 'citatna gustoća') {
      const bare = (report.citati.bez_citata ?? []).filter((title) => {
        const at = input.sections.findIndex((item) => item.title.trim() === title.trim())
        const section = input.sections[at]
        // Uvodni odlomci poglavlja čiji su citati u potpoglavljima.
        if (subsections(input.sections, at).some((item) => ANY_CITATION.test(item.text))) return false
        return section && !isGoalChapter(section.title) && !ANY_CITATION.test(section.text) && !['summary', 'sazetak', 'sazetak_strani', 'prilozi'].includes(sectionRole(section.title))
      })
      if (!bare.length) continue
      // Uvod koji samo najavljuje rad izvor ne treba.
      const intro = bare.every((title) => sectionRole(title) === 'uvod')
      issues.push({ priority: intro ? 'srednji' : 'visok', code: 'argument:citatna gustoća', question: intro ? 'Treba li uvod izvor?' : ARGUMENT_QUESTION['citatna gustoća'], advice: intro ? 'Uvod nema nijedan citat. Ako iznosi podatke ili tuđe tvrdnje, dodaj izvor; najavi rada ne treba.' : `Bez ijednog citata: ${bare.join('; ')}. Ako poglavlje nosi samo vlastite nalaze, to je u redu; inače dodaj izvore.`, places: bare.flatMap((title) => chapterPlace(input.sections, (section) => section.title.trim() === title.trim())) })
      continue
    }
    const question = Object.entries(ARGUMENT_QUESTION).find(([name]) => dimension.dimenzija.toLowerCase() === name)?.[1] ?? `Kako ćete obraniti: ${dimension.dimenzija}?`
    issues.push({ priority: dimension.stanje === 'greska' ? 'visok' : 'srednji', code: `argument:${dimension.dimenzija}`, question, advice: ARGUMENT_ADVICE[dimension.dimenzija] ?? sentence(dimension.nalaz || dimension.brojka), places: argumentPlaces(input.sections, dimension.dimenzija) })
  }
  const proportion = proportionIssue(outline)
  if (proportion) issues.push(proportion)
  return { issues, ...(notes.length ? { note: notes.join(' ') } : {}) }
}

const THEORY: ReadonlySet<SectionRole> = new Set<SectionRole>(['teorija', 'pregled_literature'])
const ANALYSIS: ReadonlySet<SectionRole> = new Set<SectionRole>(['metodologija', 'rezultati', 'analiza', 'rasprava', 'razrada'])
/** Koliko udio teorije smije prijeći omjer razine prije nego postane pitanje (omjer je okviran, razina.md). */
const THEORY_SLACK = 0.2
const CONTRIBUTION = py(String.raw`\b(?:doprinos\w*|prvi put|dosad\w* nije|nije dosad|dosada\w* nije|istraživačk\w+ praznin\w*|novi (?:podat|nalaz|model|odnos)\w*)\b`, 'i')
const APPLICATION = py(String.raw`\b(?:preporu[čk]\w*|u praksi|za praksu|primjen\w+|predlaže se|predlažem\w*|smjernic\w*)\b`, 'i')
const EXAMPLE = py(String.raw`\b(?:primjer\w*|uspored\w+|za razliku od|slučaj\w*)\b`, 'i')

/** Razina i doprinos po vrsti rada: što registar razina očekuje, a u radu se ne vidi. */
function levelLens(input: ReviewInput): { issues: Draft[] } {
  const expected = WORK_TYPE_EXPECTATIONS[input.workType]
  const issues: Draft[] = []
  const parts = input.sections.map((section) => ({ ...section, role: sectionRole(section.title), words: words(section.text).length })).filter((part) => part.words > 0)
  const sum = (roles: ReadonlySet<SectionRole>) => parts.filter((part) => roles.has(part.role)).reduce((total, part) => total + part.words, 0)
  const theory = sum(THEORY)
  const analysis = sum(ANALYSIS)
  if (theory && analysis) {
    const share = theory / (theory + analysis)
    if (share > expected.theoryShare + THEORY_SLACK) {
      issues.push({ priority: 'srednji', code: 'razina:omjer', question: 'Zašto teorija zauzima više prostora od vaše analize?', advice: `Teorija je ${Math.round(share * 100)} % teksta bez uvoda i zaključka; za ${expected.label} okviran je udio ${Math.round(expected.theoryShare * 100)} %.`, places: [] })
    }
  }
  const text = (roles: readonly SectionRole[]) => parts.filter((part) => roles.includes(part.role)).map((part) => part.text).join('\n')
  if (input.workType === 's') {
    const body = text(['razrada', 'analiza', 'teorija', 'rasprava'])
    if (body && !EXAMPLE.test(body)) issues.push({ priority: 'srednji', code: 'razina:doprinos', question: 'Gdje je vaš primjer ili usporedba?', advice: `Za seminarski rad očekuje se ${expected.contribution}.`, places: [] })
    return { issues }
  }
  // rasprava.md §1: odlomak rasprave koji se može pročitati bez ijednog citata je produžetak rezultata.
  for (const part of parts.filter((item) => item.role === 'rasprava' && item.words >= 150)) {
    if (!citationsIn(part.text).length && !ANY_CITATION.test(part.text)) issues.push({ priority: 'visok', code: 'razina:rasprava', question: 'Kako se vaši nalazi odnose prema ranijim istraživanjima?', advice: 'Rasprava ne navodi nijedan izvor. Za svaki nalaz napiši slaže li se s literaturom, ne slaže ili je nadopunjuje, i zašto.', places: [{ section: part.title, text: clip(part.text.replace(/^#+.*$/gm, '')) }] })
  }
  if (input.workType === 'r' && !CONTRIBUTION.test(text(['uvod', 'cilj', 'rasprava', 'zakljucak', 'pregled_literature']))) {
    issues.push({ priority: 'visok', code: 'razina:doprinos', question: 'Koji je izvorni znanstveni doprinos rada?', advice: 'Ni uvod, ni rasprava, ni zaključak ne imenuju doprinos. Napiši što je novo prema dosadašnjim istraživanjima i kako bi se to moglo osporiti.', places: [] })
  }
  if (input.workType === 'p' && !APPLICATION.test(text(['analiza', 'rezultati', 'rasprava', 'zakljucak', 'razrada']))) {
    issues.push({ priority: 'visok', code: 'razina:doprinos', question: 'Što iz rada slijedi za praksu struke?', advice: `Rad ne daje preporuku ni primjenu. Za specijalistički rad očekuje se ${expected.contribution}.`, places: [] })
  }
  return { issues }
}

function numbersLens(sections: readonly ReviewSection[]): { issues: Draft[] } {
  const all = reviewSentences(sections)
  const issues: Draft[] = checkNumberConflicts(all).map((finding) => ({ priority: 'visok', code: finding.id, question: `Koja je brojka točna: ${finding.places.map((place) => place.value).join(' ili ')}?`, advice: finding.advice, places: finding.places.map(({ section, text }) => ({ section, text })) }))
  const sectionOf = (text: string) => all.find((sentence) => sentence.text.startsWith(text.slice(0, 60)))?.section ?? ''
  for (const item of sampleMismatches(all.map((sentence) => sentence.text))) {
    issues.push({ priority: 'visok', code: 'brojke:uzorak', question: `Koliki je uzorak: ${item.vrijednosti.join(' ili ')}?`, advice: 'Rad navodi različite ukupne veličine uzorka. Ako je razlika stvarna (poslano, vraćeno, valjano), napiši to uz brojku.', places: item.recenice.map((text) => ({ section: sectionOf(text), text })) })
  }
  const claims = sections.flatMap((section) => collectClaims(section.text.split(/\n+/)).map((claim) => ({ ...claim, poglavlje: section.title })))
  for (const conflict of claimConflicts(claims)) {
    if (new Set(conflict.vrijednosti.map((item) => item.poglavlje)).size < 2) continue
    issues.push({ priority: 'srednji', code: 'brojke:tvrdnja', question: 'Slažu li se brojevi koje rad izvodi iz vlastitih prikaza?', advice: 'Isti pojam ima različite vrijednosti u više poglavlja; provjeri prema tablici.', places: conflict.vrijednosti.slice(0, 3).map((item) => ({ section: item.poglavlje, text: clip(item.recenica) })) })
  }
  return { issues }
}

const SUMMARY_QUESTION: Record<string, string> = {
  struktura: 'Koliko poglavlja rad zaista ima?', brojka: 'Odakle brojka u sažetku?',
  'ključne riječi': 'Obrađuje li rad svoje ključne riječi?', zaključak: 'Stoji li ono što sažetak tvrdi i u zaključku?', 'vrsta sažetka': 'Je li sažetak opis rada ili niz brojki?',
}

/** "postoji" je pravilo fakulteta (specifikacija), a brojevi riječima po samom paketu "nisu nužno pogreška". */
const ENGLISH_SKIP: ReadonlySet<string> = new Set(['postoji', 'brojevi_rijecima'])
const SUMMARY_ADVICE: Record<string, string> = {
  brojka: 'Ove brojke stoje u sažetku, a u tijelu rada ih nema.',
  'ključne riječi': 'Ovih ključnih riječi nema u tijelu rada.', zaključak: 'Za ove tvrdnje sažetka zaključak nema odgovarajuće rečenice.',
}

/** Knjižnični podaci i ključne riječi drugog jezika uz sažetak nisu njegov sadržaj. */
const SUMMARY_FRAME = /^\s*(?:key\s*words?\s*:|(?:diplomski |završni |ovaj )?rad (?:je pohranjen|sadrži)\b).*$/gimu
/** Najava ("U radu su prikazani ...", "Cilj rada je ...") kaže čime se rad bavi, pa parnjak u zaključku ne treba. */
const ANNOUNCES = /(?<!\p{L})(?:u|kroz)\s+(?:(?:ov\p{L}+|diplomsk\p{L}+|završn\p{L}+)\s+){0,2}rad(?:u|om)?(?!\p{L})|(?<!\p{L})(?:ovaj|diplomski|završni)\s+rad(?!\p{L})/iu
/** Engleski zapis broja (60,000 i 3.5) u hrvatskom obliku kad ga tako piše hrvatski sažetak: ista brojka nije razlika. */
const croatianNumbers = (text: string, croatian: string) => text.replace(/\d+(?:[.,]\d+)+/g, (raw) => {
  const swapped = raw.replace(/[.,]/g, (mark) => (mark === ',' ? '.' : ','))
  return !croatian.includes(raw) && croatian.includes(swapped) ? swapped : raw
})
/** Zadnja ključna riječ s "and" ili "i" može biti jedna ili više njih: "selection, compensation and self-regulation". */
function sameKeywordCount(croatian: readonly string[] = [], english: readonly string[] = []): boolean {
  const most = (list: readonly string[]) => list.length + ((list[list.length - 1] ?? '').match(/\s(?:and|i|te)\s/g) ?? []).length
  return croatian.length > 0 && english.length > 0 && croatian.length <= most(english) && english.length <= most(croatian)
}
/** Ime i naziv u engleskim ključnim riječima zadržavaju hrvatska slova. */
const isName = (keyword: string) => keyword.split(/\s+/).every((word) => !/[čćžšđ]/iu.test(word) || /^\p{Lu}/u.test(word)) && keyword.trim().includes(' ')

function summaryLens(sections: readonly ReviewSection[]): { issues: Draft[]; note?: string } | null {
  const rowsWith = (edit: (text: string, role: SectionRole) => string) => rowsFromSections(sections.map((section) => ({ title: section.title, text: edit(section.text.replace(/^#+\s.*$/gm, ''), sectionRole(section.title)) })))
  const croatian = sections.filter((section) => sectionRole(section.title) === 'sazetak').map((section) => section.text).join('\n')
  const clean = (text: string, role: SectionRole) => (role === 'sazetak' ? text.replace(SUMMARY_FRAME, '') : text)
  const rows = rowsWith(clean)
  const report = checkSummary(rows)
  if (report.greska) return null
  // Tvrdnje se sa zaključkom uspoređuju bez najava.
  const claims = checkSummary(rowsWith((text, role) => (role === 'sazetak' ? clean(text, role).split('\n').map((line) => (/^\s*ključne riječi/iu.test(line) ? line : splitSentences(line).filter((item) => !ANNOUNCES.test(item)).join(' '))).join('\n') : text)))
  report.nalazi = [...report.nalazi.filter((finding) => finding.vrsta !== 'zaključak'), ...claims.nalazi.filter((finding) => finding.vrsta === 'zaključak')]
  const issues: Draft[] = report.nalazi.filter((finding) => finding.vrsta !== 'pojam').map((finding) => ({
    // Pojmovi kojih u radu nema ne prikazuju se: na obranjenim radovima to su bile opće riječi.
    // Brojka i broj poglavlja su činjenice o radu; parnjaci su heuristika.
    priority: finding.vrsta === 'brojka' || finding.vrsta === 'struktura' ? 'visok' : 'srednji',
    code: `sazetak:${finding.vrsta}`, question: SUMMARY_QUESTION[finding.vrsta] ?? 'Slaže li se sažetak s radom?', advice: SUMMARY_ADVICE[finding.vrsta] ?? finding.poruka, places: finding.detalj ? [{ section: 'Sažetak', text: clip(finding.detalj.replaceAll(' || ', ' … ')) }] : [],
  }))
  // Engleski sažetak može stajati u istom poglavlju, a čita se do retka "Key words", pa taj redak ovdje ostaje.
  const english = checkEnglish(rowsWith((text, role) => (role === 'summary' ? croatianNumbers(text, croatian) : text)))
  if (english.en_rijeci) {
    for (const finding of english.nalazi.filter((item) => item.stanje !== 'ok' && !ENGLISH_SKIP.has(item.provjera))) {
      if (finding.provjera === 'kljucne' && sameKeywordCount(english.hr_kljucne_popis, english.en_kljucne_popis)) continue
      if (finding.provjera === 'kljucne_ostaci' && finding.detalji.join(', ').split(', ').every(isName)) continue
      issues.push({ priority: finding.stanje === 'greska' ? 'visok' : 'srednji', code: `summary:${finding.provjera}`, question: 'Kaže li engleski sažetak isto što i hrvatski?', advice: finding.poruka, places: finding.detalji.length ? [{ section: 'Summary', text: clip(finding.detalji[0]) }] : [] })
    }
  }
  return { issues, note: 'Proturječje između sažetka i rada program ne može utvrditi: pročitaj sažetak uz zaključak.' }
}

function evidenceLens(sections: readonly ReviewSection[]): { issues: Draft[] } | null {
  const issues: Draft[] = []
  const add = (marker: string, priority: Draft['priority'], question: string, advice: string) => {
    const hits = sections.filter((section) => section.text.includes(marker))
    if (!hits.length) return
    const total = hits.reduce((sum, section) => sum + section.text.split(marker).length - 1, 0)
    issues.push({ priority, code: `dokazi:${marker}`, question, advice: `${advice} Oznaka ${marker} stoji ${total === 1 ? 'na jednom mjestu' : `na ${total} mjesta`}.`, places: hits.slice(0, 3).map((section) => ({ section: section.title, text: around(section.text, marker) })) })
  }
  add(MARKERS.needsSource, 'visok', 'Koji izvor podupire ovu tvrdnju?', 'Tvrdnja bez izvora ne ide pred povjerenstvo.')
  add(MARKERS.checkPage, 'srednji', 'Na kojoj stranici izvora to piše?', 'Otvori izvor i upiši stranicu.')
  add(MARKERS.checkArticle, 'srednji', 'Koji članak propisa to uređuje?', 'Provjeri članak i stavak u važećem tekstu.')
  add(MARKERS.checkGazette, 'srednji', 'U kojem je broju Narodnih novina propis?', 'Provjeri broj i godinu.')
  // Bez oznaka leća ne može reći da su tvrdnje potkrijepljene: to traži provjeru citata po poglavlju.
  return issues.length ? { issues } : null
}

function quotesLens(text: NonNullable<ReviewInput['text']>): LensResult {
  if (!text.records) return { issues: [], notRun: true, note: 'Tekst izvora na ovom uređaju nije moguće pročitati.' }
  const report = checkQuotes(text.blocks, text.sources, text.records)
  if (!report.checked && !report.notes.length) return null
  return { issues: report.issues, notRun: !report.checked, ...(report.notes.length ? { note: report.notes.join(' ') } : {}) }
}

function mentorLens(tasks: readonly ReviewMentorTask[] | undefined): { issues: Draft[] } | null {
  if (!tasks?.length) return null
  const issues: Draft[] = []
  for (const task of tasks) {
    const place = [{ section: task.section ?? 'Mentor', text: clip(task.text) }]
    if (!task.done) issues.push({ priority: 'visok', code: 'mentor:otvoreno', question: 'Kako je riješena ova mentorova primjedba?', advice: 'Primjedba je još otvorena.', places: place })
    // zamjerke.py traži zapis gdje je zamjerka riješena; ovdje je jedini trag promjena teksta uz komentar.
    else if (task.unchanged) issues.push({ priority: 'srednji', code: 'mentor:bez-promjene', question: 'Što je promijenjeno nakon ove primjedbe?', advice: 'Označena je kao riješena, a tekst uz komentar je isti. Ako je riješena drugdje u radu, pripremi odgovor gdje.', places: place })
  }
  return { issues }
}

const NOT_RUN: Record<ReviewLensId, string> = {
  argument: 'Rad još nema dovoljno teksta.',
  zakljucak: 'Potrebni su i zaključak i poglavlja s nalazima.',
  brojke: 'Potrebna su barem dva napisana poglavlja.',
  sazetak: 'Rad nema sažetak.',
  razina: 'Rad još nema dovoljno teksta.',
  opis: 'Rad još ne citira izvore s popisa.',
  dokazi: 'Podupiru li izvori tvrdnje, provjerava se provjerom citata po poglavlju, ne ovdje.',
  navodi: 'U radu nema navoda od barem pet riječi uz koji stoji citat.',
  fusnote: 'Rad nema fusnota.',
  tablice: 'Rad nema tablica ni postotaka.',
  statistika: 'Rad ne navodi p-vrijednosti, a hipoteze se čitaju tek uz napisan zaključak.',
  mentor: 'Nema unesenih mentorovih primjedbi.',
}

/** Najmanje teksta za pregled cijelog rada. */
const MIN_WORDS = 300

/** Leće redom; svaka se izvodi tek kad se zatraži, da preglednik između njih može odgovoriti na unos. */
function* reviewLenses(input: ReviewInput): Generator<ReviewLens> {
  const written = input.sections.filter((section) => section.text.trim())
  const body = written.filter((section) => sectionRole(section.title) !== 'literatura')
  const enough = body.reduce((sum, section) => sum + words(section.text).length, 0) >= MIN_WORDS
  const paper = withoutApparatus(body, (section) => words(section.text).length, MIN_WORDS)
  // Sažeci ponavljaju rad, a engleski nema hrvatskih veznika koje provjera argumenta broji.
  const argued = paper.filter((section) => !['sazetak', 'summary', 'sazetak_strani'].includes(sectionRole(section.title)))
  // Naslov bez vlastitog teksta ("3. Razrada") i dalje drži svoja potpoglavlja na okupu.
  const outline = input.sections.filter((section) => !section.text.trim() || argued.includes(section))
  const markdown = argued.map((section) => `# ${section.title}\n\n${section.text}`).join('\n\n')
  const text = input.text
  const blocks = text?.blocks.map((block) => ({ ...block, flat: flat(block.text) }))
  const run: Record<ReviewLensId, () => LensResult> = {
    argument: () => enough ? argumentLens({ ...input, sections: argued }, markdown, outline) : null,
    zakljucak: () => {
      const report = checkConclusionStrength(reviewSentences(body))
      if (!report.applicable) return null
      return { issues: report.findings.map((finding) => ({ priority: finding.severity === 'greska' ? 'visok' : 'srednji', code: finding.id, question: finding.message, advice: finding.advice, places: finding.places })) }
    },
    brojke: () => body.length >= 2 ? numbersLens(body) : null,
    sazetak: () => summaryLens(body),
    razina: () => enough ? levelLens({ ...input, sections: paper }) : null,
    opis: () => text ? checkSelfReport({ ...text, style: input.citationStyle }) : null,
    dokazi: () => evidenceLens(body),
    navodi: () => text ? quotesLens(text) : null,
    fusnote: () => text ? footnoteIssues(text.blocks, text.sources) : null,
    tablice: () => text ? calculationIssues(text.blocks) : null,
    statistika: () => text ? statisticsIssues(text.blocks) : null,
    mentor: () => mentorLens(input.mentorTasks),
  }
  const one = (id: ReviewLensId): ReviewLens => {
    let result: LensResult
    // rad-orchestrator pravilo 5: provjera koja je pukla nije provjera koja je prošla.
    try { result = run[id]() } catch { return { id, label: LABEL[id], status: 'nije_provjereno', note: 'Provjera nije uspjela.', issues: [] } }
    if (!result) return { id, label: LABEL[id], status: 'nije_provjereno', note: NOT_RUN[id], issues: [] }
    const issues = result.issues.map((issue) => ({ lens: id, ...issue, ...(blocks ? { places: issue.places.map((place) => located(place, blocks)) } : {}) }))
    if (result.notRun && !issues.length) return { id, label: LABEL[id], status: 'nije_provjereno', note: result.note, issues: [] }
    return { id, label: LABEL[id], status: issues.some((issue) => issue.priority === 'visok') ? 'rizik' : issues.length ? 'pogledaj' : 'bez_nalaza', ...(result.note ? { note: result.note } : {}), issues }
  }
  for (const id of ORDER) if (text || !TEXT_LENSES.has(id)) yield one(id)
}

function collect(lenses: ReviewLens[]): PaperReview {
  const questions = lenses.flatMap((lens) => lens.issues).sort((a, b) => Number(b.priority === 'visok') - Number(a.priority === 'visok') || ORDER.indexOf(a.lens) - ORDER.indexOf(b.lens))
  const high = questions.filter((issue) => issue.priority === 'visok').length
  return { lenses, questions, high, medium: questions.length - high }
}

export function reviewPaper(input: ReviewInput): PaperReview {
  return collect([...reviewLenses(input)])
}

/** Isti pregled, s predahom između leća: veliki rad ne zaustavlja preglednik odjednom. */
export async function reviewPaperInSteps(input: ReviewInput): Promise<PaperReview> {
  const lenses: ReviewLens[] = []
  for (const lens of reviewLenses(input)) {
    lenses.push(lens)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
  }
  return collect(lenses)
}
