// Specifikacija kao blok teksta za upute modelu. Kratko: plan i poglavlja ostaju pod proračunom (budget.ts).
import { profileWritingRules } from '../../../academic/profile-hint'
import { citationDialectText } from '../../../agents/doctrine'
import { specSectionFor } from './resolve'
import { ANALYSIS_ROLES, THEORY_ROLES, THEORY_SHARE } from './tables'
import { noDataSampleLine } from '../no-data'
import type { PaperSpec, PaperSpecSection, Provenance, SourceRole } from './types'

const PROV_LABEL: Record<Provenance, string> = {
  'profil:verified': 'profil, potvrđeno',
  'profil:partial': 'profil, djelomično potvrđeno',
  'fakultet:profil': 'fakultet, navedeno u profilu (student potvrđuje u uputama)',
  'fakultet:nacrt': 'upute fakulteta, nacrt nepotvrđen u Lekti (student potvrđuje u uputama)',
  'fakultet:sloj': 'sloj fakulteta (izvedeno iz prakse ustanove)',
  student: 'zahtjev studenta',
  struka: 'zadano po struci',
  zadano: 'zadano (nije potvrđeno)',
}

/** Najmanji opseg potpoglavlja koje se piše u jednom ciklusu; tablica (npr. operacionalizacija) traži više. */
export const MIN_SUBCHAPTER_WORDS = 150
export const MIN_SUBCHAPTER_WORDS_TABLE = 250

const ROLE_LABEL: Record<SourceRole, string> = { primarni: 'primarni i službeni', recenzirani: 'recenzirani', knjige: 'knjige', podaci: 'podaci' }

/** Bez riječi i bez poglavlja plana: izjava, sadržaj, ključne riječi. */
export function isPlanSection(section: PaperSpecSection): boolean {
  return section.role !== 'izjava' && section.role !== 'sadrzaj' && section.role !== 'kljucne_rijeci' && section.role !== 'pomocni'
}

export function wordsToPages(words: number): number {
  return Math.max(0.5, Math.round((words / 300) * 2) / 2)
}

/** Dijelovi bez broja u strukturi (kao u plan-gate.ts i outlineu): sažetak, summary, literatura i prilozi. */
const UNNUMBERED: ReadonlySet<string> = new Set(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])

/**
 * Uloga u retku plana. Plan vraća uloge iz svoje sheme (sazetak, summary ...), pa sažetak na jeziku studija ide kao
 * "sazetak" uz izričitu napomenu da se piše na tom jeziku (zasebna uloga vrijedi samo u specifikaciji i koraku pisanja).
 */
const planRole = (role: string): string => role === 'sazetak_strani' ? 'sazetak (na jeziku studija, ne hrvatski sažetak: piše se na tom jeziku)' : role

function sectionLine(section: PaperSpecSection, label: string): string {
  const words = section.wordTarget ? `${section.wordTarget} riječi (${section.wordMin} do ${section.wordMax}), oko ${wordsToPages(section.wordTarget)} str.` : 'bez posebnog opsega'
  // Literatura je obvezan dio rada, ali je ne piše model ni student: popis nastaje iz citiranih izvora (bez proturječja s pravilom plana).
  const flags = [section.required ? 'obvezno' : 'neobvezno', section.role === 'literatura' ? 'popis se generira iz citiranih izvora, ne piše se' : '', section.outsideTotal ? 'izvan ukupnog opsega' : '']
  return `${label}${section.title} | uloga ${planRole(section.role)} | ${words} | ${flags.filter(Boolean).join(', ')}`
}

/**
 * Omjer teorije i analize u riječima iz izračunate raspodjele (ne iz razine): teorijski dijelovi naspram metodologije i
 * analize zajedno. Bez podataka se kaže da je omjer razine (npr. 35:65) pomaknut prema teoriji, pregledu istraživanja i
 * nacrtu istraživanja, a ukupni cilj ostaje. Prazno kad rad nema jednu od dviju skupina.
 */
