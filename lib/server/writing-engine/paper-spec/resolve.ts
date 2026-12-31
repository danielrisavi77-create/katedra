// resolvePaperSpec: čista funkcija bez I/O i bez modela. Isti ulaz daje istu specifikaciju.
import { localTitle, workLanguage } from '../../../academic/work-language'
import { DISCIPLINES, type DisciplineId, type DisciplineSection } from '../../../academic/disciplines'
import { sectionRole, normalizeSectionTitle, type SectionRole } from '../../../academic/section-roles'
import { sectionLabelDisplay } from '../../../academic/section-label-display'
import { profileWithDraft, type DoctrineProfileHint, type DraftKey } from '../../../academic/profile-hint'
import { CITATION_DIALECTS, DEFAULT_LEVEL, type DoctrineLevel } from '../../../agents/doctrine'
import type { LegacyWorkType } from '../../../manuscript/types'
import { buildQueries } from '../../sources/queries'
import { studyLanguageQueries, studyLanguages } from '../../sources/study-language'
import { resolveCitationChoice } from '../citation-choice'
import { fitToRule } from '../../../academic/requested-length'
import { croatianQueries, englishQueries, topicKeywords } from './keywords'
import { statedLength } from './profile-length'
import {
  ABSTRACT_WORDS, ANALYSIS_ROLES, APPROACH_SECTIONS, DEFAULT_MIN_SOURCES, DEFAULT_WORDS, FRAME_SHARE, IMRAD_DISCIPLINES, IMRAD_SHARE,
  methodSectionsFor, METHOD_MAX_SHARE, IMRAD_THEORY_SHARE, INTRO_SHARE_WITH_THEORY, INTRO_THEORY_SHARE, NO_DATA_ANALYSIS_KEEP, NO_DATA_ANALYSIS_ROLES, RESEARCH_PLAN_PSYCHOLOGY, REVIEW_SECTIONS, REVIEW_SHARE, SOURCE_MIX_PSYCHOLOGY, LANGUAGE_PRIMARY_SOURCE, RECENCY_YEARS, RESEARCH_PLAN, ROLE_WEIGHT_IN_GROUP, SOURCE_MIX, SOURCE_MIX_LANGUAGE, THEORY_ROLES,
  THEORY_SHARE, WORDS_PER_PAGE, CHARS_PER_CARD, CHARS_PER_WORD,
} from './tables'
import { isLanguageStudy, studyBranchOf } from '../discipline-rules'
import { workKindRule } from '../faculties/work-kinds'
import { foreignAbstractLanguage } from '../foreign-abstract'
import { classifyResearch, researchDesignOf } from './research-kind'
import type { PaperMethod, PaperSectionRole, PaperSpec, PaperSpecSection, Provenance, ResearchSource, SourceMix } from './types'

export interface PaperSpecInput {
  profile?: DoctrineProfileHint | null
  discipline: DisciplineId
  workType: LegacyWorkType
  topic?: string
  level?: DoctrineLevel
  /** Citatni ključ koji je student ili sloj fakulteta zadao; vrijedi tek kad profil šuti. */
  metaCitation?: string | null
  /** Redoslijed dijelova sloja fakulteta za ovu vrstu rada; "poglavlja razrade" označava mjesto tijela. */
  overlayStructure?: readonly string[] | null
  /** Opseg tijela rada iz sloja fakulteta za ovu vrstu rada; vrijedi tek kad profil opseg ne navodi. */
  overlayWords?: { min: number; max: number } | null
  /**
   * Opseg koji je student izričito zadao (riječi; `entered` je upisano prije izvođenja raspona). Vrijedi ispred približnog
   * iskaza profila ("oko 30 stranica"), sloja fakulteta (opseg iz obranjenog rada, ne pravilo) i zadane vrijednosti struke.
   * Tvrdo pravilo profila (strukturirani min ili max, iskaz s rasponom ili granicom) ima prednost: raspon se reže na
   * pravilo, a sukob se navodi u `totalWords.conflict`. Test engina 2026-12-20 (pravo): plan je radio s 9000 riječi iz
   * "oko 30 stranica", a zahtjev je tražio 12.000 do 20.000.
   */
  requestedWords?: { min: number; max: number; entered?: { min?: number; max?: number } } | null
  /** Najmanji broj izvora iz sloja fakulteta; vrijedi tek kad ga profil ne navodi. */
  overlayMinSources?: number | null
  /**
   * Vrsta istraživanja kad je student zada. Bez nje odlučuje classifyResearch (research-kind.ts): struka,
   * priloženi podaci, struktura profila, tema i pitanje; bez signala završni u društvenim znanostima je teorijski.
   */
  research?: 'empirijski' | 'teorijski' | null
  /** Naslov rada; signal vrste istraživanja uz temu i pitanje. */
  title?: string | null
  /** Istraživačko pitanje kad je poznato prije plana; signal vrste istraživanja. */
  researchQuestion?: string | null
  /** Student je priložio skup podataka (hasStudentData): rad s vlastitim podacima je empirijski. */
  hasData?: boolean
  /** Tekst studija (profil, program, ustanova): jezik studija ulazi u kriterij jezika i u upite na tom jeziku. */
  studyText?: string | null
  /** Pojmovi teme (korak pojmova): upiti dolaze iz pojmova, ne iz sirovih riječi teme. */
  concepts?: readonly string[] | null
  /** Dijelovi koje student već ima s riječima (outline s Metodologijom koju je napisao): signal vrste istraživanja. */
  outline?: ReadonlyArray<{ title: string; words?: number }> | null
}

const STEP = 50
const round50 = (value: number): number => Math.round(value / STEP) * STEP

function profileProvenance(profile?: DoctrineProfileHint | null): Provenance {
  return profile?.status === 'verified' ? 'profil:verified' : 'profil:partial'
}

const FRONT_ORDER: PaperSectionRole[] = ['pomocni', 'izjava', 'sazetak', 'summary', 'sazetak_strani', 'kljucne_rijeci', 'sadrzaj']
const BODY_NONE: ReadonlySet<PaperSectionRole> = new Set<PaperSectionRole>(['izjava', 'sadrzaj', 'kljucne_rijeci', 'pomocni', 'literatura', 'prilozi'])

interface Part { title: string; role: PaperSectionRole; source: 'profil' | 'sloj' | 'struka'; /** Profil dio traži samo po potrebi ("ako ih ima"). */ optional?: true }

