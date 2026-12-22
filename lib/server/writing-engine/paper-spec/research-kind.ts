// Vrsta istraživanja rada (empirijski ili teorijski) iz signala koje rad stvarno ima: zadana vrsta, struka,
// priloženi podaci, struktura profila, tema i istraživačko pitanje. Čisto i determinističko.
//
// katedra-pkg metodologija.md: metodologija s osam odjeljaka vrijedi "kad rad ima vlastito istraživanje";
// teorijski, pravni i povijesni rad umjesto nje ima odjeljak o pristupu i građi (§7). Zato se vrsta ne izvodi
// iz kanonske strukture struke (FPZG završni ima "Analizu" i kad je rad čitanje literature i ugovora), nego
// iz onoga što rad mora prikupiti. Kad signali ne kažu ništa, završni i seminarski u društvenim znanostima
// su teorijski: metoda koju student nije proveo ne smije ući u plan (replikacija-pspp načelo 3).
import type { DisciplineId } from '../../../academic/disciplines'
import { sectionRole, type SectionRole } from '../../../academic/section-roles'
import type { LegacyWorkType } from '../../../manuscript/types'
import { OWN_RESEARCH_ROLES, THEORETICAL_DISCIPLINES } from './tables'
import type { PaperSectionRole } from './types'

import type { StudyBranch } from '../discipline-rules'
import type { WorkKindRule } from '../faculties/work-kinds'
import type { ResearchDesign } from '../no-data'

/** Ljudi kao izvor podataka u tehničkom ili prirodoslovnom radu; "uzorak" ondje znači uzorak materijala, pa nije signal. */
const PEOPLE = /\b(anket|upitni|intervju|fokus\s+grup|ispitani|stavov|percepcij|zadovoljstv|sportas|ucenik|studenat|studenata|studenti|bolesni|pacijent|survey|questionnaire|respondent|interview)|\bdjec[aeiu]\b/
const KINESIOLOGY = /kinezio/

/** Građa istraživanja iz teme: ispitanici (anketa, intervju, eksperiment) imaju prednost; korpus (analiza sadržaja, tisak, objave) inače; zadano ispitanici. */
export function researchDesignOf(input: { discipline?: DisciplineId; studyText?: string | null; title?: string | null; topic?: string | null; researchQuestion?: string | null }): ResearchDesign {
  const text = [input.title, input.topic, input.researchQuestion].filter(Boolean).join(' \n ').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
  // Tehnika i prirodne znanosti: mjerenje, proračun ili pokus, osim kad tema traži ljude (kineziologija ih mjeri uvijek).
  if (input.discipline === 'tehnika') return PEOPLE.test(text) ? 'ispitanici' : 'tehnicki'
  if (input.discipline === 'prirodne') return PEOPLE.test(text) || KINESIOLOGY.test(fold(input.studyText ?? '')) ? 'ispitanici' : 'pokus'
  if (/\b(anket|upitni|intervju|fokus\s+grup|eksperiment|ispitani|uzor(ak|ka|ku|ci)\b|stavov|percepcij|survey|questionnaire|respondent|interview)/.test(text)) return 'ispitanici'
  if (/\b(korpus|corpus|analiz\w*\s+sadrzaj|content\s+analysis|kodiranj|objav(a|e|ama)\b|novin|tisku\b|tisak|mediji|medijsk|tekstov)/.test(text)) return 'korpus'
  return 'ispitanici'
}

export type ResearchKind = 'empirijski' | 'teorijski'

/** Student sam kaže da prikuplja ili mjeri: rad je tada empirijski i bez priloženih podataka. */
const OWN_COLLECTION = /\b(anket|upitni|intervju|fokus\s+grup|eksperiment|pokus|mjerenj|uzorkovanj|uzork|uzorak|ispitani|terensk|laboratorij|survey|questionnaire|interview|experiment)|\b(vlastit\w*|proveden\w*)\s+(istraziv|mjeren)/

export interface ResearchKindInput {
  discipline: DisciplineId
  workType: LegacyWorkType
  research?: ResearchKind | null
  topic?: string | null
  title?: string | null
  researchQuestion?: string | null
  /** Student je priložio skup podataka (hasStudentData). `false` je izričito "nema ih"; bez vrijednosti odlučuje struktura. */
  hasData?: boolean
  /** Podstruka: diplomski iz psihologije je empirijsko istraživanje i kad profil dijelove ne nabraja. */
  branch?: StudyBranch | null
  /** Što upute fakulteta kažu o preglednom radu (faculties/work-kinds.ts). */
  workKind?: WorkKindRule | null
  /** Dijelovi koje student već ima; napisana metodologija (riječi > 0) znači vlastito istraživanje. Prazan zadani outline ne znači ništa. */
  outline?: ReadonlyArray<{ title: string; words?: number }> | null
}

export interface ResearchKindPart { role: PaperSectionRole; source: 'profil' | 'sloj' | 'struka' }