export function ratioLine(spec: PaperSpec, options: { hasData?: boolean } = {}): string | null {
  const counted = spec.sections.filter((section) => section.wordTarget > 0 && !section.outsideTotal)
  const sum = (pick: (section: PaperSpecSection) => boolean) => counted.filter(pick).reduce((total, section) => total + section.wordTarget, 0)
  const theory = sum((section) => THEORY_ROLES.has(section.role as never))
  const analysis = sum((section) => ANALYSIS_ROLES.has(section.role as never))
  if (!theory || !analysis) return null
  const method = sum((section) => section.role === 'metodologija')
  const draft = analysis - method
  const share = Math.round((theory / (theory + analysis)) * 100)
  const level = Math.round(THEORY_SHARE[spec.level] * 100)
  const measured = `teorija i pregled istraživanja ${theory} riječi (${share} %), metodologija i analiza zajedno ${analysis} riječi (${100 - share} %)${method ? `, od toga metodologija ${method} i dijelovi s nalazima ${draft}` : ''}`
  // Pregledni rad bez vlastite analize (medicina, prirodne) nema omjer teorije i analize: vrijede riječi po dijelu.
  // Udio teorije u tehničkom radu ne ovisi o mjerenjima: praktični dio nosi proračun ili javni skup podataka.
  if (options.hasData === false && spec.method?.kind === 'empirijski' && spec.method.design !== 'tehnicki') {
    return `OMJER RIJEČI BEZ PODATAKA: ${measured}. Omjer razine (${level}:${100 - level}) vrijedi uz priložene podatke; bez njih težište je na teoriji, pregledu istraživanja i nacrtu istraživanja, a dijelovi s nalazima su kraći nacrti analize. Zbroj riječi poglavlja ostaje ukupan cilj rada.`
  }
  // Teorijski rad nema metodologiju ni vlastitu analizu podataka: omjer razine se ne propisuje, vrijede riječi po dijelu.
  if (spec.method?.kind === 'teorijski') return `RASPODJELA RIJEČI: okvir i pregled literature ${theory} riječi, analiza građe ${analysis} riječi. Plan slijedi ove riječi po dijelu; omjer teorije i analize se za teorijski rad ne propisuje.`
  return `OMJER RIJEČI: ${measured}; razina traži ${level}:${100 - level} (teorija naspram metodologije i analize zajedno). Plan slijedi ove riječi po dijelu.`
}