/** Listovi i popisi dokumenta bez vlastitog teksta poglavlja: naslovnice, zadatak, dokumentacijska kartica, popisi, životopis. */
const NO_TEXT_PART = new RegExp([
  '^naslov(n|i |$| (rada|specijalist|i kljucn|zavrsn|diplomsk))', 'zivotopis', '^(kratka )?biografij', '^popis(i)?\\b', '^oznake i kratice', '^(zahval|posvet|predgovor|kazalo|indeks|biljeske)',
  '^(ovitak|korice?\\b|potkorice|podkoric|prozirn)', '^(omotna|vanjska|unutarnja|unutrasnja|prva|druga|pocetna|prazna)\\b.*(stranic|naslovnic)', '^praz\\w* list', '^stranica (o|s|sa|zadatka)\\b',
  '^(scan|obrazac|zr obrazac|cd\\b|suglasnost|potvrda|potpisani)', '^(tekst )?zadat(ak|ka)\\b', '^(temeljna dokumentacijska|basic documentation)', '^(ocjena rada|podaci o|informacije o|obvezatni listovi)', '^(ime i prezime|naziv visokog)',
  '^(titelblatt|tabellenverzeichnis|abbildungsverzeichnis)', '^(ilustracije|slike|tablice) \\(popis',
].join('|'))
const ABSTRACT = /saze(tak|tka|tci|cim)|\b(abstract|summary)\b|^kratki sadrzaj|^zusammenfassung/
const ENGLISH = /engles|\b(abstract|summary|en|eng)\b/
/** Izričito hrvatski dio oznake; "sažetak / abstract" ga ima već riječju sažetak. */
const CROATIAN = /hrvatsk|\bhr\b|kroatisch/
/** Uvjet uz dio ("ako ih ima", "po potrebi", "neobavezno"): ne ide u naslov poglavlja, a dio nije obvezan. */
const OPTIONAL_NOTE = /\s*\((?:[^()]*\b(?:ako|ukoliko|po potrebi|neobavezno|wenn)\b[^()]*)\)/i
/** Druga mogućnost u zagradi ("Zaključak (ili: Zaključci)"): naslov je prva. */
const ALTERNATIVE_NOTE = /\s*\(ili:?\s[^()]*\)/i

/** Oznaka dijela iz profila u jedan ili dva dijela (sažetak / abstract znači Sažetak i Summary). */
function partsFromLabel(raw: string, discipline: DisciplineId, research?: PaperSpecInput['research']): Part[] {
  const label = raw.replace(OPTIONAL_NOTE, '').replace(ALTERNATIVE_NOTE, '').trim() || raw
  if (label !== raw && OPTIONAL_NOTE.test(raw)) return partsFromLabel(label, discipline, research).map((part) => ({ ...part, optional: true as const }))
  // "Tekst disertacije (uvod; ...; zaključak)": dijelovi su nabrojeni u zagradi.
  const listed = /^\s*tekst\s+(?:rada|disertacije)\s*\((uvod\s*[;,].*)\)\s*$/i.exec(label)
  if (listed) return listed[1].split(listed[1].includes(';') ? ';' : ',').flatMap((item) => partsFromLabel(item.trim(), discipline, research))
  // "Razrada teme (pregledni rad) ili Materijali i metode istraživanja (istraživački rad)": naslov ovisi o vrsti rada.
  const either = /^(.+?)\s*\(pregledni rad\)\s+ili\s+(.+?)\s*\(istraživački rad\)$/i.exec(label)
  if (either) return partsFromLabel(research === 'teorijski' ? either[1] : either[2], discipline, research)
  const norm = normalizeSectionTitle(label)
  if (/^izjav[ae]\b|potpisane izjave|^erklarung\b/.test(norm)) return [{ title: 'Izjava o autorstvu', role: 'izjava', source: 'profil' }]
  if (/^sadrzaj\b|^kazalo( sadrzaja)?$|^tablica sadrzaja|^inhaltsverzeichnis/.test(norm)) return [{ title: 'Sadržaj', role: 'sadrzaj', source: 'profil' }]
  if (/^kljucne rijeci\b|^popis kljucnih rijeci|^keywords\b|^schlusselworter/.test(norm)) return [{ title: 'Ključne riječi', role: 'kljucne_rijeci', source: 'profil' }]
  // "Sažetci na francuskome, hrvatskome i engleskome jeziku": svaki naveden jezik je dio; strani jezik studija je zaseban sažetak.
  if (/^sazet(ak|ci)\b/.test(norm) && /\bjezi/.test(norm)) {
    const foreign = studyLanguages(label).map((language) => ({ title: `Sažetak na jeziku studija (${language.adjective})`, role: 'sazetak_strani' as const, source: 'profil' as const }))
    if (foreign.length) return [{ title: 'Sažetak', role: 'sazetak', source: 'profil' }, ...(/engles/.test(norm) ? [{ title: 'Summary', role: 'summary' as const, source: 'profil' as const }] : []), ...foreign]
  }
  if (ABSTRACT.test(norm)) {
    const summary: Part = { title: 'Summary', role: 'summary', source: 'profil' }
    // Naslov počinje sažetkom: ostaje kako ga profil piše; "Naslov rada i sažetak na ..." i kartica dobivaju običan naslov.
    const own = (fallback: Part): Part => /^(kratki )?(sazetak|abstract|summary)/.test(norm) ? { ...fallback, title: sectionLabelDisplay(label) } : fallback
    const croatian: Part = { title: 'Sažetak', role: 'sazetak', source: 'profil' }
    if (/^saze(tci|cim)|sa sazecima/.test(norm) || (ENGLISH.test(norm) && (CROATIAN.test(norm) || (/saze/.test(norm) && /\b(abstract|summary)\b/.test(norm) && !/engles/.test(norm))))) return [croatian, summary]
    // Sažetak na stranom jeziku bez navedenog jezika je engleski (svi ostali jezici su gore po nazivu).
    if (ENGLISH.test(norm) || /stranom jeziku/.test(norm)) return [own(summary)]
    if (CROATIAN.test(norm)) return [own(croatian)]
    if (foreignAbstractLanguage(label)) return [{ title: sectionLabelDisplay(label), role: 'sazetak_strani', source: 'profil' }]
    return [own(croatian)]
  }
  const role = sectionRole(label, undefined, discipline)
  // Popis literature je uvijek literatura; ostali popisi, naslovnice i obrasci su dijelovi dokumenta bez vlastitih riječi.
  if (role !== 'literatura' && NO_TEXT_PART.test(norm)) return [{ title: sectionLabelDisplay(label), role: 'pomocni', source: 'profil' }]
  return [{ title: sectionLabelDisplay(label), role, source: 'profil' }]
}

/** Dio koji rad ima najviše jednom; "Izjava o izvornosti" i "Izjava o autorstvu" iz istog profila su jedan dio. */
const SINGLE_ROLES: ReadonlySet<PaperSectionRole> = new Set<PaperSectionRole>(['izjava', 'sadrzaj', 'kljucne_rijeci', 'sazetak', 'summary', 'uvod', 'zakljucak', 'literatura', 'prilozi'])
const FRAME_ROLES: ReadonlySet<PaperSectionRole> = new Set<PaperSectionRole>(['uvod', 'cilj', 'zakljucak', 'sazetak', 'summary', 'sazetak_strani'])

function dedupe(parts: Part[]): Part[] {
  const seen = new Set<string>()
  return parts.filter((part) => {
    const key = SINGLE_ROLES.has(part.role) ? part.role : `${part.role}|${normalizeSectionTitle(part.title)}`
    return seen.has(key) ? false : Boolean(seen.add(key))
  })
}