export interface ResearchKindResult {
  kind: ResearchKind
  /** Kratko obrazloženje odluke (ide u uputu plana i u provjeru). */
  basis: string
}

/** Signal vlastitog prikupljanja ili mjerenja podataka; naziv je ono što se navodi u obrazloženju. */
const EMPIRICAL_SIGNALS: ReadonlyArray<readonly [string, RegExp]> = [
  ['anketa ili upitnik', /\b(anket|upitni|survey|questionnaire)/],
  ['intervju ili fokus grupa', /\b(intervju|interview|fokus\s+grup|focus\s+group)/],
  ['eksperiment', /\b(eksperiment|experiment)/],
  ['analiza sadržaja ili kodiranje', /\b(analiz\w*\s+sadrzaj|content\s+analysis|kodiranj|coding\b)/],
  ['uzorak ili ispitanici', /\b(uzor(ak|ka|ku|ci|aka)\b|ispitani[kc]|sample\b|respondent)/],
  ['skup podataka', /\b(podac|podatk|skup\w*\s+podataka|dataset|data\s+set|statisti|regresij|korelacij)/],
  ['društvene mreže ili objave', /\b(drustven\w*\s+mrez|objav(a|e|ama|i)\b|facebook|twitter|instagram|tiktok|youtube|social\s+media)/],
  ['izborna kampanja', /\b(kampanj|campaign|predizborn|(parlamentarn|predsjednick|lokaln|europsk)\w*\s+izbor)/],
  ['stavovi ili percepcije ispitanika', /\b(stavov|stavovi|percepcij|javn\w*\s+mnijenj|biraci|biraca|attitudes?\b|public\s+opinion)/],
  ['korpus ili frekvencija', /\b(korpus|corpus|frekvencij|frequency)/],
  ['građa iz tiska ili medija', /\b(dnevn\w*\s+novin|novinsk\w+|u\s+tisku|tisku\b|tisak|press[ea]?\b|newspapers?)/],
  ['mjerenje opsega pojave', /\b(u\s+kojoj\s+(su\s+|je\s+|se\s+)?mjeri|koliko\s+cesto|ucestalost|intenzitet|prisutnost|to\s+what\s+extent|how\s+often)/],
]

/** Signal teorijskog rada: teorija, pojmovi, ugovori i pravni okvir, pregled literature. */
const THEORETICAL_SIGNALS: ReadonlyArray<readonly [string, RegExp]> = [
  ['teorija', /\b(teorij|theor)/],
  ['pojam ili koncept', /\b(pojm|pojam|koncept|concept)/],
  ['normativno ili filozofsko pitanje', /\b(normativ|filozof|philosoph)/],
  ['objašnjenje teorijom', /\b(objasnjav|explain)/],
  ['pregled literature', /\b(pregled\w*\s+literatur|literature\s+review)/],
  ['ugovori ili pravni okvir', /\b(ugovor|treaty|treaties|pravn\w*\s+okvir|legal\s+framework)/],
  ['institucionalni okvir', /\b(institucionaln\w*\s+(okvir|arhitektur|ustroj)|nadnacionaln|supranational)/],
  ['povijesni razvoj', /\b(povijesn\w*\s+razvoj|historical\s+development)/],
]

const fold = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()

function hits(signals: ReadonlyArray<readonly [string, RegExp]>, text: string): string[] {
  return signals.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)
}

/** Struke u kojima tema i pitanje odlučuju vrstu istraživanja (kanonska struktura ima "Analizu" i bez vlastitih podataka). */
const TEXT_SIGNAL_DISCIPLINES: ReadonlySet<DisciplineId> = new Set<DisciplineId>(['drustvene', 'humanistika'])

/** Najmanje dva različita signala vlastitog prikupljanja, i više njih nego teorijskih, znače empirijski rad. */
export const EMPIRICAL_MIN_SIGNALS = 2

function corpusSignals(input: ResearchKindInput): string[] | null {
  const text = fold([input.title, input.topic, input.researchQuestion].filter(Boolean).join(' \n '))
  const empirical = hits(EMPIRICAL_SIGNALS, text)
  const theoretical = hits(THEORETICAL_SIGNALS, text)
  return empirical.length >= EMPIRICAL_MIN_SIGNALS && empirical.length > theoretical.length ? empirical : null
}

/** Obrazloženje preglednog rada bez podataka: dopuštenje iz uputa s izvorom, inače izričito nepotvrđeno. */
export function noDataReviewBasis(rule?: WorkKindRule | null): string {
  const why = 'nema priloženih podataka ni najave vlastitog istraživanja, pa je zadan pregledni rad umjesto praznog istraživanja'
  if (rule?.review === 'dopusten') return `${why}; upute ga dopuštaju (${rule.source})`
  return `${why}; dopušta li fakultet pregledni rad nije potvrđeno, provjeri s mentorom`
}

/**
 * Redoslijed: zadana vrsta, teorijska struka (pravo, humanistika), priloženi podaci, struktura profila s vlastitim
 * istraživanjem, signali iz teme, naslova i pitanja (samo društvene znanosti). Bez jasnog signala: završni i
 * seminarski u društvenim znanostima su teorijski; inače odlučuje kanonska struktura struke kao i prije.
 */