/** Cijela specifikacija za plan rada: struktura s opsegom po dijelu, citiranje, izvori i redoslijed istraživanja. */
export function formatSpecForPlan(spec: PaperSpec, options: { hasData?: boolean } = {}): string {
  const p = spec.provenance
  const planSections = spec.sections.filter(isPlanSection)
  const noPlan = spec.sections.filter((section) => !isPlanSection(section)).map((section) => section.title)
  const dialect = citationDialectText(spec.citation.key)
  const lines = [
    'SPECIFIKACIJA RADA (izračunata algoritmom, ne nagađanjem; plan je mora slijediti, a ne izmišljati strukturu ni opseg):',
    ...(spec.topicScope ? [`TEMA (šira od naslova; teza, pitanje i opisi dijelova zadržavaju njezino razdoblje, građu i područje): ${spec.topicScope}`] : []),
    `OPSEG: ukupno ${spec.totalWords.target} riječi (raspon ${spec.totalWords.min} do ${spec.totalWords.max}) [${PROV_LABEL[p.totalWords]}; ${spec.totalWords.basis}]. Zbroj riječi poglavlja u planu (bez sažetka i summary) neka bude ovaj iznos; 1 stranica = 300 riječi.`,
    `POGLAVLJA I OPSEG PO DIJELU [${PROV_LABEL[p.structure]}]: koristi ove naslove i ovaj redoslijed, u planu postavi "pages" prema oko-stranicama:`,
    ...(() => { let n = 0; return planSections.map((section) => sectionLine(section, UNNUMBERED.has(section.role) ? '' : `${++n}. `)) })(),
    ...(ratioLine(spec, options) ? [ratioLine(spec, options) as string] : []),
    ...(noPlan.length ? [`OBVEZNI DIJELOVI IZVAN PLANA (bez poglavlja i riječi, samo ih navedi u bilješci plana): ${noPlan.join(', ')} [${PROV_LABEL[p.requiredParts]}]`] : []),
    `CITIRANJE: ${spec.citation.key}${dialect ? ` (${dialect})` : ''} [${PROV_LABEL[p.citation]}${spec.citation.confirmed ? '' : '; student mora potvrditi u službenim uputama'}]`,
    `NAJMANJE IZVORA: ${spec.minSources.total}${spec.minSources.books ? `, od toga najmanje ${spec.minSources.books} knjige` : ''} [${PROV_LABEL[p.minSources]}]; omjer vrsta: ${spec.sourceMixNote ? 'primarni (rječnici, priručnici, korpusi)' : 'primarni i službeni'} ${spec.sourceMix.primary} posto (${spec.minSources.mixCounts.primary}), recenzirani ${spec.sourceMix.peerReviewed} posto (${spec.minSources.mixCounts.peerReviewed}), knjige ${spec.sourceMix.books} posto (${spec.minSources.mixCounts.books}), ostalo ${spec.sourceMix.other} posto (${spec.minSources.mixCounts.other}).${spec.sourceMixNote ? ` ${spec.sourceMixNote[0].toUpperCase()}${spec.sourceMixNote.slice(1)}.` : ''}`,
    `REDOSLIJED TRAŽENJA IZVORA: ${spec.researchPlan.databases.map((source) => `${source.order}. ${source.name} (${source.preprint ? 'preprint ili radni materijal, nije recenzirano i ne ulazi u kvotu recenziranih' : ROLE_LABEL[source.role]}${source.access === 'institucijski' ? ', institucijski pristup' : ''})`).join('; ')}.`,
  ]
  const writing = profileWritingRules(spec.writing)
  if (writing.length) lines.push(`PRAVILA PISANJA IZ PROFILA FAKULTETA [Lekta profil]: ${writing.join('; ')}.`)
  const drafted = profileWritingRules(spec.writingDraft)
  if (drafted.length) lines.push(`PRAVILA PISANJA IZ UPUTA FAKULTETA [nacrt, nepotvrđen u Lekti; slijedi ih, a student ih potvrđuje u uputama]: ${drafted.join('; ')}.`)
  if (spec.sourceMixNote) lines.push('PISANA GRAĐA KORPUSA: pisani (tiskani, novinski) korpus ne bilježi izgovor, pa u planu nema potpoglavlja ni opisa o izgovoru ili fonološkoj prilagodbi; prilagodba se planira kroz grafiju, morfologiju, tvorbu i značenje, a izgovor je samo ograničenje metode.')
  const method = methodPlanLine(spec, options)
  if (method) lines.push(method)
  const figures = figureLine(spec)
  if (figures) lines.push(figures)
  if (spec.researchPlan.queries.hr.length) lines.push(`UPITI (hrvatski): ${spec.researchPlan.queries.hr.slice(0, 3).join(' | ')}`)
  if (spec.researchPlan.queries.en.length) lines.push(`UPITI (engleski): ${spec.researchPlan.queries.en.slice(0, 3).join(' | ')}`)
  for (const item of spec.researchPlan.queries.study ?? []) lines.push(`UPITI (${item.language}): ${item.queries.slice(0, 3).join(' | ')}`)
  lines.push(`ISKLJUČI: ${spec.researchPlan.exclusion.join('; ')}.`)
  lines.push(`KRITERIJI UKLJUČIVANJA: ${spec.researchPlan.inclusion.slice(0, 3).join('; ')}.`)
  return lines.join('\n')
}

/** Popis slika, tablica ili ilustracija koji profil traži kao dio rada. */
const VISUAL_LIST = /^popis\w*\b.*\b(slik|ilustracij|tablic|grafikon|prikaz|priloga)/i

/**
 * Obvezni popis slika bez ijedne slike u radu (test engina 2026-12-22, strojarstvo): plan predlaže mjesta i opis, a sliku izrađuje
 * ili prilaže student. Tehnički rad ih traži i kad profil popis ne navodi.
 */
export function figureLine(spec: PaperSpec): string | null {
  const lists = spec.sections.filter((section) => section.role === 'pomocni' && VISUAL_LIST.test(section.title)).map((section) => section.title)
  if (!lists.length && spec.discipline !== 'tehnika') return null
  const wantsFigures = spec.discipline === 'tehnika' || lists.some((title) => !/tablic/i.test(title) || /slik|ilustracij|grafikon/i.test(title))
  return `SLIKE I TABLICE${lists.length ? ` [fakultet traži: ${lists.join(', ')}]` : ''}: u "visuals" poglavlja razrade predloži prikaze koje nosi tekst ili ih izrađuje student${wantsFigures ? ', barem jednu sliku ili shemu po poglavlju razrade' : ''}. Svaki zapis počinje vrstom ("Slika:", "Shema:", "Tablica:"), kaže što točno prikazuje, u koje potpoglavlje ide i odakle dolazi (Katedra crta, student crta, student snima, ili ključ izvora iz kojeg se preuzima uz navod). Shemu tijeka, podjele ili odnosa pojmova te grafikon iz brojki rada crta Katedra iz teksta; tehnički crtež, presjek i fotografiju daje student. Slika koju student nije priložio ne opisuje se kao da postoji: u popisu RUČNO PROVJERI stoji što treba izraditi i gdje je umetnuti.`
}