/** Sažetak i Summary koje profil traži pravilima pisanja (dvojezični sažetak, najveća duljina), a ne popisom dijelova. */
function abstractsFromWriting(profile: DoctrineProfileHint | null | undefined, parts: Part[]): Part[] {
  const writing = profile?.writing
  const have = new Set(parts.map((part) => part.role))
  const out: Part[] = []
  if ((writing?.bilingualAbstract || writing?.abstractMaxWords?.hr) && !have.has('sazetak')) out.push({ title: 'Sažetak', role: 'sazetak', source: 'profil' })
  if ((writing?.bilingualAbstract || writing?.abstractMaxWords?.en) && !have.has('summary')) out.push({ title: 'Summary', role: 'summary', source: 'profil' })
  return out
}

function structureParts(input: PaperSpecInput): { parts: Part[]; bodyFromProfile: boolean } {
  const pack = DISCIPLINES[input.discipline]
  const canonical: Part[] = pack.structure[input.workType].map((item: DisciplineSection) => ({ title: item.title, role: item.role, source: 'struka' as const }))
  const labels = input.profile?.sections?.filter((label) => label.trim()) ?? []
  const fromProfile = dedupe(labels.flatMap((label) => partsFromLabel(label, input.discipline, input.research)))
  // Popis profila je struktura rada tek kad ima barem dva sadržajna poglavlja, od kojih jedno nije samo opća "Razrada".
  // Jedno poglavlje (npr. samo "Teorijski dio rada" ili samo "Rasprava") znači da je popis nepotpun: tijelo je iz struke.
  const body = fromProfile.filter((part) => !BODY_NONE.has(part.role) && !FRAME_ROLES.has(part.role))
  const bodyFromProfile = body.length >= 2 && body.some((part) => part.role !== 'razrada')
  const merged = bodyFromProfile ? [...fromProfile] : [...canonical]
  if (bodyFromProfile) {
    // Profil obvezuje i izvan svoje strukture: uvod, zaključak i literatura uvijek postoje.
    const have = new Set(merged.map((part) => part.role))
    for (const part of canonical) {
      if (have.has(part.role) || !['uvod', 'zakljucak', 'literatura'].includes(part.role)) continue
      // Uvod stoji ispred poglavlja profila, zaključak i literatura iza njih.
      if (part.role === 'uvod') merged.unshift(part)
      else merged.push(part)
    }
  } else {
    // Obvezni dijelovi profila ulaze i kad tijelo dolazi iz struke; isti naslov uloge ne duplicira.
    for (const part of fromProfile) {
      if (part.role === 'razrada') continue
      const at = merged.findIndex((item) => item.role === part.role && (SINGLE_ROLES.has(part.role) || !BODY_NONE.has(part.role) && part.role !== 'sazetak_strani'))
      if (at >= 0) {
        // Okvir (uvod, zaključak, literatura) zadržava uobičajen naslov; sadržajni dio i sažetak nose naslov iz profila.
        const keepTitle = ['uvod', 'zakljucak', 'literatura', 'prilozi'].includes(part.role)
        merged[at] = { ...merged[at], source: 'profil', ...(keepTitle ? {} : { title: part.title }) }
      } else if (BODY_NONE.has(part.role) || ['sazetak', 'summary', 'sazetak_strani'].includes(part.role)) {
        merged.push(part)
      } else {
        // Sadržajni dio koji struka nema (npr. "Cilj rada" u društvenim znanostima): cilj iza uvoda, ostalo ispred zaključka.
        const anchor = part.role === 'cilj' ? merged.findIndex((item) => item.role === 'uvod') + 1 : merged.findIndex((item) => item.role === 'zakljucak')
        merged.splice(Math.max(0, anchor), 0, part)
      }
    }
  }
  merged.push(...abstractsFromWriting(input.profile, merged))
  // Summary je prijevod hrvatskog sažetka: profil koji navodi samo Summary ili Abstract inače nema što prevesti.
  if (merged.some((part) => part.role === 'summary') && !merged.some((part) => part.role === 'sazetak')) merged.push({ title: 'Sažetak', role: 'sazetak', source: 'struka', optional: true })
  return { parts: merged, bodyFromProfile }
}

/**
 * Sažetak i Summary iz sloja fakulteta (npr. FPZG: "Sažetak s ključnim riječima", "Summary s ključnim
 * riječima"): ulaze u specifikaciju kad ih profil ili struka nemaju.
 */
function overlayAbstractParts(labels: readonly string[] | null | undefined, have: ReadonlySet<PaperSectionRole>): Part[] {
  const out: Part[] = []
  for (const label of labels ?? []) {
    const norm = normalizeSectionTitle(label)
    if (/^sazetak/.test(norm) && !have.has('sazetak') && !out.some((part) => part.role === 'sazetak')) out.push({ title: 'Sažetak', role: 'sazetak', source: 'sloj' })
    else if (/^(summary|abstract)/.test(norm) && !have.has('summary') && !out.some((part) => part.role === 'summary')) out.push({ title: 'Summary', role: 'summary', source: 'sloj' })
  }
  return out
}

/**
 * metodologija.md: rad s vlastitim istraživanjem dobiva Metodologiju s osam odjeljaka (ispred analize),
 * teorijski rad odjeljak o pristupu i građi u Uvodu. Struktura profila se ne mijenja: tada plan smješta dio.
 */
/** Podstruka iz oznake profila i teksta studija (ne iz teme rada). */
const branchOf = (input: Pick<PaperSpecInput, 'discipline' | 'profile' | 'studyText'>) => studyBranchOf(input.discipline, [input.profile?.label, input.studyText].filter(Boolean).join(' '))

const IMRAD_BODY: ReadonlySet<PaperSectionRole> = new Set<PaperSectionRole>(['metodologija', 'rezultati'])

/** Pregledni rad nema metode ni rezultate: u kanonskoj strukturi struke zamjenjuje ih pregled literature. Dijelovi iz profila ostaju. */
function reviewParts(parts: Part[], discipline: DisciplineId): Part[] {
  const kept = parts.filter((part) => part.source !== 'struka' || !(part.role === 'metodologija' || (IMRAD_DISCIPLINES.has(discipline) && IMRAD_BODY.has(part.role))))
  const hasBody = kept.some((part) => THEORY_ROLES.has(part.role as SectionRole) || part.role === 'razrada' || part.role === 'analiza' || part.role === 'rezultati')
  if (!hasBody) {
    const after = kept.map((part) => part.role).reduce((at, role, index) => role === 'uvod' || role === 'cilj' ? index + 1 : at, 0)
    kept.splice(after, 0, { title: 'Pregled literature', role: 'pregled_literature', source: 'struka' })
  }
  // Rješenje, Implementacija i Evaluacija tražile bi da pregledni tehnički rad opiše nešto što student nije izradio.
  if (discipline === 'tehnika') {
    const at = kept.findIndex((part) => part.source === 'struka' && part.role === 'razrada')
    if (at >= 0) kept.splice(0, kept.length, ...kept.flatMap((part, index) => part.source !== 'struka' || (part.role !== 'razrada' && part.role !== 'analiza') ? [part]
      : index === at ? [{ ...part, title: 'Usporedba postojećih rješenja' }] : part.role === 'analiza' ? [{ ...part, title: 'Kritička analiza' }] : []))
  }
  // "Analiza s vlastitim izračunom" u radu bez vlastitih podataka ne može biti naslov.
  return kept.map((part) => part.source === 'struka' && /vlastitim izračunom/.test(part.title) ? { ...part, title: 'Analiza' } : part)
}