export function classifyResearch(input: ResearchKindInput, parts: readonly ResearchKindPart[]): ResearchKindResult {
  if (input.research) return { kind: input.research, basis: 'vrsta istraživanja koju je student zadao' }
  if ((input.outline ?? []).some((item) => (item.words ?? 0) > 0 && sectionRole(item.title) === 'metodologija')) {
    return { kind: 'empirijski', basis: 'student u outlineu već ima napisanu metodologiju' }
  }
  if (THEORETICAL_DISCIPLINES.has(input.discipline)) {
    // Korpusna ili mjerna tema u humanistici (npr. učestalost anglicizama u tisku) je vlastito istraživanje; pravo ostaje teorijsko.
    const corpus = input.discipline === 'humanistika' ? corpusSignals(input) : null
    // Profil koji u humanistici traži i metodologiju i rezultate (npr. doktorski studij Jezikoslovlje) traži vlastito istraživanje.
    const profileRoles = new Set(parts.filter((part) => part.source === 'profil').map((part) => part.role))
    if (input.discipline === 'humanistika' && profileRoles.has('metodologija') && profileRoles.has('rezultati')) {
      return { kind: 'empirijski', basis: 'struktura profila fakulteta traži metodologiju i rezultate vlastitog istraživanja' }
    }
    if (corpus) return { kind: 'empirijski', basis: `tema i pitanje traže korpusno ili mjerno istraživanje (${corpus.join(', ')})` }
    return { kind: 'teorijski', basis: 'struka bez uzorka (metodologija.md §7: teorijski, pravni i povijesni rad)' }
  }
  if (input.hasData) return { kind: 'empirijski', basis: 'student je priložio skup podataka' }
  if (parts.some((part) => part.source === 'profil' && OWN_RESEARCH_ROLES.has(part.role as SectionRole))) {
    return { kind: 'empirijski', basis: 'struktura profila fakulteta ima dio s vlastitim istraživanjem' }
  }
  if (input.workKind?.review === 'trazi_istrazivanje') return { kind: 'empirijski', basis: `upute fakulteta traže vlastito istraživanje (${input.workKind.source})` }
  if (input.branch === 'psihologija' && input.workType !== 's' && input.workType !== 'z') return { kind: 'empirijski', basis: 'diplomski rad iz psihologije je empirijsko istraživanje (upute odsjeka za psihologiju)' }
  const structural = parts.some((part) => OWN_RESEARCH_ROLES.has(part.role as SectionRole))
  const byStructure: ResearchKindResult = structural
    ? { kind: 'empirijski', basis: 'kanonska struktura struke ima vlastito istraživanje' }
    : { kind: 'teorijski', basis: 'kanonska struktura struke nema vlastito istraživanje' }
  const topicText = fold([input.title, input.topic, input.researchQuestion].filter(Boolean).join(' \n '))
  // Bez podataka i bez najave vlastitog prikupljanja rad nije prazna empirija nego pregled (test engina 2026-12-22, sestrinstvo:
  // 67 mjesta za podatke). Tehnički rad i bez mjerenja ima proračun, a doktorski uvijek traži izvorno istraživanje.
  if (input.hasData === false && input.workType !== 'r' && input.discipline !== 'tehnika' && !TEXT_SIGNAL_DISCIPLINES.has(input.discipline) && !OWN_COLLECTION.test(topicText)) {
    return { kind: 'teorijski', basis: noDataReviewBasis(input.workKind) }
  }
  // Signali teme vrijede za društvene znanosti; struke s IMRaD ili vlastitim izračunom u strukturi zadržavaju strukturu.
  if (!TEXT_SIGNAL_DISCIPLINES.has(input.discipline)) return byStructure
  const empirical = hits(EMPIRICAL_SIGNALS, topicText)
  const theoretical = hits(THEORETICAL_SIGNALS, topicText)
  if (empirical.length >= EMPIRICAL_MIN_SIGNALS && empirical.length > theoretical.length) {
    return { kind: 'empirijski', basis: `tema i pitanje traže vlastito prikupljanje podataka (${empirical.join(', ')})` }
  }
  if (theoretical.length > empirical.length) {
    return { kind: 'teorijski', basis: `tema i pitanje traže čitanje literature i dokumenata (${theoretical.join(', ')})` }
  }
  if (input.hasData === false && input.workType !== 'r' && !OWN_COLLECTION.test(topicText)) return { kind: 'teorijski', basis: noDataReviewBasis(input.workKind) }
  // Diplomski, specijalistički i doktorski rad bez jasnog signala slijede strukturu struke; ostali su teorijski.
  if (input.workType !== 'd' && input.workType !== 'p' && input.workType !== 'r') {
    return { kind: 'teorijski', basis: 'nema jasnog signala vlastitog prikupljanja podataka; završni i seminarski bez podataka su teorijski' }
  }
  return byStructure
}