const PLACEMENT: Record<NonNullable<PaperSpec['method']>['placement'], string> = {
  poglavlje: 'zaseban dio u strukturi gore',
  uvod: 'odjeljak unutar Uvoda, ne zasebno poglavlje',
  profil: 'smjesti ga u strukturu profila (poglavlje ili potpoglavlje), strukturu ne mijenjaj',
}

const sectionList = (sections: ReadonlyArray<{ title: string; answers: string }>) => sections.map((item, index) => `${index + 1}. ${item.title} (${item.answers})`).join('; ')

/** metodologija.md: metodologija se planira u planu, ne pri pisanju; teorijski rad planira pristup i građu. */
export function methodPlanLine(spec: PaperSpec, options: { hasData?: boolean } = {}): string | null {
  const method = spec.method
  if (!method) return null
  if (method.kind === 'empirijski') {
    const part = spec.sections.find((item) => item.role === 'metodologija')
    const fit = part?.wordTarget ? Math.floor(part.wordTarget / MIN_SUBCHAPTER_WORDS) : null
    const merge = fit !== null && fit < method.sections.length
      ? ` Opseg dijela (${part?.wordTarget} riječi) ne dopušta ${method.sections.length} potpoglavlja od najmanje ${MIN_SUBCHAPTER_WORDS} riječi: planiraj najviše ${Math.max(1, fit)} potpoglavlja i spoji srodne odjeljke ${method.design === 'tehnicki' || method.design === 'pokus' ? '(npr. opremu s postavom, norme s tijekom rada)' : `(npr. instrument s operacionalizacijom, postupak s etikom)`}, a svaki odjeljak ostaje jasno imenovan unutar potpoglavlja; potpoglavlje s tablicom ima najmanje ${MIN_SUBCHAPTER_WORDS_TABLE} riječi.`
      : ''
    // Bez priloženih podataka ne postoje ni brojevi uzorka: plan ih ostavlja kao mjesta za dopunu (ništa se ne izmišlja).
    const sample = options.hasData === false
      ? noDataSampleLine(method.design)
      : method.design === 'tehnicki' || method.design === 'pokus' ? 'Izmjerene vrijednosti nose jedinicu, nesigurnost i broj ponavljanja.' : method.design === 'korpus' ? 'Korpus nosi tri broja (prikupljeno, kodirano, upotrebljivo) i granicu poopćavanja.' : 'Uzorak nosi tri broja (prikupljeno, vraćeno, upotrebljivo) i granicu poopćavanja.'
    // Operacionalizacija je odjeljak anketnog i korpusnog rada; psihologija je ima u instrumentima, a tehnika u proračunu.
    const table = method.sections.some((item) => item.title === 'Operacionalizacija') ? ' Operacionalizacija je tablica pojam, definicija, mjera, vrijednosti.' : ''
    return `METODOLOGIJA [rad s vlastitim istraživanjem${method.basis ? ` (${method.basis})` : ''}; ${PLACEMENT[method.placement]}]: "${method.title}" planiraj sada, ne pri pisanju; svi odjeljci se pokrivaju ${merge ? '(broj potpoglavlja prati opseg dijela, spajanje je navedeno ispod)' : '(opseg dijela dopušta zasebno potpoglavlje za svaki odjeljak, pa se ništa ne spaja)'}, svaki kao potpoglavlje ili jasno imenovan dio: ${sectionList(method.sections)}. Dizajn se obrazlaže jednom rečenicom zašto ne drugi dizajn (to je jedna od dopuštenih ograda, ne niz odricanja). ${sample}${table}${merge}`
  }
  // metodologija.md §7: teorijski rad nema uzorak; metoda koju student nije proveo ne ulazi u plan.
  return `PRISTUP I GRAĐA [teorijski rad${method.basis ? ` (${method.basis})` : ''}; ${PLACEMENT[method.placement]}]: ${sectionList(method.sections)}.${method.alternatives ? ` Upute fakulteta dopuštaju i: ${method.alternatives}. Tu vrstu bira student; ne planiraj je sam.` : ''} Ako je građa odabrana po dostupnosti, to se piše u ograničenjima. ${spec.sections.some((item) => item.role === 'metodologija') ? `Poglavlje "${spec.sections.find((item) => item.role === 'metodologija')?.title}" ostaje jer ga traži struktura, ali nosi samo pristup i građu: bez` : 'Nema zasebnog poglavlja Metodologija (ni onog iz zadanog praznog outlinea), ni'} uzorka, instrumenta, kodiranja ili analize sadržaja: ne izmišljaj metodu koju student nije proveo; analiza je čitanje literature i dokumenata postupkom iz odjeljka.`
}