function withMethod(parts: Part[], input: PaperSpecInput, bodyFromProfile: boolean): { parts: Part[]; method: PaperMethod } {
  const branch = branchOf(input)
  const workKind = workKindRule(input.profile?.id)
  const { kind, basis } = classifyResearch({ ...input, outline: input.outline, branch, workKind }, parts)
  const design = researchDesignOf({ ...input, studyText: [input.profile?.label, input.studyText].filter(Boolean).join(' ') })
  const methodSections = methodSectionsFor(design, branch)
  if (kind === 'teorijski') {
    // Metodologija iz kanonske strukture struke ne ostaje u teorijskom radu; ona iz profila ostaje (profil obvezuje).
    const review = IMRAD_DISCIPLINES.has(input.discipline)
    return { parts: reviewParts(parts, input.discipline), method: { kind, title: review ? 'Pretraga i odabir literature' : 'Pristup i građa', placement: bodyFromProfile ? 'profil' : 'uvod', sections: review ? REVIEW_SECTIONS : APPROACH_SECTIONS, basis, ...(workKind?.other ? { alternatives: workKind.other } : {}) } }
  }
  const existing = parts.find((part) => part.role === 'metodologija')
  if (existing) return { parts, method: { kind, title: existing.title, placement: 'poglavlje', sections: methodSections, basis, design } }
  if (bodyFromProfile) return { parts, method: { kind, title: design === 'tehnicki' ? 'Postav i postupak' : 'Metodologija', placement: 'profil', sections: methodSections, basis, design } }
  // Tehnički rad postupak opisuje u rješenju ili praktičnom dijelu; zasebna "Metodologija" ispred njega bila bi anketni obrazac.
  if (design === 'tehnicki' && parts.some((part) => part.role === 'razrada')) return { parts, method: { kind, title: 'Postav i postupak', placement: 'profil', sections: methodSections, basis, design } }
  const next = [...parts]
  const analysis = next.findIndex((part) => part.role === 'analiza' || part.role === 'rezultati' || part.role === 'rasprava' || part.role === 'razrada')
  const conclusion = next.findIndex((part) => part.role === 'zakljucak')
  const at = analysis >= 0 ? analysis : conclusion >= 0 ? conclusion : next.length
  next.splice(at, 0, { title: 'Metodologija', role: 'metodologija', source: 'struka' })
  return { parts: next, method: { kind, title: 'Metodologija', placement: 'poglavlje', sections: methodSections, basis, design } }
}

/** Dijelovi redom čitanja: prednji dio, tijelo (redoslijed ulaza), literatura, prilozi. */
/** Rang uloge po redoslijedu sloja fakulteta; tijelo rada je jedno mjesto. Prazno kad sloj ne kaže ništa upotrebljivo. */
function overlayRanks(labels: readonly string[] | null | undefined): Map<string, number> | null {
  if (!labels?.length) return null
  const ranks = new Map<string, number>()
  labels.forEach((label, index) => {
    const norm = normalizeSectionTitle(label)
    const add = (role: string) => { if (!ranks.has(role)) ranks.set(role, index) }
    if (/^poglavlja razrade|^razrada/.test(norm)) add('body')
    else if (/^uvod/.test(norm)) add('uvod')
    else if (/^zakljucak/.test(norm)) add('zakljucak')
    else if (/^literatura/.test(norm)) add('literatura')
    else if (/^prilozi?\b/.test(norm)) add('prilozi')
    else if (/^sazetak/.test(norm)) add('sazetak')
    else if (/^summary/.test(norm)) add('summary')
  })
  return ranks.size >= 3 && ranks.has('body') ? ranks : null
}

function orderByOverlay(parts: Part[], ranks: Map<string, number>): Part[] {
  const frontRoles: PaperSectionRole[] = ['izjava', 'sadrzaj', 'kljucne_rijeci', 'pomocni']
  const rank = (part: Part): number => {
    if (part.role === 'kljucne_rijeci' && ranks.has('sazetak') && parts.some(p => p.role === 'sazetak')) {
      return (ranks.get('sazetak') ?? 0) + 0.5
    }
    if (frontRoles.includes(part.role)) return -1
    return ranks.get(part.role === 'sazetak_strani' ? 'sazetak' : part.role) ?? ranks.get('body') ?? 0
  }
  return parts.map((part, index) => ({ part, index })).sort((a, b) => rank(a.part) - rank(b.part) || a.index - b.index).map((item) => item.part)
}

function orderParts(parts: Part[]): Part[] {
  const front = FRONT_ORDER.flatMap((role) => parts.filter((part) => part.role === role))
  const body = parts.filter((part) => !FRONT_ORDER.includes(part.role) && part.role !== 'literatura' && part.role !== 'prilozi')
  const back = (['literatura', 'prilozi'] as const).flatMap((role) => parts.filter((part) => part.role === role))
  return [...front, ...body, ...back]
}

type TotalRange = { min: number; max: number; target: number; basis: string; provenance: Provenance; conflict?: string }

function requestedRange(input: PaperSpecInput): TotalRange | null {
  const range = input.requestedWords
  if (!range || !(range.min > 0) || !(range.max >= range.min)) return null
  return { min: range.min, max: range.max, target: Math.max(STEP, round50((range.min + range.max) / 2)), basis: `riječi ${range.min} do ${range.max}`, provenance: 'student' }
}

/** Zahtjev unutar tvrdog pravila profila: rez na pravilo, a kad ga ne dodiruje ostaje pravilo; sukob ide u osnovu i `conflict`. */
function applyRequested(input: PaperSpecInput, rule: { min?: number; max?: number }, fromProfile: TotalRange): TotalRange {
  const requested = input.requestedWords
  if (!requestedRange(input) || !requested) return fromProfile
  const fitted = fitToRule(requested, rule)
  const asked = `${requested.entered?.min ?? requested.entered?.max ?? requested.min} do ${requested.entered?.max ?? requested.entered?.min ?? requested.max}`
  const conflict = fitted.conflict ? `traženi opseg ${asked} riječi izlazi iz pravila profila (${rule.min !== undefined && rule.max !== undefined ? `${rule.min} do ${rule.max}` : rule.min !== undefined ? `najmanje ${rule.min}` : `najviše ${rule.max}`} riječi); vrijedi pravilo profila, a odstupanje student dogovara s mentorom` : undefined
  if (!fitted.fits) return { ...fromProfile, basis: `${fromProfile.basis}; ${conflict}`, conflict }
  return {
    min: fitted.min, max: fitted.max, target: Math.max(STEP, round50((fitted.min + fitted.max) / 2)), provenance: 'student',
    basis: `${conflict ? `riječi ${fitted.min} do ${fitted.max}, prema pravilu profila (${fromProfile.basis}); ${conflict}` : `riječi ${fitted.min} do ${fitted.max} (opseg koji je zadao student); unutar pravila: ${fromProfile.basis}`}`,
    ...(conflict ? { conflict } : {}),
  }
}

function resolveTotal(input: PaperSpecInput): TotalRange {
  const { profile, workType, discipline } = input
  let prov = profileProvenance(profile)
  const note = profile?.status === 'verified' ? 'profil' : 'profil (djelomično potvrđen)'
  let min: number | undefined
  let max: number | undefined
  let basis = ''
  if (profile?.wordMin || profile?.wordMax) {
    min = profile.wordMin; max = profile.wordMax
    basis = `${note}: riječi ${min ?? '?'} do ${max ?? '?'}`
  } else if (profile?.charMin || profile?.charMax) {
    min = profile.charMin ? Math.round(profile.charMin / CHARS_PER_WORD) : undefined
    max = profile.charMax ? Math.round(profile.charMax / CHARS_PER_WORD) : undefined
    basis = `${note}: znakovi ${profile.charMin ?? '?'} do ${profile.charMax ?? '?'}, ${CHARS_PER_WORD} znakova po riječi (kartica ${CHARS_PER_CARD} znakova)`
  } else if (profile?.pageMin || profile?.pageMax) {
    min = profile.pageMin ? profile.pageMin * WORDS_PER_PAGE : undefined
    max = profile.pageMax ? profile.pageMax * WORDS_PER_PAGE : undefined
    basis = `${note}: stranice ${profile.pageMin ?? '?'} do ${profile.pageMax ?? '?'} pomnoženo s ${WORDS_PER_PAGE} riječi po stranici`
  } else if (profile) {
    // Opseg naveden samo tekstom profila (napomene): fakultet ga je rekao, pa vrijedi ispred struke.
    const stated = statedLength([...(profile.facts ?? []), ...(profile.submissionFacts ?? [])])
    if (stated) {
      prov = 'fakultet:profil'
      const conversion = stated.unit === 'stranice' ? `, ${WORDS_PER_PAGE} riječi po stranici` : stated.unit === 'znakovi' ? `, ${CHARS_PER_WORD} znakova po riječi (kartica ${CHARS_PER_CARD} znakova)` : ''
      basis = `fakultet, navedeno u profilu${profile.status === 'verified' ? '' : ' (djelomično potvrđen)'}: "${stated.quote}"${conversion}`
      if (stated.approx !== undefined) {
        const requested = requestedRange(input)
        if (requested) return { ...requested, basis: `${requested.basis}; profil preporučuje približno "${stated.quote}", student odstupanje potvrđuje s mentorom` }
        const target = Math.max(STEP, round50(stated.approx))
        return { min: Math.round(stated.approx * 0.9), max: Math.round(stated.approx * 1.1), target, basis: `${basis} (približno: raspon 90 do 110 posto)`, provenance: prov }
      }
      min = stated.min; max = stated.max
    }
  }
  if (min !== undefined || max !== undefined) {
    // Jedna granica: raspon se izvodi iz nje (donja: do 1,25 puta, gornja: od 0,75 puta).
    let lo = min, hi = max
    if (lo === undefined && hi !== undefined) { lo = Math.round(hi * 0.75); basis += ' (donja granica izvedena: 75 posto gornje)' }
    if (hi === undefined && lo !== undefined) { hi = Math.round(lo * 1.25); basis += ' (gornja granica izvedena: 125 posto donje)' }
    const a = Math.min(lo as number, hi as number)
    const b = Math.max(lo as number, hi as number)
    const mid = min !== undefined && max !== undefined ? (a + b) / 2 : min !== undefined ? a * 1.1 : b * 0.9
    return applyRequested(input, { min, max }, { min: a, max: b, target: Math.max(STEP, round50(mid)), basis, provenance: prov })
  }
  const requested = requestedRange(input)
  if (requested) return requested
  if (input.overlayWords && input.overlayWords.min > 0 && input.overlayWords.max >= input.overlayWords.min) {
    const { min: lo, max: hi } = input.overlayWords
    return { min: lo, max: hi, target: Math.max(STEP, round50((lo + hi) / 2)), basis: `sloj fakulteta: riječi ${lo} do ${hi}`, provenance: 'fakultet:sloj' }
  }
  const [a, b] = DEFAULT_WORDS[workType][discipline]
  return { min: a, max: b, target: round50((a + b) / 2), basis: `zadana vrijednost struke (${DISCIPLINES[discipline].label}, vrsta ${workType}): riječi ${a} do ${b}`, provenance: 'struka' }
}

/** Najveći ostatak: cijeli koraci od STEP koji zbrojeno daju točno `total`. */
function allocate(total: number, weights: number[]): number[] {
  const units = Math.round(total / STEP)
  if (!weights.length) return []
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return allocate(total, weights.map(() => 1))
  const raw = weights.map((weight) => (weight / sum) * units)
  const floors = raw.map((value) => Math.floor(value))
  let left = units - floors.reduce((a, b) => a + b, 0)
  const order = raw.map((value, index) => ({ index, frac: value - Math.floor(value) })).sort((x, y) => y.frac - x.frac || x.index - y.index)
  for (const { index } of order) {
    if (left <= 0) break
    floors[index] += 1
    left -= 1
  }
  return floors.map((value) => value * STEP)
}

/**
 * Rad bez podataka: težina dijelova s nalazima pomiče se prema teoriji i pregledu istraživanja. Metodologija ne raste, a rad bez
 * zasebnog teorijskog dijela zadržava razmjere gotovog rada (rezultati dolaze nakon prikupljanja). Zbroj težina ostaje isti, pa ukupni cilj rada (i njegov minimum po profilu) ne pada.
 */
export function shiftWeightsNoData(roles: readonly SectionRole[], weights: readonly number[]): number[] {
  const out = [...weights]
  const analysis = roles.map((role, index) => NO_DATA_ANALYSIS_ROLES.has(role) && weights[index] > 0 ? index : -1).filter((index) => index >= 0)
  const theory = roles.map((role, index) => THEORY_ROLES.has(role) && weights[index] > 0 ? index : -1).filter((index) => index >= 0)
  if (!analysis.length || !theory.length) return out
  const sum = (idx: number[]) => idx.reduce((a, index) => a + weights[index], 0)
  const freed = sum(analysis) * (1 - NO_DATA_ANALYSIS_KEEP)
  for (const index of analysis) out[index] = weights[index] * NO_DATA_ANALYSIS_KEEP
  const base = sum(theory)
  for (const index of theory) out[index] += (weights[index] / base) * freed
  return out
}