/** Odjeljci metodologije u dijelu: broj potpoglavlja prati opseg, a spajanje je izričito navedeno. */
function metodologySectionLine(sections: ReadonlyArray<{ title: string; answers: string }>, words: number): string {
  const fit = Math.floor(words / MIN_SUBCHAPTER_WORDS)
  const list = sectionList(sections)
  if (fit >= sections.length) return `Ovaj dio pokriva ${sections.length} odjeljaka metodologije: ${list}.`
  return `Ovaj dio (oko ${words} riječi) pokriva odjeljke metodologije: ${list}. Opseg ne dopušta ${sections.length} potpoglavlja od najmanje ${MIN_SUBCHAPTER_WORDS} riječi, pa su odjeljci spojeni u najviše ${Math.max(1, fit)} potpoglavlja prema planu; svaki odjeljak ostaje imenovan unutar svog potpoglavlja.`
}

/** Kratki blok za jedno poglavlje: opseg dijela, citiranje i minimum izvora. Prazno kad dio nije u specifikaciji. */
export function formatSpecForSection(spec: PaperSpec, section: { title: string; kind?: Parameters<typeof specSectionFor>[1]['kind'] }, all?: ReadonlyArray<{ title: string; kind?: Parameters<typeof specSectionFor>[1]['kind'] }>): string[] {
  const match = specSectionFor(spec, section, all)
  if (!match || !match.wordTarget) return []
  const dialect = citationDialectText(spec.citation.key)
  const method = spec.method
  const methodLine = method && match.role === 'metodologija' && method.kind === 'empirijski'
    ? [metodologySectionLine(method.sections, match.wordTarget)]
    : method && match.role === 'uvod' && method.placement === 'uvod'
      ? [`Uvod sadrži odjeljak "${method.title}": ${sectionList(method.sections)}.`]
      : []
  return [
    `SPECIFIKACIJA ZA OVAJ DIO (vrijedi ispred opsega iz plana): cilj oko ${match.wordTarget} riječi, raspon ${match.wordMin} do ${match.wordMax}; ukupni rad oko ${spec.totalWords.target} riječi.`,
    `Citiranje: ${spec.citation.key}${dialect ? ` (${dialect})` : ''}. Rad kao cjelina traži najmanje ${spec.minSources.total} izvora${spec.minSources.books ? `, od toga ${spec.minSources.books} knjige` : ''}; ne izmišljaj izvore da bi se ispunio broj.`,
    ...methodLine,
    ...specProfileLines(spec, match.role),
  ]
}

/** Lektina pravila pisanja i napomene: vrijede i za poglavlje čiji naslov iz plana nema svoj dio u specifikaciji. */
export function specProfileLines(spec: PaperSpec, role: string): string[] {
  return [...writingLine(spec, role), ...profileNoteLines(spec, role)]
}

const ABSTRACT_NOTE = /sažet|ključne riječi/iu
/** Napomene iz Lekte za ovaj dio: sažetak dobiva svoje, ostali dijelovi sve druge. */
export function profileNoteLines(spec: PaperSpec, role: string): string[] {
  const abstract = role === 'sazetak' || role === 'summary' || role === 'sazetak_strani'
  const notes = (spec.profileNotes ?? []).filter((note) => ABSTRACT_NOTE.test(note) === abstract)
  return notes.length ? [`NAPOMENE PROFILA IZ LEKTE (imaju prednost pred kućnim stilom i pravilima struke): ${notes.join(' | ')}`] : []
}

/** Pravila pisanja iz profila koja vrijede za ovaj dio: sažetak i Summary svoja, ostali dijelovi pravila teksta. */
function writingLine(spec: PaperSpec, role: string): string[] {
  const rules = profileWritingRules(spec.writing, role === 'sazetak' || role === 'summary' || role === 'sazetak_strani' ? 'sazetak' : 'tijelo')
  return rules.length ? [`PRAVILA PISANJA IZ PROFILA FAKULTETA (Lekta profil): ${rules.join('; ')}.`] : []
}