/** Višak metodologije iznad METHOD_MAX_SHARE ide dijelovima s nalazima. */
function capMethod(roles: readonly SectionRole[], weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0)
  const method = roles.reduce((sum, role, index) => role === 'metodologija' ? sum + weights[index] : sum, 0)
  const limit = total * METHOD_MAX_SHARE
  const targets = roles.map((role, index) => role !== 'metodologija' && ANALYSIS_ROLES.has(role) ? index : -1).filter((index) => index >= 0)
  if (method <= limit || !targets.length) return weights
  const base = targets.reduce((sum, index) => sum + weights[index], 0)
  return weights.map((weight, index) => roles[index] === 'metodologija' ? weight * (limit / method) : targets.includes(index) ? weight + (method - limit) * (weight / base) : weight)
}

/** Udjeli po ulozi; više dijelova iste uloge (Cilj, Problem, Hipoteze) dijeli jedan udio, osim razrade i analize koje rastu s brojem. */
function shareWeights(roles: readonly SectionRole[], share: Partial<Record<SectionRole, number>>): number[] {
  const count = (role: SectionRole) => role === 'razrada' || role === 'analiza' ? 1 : roles.filter((item) => item === role).length
  return roles.map((role) => (share[role] ?? 0) / count(role))
}

function roleWeights(parts: Part[], input: PaperSpecInput, level: DoctrineLevel, noData = false): number[] {
  const roles = parts.map((part) => part.role as SectionRole)
  const result = baseRoleWeights(parts, input, level)
  return noData ? shiftWeightsNoData(roles, result) : result
}

function baseRoleWeights(parts: Part[], input: PaperSpecInput, level: DoctrineLevel): number[] {
  const roles = parts.map((part) => part.role as SectionRole)
  const hasTheory = roles.some((role) => THEORY_ROLES.has(role))
  const hasOwnResearch = roles.includes('metodologija') || roles.includes('rezultati')
  if (input.discipline === 'medicina' || input.discipline === 'prirodne') {
    if (!hasOwnResearch) return shareWeights(roles, REVIEW_SHARE)
    const share = IMRAD_SHARE[input.discipline]
    return shareWeights(roles, hasTheory ? { ...share, uvod: INTRO_SHARE_WITH_THEORY, teorija: IMRAD_THEORY_SHARE, pregled_literature: IMRAD_THEORY_SHARE } : share)
  }
  // Uvod koji nosi teoriju (Uvod, Cilj, Problem, Metoda, Rezultati, Rasprava): 7 posto uvoda ostavilo bi rad bez teorije.
  if (!hasTheory && roles.includes('metodologija') && (roles.includes('rezultati') || roles.includes('analiza'))) return shareWeights(roles, INTRO_THEORY_SHARE)
  const frame = FRAME_SHARE[input.workType]
  const weights = roles.map(() => 0)
  let framed = 0
  roles.forEach((role, index) => {
    if (role === 'uvod' || role === 'cilj' || role === 'zakljucak') { weights[index] = frame[role]; framed += frame[role] }
  })
  const theoryIdx = roles.map((role, index) => THEORY_ROLES.has(role) ? index : -1).filter((index) => index >= 0)
  const analysisIdx = roles.map((role, index) => ANALYSIS_ROLES.has(role) ? index : -1).filter((index) => index >= 0)
  const rest = Math.max(0, 1 - framed)
  const theoryShare = theoryIdx.length && analysisIdx.length ? THEORY_SHARE[level] : theoryIdx.length ? 1 : 0
  const groups: Array<[number[], number]> = [[theoryIdx, rest * theoryShare], [analysisIdx, rest * (theoryIdx.length && analysisIdx.length ? 1 - THEORY_SHARE[level] : analysisIdx.length ? 1 : 0)]]
  for (const [idx, share] of groups) {
    const inner = idx.map((index) => ROLE_WEIGHT_IN_GROUP[roles[index]] ?? 1)
    const innerSum = inner.reduce((a, b) => a + b, 0)
    idx.forEach((index, n) => { weights[index] = innerSum ? (inner[n] / innerSum) * share : 0 })
  }
  return capMethod(roles, weights)
}

function resolveCitation(input: PaperSpecInput): { key: string; known: boolean; confirmed: boolean; provenance: Provenance } {
  // Jedan izvor istine (citation-choice.ts) za specifikaciju i sve upute: profil, student, sloj, struka.
  // Profil s više dopuštenih stilova (popis) ne bira jedan: tada vrijedi sljedeći izvor.
  const choice = resolveCitationChoice({ profile: input.profile, student: input.metaCitation, discipline: input.discipline })
  const provenance: Provenance = choice.origin === 'profil' ? profileProvenance(input.profile) : choice.origin === 'struka' ? 'struka' : choice.origin === 'nacrt' ? 'fakultet:nacrt' : choice.origin === 'napomena' ? 'fakultet:profil' : 'zadano'
  return { key: choice.key, known: choice.known, confirmed: choice.confirmed, provenance }
}

const NUMBER_WORDS: Record<string, number> = { jednu: 1, jedna: 1, dvije: 2, dva: 2, tri: 3, cetiri: 4, pet: 5 }

/** Najmanji broj knjiga iz napomena profila ("najmanje tri knjige"); null kad profil šuti. */
export function minBooksFromProfile(profile?: DoctrineProfileHint | null): number | null {
  for (const text of [...(profile?.manualChecks ?? []), ...(profile?.submissionFacts ?? [])]) {
    const m = /najmanje\s+(\d+|[a-zčćšžđ]+)\s+knjig/i.exec(text)
    if (!m) continue
    const folded = m[1].toLowerCase().replace(/č|ć/g, 'c')
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[folded]
    if (n) return n
  }
  return null
}

/** Oblik sažetka iz napomena profila ("u jednom odlomku", "ključne riječi ... uz njega"); null kad profil šuti. */
export function abstractFromProfile(profile?: DoctrineProfileHint | null): { singleParagraph: boolean; keywords: boolean } | null {
  const notes = (profile?.manualChecks ?? []).filter((text) => /^sažetak\b/iu.test(text.trim()))
  const singleParagraph = notes.some((text) => /\bu jednom odlomku/iu.test(text))
  const keywords = notes.some((text) => /ključne riječi/iu.test(text))
  return singleParagraph || keywords ? { singleParagraph, keywords } : null
}

/** Napomene o listovima, prijelomu i predaji: njih provjerava Lekta, odnosno student, ne tekst koji se piše. */
const LAYOUT_NOTE = /naslovn|\bkoric|margin|\bArial\b|rimske brojeve|se stranice numeriraju|velikim podebljanim|životopis|postupak prijave|\bPDF\b/iu
/** Napomene profila koje se tiču teksta. Nepoznata napomena prolazi: bolje da je model vidi nego da se prešuti. */
export function textNotes(profile?: DoctrineProfileHint | null): string[] {
  return (profile?.manualChecks ?? []).filter((text) => !LAYOUT_NOTE.test(text))
}

function mixCounts(total: number, mix: SourceMix, minBooks: number | null): { primary: number; peerReviewed: number; books: number; other: number } {
  const keys = ['primary', 'peerReviewed', 'books', 'other'] as const
  const raw = keys.map((key) => (mix[key] / 100) * total)
  const counts = raw.map((value) => Math.floor(value))
  let left = total - counts.reduce((a, b) => a + b, 0)
  const order = raw.map((value, index) => ({ index, frac: value - Math.floor(value) })).sort((x, y) => y.frac - x.frac || x.index - y.index)
  for (const { index } of order) { if (left <= 0) break; counts[index] += 1; left -= 1 }
  if (minBooks !== null && counts[2] < minBooks) {
    let need = Math.min(minBooks, total) - counts[2]
    counts[2] += need
    // Uzimaj od najveće skupine koja nije knjige.
    while (need > 0) {
      const donor = [0, 1, 3].sort((a, b) => counts[b] - counts[a] || a - b)[0]
      if (counts[donor] === 0) break
      counts[donor] -= 1; need -= 1
    }
  }
  return { primary: counts[0], peerReviewed: counts[1], books: counts[2], other: counts[3] }
}

/** Upiti iz pojmova teme: najvažniji pojam sam, pa u paru s idućima (kratki upiti, nikad cijela recenica teme). */
function conceptQueries(concepts: readonly string[]): string[] {
  const out: string[] = [concepts.slice(0, 2).join(' ')]
  for (const concept of concepts) if (!out.includes(concept)) out.push(concept)
  return out.filter(Boolean).slice(0, 4)
}

function inclusionCriteria(input: PaperSpecInput): { inclusion: string[]; exclusion: string[] } {
  const years = RECENCY_YEARS[input.discipline]
  const study = studyLanguages([input.profile?.label, input.studyText].filter(Boolean).join(' '))
  const inclusion = [
    `objavljeno u zadnjih ${years} godina, osim temeljnih (klasičnih) djela koja se izričito obrazlažu`,
    // Izraz "hrvatski ili engleski" ostaje (filtri izvora ga prepoznaju); jezik studija se dodaje iza njega.
    study.length ? `hrvatski ili engleski jezik te jezik studija (${study.map((l) => l.adjective).join(', ')})` : 'hrvatski ili engleski jezik',
    'jasan autor, godina i nakladnik ili časopis; DOI ili stabilna poveznica gdje postoji',
    'izravno obrađuje istu pojavu kao pitanje, ne samo opću temu (ista regija ili populacija je izravna)',
  ]
  const exclusion = [
    // Ocjenski radovi (završni, diplomski, doktorski) su dopušteni izvori (odluka vlasnika 2026-12-12); nose oznaku vrste.
    'tekstovi bez autora ili izvora i enciklopedijski sažeci kao izvor tvrdnje',
    'izvor koji se ne može otvoriti i provjeriti (ne citiraj po sjećanju ni po sekundarnom navodu bez oznake)',
  ]
  if (input.discipline === 'medicina') inclusion.push('razina dokaza: sustavni pregledi i RCT prije opservacijskih studija; smjernice u aktualnoj verziji')
  if (input.discipline === 'pravo') inclusion.push('propisi i odluke u verziji važećoj na datum rada, s oznakom NN broj/godina ili brojem predmeta; zakoni, uredbe i presude su primarna građa i broje se u minimum, a vremenski prozor za njih ne vrijedi')
  if (input.discipline === 'tehnika') exclusion.push('preprint bez oznake da nije recenziran')
  if (input.level === 'diplomski' || input.level === 'poslijediplomski') inclusion.push('najmanje polovica jedinica recenzirani izvori ili primarna građa')
  return { inclusion, exclusion }
}

/** Tema koja se razlikuje od naslova rada; null kad naslova nema ili su isti. */
function topicBeyondTitle(topic: string | null | undefined, title: string | null | undefined): string | null {
  const clean = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim()
  const fold = (value: string) => value.toLocaleLowerCase('hr').replace(/[.\s]+$/, '')
  return clean(topic) && clean(title) && fold(clean(topic)) !== fold(clean(title)) ? clean(topic) : null
}

export function resolvePaperSpec(rawInput: PaperSpecInput): PaperSpec {
  // Nacrti iz uputa (Lekta `draft`) popunjavaju samo ono što potpisani profil ne navodi, uz vlastito podrijetlo.
  const withDraft = profileWithDraft(rawInput.profile)
  const input: PaperSpecInput = { ...rawInput, profile: withDraft.profile }
  const fromDraft = (...keys: DraftKey[]): boolean => keys.some((key) => withDraft.draftKeys.has(key))
  const level = input.level ?? DEFAULT_LEVEL[input.workType]
  const structured = structureParts(input)
  const bodyFromProfile = structured.bodyFromProfile
  const { parts: methodParts, method } = withMethod(structured.parts, input, bodyFromProfile)
  const fromOverlay = overlayAbstractParts(input.overlayStructure, new Set(methodParts.map((part) => part.role)))
  const rawParts = [...methodParts, ...fromOverlay]
  const ranks = bodyFromProfile ? null : overlayRanks(input.overlayStructure)
  const parts = ranks ? orderByOverlay(orderParts(rawParts), ranks) : orderParts(rawParts)
  const totalRaw = resolveTotal(input)
  // Studentov opseg zadržava svoje podrijetlo i kad je granica iz nacrta.
  const total = totalRaw.provenance !== 'student' && fromDraft('wordMin', 'wordMax', 'charMin', 'charMax', 'pageMin', 'pageMax')
    ? { ...totalRaw, provenance: 'fakultet:nacrt' as Provenance, basis: totalRaw.basis.replace(/^profil( \(djelomično potvrđen\))?/, 'upute fakulteta, nacrt nepotvrđen u Lekti') }
    : totalRaw
  const prof = input.profile
  const profProv = profileProvenance(prof)

  // Sažetak i Summary su izvan ukupnog opsega; ostali dijelovi s riječima dijele ukupni opseg.
  const counted = parts.map((part) => !BODY_NONE.has(part.role) && part.role !== 'sazetak' && part.role !== 'summary' && part.role !== 'sazetak_strani')
  const countedParts = parts.filter((_, index) => counted[index])
  const allocation = allocate(total.target, roleWeights(countedParts, input, level, input.hasData === false && method.kind === 'empirijski' && method.design !== 'tehnicki'))
  let cursor = 0
  const [defaultAbstractTarget, defaultAbstractMin, defaultAbstractMax] = ABSTRACT_WORDS[input.workType]
  // Najveća duljina sažetka iz profila (writing.abstractMaxWords) zamjenjuje zadanu; cilj i donja granica je slijede.
  const abstractWords = (limit: number | undefined): [number, number, number] => limit
    ? [Math.min(defaultAbstractTarget, limit), Math.min(defaultAbstractMin, limit), limit]
    : [defaultAbstractTarget, defaultAbstractMin, defaultAbstractMax]
  const scale = total.target > 0 ? total.min / total.target : 1
  const scaleMax = total.target > 0 ? total.max / total.target : 1

  const language = workLanguage(rawInput.profile?.writing)
  const sections: PaperSpecSection[] = parts.map((part, index) => {
    const isAbstract = part.role === 'sazetak' || part.role === 'summary' || part.role === 'sazetak_strani'
    const [abstractTarget, abstractMin, abstractMax] = abstractWords(part.role === 'summary' ? prof?.writing?.abstractMaxWords?.en ?? prof?.writing?.abstractMaxWords?.hr : prof?.writing?.abstractMaxWords?.hr)
    const wordTarget = counted[index] ? allocation[cursor++] : isAbstract ? abstractTarget : 0
    const wordMin = counted[index] ? Math.min(wordTarget, Math.max(wordTarget ? STEP : 0, round50(wordTarget * scale))) : isAbstract ? abstractMin : 0
    const wordMax = counted[index] ? Math.max(wordTarget, round50(wordTarget * scaleMax)) : isAbstract ? abstractMax : 0
    const requiredCanonical = ['uvod', 'zakljucak', 'literatura'].includes(part.role) || (part.source === 'struka' && !part.optional)
    return {
      title: localTitle(part.title, language), role: part.role, required: (part.source === 'profil' && !part.optional) || part.source === 'sloj' || requiredCanonical, source: part.source,
      wordTarget, wordMin, wordMax, protocol: part.role, outsideTotal: isAbstract,
    }
  })

  const citationRaw = resolveCitation(input)
  const citation = fromDraft('citation') && citationRaw.key === input.profile?.citation?.toLowerCase().trim() ? { ...citationRaw, confirmed: false, provenance: 'fakultet:nacrt' as Provenance } : citationRaw
  const profileMin = prof?.minReferences
  const overlayMin = input.overlayMinSources && input.overlayMinSources > 0 ? input.overlayMinSources : undefined
  const minTotal = profileMin ?? overlayMin ?? DEFAULT_MIN_SOURCES[input.workType][input.discipline]
  const books = minBooksFromProfile(prof)
  const abstract = abstractFromProfile(prof)
  const profileNotes = textNotes(prof)
  const languageStudy = input.discipline === 'humanistika' && isLanguageStudy([input.profile?.label, input.studyText].filter(Boolean).join(' '))
  const branch = branchOf(input)
  const mix = branch === 'psihologija' ? SOURCE_MIX_PSYCHOLOGY : languageStudy ? SOURCE_MIX_LANGUAGE : SOURCE_MIX[input.discipline]
  const keywords = topicKeywords(input.topic ?? '')
  // Kratki kljucni upiti (sources/queries.ts); stari AND-oblik samo kad graditelj nema nista.
  const built = buildQueries({ topic: input.topic ?? '', researchQuestion: input.researchQuestion ?? undefined })
  const conceptList = [...new Set((input.concepts ?? []).map((item) => item.trim()).filter(Boolean))].slice(0, 6)
  const fromConcepts = conceptList.length ? conceptQueries(conceptList) : []
  const study = studyLanguages([input.profile?.label, input.studyText].filter(Boolean).join(' '))
  const studyQueries = study.map((language) => ({ language: language.adjective, queries: studyLanguageQueries(language, [input.topic, input.title, input.researchQuestion, ...conceptList].filter(Boolean).join(' ')) })).filter((item) => item.queries.length)
  const queries = {
    hr: fromConcepts.length ? fromConcepts : built.hr.length ? built.hr : croatianQueries(keywords),
    en: built.en.length ? built.en : englishQueries(keywords),
    ...(studyQueries.length ? { study: studyQueries } : {}),
  }
  const databases: ResearchSource[] = (branch === 'psihologija' ? RESEARCH_PLAN_PSYCHOLOGY : RESEARCH_PLAN[input.discipline]).map((source) => languageStudy && source.role === 'primarni' ? LANGUAGE_PRIMARY_SOURCE : source).map((source, index) => ({ ...source, order: index + 1 }))
  const { inclusion, exclusion } = inclusionCriteria({ ...input, level })

  const topicScope = topicBeyondTitle(input.topic, input.title)
  return {
    version: 1,
    ...(topicScope ? { topicScope } : {}),
    discipline: input.discipline,
    ...(branch ? { branch } : {}),
    workType: input.workType,
    level,
    sections,
    method: { ...method, title: localTitle(method.title, language) },
    totalWords: { min: total.min, max: total.max, target: total.target, basis: total.basis, ...(total.conflict ? { conflict: total.conflict } : {}) },
    citation: { key: citation.key, known: citation.known, confirmed: citation.confirmed },
    minSources: { total: minTotal, books, mixCounts: mixCounts(minTotal, mix, books) },
    ...(abstract ? { abstract } : {}),
    ...(profileNotes.length ? { profileNotes } : {}),
    sourceMix: { ...mix },
    ...(languageStudy ? { sourceMixNote: 'lingvistika: korpus je primarna građa i ne ulazi u popis literature; primarni izvori u popisu su rječnici, normativni priručnici i objavljeni korpusi, ne službeni dokumenti' } : {}),
    writing: rawInput.profile?.writing ?? null,
    writingDraft: withDraft.draftWriting,
    researchPlan: { databases, keywords, queries, inclusion, exclusion },
    provenance: {
      structure: bodyFromProfile ? (fromDraft('sections') ? 'fakultet:nacrt' : profProv) : ranks ? 'fakultet:sloj' : 'struka',
      requiredParts: prof?.sections?.length ? (fromDraft('sections') ? 'fakultet:nacrt' : profProv) : fromOverlay.length ? 'fakultet:sloj' : 'struka',
      totalWords: total.provenance,
      sectionWords: 'struka',
      citation: citation.provenance,
      minSources: profileMin ? (fromDraft('minReferences') ? 'fakultet:nacrt' : profProv) : overlayMin ? 'fakultet:sloj' : 'struka',
      sourceMix: 'struka',
      researchPlan: 'struka',
    },
  }
}

/** Dio specifikacije za sekciju rukopisa: točan naslov, inače jedina sekcija iste uloge. */
/** `all`: sve sekcije rukopisa; uloga se podudara samo ako je takva sekcija u rukopisu jedna, inače bi svaka dobila cijeli proračun uloge. */
export function specSectionFor(spec: PaperSpec, section: { title: string; kind?: Parameters<typeof sectionRole>[1] }, all?: ReadonlyArray<{ title: string; kind?: Parameters<typeof sectionRole>[1] }>): PaperSpecSection | null {
  const wanted = normalizeSectionTitle(section.title)
  const byTitle = spec.sections.find((item) => normalizeSectionTitle(item.title) === wanted)
  if (byTitle) return byTitle
  // Sažetak na stranom jeziku: dio specifikacije istog jezika (naslov iz plana se može razlikovati od naslova profila).
  const foreign = foreignAbstractLanguage(section.title)
  if (foreign) {
    const sameLanguage = spec.sections.filter((item) => item.role === 'sazetak_strani' && foreignAbstractLanguage(item.title)?.code === foreign.code)
    return sameLanguage.length === 1 ? sameLanguage[0] : null
  }
  const role = sectionRole(section.title, section.kind, spec.discipline)
  if (all && all.filter((item) => sectionRole(item.title, item.kind, spec.discipline) === role).length > 1) return null
  const sameRole = spec.sections.filter((item) => item.role === role)
  return sameRole.length === 1 ? sameRole[0] : null
}
