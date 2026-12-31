import { isFpzgPolitics, politicalSciencePlan } from '../../academic/political-science'
// Upute modelu za korake autopilota: plan, nacrt poglavlja, sažetak, izjava, završni pregled.
// Preseljeno iz lib/manuscript/autopilot.ts: doktrina pisanja živi samo na serveru.
// Parseri odgovora (PLAN:JSON, PREGLED:JSON) ostaju u lib/manuscript/autopilot.ts.
import { DISCIPLINES, type DisciplineId } from '../../academic/disciplines'
import { MARKERS } from '../../academic/markers'
import { sectionRole, type SectionRole } from '../../academic/section-roles'
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { hasStudentData, levelPromptLines } from '../../academic/level-registry'
import { studentDataPlanLines } from './student-data-prompt'
import { planEvidenceEstimate } from '../../academic/plan-gate'
import { DEFAULT_LEVEL, WORK_TYPE_LABEL } from '../../agents/doctrine'
import {
  AUDIT_JSON_CLOSE, AUDIT_JSON_OPEN, PLAN_JSON_CLOSE, PLAN_JSON_OPEN, ROLE_CONTENT, WORDS_PER_PAGE,
  disciplineFor, pagesToWords, planChapterFor, targetPages,
  type AiStatementNeed, type AutopilotPlan, type BodyText, type PlanChapter, type PlanSubchapter,
} from '../../manuscript/autopilot'
import { carriedBlock, type CarriedItem } from '../../manuscript/carry-over'
import type { ChartKind } from '../../manuscript/charts'
import type { DiagramKind } from '../../manuscript/diagrams'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import { materialKeys, newConclusionSources } from '../../academic/plan-consistency'
import { countDocumentWords } from '../../manuscript/model'
import type { ManuscriptSectionV1, ManuscriptV1 } from '../../manuscript/types'
import type { FacultyOverlay } from './faculties/types'
import { clip, fitBody, fitLines, FULL_LIMITS, outlineLabels, type ContextLimits } from './budget'
import { citationDirective, resolveCitationChoice } from './citation-choice'
import { isLegalReading, isTheoreticalWork, legalChapterLines, LEGAL_PLAN_LINE, legalRoleContent } from './legal-reading'
import { NO_DATA_DRAFT_ROLES, NO_OWN_RESEARCH_LINE, NOT_CONDUCTED_LINE, noDataChapterLines, noDataPlanLine, THEORETICAL_PLAN_LINE, levelLinesForData, roleContentForData, summaryContentLine } from './no-data'
import { DIAGRAM_SHAPE } from './diagram-prompt'
import { DATA_RULE, fenceData } from './fence'
import { formatSpecForPlan, formatSpecForSection, MIN_SUBCHAPTER_WORDS, MIN_SUBCHAPTER_WORDS_TABLE, profileNoteLines, specProfileLines, specSectionFor, type PaperSpec } from './paper-spec'
import { MAX_PART_WORDS } from './output-cap'
import { formatSourceSection, FULL_TEXT_LABEL, METADATA_ONLY } from './source-context'
import { foreignAbstractLanguage } from './foreign-abstract'
import { visualsByPart } from '../../evidence/snapshot'
import type { StudyLanguage } from '../sources/study-language'

/** Sloj samo dopunjuje profil: prednost je u uputi, a proturječja hvata faculties/lekta-prednost.test.ts. */
const LEKTA_FIRST = 'Gdje se razlikuje od profila iz Lekte, vrijedi Lekta.'

/** Linije sloja fakulteta za plan: redoslijed dijelova, napomene, kućni stil i očekivanja mentora. */
export function overlayPlanLines(overlay: FacultyOverlay | null | undefined, workType: ManuscriptV1['workType'], options: { skipStructure?: boolean; hasData?: boolean } = {}): string[] {
  if (!overlay) return []
  const lines = [`SLOJ FAKULTETA: ${overlay.label} (${overlay.source}). ${LEKTA_FIRST}`]
  const order = overlay.structure?.[workType]
  if (order?.length && !options.skipStructure) lines.push(`REDOSLIJED DIJELOVA NA OVOJ USTANOVI: ${order.join(', ')}.`)
  const notes = [...(overlay.structureNotes ?? []), ...(options.hasData === false ? overlay.dataNotes?.withoutData ?? [] : overlay.dataNotes?.withData ?? [])]
  if (notes.length) lines.push(`NAPOMENE USTANOVE: ${notes.join(' ')}`)
  if (overlay.mentorExpectations?.length) lines.push(`OČEKIVANJA MENTORA: ${overlay.mentorExpectations.join(' ')}`)
  return lines
}

/** Psihologija: polje "thesis" sheme nosi glavno očekivanje, a rad ima probleme i hipoteze (upute FFZG 2024.). */
const PSYCHOLOGY_PLAN_LINE = 'PSIHOLOGIJA: rad nema tezu. U polje "thesis" upiši glavnu hipotezu (očekivani odnos varijabli), a cilj, probleme i hipoteze planiraj u dijelu koji za to služi u strukturi. Metoda ima samo potpoglavlja Sudionici, Instrumenti i Postupak (etika i statistička obrada su u postupku); pitanje, hipoteze i ograničenja se u njoj ne ponavljaju, a ograničenja i granicu poopćavanja nosi samo Rasprava, pa ih ne upisuj ni u opis Sudionika. Perspektive su suparnički modeli ili objašnjenja istog odnosa. Službeni dokumenti i propisi nisu potrebni.'

/** Pitanje i metoda moraju odgovarati jedno drugom (test engina 2026-12-22: anketa sestara uz pitanje koje intervencije sprječavaju dekubitus). */
const QUESTION_METHOD_RULE = 'PITANJE I METODA: metoda mora moći odgovoriti na istraživačko pitanje. Pitanje o učinku ("sprječava", "smanjuje", "utječe na", "je li učinkovito") traži pokus, usporedbu ishoda ili pregled istraživanja učinka; anketa o stavovima, znanju ili praksi pokazuje samo što ljudi misle ili kažu da rade. Kad se ne slažu, odaberi metodu koja odgovara na pitanje, a ako to nije moguće, u "methodWarnings" napiši što metoda ne može odgovoriti i kako bi pitanje glasilo da joj odgovara.'

export function planProfileLines(profile?: DoctrineProfileHint | null): string[] {
  if (!profile) return []
  const lines: string[] = []
  if (profile.label) lines.push(`PROFIL FAKULTETA: ${profile.label}${profile.status ? ` (status: ${profile.status})` : ''}`)
  const scope: string[] = []
  if (profile.pageMin || profile.pageMax) scope.push(`${profile.pageMin ?? '?'} do ${profile.pageMax ?? '?'} stranica`)
  if (profile.wordMin || profile.wordMax) scope.push(`${profile.wordMin ?? '?'} do ${profile.wordMax ?? '?'} riječi`)
  if (profile.charMin || profile.charMax) scope.push(`${profile.charMin ?? '?'} do ${profile.charMax ?? '?'} znakova s razmacima`)
  if (profile.minReferences) scope.push(`najmanje ${profile.minReferences} bibliografskih jedinica`)
  if (scope.length) lines.push(`OPSEG PO PROFILU: ${scope.join(', ')}`)
  if (profile.sections?.length) lines.push(`OBVEZNI DIJELOVI PO PROFILU: ${profile.sections.join(', ')}`)
  if (profile.manualChecks?.length) lines.push(`NAPOMENE PROFILA IZ LEKTE (sadržaj i struktura prate ih; oblikovanje dokumenta provjerava Lekta): ${profile.manualChecks.join(' | ')}`)
  if (profile.status === 'partial') lines.push('Profil je djelomično potvrđen: formalne zahtjeve označi kao "za potvrdu u službenim uputama".')
  return lines
}


/** Stari planovi su tezu označavali "[RADNA TEZA]"; oznaka nije dopuštena u tekstu rada pa se u uputama skida. */
export const planThesis = (thesis: string | null | undefined): string => String(thesis ?? '').replace(/\s*\[RADNA TEZA\]\s*/gi, ' ').replace(/\s+/g, ' ').trim()

export interface PlanMessageInput {
  manuscript: ManuscriptV1
  profile?: DoctrineProfileHint | null
  overlay?: FacultyOverlay | null
  discipline?: DisciplineId
  /** Algoritamska specifikacija rada (paper-spec): struktura, opseg, citiranje, izvori. Bez nje vrijedi stari opis. */
  spec?: PaperSpec | null
  /** Što student želi promijeniti u prethodnom planu. */
  changeRequest?: string
  previousPlan?: AutopilotPlan | null
  /** Odlomci punog teksta; plan prikazuje jedan kratki po izvoru, da oznaka građe bude ista kao pri pisanju. */
  passages?: readonly EvidenceSnapshot[]
  /** Proračun konteksta (budget.ts); bez njega puni kontekst. */
  limits?: Readonly<Pick<ContextLimits, 'outlineChars' | 'sourcesChars' | 'previousPlanChars'>>
}

/** Prethodni plan za promjenu: puni oblik, pa bez opisa i prikaza, pa skraćen. */
function previousPlanText(plan: AutopilotPlan, budget: number): string {
  const full = JSON.stringify({
    thesis: planThesis(plan.thesis), question: plan.question, perspectives: plan.perspectives,
    chapters: plan.chapters.map((chapter) => ({
      title: chapter.title, role: chapter.role, pages: chapter.pages, content: chapter.content,
      ...(chapter.sources?.length ? { sources: chapter.sources } : {}),
      ...(chapter.additionalSources?.length ? { additionalSources: chapter.additionalSources } : {}),
      ...(chapter.subchapters?.length ? { subchapters: chapter.subchapters } : {}),
      visuals: chapter.visuals,
    })),
    ...(plan.methodWarnings?.length ? { methodWarnings: plan.methodWarnings } : {}),
    ...(plan.taskComponents?.length ? { taskComponents: plan.taskComponents } : {}),
  })
  if (full.length <= budget) return full
  const compact = JSON.stringify({ thesis: planThesis(plan.thesis), question: plan.question, chapters: plan.chapters.map((chapter) => ({ title: chapter.title, role: chapter.role, pages: chapter.pages })) })
  return clip(compact, budget)
}

const PLAN_SCHEMA = `{"thesis":"obranjiva teza","question":"istraživačko pitanje","perspectives":[{"label":"kratko ime","position":"što tvrdi","why":"zašto je relevantna za pitanje","sources":["I<n>"]}],"chapters":[{"title":"naslov bez numeracije","role":"uvod|cilj|teorija|pregled_literature|metodologija|rezultati|analiza|rasprava|zakljucak|sazetak|summary|literatura|razrada","pages":2,"content":"1 do 3 rečenice što točno ide u poglavlje","sources":["I1","I4"],"additionalSources":["[D] vrsta izvora koju tek treba naći","[E] empirijska građa koju treba prikupiti"],"subchapters":[{"title":"naslov potpoglavlja bez numeracije","words":600,"content":"1 do 2 rečenice što točno ide unutra","sources":["I4"],"additionalSources":[]}],"visuals":["Tablica: što prikazuje i iz kojeg izvora"]}],"methodWarnings":[{"claim":"brojka ili tvrdnja koja se ne smije koristiti bez ograde","procedure":"postupak"}],"taskComponents":[{"name":"komponenta koju uputa izrijekom traži","needles":["riječ po kojoj se prepozna u tekstu"]}],"visuals":["popis svih planiranih tablica, grafikona i slika"]}`

/** Jedini izvor je registar razine; izvoz ostaje radi postojecih uvoza. */
export { hasStudentData }

/** Dijelovi dulji od jednog poziva modela (doktorat, veliki specijalistički rad): bez podjele bi tekst bio odrezan. */
function longPartLines(spec: PaperSpec | null | undefined): string[] {
  // Dio razrade ionako ima barem dva potpoglavlja, pa uputa treba tek iznad dva poziva; uvod i zaključak ih inače nemaju.
  const long = (spec?.sections ?? []).filter((part) => (part.wordTarget ?? 0) > MAX_PART_WORDS * (part.role === 'uvod' || part.role === 'zakljucak' ? 1 : 2))
  if (!long.length) return []
  return [`Dugi dijelovi: jedan ciklus pisanja daje najviše ${MAX_PART_WORDS} riječi, pa nijedno potpoglavlje nije dulje od toga. Najmanji broj potpoglavlja: ${long.map((part) => `"${part.title}" ${Math.ceil((part.wordTarget ?? 0) / MAX_PART_WORDS)}`).join(', ')}; to vrijedi i za uvod i zaključak s ovog popisa.`]
}

/** plan.md §3: koje sekcije plana nosi koja vrsta rada (seminarski skraćeno, diplomski s proširenom sekcijom 8). */
const PLAN_SCOPE: Record<ManuscriptV1['workType'], string> = {
  s: 'OPSEG PLANA (plan.md §3, seminarski: skraćeno): teza, struktura s opsegom, program po potpoglavljima s izvorima i literatura po poglavljima. Metodološka upozorenja i komponente zadatka samo ako ih tema ili uputa stvarno traže.',
  z: 'OPSEG PLANA (plan.md §3, završni: sve sekcije): teza s dokazima, perspektive, struktura s opsegom, program po potpoglavljima s izvorima, plan prikaza, literatura po poglavljima, metodološka upozorenja i komponente zadatka.',
  d: 'OPSEG PLANA (plan.md §3, diplomski: sve sekcije, metodološka upozorenja prošireno): kao završni, a metodološko upozorenje za svaku spornu tvrdnju iz pravila 9, svako s postupkom.',
  p: 'OPSEG PLANA (plan.md §3, specijalistički: kao diplomski, sve sekcije, metodološka upozorenja prošireno): kao završni, a metodološko upozorenje za svaku spornu tvrdnju iz pravila 9, svako s postupkom; teza mora imati primijenjenu ili stručnu razradu.',
  r: 'OPSEG PLANA (plan.md §3, doktorski: sve sekcije, metodološka upozorenja prošireno): kao diplomski, uz izričito navedenu izvornu znanstvenu tvrdnju (što je novo u odnosu na literaturu), prošireno poglavlje metodologije (dizajn, uzorak ili korpus, instrumenti, valjanost i ograničenja) te raspravu koja nalaz sudara s literaturom i određuje doprinos.',
}

/** Što je u kojoj struci tvrdnja koja traži ogradu: pokazatelji i zbrojevi samo ondje gdje ih rad ima. */
const WARNING_EXAMPLES: Partial<Record<DisciplineId, string>> = {
  pravo: 'propis u verziji koja više ne vrijedi, odluka poznata samo iz sekundarnog izvora, stajalište iz stranog prava koje se ne prenosi na hrvatsko, sporno tumačenje',
  humanistika: 'primjer koji nije tipičan za građu, prijevod ili izdanje koje mijenja značenje, datacija ili pripisivanje autorstva, usporedba građe iz različitih razdoblja ili izvora',
  umjetnost: 'pripisivanje autorstva ili namjere, datacija, reprodukcija umjesto izvornika, sud kritike bez izvora',
  tehnika: 'mjerenje u drukčijim uvjetima, neusporediva metrika ili skup za ispitivanje, podatak proizvođača bez neovisne potvrde',
  prirodne: 'mjerenje u drukčijim uvjetima, nesigurnost koja nije navedena, usporedba različitih metoda',
  medicina: 'različiti dijagnostički kriteriji, neusporedive skupine, povezanost prikazana kao uzročnost',
}
const INDICATOR_WARNINGS = 'promjena definicije pokazatelja, neusporediva osnova, medijski nepotvrđen podatak, preklapajući zbrojevi'
export const warningExamples = (discipline: DisciplineId): string => WARNING_EXAMPLES[discipline] ?? INDICATOR_WARNINGS

/** Znakovi odlomka u planu: dovoljno da se vidi o čemu izvor govori, a uputa ostaje pod proračunom. */
const PLAN_PASSAGE_CHARS = 300

/** Jedan kratki odlomak po izvoru s popisa (prvi u redu klijenta je najbolji). */
function planPassages(passages: readonly EvidenceSnapshot[], sources: ManuscriptV1['sources']): EvidenceSnapshot[] {
  const seen = new Set<string>()
  const listed = new Set(sources.map((source) => source.id))
  return passages.filter((item) => listed.has(item.sourceId) && !seen.has(item.sourceId) && seen.add(item.sourceId)).map((item) => ({ ...item, text: clip(item.text, PLAN_PASSAGE_CHARS) }))
}

/** Ključevi izvora čiji redak u popisu nosi samo metapodatke (bez izvatka i odlomaka): plan ih ne smije planirati kao nosače tvrdnji. */
export function metadataOnlyKeys(sourceList: string): string[] {
  const keys: string[] = []
  for (const line of sourceList.split('\n')) {
    const match = /^\[(I\d+)\]/.exec(line)
    if (match && line.includes(METADATA_ONLY) && !keys.includes(match[1])) keys.push(match[1])
  }
  return keys
}

/**
 * Raspored izvora s građom prema najmanjem broju citiranih: tekst citira gotovo samo izvore koje plan dodijeli
 * potpoglavlju, pa plan s 15 izvora ne može dati rad s 25 citiranih. Izvor bez građe ne ulazi u račun.
 */
function allocationLines(manuscript: ManuscriptV1, passages: readonly EvidenceSnapshot[], min: number | undefined): string[] {
  if (!min || !manuscript.sources.length) return []
  const keys = materialKeys(manuscript.sources, new Set(passages.map((item) => item.sourceId)))
  if (!keys.length) return []
  const goal = Math.min(min, keys.length)
  return [`RASPORED IZVORA: rad traži najmanje ${min} citiranih izvora, a sažetak ili puni tekst ima njih ${keys.length} (${keys.join(', ')}). Potpoglavljima ukupno rasporedi najmanje ${goal} različitih izvora s građom, svaki ondje gdje njegova građa nosi tvrdnju; izvor koji temi potpoglavlja ne odgovara ne dodjeljuj radi broja.${keys.length < min ? ` Preostalih ${min - keys.length} ne nadoknađuj izvorima bez građe: opiši ih u "additionalSources" s oznakom [D].` : ''}`, '']
}

/** Poruke za korak "Plan rada": doktrina structure + planning u sažetom obliku, jedan poziv (capability contextual_ai). */
export function buildPlanMessages(input: PlanMessageInput): Array<{ role: 'user'; content: string }> {
  const { manuscript, profile } = input
  const limits = input.limits ?? FULL_LIMITS
  const discipline = input.discipline ?? disciplineFor(manuscript, profile)
  const pack = DISCIPLINES[discipline]
  const canonical = pack.structure[manuscript.workType].map((item) => item.title).join(', ')
  const pages = targetPages(manuscript.workType, profile)
  const hasData = hasStudentData(manuscript)
  const level = levelLinesForData(levelPromptLines(input.spec?.level ?? DEFAULT_LEVEL[manuscript.workType], { hasData, research: input.spec?.method?.kind ?? null, workType: manuscript.workType }), hasData, input.spec?.method?.kind ?? null, input.spec?.method?.design)
  const separateTheory = input.spec ? input.spec.sections.some((item) => item.role === 'teorija' || item.role === 'pregled_literature') : false
  const big = manuscript.workType !== 's'
  const citation = resolveCitationChoice({ profile, student: manuscript.meta?.citationStyle, overlay: input.overlay?.citation, discipline, unitId: input.overlay?.unitId || manuscript.meta?.unitId })
  const design = input.spec?.method?.design
  const psychology = input.spec?.branch === 'psihologija' && input.spec.method?.kind === 'empirijski'
  // Pravni dogmatski rad: presude i propisi su građa za čitanje, pa plan nije nacrt bez podataka.
  const legal = isLegalReading({ discipline, hasData, research: manuscript.meta?.researchKind, texts: [manuscript.title, input.previousPlan?.question, input.changeRequest] })
  const passages = planPassages(input.passages ?? [], manuscript.sources)
  const theoretical = isTheoreticalWork({ kind: input.spec?.method?.kind, discipline, legal })
  const sourceList = formatSourceSection({ sources: manuscript.sources, passages, focus: { title: manuscript.title }, budget: limits.sourcesChars, footnotes: citation.footnotes, numeric: citation.numeric, pages: citation.pages })
  const metadataOnly = metadataOnlyKeys(sourceList)
  // Procjena građe protiv opsega prethodnog plana (izračunato, ne nagađanje): plan se ne skraćuje ispod profila, a razlika se kaže.
  const evidenceLines = input.previousPlan
    ? planEvidenceEstimate(input.previousPlan, manuscript.sources, { profileWords: { min: input.spec?.totalWords.min ?? profile?.wordMin ?? null, target: input.spec?.totalWords.target ?? null } }).lines
    : []
  const existing = fitLines(
    outlineLabels(manuscript.sections.map((section) => section.title), manuscript.sections.map((section) => sectionRole(section.title, section.kind, discipline))).map((label, index) => `${label} (${countDocumentWords(manuscript.sections[index].content)} riječi)`),
    limits.outlineChars,
    (count) => `(još ${count} sekcija nije prikazano zbog ograničenja konteksta)`,
  )
  const mentor = manuscript.meta?.mentor?.trim()
  // Zadani outline ima "Metodologiju", a teorijski rad nema takvo poglavlje: uputa ne smije istodobno nuditi i zabranjivati.
  const outlineHasMethodology = manuscript.sections.some((section) => sectionRole(section.title, section.kind, discipline) === 'metodologija' && countDocumentWords(section.content) === 0)
  const outlineMethodNote = input.spec?.method?.kind === 'teorijski' && outlineHasMethodology && !input.spec.sections.some((item) => item.role === 'metodologija')
    ? `NAPOMENA UZ OUTLINE: poglavlje "Metodologija" iz outlinea je samo zadano i prazno, a ovaj rad je teorijski: ne planiraj ga kao poglavlje; zamjenjuje ga odjeljak "${input.spec.method.title}" prema specifikaciji.`
    : null
  const lines = [
    'PLAN RADA (prvi korak autopilota). Nijedno poglavlje se ne piše dok student plan izričito ne odobri; prije odobrenja ga može mijenjati. Plan prolazi provjeru (teza, potpoglavlja s opisom i izvorima, perspektive) i bez nje se ne može odobriti: budi konkretan i pošten, pisanje poslije je izvršavanje plana, ne izmišljanje.',
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova (predloži radni naslov kroz tezu)'}`,
    `VRSTA: ${WORK_TYPE_LABEL[manuscript.workType]}`,
    `STRUKA: ${pack.label}`,
    ...(input.spec ? [] : [`KANONSKA STRUKTURA STRUKE: ${canonical}`]),
    ...planProfileLines(profile),
    ...(isFpzgPolitics(manuscript.meta, input.overlay?.unitId, profile?.label)
      ? [politicalSciencePlan(manuscript.title, hasData)] : []),
    ...overlayPlanLines(input.overlay, manuscript.workType, { skipStructure: !!input.spec, hasData }),
    ...(manuscript.meta?.institution || manuscript.meta?.program ? [`USTANOVA I STUDIJ: ${[manuscript.meta.institution, manuscript.meta.program].filter(Boolean).join(', ')}`] : []),
    ...(mentor ? [`MENTOR: ${mentor}`] : []),
    ...level,
    ...studentDataPlanLines(manuscript.meta?.studentData),
    ...(hasData ? [] : [legal ? LEGAL_PLAN_LINE : theoretical ? THEORETICAL_PLAN_LINE : noDataPlanLine(design)]),
    citationDirective(citation),
    ...(input.spec
      ? [formatSpecForPlan(input.spec, { hasData })]
      : [`CILJANI OPSEG: oko ${pages} stranica ukupno (oko ${WORDS_PER_PAGE} riječi po stranici); zbroj stranica poglavlja neka bude blizu toga.`]),
    '',
    'OUTLINE KOJI STUDENT VEĆ IMA (ako je samo zadani i prazan, slobodno ga zamijeni boljim):',
    existing,
    ...(outlineMethodNote ? [outlineMethodNote] : []),
    '',
    DATA_RULE,
    'DOSTUPNI IZVORI:',
    sourceList,
    ...(passages.length ? ['Uz izvor s punim tekstom ovdje stoji jedan odlomak; pisanje poglavlja dobiva ih više, pa takav izvor smije nositi potpoglavlje.'] : []),
    ...(metadataOnly.length ? [`IZVORI SAMO S METAPODACIMA (${metadataOnly.join(', ')}): ne planiraj ih kao nosače tvrdnji ni definicija u "sources" potpoglavlja ili poglavlja; smiju stajati samo kao [D] u "additionalSources" (izvadak ili puni tekst tek treba pribaviti) ili u opisu kao "vidi i", bez tvrdnje što u njima piše.`] : []),
    ...(manuscript.sources.length ? ['Svako potpoglavlje koje govori o literaturi ima u "sources" barem jedan ključ s popisa; "additionalSources" ga ne zamjenjuje. Kad mu nijedan izvor ne odgovara, spoji ga sa srodnim.'] : []),
    '',
    ...allocationLines(manuscript, passages, input.spec?.minSources.total),
    PLAN_SCOPE[manuscript.workType],
    ...(psychology ? [PSYCHOLOGY_PLAN_LINE] : []),
    ...(legal ? [] : [QUESTION_METHOD_RULE]),
    'PRAVILA PLANA:',
    big
      ? '1. Perspektive (prije strukture): najmanje dvije međusobno različite argumentacijske perspektive; za svaku oznaka, stav ("position"), zašto je relevantna za pitanje ("why") i ključevi izvora iz konteksta koji je mogu poduprijeti ("sources", prazno ako ih nema).'
      : '1. Perspektive: jedna je dovoljna; ako je navedeš, daj oznaku, stav ("position") i zašto je relevantna ("why").',
    '2. Teza: jedna obranjiva tvrdnja koja se provlači kroz sva poglavlja i zatvara u zaključku. Teza i pitanje zadržavaju razdoblje, područje i građu iz naslova i teme (npr. "nakon 2010."). Kriterij provjere (za tebe, ne za tekst rada; ne piši ga ni u tezu ni u opis): teza je valjana samo ako se s njom razumno može ne složiti. Ako tema ne daje dovoljno, napiši radnu tezu bez ikakve oznake u samom tekstu teze (student je potvrđuje ili mijenja pri odobrenju plana; oznake smiju biti samo one iz doktrine pisanja).',
    '3. Istraživačko pitanje: jedno, na koje zaključak odgovara istim riječima. Pitanje i teza su jedini tekst koji se doslovno ponavlja u uvodu, zaključku i sažetku; sve ostalo se ne ponavlja.',
    `4. Poglavlja: redoslijed čitanja, za svako naslov, ulogu, stranice i 1 do 3 rečenice što točno ide unutra (ne samo naslov). ${psychology ? 'Uvod nosi teorijski dio rada (konstrukti, modeli, mjerenje, dosadašnji nalazi, praznina), bez teze, metode i pregleda strukture' : `Uvod nosi šest elemenata (kontekst i relevantnost, pitanje, cilj, teza, metoda, pregled strukture); pregled strukture je kratak (najviše oko ${MIN_SUBCHAPTER_WORDS} riječi), pa ga spoji s metodom umjesto zasebnog duljeg potpoglavlja`}; ${psychology ? 'svaki konstrukt iz uvoda kasnije se mjeri i raspravlja' : separateTheory ? 'teorijski dio je zaseban prema strukturi, ali svaki njegov pojam kasnije služi analizi' : 'teorija se vezuje uz analizu, ne stoji kao zaseban blok'}; zaključak ${hasData || legal || (design === 'tehnicki' && !theoretical) ? 'odgovara na pitanje iz uvoda' : theoretical ? 'odgovara na pitanje iz uvoda onoliko koliko nosi građa rada, a što ona ne pokriva navodi kao ograničenje' : 'navodi što će se utvrditi i koliko literatura već odgovara na pitanje iz uvoda, bez ishoda nad građom kojom rad ne raspolaže'} i ne uvodi nove izvore: njegovi "sources" su samo oni koje već nose ranija poglavlja, ili prazno. Literatura nije poglavlje koje se piše: popis se sam generira iz citiranih izvora, pa za nju ne planiraj sadržaj ni potpoglavlja.`,
    `5. Program po potpoglavljima (jezgra plana): svako poglavlje razrade podijeli na potpoglavlja podjednake duljine; za svako potpoglavlje naslov, opseg u riječima ("words", zbroj blizu opsega poglavlja), što točno ide unutra i kojim izvorima. Potpoglavlje je jedinica jednog ciklusa pisanja. Potpoglavlje nikad nema manje od ${MIN_SUBCHAPTER_WORDS} riječi proze (a ono s tablicom, npr. operacionalizacija, manje od ${MIN_SUBCHAPTER_WORDS_TABLE} riječi proze uz tablicu; tablica i tekst fusnota ne broje se u riječi): ako opseg poglavlja ne dopušta toliko potpoglavlja, spoji srodna umjesto da ih skratiš. Dva potpoglavlja ne nose isti sadržaj, ni u različitim poglavljima. Potpoglavlje o pojmovima planiraj samo za pojmove koje RAZINA traži definirati i u opisu ih imenuj; standardne pojmove ne planiraj. Etiku planiraj prema stvarnoj populaciji ili građi rada (npr. pravila za maloljetnike samo kad su maloljetnici u uzorku).`,
    ...longPartLines(input.spec),
    `6. Izvori po poglavlju i potpoglavlju: u "sources" samo ključevi izvora s popisa DOSTUPNI IZVORI (npr. "I3") koji imaju izvadak sažetka ili odlomke (nosač tvrdnje); izvor označen kao "samo metapodaci" nije nosač ni za definiciju, nego [D] ili "vidi i"; svako potpoglavlje koje iznosi tvrdnje ima barem jedan nosač s tekstom, a potpoglavlje s definicijama barem jedan s oznakom "${FULL_TEXT_LABEL}"; ako takvog nema, spoji ga sa srodnim ili mu u opis upiši ${MARKERS.needsSource} i smanji opseg; nikad izmišljen izvor. Izvor koji tek treba naći opiši u "additionalSources" s oznakom [D], ${legal ? 'a presudu ili drugu odluku koju treba pribaviti u cijelosti također s oznakom [D]' : 'a empirijsku ili primarnu građu koju treba prikupiti s oznakom [E]'}. Izvor koji specifikacija isključuje ne planiraj kao nosač tvrdnje.`,
    ...(big ? ['Nijedan izvor ne nosi više od polovice potpoglavlja dok građu o istoj temi ima i drugi; ako je takav izvor jedini, reci to u "methodWarnings" (rad se oslanja na jedan izvor; postupak: pribaviti još jedan) i u "additionalSources" opiši koji nedostaje.'] : []),
    '7. Sažetak i Summary uvrsti ako ih specifikacija, struka ili profil traže; oni se pišu zadnji.',
    '8. Prikazi: planiraj tablice, grafikone ili slike gdje ih struka traži, s poglavljem i izvorom; tablicu iz literature planiraj u poglavlju čije potpoglavlje obrađuje njezine retke, samo s retcima i stupcima za koje navedeni izvori imaju građu u sažetku ili odlomku; vlastiti izračun samo nad podacima koje je student priložio, inače prikaz građe ili plan analize' + (design === 'tehnicki' ? ', a u tehničkom radu i nad označenim ulaznim podacima računskog primjera' : '') + '.',
    `9. Metodološka upozorenja ("methodWarnings"): tvrdnje i brojke iz građe ovog rada koje se ne smiju koristiti bez ograde (${warningExamples(discipline)}), svaka s postupkom; samo ono što se u građi stvarno pojavljuje, inače prazan popis.`,
    '10. Komponente zadatka ("taskComponents"): samo ono što uputa, profil ili mentor izrijekom traže, s riječima po kojima se dio prepozna u tekstu ("needles"); bez upute prazan popis.',
    `11. Ništa se ne izmišlja: izvor, brojku ni pravilo fakulteta kojih nema u kontekstu označi s ${MARKERS.needsSource} umjesto da ih izmisliš.`,
    '12. Samo sadržaj i proces: ne tvrdi ništa o formatu dokumenta (margine, fontovi, polja); to provjerava Lekta.',
    '',
    ...(input.changeRequest?.trim() ? [
      `STUDENT TRAŽI PROMJENU PLANA: ${input.changeRequest.trim()}`,
      ...(input.previousPlan ? ['PRETHODNI PLAN (primijeni promjenu i vrati cijeli novi plan):', previousPlanText(input.previousPlan, limits.previousPlanChars), ...evidenceLines] : []),
      '',
    ] : []),
    `Vrati ISKLJUČIVO JSON blok između ${PLAN_JSON_OPEN} i ${PLAN_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    PLAN_JSON_OPEN,
    PLAN_SCHEMA,
    PLAN_JSON_CLOSE,
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}


export interface ChapterInstructionInput {
  base: string
  plan?: AutopilotPlan | null
  section: Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>
  previous?: { title: string; text: string } | null
  spec?: PaperSpec | null
  /** Sve sekcije rukopisa, za jednoznačno podudaranje s dijelom specifikacije. */
  sections?: ReadonlyArray<Pick<ManuscriptSectionV1, 'title' | 'kind'>>
  /** Proračun konteksta (budget.ts); bez njega puni kontekst. */
  limits?: Readonly<Pick<ContextLimits, 'previousChars' | 'planChars'> & Partial<Pick<ContextLimits, 'carriedChars'>>>
  /** Potpoglavlje iz plana (1..n) koje se piše u ovom pozivu (pisanje.md §1.2, RP7); bez njega cijelo poglavlje. */
  part?: number
  /** Ciljana revizija potpoglavlja (nalazi i tekst prethodnog pokušaja); samo uz `part`. */
  revision?: { findings: readonly string[]; previous: string } | null
  /** Memorija rada (Val 7): kratice i oblici pojmova iz ranijih poglavlja (lib/manuscript/consistency.ts). */
  decisions?: readonly string[]
  /** Rezultati, tablice i odluke iz ranijih poglavlja i dijelova, doslovno (lib/manuscript/carry-over.ts). */
  carried?: readonly CarriedItem[]
  /** Student je priložio podatke (hasStudentData); bez njih opisi dijelova ne traže nalaze. Zadano: bez podataka. */
  hasData?: boolean
  /** Prikazi rada dolaze iz studentovih rezultata (student-data-prompt.ts), pa plan ne zadaje svoje ni njihove brojeve. */
  dataDisplays?: boolean
  /** Pravni dogmatski rad (isLegalReading): presude i propisi su građa, pa uvjet NACRT BEZ PODATAKA ne vrijedi. */
  legal?: boolean
  /** Teorijski rad (isTheoreticalWork); bez vrijednosti odlučuje specifikacija. */
  theoretical?: boolean
  /** Imena iz naslova potpoglavlja (presuda, akt, autor) koja nijedan izvor ne spominje: uputa tada nema donju granicu opsega. */
  uncovered?: readonly string[]
  /** Koliko riječi nosi građa ovog potpoglavlja (materialWords); ispod plana uputa nema donje granice opsega. */
  supportedWords?: number | null
  /** Najmanji udio planiranog opsega koji dopušta raspon rada (najmanji / ciljani opseg fakulteta). */
  minShare?: number
  /** Izračunat opis građe pregleda (reviewMaterialLine), za dio koji opisuje pretragu i odabir. */
  reviewMaterial?: string
  /** Izvori koji nose većinu potpoglavlja plana (dominantSources). */
  dominant?: readonly DominantSource[]
  /** Građa planiranih izvora potpoglavlja kad nijedan nema odlomak punog teksta (partMaterialNote). */
  materialNote?: string
}

/**
 * Potpoglavlje čiji planirani izvori nemaju nijedan odlomak punog teksta (test engina 2026-12-22, strojarstvo 2.11): uputa to
 * kaže izravno, jer su uz njega stajali samo odlomci izvora koje plan ondje ne predviđa.
 */
export function partMaterialNote(withAbstract: readonly string[], bare: readonly string[]): string {
  if (!withAbstract.length && !bare.length) return ''
  const parts = [withAbstract.length ? `${withAbstract.join(', ')}: samo sažetak` : '', bare.length ? `${bare.join(', ')}: ni sažetak ni puni tekst` : ''].filter(Boolean)
  return `GRAĐA OVOG POTPOGLAVLJA: nijedan planirani izvor nema odlomak punog teksta (${parts.join('; ')}). O njima tvrdi samo ono što stoji u izvatku sažetka, pojedinosti koje izvadak ne nosi označi s ${MARKERS.needsSource}, a odlomke ostalih izvora rabi samo gdje govore o istoj temi.`
}

/**
 * Što pisac smije reći o građi pregleda. Broj, vrste i razdoblje izvora ne idu u uputu: poznat je samo cijeli popis projekta, a rad
 * citira dio (sudac 2026-12-24: "Građu čini 30 izvora" uz 22 citirana). Točne podatke daje provjera nakon pisanja (self-report.ts).
 * Ni zapis pretrage (baze, pojmovi, datum) ne putuje uz zadatak.
 */
export function reviewMaterialLine(total: number, read: number): string {
  if (!total) return ''
  const partly = read < total ? ' Puni tekst nema svaki izvor: napiši kao granicu da je dio čitan samo kao sažetak i ne tvrdi da su takvi izvori izostavljeni.' : ''
  return `GRAĐA PREGLEDA: opiši je riječima, prema izvorima čiju građu ovdje vidiš. Ukupan broj izvora, broj po vrstama i razdoblje objave ne navodi, jer se zna tek kad je rad napisan koje je izvore citirao.${partly} Postupak pretrage nije u građi: ne navodi baze, pojmove, datum ni broj pregledanih zapisa kao da su poznati, nego opiši kriterije koje građa pokazuje. U RUČNO PROVJERI traži da student upiše gdje je i kojim pojmovima tražio i koliko izvora rad citira.`
}

/** Izvor s punim tekstom koji plan dodjeljuje većini potpoglavlja s izvorima. */
export interface DominantSource { key: string; parts: number; total: number }
/** Toliki udio potpoglavlja na jednom izvoru čini rad prepričavanjem tog izvora. */
const DOMINANT_SHARE = 0.6
const DOMINANT_MIN_PARTS = 5

/** Test engina 2026-12-22 (strojarstvo): jedan članak nosio je 88 od 118 citata, a ni plan ni tekst to nisu rekli. */
export function dominantSources(plan: Pick<AutopilotPlan, 'chapters'> | null | undefined): DominantSource[] {
  const parts = (plan?.chapters ?? []).flatMap((chapter) => (chapter.subchapters ?? []).map((sub) => new Set(sub.sources.map((item) => item.replace(/^\[|\]$/g, ''))))).filter((set) => set.size > 0)
  if (parts.length < DOMINANT_MIN_PARTS) return []
  const count = new Map<string, number>()
  for (const set of parts) for (const key of set) count.set(key, (count.get(key) ?? 0) + 1)
  return [...count].filter(([key, n]) => /^I\d+$/.test(key) && n / parts.length >= DOMINANT_SHARE).map(([key, n]) => ({ key, parts: n, total: parts.length }))
}

const dominantLine = (items: readonly DominantSource[]): string => `OSLONAC NA JEDAN IZVOR: ${items.map((item) => `${item.key} nosi ${item.parts} od ${item.total} potpoglavlja plana`).join('; ')}. Isti izvor u odlomku citiraj jednom, uz prvu tvrdnju iz njega, i ponovno samo uz brojku ili doslovni navod. Tvrdnju koju nosi i drugi izvor iz građe citiraj i njime, a sud koji dolazi samo iz tog izvora pripiši mu imenom. U RUČNO PROVJERI dodaj redak: rad se pretežno oslanja na jedan izvor, treba pribaviti još jedan o istoj temi.`

const VISUAL_KIND = /^\s*(tablic[aeiu]|grafikon\w*|slik[aeiu]|shem[aeiu]|dijagram\w*|karta|karte|table|chart|figure|diagram|map)\b[\s\d.]*[:\-]?\s*/i
const visualKindOf = (word: string): string => { const w = word.toLowerCase(); return /^tabl/.test(w) ? 'tablica' : /^(grafikon|chart)/.test(w) ? 'grafikon' : /^(slik|figure)/.test(w) ? 'slika' : /^shem/.test(w) ? 'shema' : /^(dijagram|diagram)/.test(w) ? 'dijagram' : 'karta' }
const VISUAL_NAME: Record<string, string> = { tablica: 'Tablica', grafikon: 'Grafikon', slika: 'Slika', shema: 'Shema', dijagram: 'Dijagram', karta: 'Karta' }

/**
 * Redni brojevi prikaza kroz cijeli rad (jedna numeracija po vrsti, redom poglavlja plana). Model ih ne smije sam
 * nabrajati: svako poglavlje je zaseban poziv pa bi inače svako počelo od "Tablica 1" (dvije "Tablice 1" u radu).
 * `before` je koliko je prikaza svake vrste planirano u ranijim poglavljima.
 */
export function numberedVisuals(plan: Pick<AutopilotPlan, 'chapters'>, chapter: Pick<PlanChapter, 'visuals'> | null | undefined): { lines: string[]; before: string; drawn: Array<DiagramKind | ChartKind> } {
  const counters = new Map<string, number>()
  let out: { lines: string[]; before: string; drawn: Array<DiagramKind | ChartKind> } | null = null
  for (const item of plan.chapters) {
    const before = [...counters.entries()].filter(([, n]) => n > 0).map(([kind, n]) => `${VISUAL_NAME[kind] ?? kind} 1${n > 1 ? ` do ${n}` : ''}`).join(', ')
    const drawn: Array<DiagramKind | ChartKind> = []
    const lines = (item.visuals ?? []).map((visual) => {
      const match = VISUAL_KIND.exec(visual)
      if (!match) return visual
      const description = visual.slice(match[0].length).trim()
      const drawing = drawnKind(visualKindOf(match[1]), description)
      if (drawing) drawn.push(drawing)
      // Prikaz koji crta Katedra broji se pod nazivom koji mu daje izvoz (Dijagram, Grafikon).
      const kind = drawing ? (isChart(drawing) ? 'grafikon' : 'dijagram') : visualKindOf(match[1])
      const next = (counters.get(kind) ?? 0) + 1
      counters.set(kind, next)
      return `${VISUAL_NAME[kind] ?? match[1]} ${next}: ${(drawing ? description.replace(/,?\s*(?:student\s+crta|crta\s+student|student\s+izrađuje)(?:\s+prema\s+[^,;]*)?/giu, '') : description) || '(opis prema planu)'}${drawing ? ` (${drawing})` : ''}`
    })
    if (item === chapter) out = { lines, before, drawn }
  }
  return out ?? { lines: [...(chapter?.visuals ?? [])], before: '', drawn: [] }
}

/** Tehnički crtež i fotografiju daje student; shema postupka, podjele ili odnosa samo su nazivi i veze, pa je crta Katedra. */
const TECHNICAL_DRAWING = /crtež|nacrt|presjek|tlocrt|sklop|dijelov|građ[aeiu]\b|geometrij|dimenzij|električn|spoja|spajanj|instalacij|postav|konstrukcij|fotograf|snimk|mjest[oa] ošteć/i
const CONCEPT_KIND: ReadonlyArray<readonly [DiagramKind, RegExp]> = [
  ['matrica', /matri[cx]|swot|2\s*[x×]\s*2/i],
  ['crta', /vremensk|kronolo|povijesn|timeline|chronolog/i],
  ['tijek', /\bput (?:od|do|prema)\b|lanac|mehaniz|prijenos|tijek|korac|koraka|postup|proces|faz[aeiou]|redoslijed|slijed|algorit|tok\b|process|steps?\b|stages?\b|flowchart/i],
  ['hijerarhija', /hijerarh|podjel|vrst[ae]|razvrsta|klasifik|ustroj|organizacij|razin|hierarch|typolog|levels?\b/i],
  ['uzrok', /uzro|posljedic|utjec|odnos|vez[aeiu]\b|povezan|konceptual|model|cause|effect|relationship|conceptual/i],
]
/** Vremenska crta i matrica uvijek su pojmovni prikazi; "vremenska crta građe" govori o izvorima, a ne o građi stroja. */
const ALWAYS_CONCEPT = /vremensk\w* crt|kronolo|timeline|swot/i
const CHART_DRAWN = /stupčast|stupac|stupc|linijsk|krivulj|\bbar chart|\bline (?:chart|graph)/i

/** Vrsta prikaza koju Katedra crta iz redaka teksta, ili null kad prikaz daje student. */
export function drawnKind(kind: string, description: string): DiagramKind | ChartKind | null {
  if (kind === 'grafikon' || (kind === 'slika' && CHART_DRAWN.test(description))) return /linijsk|krivulj|kroz (?:godin|vrijeme)|kretanj|line (?:chart|graph)|over time/i.test(description) ? 'linija' : 'stupci'
  if ((kind !== 'shema' && kind !== 'dijagram') || (TECHNICAL_DRAWING.test(description) && !ALWAYS_CONCEPT.test(description))) return null
  // Shema koja nije tehnički crtež ne smije ostati prazan natpis: usporedba se crta kao podjela, sve ostalo kao veze pojmova.
  return CONCEPT_KIND.find(([, pattern]) => pattern.test(description))?.[0] ?? (/usporedb|comparison/i.test(description) ? 'hijerarhija' : 'uzrok')
}
const isChart = (kind: DiagramKind | ChartKind): kind is ChartKind => kind === 'stupci' || kind === 'linija'

/** Oblik retka za prikaze koje crta Katedra; isti zapis čita rukopis (diagrams.ts, charts.ts). */
function drawnLine(kinds: ReadonlyArray<DiagramKind | ChartKind>): string {
  const used = [...new Set(kinds)]
  return [
    'PRIKAZI KOJE CRTA KATEDRA: prikaz s vrstom u zagradi ne ostaje samo natpis. Na njegovu mjestu napiši podatke u ovom obliku, bez praznih redaka unutar prikaza i bez broja u natpisu; u rečenicama ga zovi brojem iz popisa.',
    ...used.map((kind) => (isChart(kind)
      ? `Grafikon (${kind}): natpis\n| Kategorija | Naziv niza i jedinica |\n| naziv | broj |\nIzvor: autorov izračun ili citat\n(brojevi su samo oni iz proračuna rada, ranijih rezultata ili građe)`
      : `Dijagram (${kind}): natpis\n| prvo polje | drugo polje |\nIzvor: izradio autor, ili "prema" i citat\n(${DIAGRAM_SHAPE[kind]}; samo pojmovi i veze koje nosi tekst ovog dijela)`)),
  ].join('\n')
}

/** Koliko ranijih rezultata treba dio: teorija samo pojmove, dijelovi koji zaključuju najviše. */
const CARRIED_BUDGET: Partial<Record<string, number>> = { teorija: 1_500, pregled_literature: 1_500, metodologija: 4_000, razrada: 6_000 }

function carriedInstruction(role: SectionRole | undefined): string {
  const closing = role === 'zakljucak'
    ? ' Odgovor na istraživačko pitanje u zaključku nose glavni rezultati odavde: navedi one bez kojih odgovor nema mjeru (najviše šest vrijednosti, kriterija ili presuda), i ne uvodi nijedan nov.'
    : role === 'analiza' || role === 'rasprava' ? ' Tumačenje polazi od ovih rezultata, a ne od procjene; novi izračun iz njih pokaži i reci iz kojih je vrijednosti izveden.' : ''
  return `RANIJI REZULTATI RADA (kod ih je doslovno prepisao iz već napisanih dijelova; u uglatoj zagradi je mjesto): brojku, jedinicu, naziv, kriterij i presudu prepiši točno odavde, ne računaj ih ponovno i ne zaokružuj drukčije bez riječi "oko" ili "približno". Kad se na njih pozivaš, reci gdje stoje (tablica ili potpoglavlje). Ne prepisuj cijele tablice ni rečenice.${closing}`
}

/** Dijelovi u kojima se vlastiti rezultat uspoređuje s izvorom. */
const SOURCE_CONFLICT_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['razrada', 'analiza', 'rezultati', 'rasprava'])
const SOURCE_CONFLICT_LINE = 'NESLAGANJE S IZVOROM: kad se rezultat, izraz ili podatak rada ne slaže s izvorom, ili izvor proturječi sam sebi, reci to u tekstu: što navodi izvor, što daje provjera i koja vrijednost dalje vrijedi u radu. Ne prepisuj vrijednost izvora kao potvrdu i ne prešuti razliku.'

const IMPLICATION_PART = /implikacij|preporuk|rasprav/i

/** Nosi li uvjetne implikacije drugi dio plana: drugo poglavlje ili drugo potpoglavlje istog poglavlja od onog koje se piše. */
function implicationsElsewhere(plan: AutopilotPlan | null | undefined, own: PlanChapter | null | undefined, part?: number): boolean {
  if (plan?.chapters.some((chapter) => chapter !== own && (chapter.role === 'rasprava' || /rasprav/i.test(chapter.title) || chapter.subchapters?.some((sub) => IMPLICATION_PART.test(sub.title))))) return true
  const current = part ? own?.subchapters?.[part - 1] : undefined
  return Boolean(current && !IMPLICATION_PART.test(current.title) && own?.subchapters?.some((sub) => IMPLICATION_PART.test(sub.title)))
}

/** Dijelovi koji bi mogli tvrditi da je istraživanje provedeno; teorija i pregled literature govore o tuđem. */
const NO_CONDUCTED_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['uvod', 'cilj', 'metodologija', 'razrada', 'analiza', 'rezultati', 'rasprava', 'zakljucak'])

/** Uputa za nacrt jednog poglavlja: teza i pitanje iz plana, plan za ovo poglavlje, kraj prethodnog poglavlja. */
export function buildChapterInstruction({ base, plan, section, previous, spec, sections, limits = FULL_LIMITS, part, revision, decisions = [], carried = [], hasData = false, dataDisplays = false, legal = false, theoretical: nonDraft, uncovered = [], materialNote = '', supportedWords = null, minShare = 0, dominant = [], reviewMaterial = '' }: ChapterInstructionInput): string {
  const parts = [base]
  const specLines = spec ? formatSpecForSection(spec, section, sections) : []
  if (plan) {
    const psychology = spec?.branch === 'psihologija' && spec.method?.kind === 'empirijski'
    // Teza iz uvoda rukopisa već stoji u briefu i ona vrijedi: druga formulacija iz plana dala bi modelu dvije teze.
    const introThesis = base.includes('TEZA I PITANJE (iz uvoda rukopisa')
    if (plan.thesis && !introThesis) parts.push(psychology ? `GLAVNO OČEKIVANJE RADA (iz plana; u tekstu je to hipoteza uz problem, nikad "teza"): ${planThesis(plan.thesis)}` : `TEZA RADA (iz plana, provlači se kroz poglavlja): ${planThesis(plan.thesis)}`)
    if (plan.question && !(introThesis && base.includes(plan.question))) parts.push(`ISTRAŽIVAČKO PITANJE: ${plan.question}`)
    const outline = outlineLabels(plan.chapters.map((item) => item.title), plan.chapters.map((item) => item.role)).join('; ')
    if (outline && limits.planChars > 0) parts.push(`PLAN POGLAVLJA: ${clip(outline, limits.planChars)}`)
    const chapter = planChapterFor(plan, section)
    if (chapter) {
      // Zaključak ne uvodi nove izvore: planirani izvor kojeg nema u ranijim poglavljima ne ide u uputu.
      const fresh = new Set(chapter.role === 'zakljucak' ? newConclusionSources(plan) : [])
      const carried = (items: readonly string[]) => items.filter((item) => !fresh.has(item.replace(/^\[|\]$/g, '')))
      parts.push(`Plan za ovo poglavlje: ${chapter.content || (legal ? legalRoleContent(chapter.role, ROLE_CONTENT[chapter.role]) : roleContentForData(chapter.role, ROLE_CONTENT[chapter.role], hasData, spec?.method?.design, nonDraft ?? spec?.method?.kind === 'teorijski'))}`)
      if (chapter.subchapters?.length && limits.planChars > 0) {
        const subs = chapter.subchapters.map((sub, index) => `${index + 1}. ${sub.title}${sub.words > 0 ? ` (najviše ${sub.words} riječi)` : ''}: ${sub.content}${carried(sub.sources).length ? ` [izvori: ${carried(sub.sources).join(', ')}]` : ''}`)
        parts.push(`Potpoglavlja prema planu (redom): ${clip(subs.join(' | '), limits.planChars)}`)
      }
      if (carried(chapter.sources ?? []).length && limits.planChars > 0) parts.push(`Planirani izvori poglavlja (ključevi iz popisa izvora${chapter.role === 'zakljucak' ? '; već citirani u ranijim poglavljima, novih nema' : ''}): ${carried(chapter.sources ?? []).join(', ')}`)
      if (chapter.visuals.length && limits.planChars > 0 && !(dataDisplays && (chapter.role === 'rezultati' || chapter.role === 'analiza'))) {
        const numbered = numberedVisuals(plan, chapter)
        // Isti raspored kao pri izboru odlomaka: građa tablice i nalog da se napiše stižu u isto potpoglavlje.
        const here = part ? visualsByPart(chapter)[part - 1] ?? [] : []
        const ownLines = numbered.lines.filter((_, index) => here.includes(chapter.visuals[index]))
        const placed = part ? (ownLines.length ? `ovdje donesi: ${ownLines.map((line) => line.split(':')[0]).join(', ')}; ostale pripadaju drugim potpoglavljima; ` : 'nijedan nije raspoređen ovom potpoglavlju, donesi ga samo kad mu građa ovdje pripada; ') : ''
        parts.push(`Planirani prikazi u ovom poglavlju (${placed}tablicu ispuni podacima iz građe ili proračuna, a redak ili stupac za koji građa nema podatka izostavi umjesto prazne ćelije, a za shemu, sliku i kartu napiši natpis i redak izvora, jer ih crta student, i u RUČNO PROVJERI zapiši da prikaz treba nacrtati; svaki prikaz spomeni brojem u rečenici prije nego što se pojavi i reci što se iz njega čita; ne izmišljaj podatke; redni brojevi vrijede za cijeli rad, ne mijenjaj ih i ne počinji numeraciju ispočetka${numbered.before ? `; ranija poglavlja već nose ${numbered.before}` : ''}): ${clip(numbered.lines.join('; '), limits.planChars)}`)
        if (numbered.drawn.length) parts.push(drawnLine(numbered.drawn))
      }
      if (chapter.pages > 0 && !specLines.length) parts.push(`Opseg prema planu: oko ${chapter.pages} ${chapter.pages === 1 ? 'stranice' : 'stranica'} (oko ${pagesToWords(chapter.pages)} riječi).`)
      if (chapter.pages > 0 && !chapter.subchapters?.length) parts.push(`ČVRSTA GRANICA OPSEGA: najviše ${chapterHardCap(chapter.pages, spec, section, sections)} riječi proze; tekst iznad granice se skraćuje.`)
    }
  }
  parts.push(...(spec && !specLines.length ? specProfileLines(spec, sectionRole(section.title, section.kind, spec.discipline)) : specLines))
  // Uvjet NACRT BEZ PODATAKA vrijedi i pri pisanju poglavlja, ne samo u planu (UNIZD: poglavlja su pisala kao da nalazi postoje).
  const chapterRole = planChapterFor(plan, section)?.role
  const theoretical = nonDraft ?? spec?.method?.kind === 'teorijski'
  // Prednost: podaci studenta, pravni rad, teorijski rad, nacrt bez podataka.
  if (!hasData && chapterRole) parts.push(...(legal ? legalChapterLines(chapterRole) : noDataChapterLines(chapterRole, section.title, theoretical, implicationsElsewhere(plan, planChapterFor(plan, section), part), spec?.method?.design)))
  if (!hasData && !legal && chapterRole && NO_CONDUCTED_ROLES.has(chapterRole)) {
    if (theoretical) parts.push(NO_OWN_RESEARCH_LINE)
    else if (spec?.method?.design !== 'tehnicki') parts.push(NOT_CONDUCTED_LINE)
  }
  if (reviewMaterial) parts.push(reviewMaterial)
  if (dominant.length) parts.push(dominantLine(dominant))
  if (decisions.length) parts.push(`MEMORIJA RADA (odluke iz ranijih poglavlja):\n${decisions.map((line) => `- ${line}`).join('\n')}`)
  const sub = part ? planChapterFor(plan, section)?.subchapters?.[part - 1] : undefined
  const earlier = carriedBlock(carried, Math.min(limits.carriedChars ?? FULL_LIMITS.carriedChars, CARRIED_BUDGET[chapterRole ?? ''] ?? FULL_LIMITS.carriedChars), previous?.text && limits.previousChars > 0 ? previous.text.slice(-limits.previousChars) : '')
  if (earlier) parts.push(`${carriedInstruction(chapterRole)}\n${fenceData('raniji rezultati rada', earlier)}`)
  if (!legal && (earlier || spec?.method?.design === 'tehnicki') && chapterRole && SOURCE_CONFLICT_ROLES.has(chapterRole)) parts.push(SOURCE_CONFLICT_LINE)
  if (part && sub) {
    const fresh = new Set(chapterRole === 'zakljucak' && plan ? newConclusionSources(plan) : [])
    parts.push(subchapterInstruction(part, planChapterFor(plan, section)?.subchapters?.length ?? part, { ...sub, sources: sub.sources.filter((item) => !fresh.has(item.replace(/^\[|\]$/g, ''))) }, {
      intro: chapterRole === 'uvod' && !(spec?.branch === 'psihologija' && !theoretical) ? introElementsByPart(planChapterFor(plan, section)?.subchapters ?? [])[part - 1] ?? [] : null,
      uncovered,
      materialNote,
      supportedWords,
      minShare,
      draft: !hasData && !legal && !theoretical && spec?.method?.design !== 'tehnicki' && Boolean(chapterRole && NO_DATA_DRAFT_ROLES.has(chapterRole)),
    }))
  }
  if (part && sub && revision?.findings.length) parts.push(revisionInstruction(revision))
  // slice(-0) bi vratio cijeli tekst: proračun 0 znači bez prethodnog poglavlja.
  const previousTail = previous?.text && limits.previousChars > 0 ? previous.text.slice(-limits.previousChars) : ''
  const previousLabel = part && part > 1 ? 'Prethodni dio ovog poglavlja' : 'Prethodno poglavlje'
  if (previous && previousTail.trim()) parts.push(`${previousLabel} ("${previous.title}") završava ovako, nastavi tonom i terminologijom bez ponavljanja:\n${fenceData(part && part > 1 ? 'kraj prethodnog dijela' : 'kraj prethodnog poglavlja', previousTail)}`)
  return parts.join('\n\n')
}

/**
 * Tvrda granica poglavlja pisanog u cjelini, iz istog izvora kao granica izlaza (chapterWordCeiling): dio
 * specifikacije ima prednost pred stranicama iz plana, pa granica nikad nije ispod cilja specifikacije.
 */
function chapterHardCap(pages: number, spec: PaperSpec | null | undefined, section: ChapterInstructionInput['section'], sections: ChapterInstructionInput['sections']): number {
  const match = spec ? specSectionFor(spec, section, sections) : null
  return match && match.wordTarget ? Math.max(match.wordMax, match.wordTarget) : pagesToWords(pages)
}

/** pisanje.md §1.2: jedno potpoglavlje po ciklusu. Naslov upisuje determinističko slaganje, ne model. */
const INTRO_ELEMENTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['kontekst i relevantnost', /kontekst|relevantn|pozadin/],
  ['istraživačko pitanje', /pitanj/],
  ['cilj', /\bcilj/],
  ['teza', /\bteza|\btezu|\btezi|\btezom/],
  ['metoda (pristup i građa)', /metod|pristup|gradj|grada|korpus/],
  ['pregled strukture', /struktur|pregled rada/],
]

/** Elementi uvoda koje potpoglavlje nosi, iz njegova naslova i opisa; prazno kad se nijedan ne prepoznaje. */
export function introElementsOf(sub: Pick<PlanSubchapter, 'title' | 'content'>): string[] {
  const folded = `${sub.title} ${sub.content}`.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const byTitle = INTRO_ELEMENTS.filter(([, pattern]) => pattern.test(sub.title.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[\u0300-\u036f]/g, ''))).map(([name]) => name)
  if (byTitle.length) return byTitle
  return INTRO_ELEMENTS.filter(([, pattern]) => pattern.test(folded)).map(([name]) => name)
}

/**
 * Elementi uvoda podijeljeni potpoglavljima bez ponavljanja: element pripada prvom potpoglavlju koje ga ima u naslovu, a
 * bez takvog prvom koje ga ima u opisu. Prije su 1.1 i 1.2 oba dobila istraživačko pitanje.
 */
export function introElementsByPart(subs: ReadonlyArray<Pick<PlanSubchapter, 'title' | 'content'>>): string[][] {
  const inTitle = subs.map((sub) => introElementsOf({ title: sub.title, content: '' }))
  const all = subs.map((sub) => [...new Set([...introElementsOf({ title: sub.title, content: '' }), ...introElementsOf({ title: '', content: sub.content })])])
  const owner = (name: string): number => { const at = inTitle.findIndex((list) => list.includes(name)); return at >= 0 ? at : all.findIndex((list) => list.includes(name)) }
  const parts = subs.map((_sub, index) => INTRO_ELEMENTS.map(([name]) => name).filter((name) => owner(name) === index))
  // Kontekst kojeg plan ne imenuje nosi prvo potpoglavlje kad mu drugi element nije dodijeljen.
  if (parts.length && !parts[0].length && owner(INTRO_ELEMENTS[0][0]) < 0) parts[0] = [INTRO_ELEMENTS[0][0]]
  return parts
}

/** Potpoglavlje koje nosi tablicu (operacionalizacija, plan analize): tablica se ne broji u riječi proze. */
const TABLE_SUBCHAPTER = /tablic|operacionalizacij/i

/** Potpoglavlje o pojmovima: razina traži samo sporne pojmove, pa uputa kaže koje se ovdje definiraju. */
const DEFINITION_SUBCHAPTER = /(^|\s)(pojam|pojmov|definicij|određenje)/i

/**
 * Cilj potpoglavlja je njegov planirani opseg (zbroj ciljeva potpoglavlja jednak je opsegu poglavlja), granica je isti broj;
 * prije je cilj bio 90 % planiranog, pa je zbroj ostajao ispod cilja poglavlja. Donja granica 90 % sprječava preskakanje.
 */
export const SUBCHAPTER_FLOOR_SHARE = 0.9

function subchapterInstruction(part: number, total: number, sub: PlanSubchapter, { intro = null, draft = false, uncovered = [], materialNote = '', supportedWords = null, minShare = 0 }: { intro?: readonly string[] | null; draft?: boolean; uncovered?: readonly string[]; materialNote?: string; supportedWords?: number | null; minShare?: number } = {}): string {
  // Jedno pravilo opsega: građa određuje cilj, a raspon rada donju granicu.
  const least = Math.min(sub.words, Math.ceil((sub.words * minShare) / 10) * 10)
  const aim = supportedWords === null ? sub.words : Math.max(supportedWords, least)
  const elements = intro ?? []
  const structure = elements.includes('pregled strukture')
  const withTable = TABLE_SUBCHAPTER.test(`${sub.title} ${sub.content}`)
  return [
    `PISANJE PO POTPOGLAVLJU (${part}. od ${total}): napiši SAMO potpoglavlje "${sub.title}"${sub.words > 0 ? ` (najviše ${sub.words} riječi proze)` : ''}.`,
    sub.words > 0 ? `ČVRSTA GRANICA OPSEGA: najviše ${sub.words} riječi proze${uncovered.length ? `. Donje granice nema: građa ne spominje predmet potpoglavlja (${uncovered.join(', ')}), pa napiši samo ono što građa nosi i što nedostaje označi s ${MARKERS.needsSource}, makar tekst bio znatno kraći` : draft ? '. Donje granice nema: dio nosi opis postupka, pa stani kad je postupak opisan i ne puni tekst' : supportedWords !== null && supportedWords < sub.words * SUBCHAPTER_FLOOR_SHARE ? `. Građa ovog potpoglavlja nosi oko ${supportedWords} riječi: ${aim > supportedWords ? `ciljaj na ${aim}, najmanje što dopušta raspon rada, uz usporedbu i tumačenje iste građe` : 'toliko je i dosta, donje granice nema'}, a razliku ne nadoknađuj ponavljanjem ni općim rečenicama; u RUČNO PROVJERI dodaj redak da dio treba još jedan izvor` : `, a ciljaj na ${sub.words} (ne ispod ${Math.max(1, Math.round(sub.words * SUBCHAPTER_FLOOR_SHARE))}): zbroj potpoglavlja je opseg poglavlja, pa preniska duljina ostavlja poglavlje ispod cilja`}. Naslovi, retci tablice i tekst fusnota ne broje se u riječi proze${withTable ? ' (tablica je dodatak proze, ne njezin dio)' : ''}. Ova granica vrijedi ispred opsega poglavlja i spec. Tekst iznad granice se skraćuje, pa ne prelazi.` : '',
    `Što ide unutra: ${(sub.content || 'prema planu poglavlja').replace(/[.!?…\s]+$/u, '')}.`,
    sub.sources.length ? `Planirani izvori ovog potpoglavlja (ključevi iz popisa izvora): ${sub.sources.join(', ')}.` : '',
    materialNote,
    ...(intro ? [`ELEMENTI UVODA U OVOM DIJELU: ${elements.length ? elements.join(', ') : 'oni koje opisuje potpoglavlje'}; ostale elemente uvoda nose drugi dijelovi i ovdje ih ne piši, ni kad ih opis iznad spominje.`] : []),
    DEFINITION_SUBCHAPTER.test(sub.title) ? 'DEFINICIJE: ovdje definiraj samo pojmove koje imenuje plan (sporne, uže korištene ili različito shvaćene) i reci zašto rad bira to značenje; standardne pojmove struke ne definiraj.' : '',
    'Opseg poglavlja naveden gore je zbroj svih potpoglavlja; ovaj poziv piše samo opseg ovog potpoglavlja.',
    `Naslov potpoglavlja ("${sub.title}") i naslov poglavlja u tekst rada umeće sustav iznad tvog teksta: ne piši ga ni u kojem obliku i ne počinji prvu rečenicu njegovim ponavljanjem, nego sadržajem.`,
    structure
      ? 'Ne sažimaj sadržaj drugih potpoglavlja i ne ponavljaj ono što je već napisano u prethodnom dijelu. Jedina dopuštena najava drugih dijelova je element "pregled strukture": za svako poglavlje rada, redom, jedna do dvije rečenice o tome što nosi i kako služi pitanju.'
      : 'Ne najavljuj ni ne sažimaj druga potpoglavlja i ne ponavljaj ono što je već napisano u prethodnom dijelu.',
  ].filter(Boolean).join('\n')
}

/**
 * Ciljana revizija (katedra-pkg rad-orchestrator: ciljani zahvat, ne slijepo ponovno pisanje; pisanje.md §4). Nalazi
 * i prethodni tekst su podaci. Server prihvaća reviziju samo ako verify-rewrite potvrdi da nije izgubljena nijedna
 * brojka, citat ni oznaka osim onih koje nalaz izričito označava; inače ostaje prethodni tekst.
 */
function revisionInstruction(revision: { findings: readonly string[]; previous: string }): string {
  const previous = revision.previous.trim()
  return [
    'CILJANA REVIZIJA: prethodni pokušaj ovog potpoglavlja imao je blokirajuće nalaze s popisa ispod. Ostala potpoglavlja ostaju kakva jesu.',
    previous
      ? 'Prepiši ovo potpoglavlje tako da riješiš SAMO te nalaze. Zadrži sadržaj, redoslijed tvrdnji, brojke, citate (autor, godina, stranica) i oznake [TREBA IZVOR] i [PROVJERI STR.]; mijenjaj brojku samo kad je nalaz izričito označava kao pogrešnu.'
      : 'Potpoglavlje u prethodnom pokušaju nije napisano: napiši ga sada prema planu.',
    ...(previous ? ['Zadrži isti broj odlomaka i iste odlomke redom; ne dodaj nove tvrdnje ni izvore.'] : []),
    'Vrati cijelo potpoglavlje bez naslova, bez komentara i bez objašnjenja što si promijenio.',
    '',
    fenceData('nalazi prethodnog pokušaja', revision.findings.map((finding, index) => `${index + 1}. ${finding}`).join('\n')),
    ...(previous ? ['', fenceData('prethodni tekst potpoglavlja', previous)] : []),
  ].join('\n')
}

/** Uputa za jedan prolaz skraćivanja (lib/agents/length-budget): izlaz je kraći tekst s istim citatima, brojkama i oznakama. */
export function buildShortenInstruction(ceiling: number, words: number): string {
  return [
    `SKRAĆIVANJE, jedan prolaz: označeni tekst ima ${words} riječi (bez teksta fusnota ^[...], koji se ne broji), a smije imati NAJVIŠE ${ceiling}. Skrati ga na oko ${Math.max(1, Math.round(ceiling * 0.95))} riječi bez gubitka citata i oznaka.`,
    'Izbaci ponavljanja, najave i sažimanja, nabrajanja primjera i sporedne rečenice; spoji rečenice. Redoslijed tvrdnji i teza ostaju.',
    'Zadrži SVAKI citat (autor, godina, stranica), svaku brojku i svaku oznaku [TREBA IZVOR] i [PROVJERI STR.]; ne dodaj nove tvrdnje ni izvore, ne mijenjaj naslove.',
    'Vrati samo skraćeni tekst, bez komentara i bez objašnjenja što si izbacio.',
  ].join('\n')
}

/**
 * Uputa za jedan ciljani mehanički popravak (RP7, rad-orchestrator kategorija `mehanicko`). Nalazi su podaci iz
 * determinističkih provjera; popravak koji izgubi brojku, citat, oznaku ili naslov server odbija (verify-rewrite).
 */
export function buildFixInstruction(findings: readonly string[]): string {
  return [
    'MEHANIČKI POPRAVAK, jedan prolaz: u označenom tekstu popravi SAMO nalaze s popisa ispod. Ništa drugo ne prepravljaj.',
    'Ne mijenjaj nijednu brojku, citat (autor, godina, stranica), oznaku [TREBA IZVOR] ili [PROVJERI STR.], naslov ni natpis prikaza.',
    'Zadrži isti broj odlomaka i iste odlomke redom; ne dodaj nove tvrdnje, izvore ni vezne riječi radi dojma povezanosti.',
    'Napomena autoru ne stoji u tekstu rada: ukloni je iz rečenice, a ono što traži provjeru ostaje samo kao fiksna oznaka koja već stoji u tekstu.',
    'Vrati cijeli označeni tekst s popravcima, bez komentara, bez naslova iznad i bez objašnjenja što si promijenio.',
    '',
    fenceData('nalazi za popravak', findings.map((finding, index) => `${index + 1}. ${finding}`).join('\n')),
  ].join('\n')
}



/** Zadani opseg sažetka kad specifikacije nema; s njom vrijedi samo specifikacija (jedan izvor istine za riječi). */
const FALLBACK_ABSTRACT_WORDS = 'oko 150 do 250 riječi'

/** Traži li profil ili specifikacija ključne riječi uz sažetak (pravilo profila ili obvezni dio izvan plana). */
function keywordsRequirement(spec: PaperSpec | null | undefined): string | null {
  const range = spec?.writing?.keywords ?? spec?.writingDraft?.keywords
  if (range && (range.min || range.max)) {
    return range.min && range.max ? (range.min === range.max ? `${range.min}` : `${range.min} do ${range.max}`) : range.min ? `najmanje ${range.min}` : `najviše ${range.max}`
  }
  return spec?.abstract?.keywords || spec?.sections.some((item) => item.role === 'kljucne_rijeci') ? '' : null
}

/** Broj odlomaka sažetka: profil iz Lekte ima prednost pred općim pravilom. */
function abstractParagraphs(spec: PaperSpec | null | undefined): string {
  return spec?.abstract?.singleParagraph ? 'točno jedan odlomak' : 'jedan do dva odlomka'
}

/** Uputa za sažetak: piše se zadnji, samo iz gotovih poglavlja. */
const SUMMARY_CARRIED = 3_500
export function buildSummaryInstruction({ plan, body, spec, bodyChars = FULL_LIMITS.bodyChars, carried = [], carriedChars = FULL_LIMITS.carriedChars, hasData = false, technical = false, review = false }: { plan?: AutopilotPlan | null; body: BodyText[]; spec?: PaperSpec | null; bodyChars?: number; carried?: readonly CarriedItem[]; carriedChars?: number; hasData?: boolean; technical?: boolean; review?: boolean }): string {
  // Poglavlja se skraćuju po sredini, a baš ondje stoje rezultati: dulji rad bez ovoga gubi brojke u sažetku.
  const whole = body.reduce((sum, item) => sum + item.text.length, 0) <= bodyChars
  const results = whole ? '' : carriedBlock(carried, Math.min(carriedChars, SUMMARY_CARRIED))
  const hypotheses = spec?.branch === 'psihologija' && spec.method?.kind === 'empirijski'
  const abstract = spec?.sections.find((item) => item.role === 'sazetak')
  const size = abstract ? `oko ${abstract.wordTarget} riječi, raspon ${abstract.wordMin} do ${abstract.wordMax}` : FALLBACK_ABSTRACT_WORDS
  const keywords = keywordsRequirement(spec)
  const keywordsLine = keywords === null
    ? 'Piši samo tekst sažetka, bez naslova i bez ključnih riječi.'
    : `Iza teksta sažetka, u zasebnom retku, navedi ključne riječi (${keywords ? `${keywords}, ` : ''}odvojene zarezom, u retku koji počinje "Ključne riječi:"); ključne riječi ne ulaze u opseg sažetka. Inače piši samo tekst sažetka, bez naslova.`
  return [
    `Napiši sažetak rada (${size}, ${abstractParagraphs(spec)}, bez citata i bez novih tvrdnji) isključivo iz poglavlja ispod. ${summaryContentLine(hasData, technical, { review, hypotheses })} Ako nešto nije u poglavljima, ne dodaj to. ${keywordsLine}`,
    `Rad ima ${body.length} ${body.length === 1 ? 'poglavlje' : 'poglavlja'} (${clip(body.map((item) => item.title).join('; '), 2_000)}); sažetak ne smije tvrditi ništa što tijelo rada ne nosi. Literatura nije poglavlje koje se piše: popis se generira iz citiranih izvora, pa je ne ubrajaj ni ne opisuj.`,
    ...(spec ? profileNoteLines(spec, 'sazetak') : []),
    ...(plan?.thesis ? [`${hypotheses ? 'GLAVNO OČEKIVANJE IZ PLANA (u tekstu je to hipoteza)' : 'TEZA IZ PLANA'}: ${planThesis(plan.thesis)}`] : []),
    ...(plan?.question ? [`ISTRAŽIVAČKO PITANJE IZ PLANA: ${plan.question}`] : []),
    ...(results ? [`GLAVNI REZULTATI RADA (kod ih je doslovno prepisao iz poglavlja): vrijednosti, kriterije i presude u sažetku prepiši točno odavde.\n${fenceData('glavni rezultati rada', results)}`] : []),
    '',
    'POGLAVLJA (nacrti, neka su još bez odluke autora):',
    fenceData('poglavlja rada', fitBody(body, bodyChars) || '[poglavlja izostavljena zbog ograničenja konteksta]'),
  ].join('\n')
}


/**
 * Uputa za engleski Summary: prijevod gotovog sažetka. Engleska varijanta, ne hrvatska pravila: decimalna točka,
 * obične crtice u rasponima ostaju kakve su u izvorniku, bez hrvatske rednične točke uz godine. Teza i pitanje iz
 * plana služe samo za istu terminologiju.
 */
export function buildEnglishSummaryInstruction(croatianSummary: string, options: { plan?: AutopilotPlan | null; spec?: PaperSpec | null } = {}): string {
  const target = options.spec?.sections.find((item) => item.role === 'summary')
  const size = target?.wordTarget ? ` Opseg oko ${target.wordTarget} riječi (raspon ${target.wordMin} do ${target.wordMax}).` : ''
  const keywords = keywordsRequirement(options.spec)
  const keywordsLine = keywords === null ? 'bez naslova i bez ključnih riječi' : 'bez naslova; ključne riječi iz hrvatskog sažetka prevedi u zasebnom retku koji počinje "Keywords:"'
  return [
    `Prevedi ovaj hrvatski sažetak na engleski (Summary). Prevedi samo ono što piše: isti sadržaj, isti redoslijed, bez dodavanja i izostavljanja tvrdnji.${size} Piši samo englesku verziju, ${keywordsLine}.`,
    'Engleski tekst slijedi engleska pravila, ne hrvatska: decimalna točka i zarez za tisućice (1,234.56), godine bez rednične točke (2019, ne "2019."), raspon godina s običnom crticom (2019-2023), ravni dvostruki navodnici, postotak bez razmaka (12%), bez hrvatskih tipografskih konvencija.',
    ...(options.plan?.thesis ? [`TEZA IZ PLANA (samo za jednaku terminologiju, ne dodaj tvrdnje): ${planThesis(options.plan.thesis)}`] : []),
    ...(options.plan?.question ? [`ISTRAŽIVAČKO PITANJE IZ PLANA (samo za jednaku terminologiju): ${options.plan.question}`] : []),
    '',
    `HRVATSKI SAŽETAK:\n${fenceData('hrvatski sažetak', croatianSummary)}`,
  ].join('\n')
}


/** Redak ključnih riječi na jeziku sažetka (oznaka retka na tom jeziku, ne hrvatska). */
const KEYWORDS_LABEL: Record<string, string> = { fr: 'Mots-clés', de: 'Schlüsselwörter', it: 'Parole chiave', es: 'Palabras clave', pt: 'Palavras-chave', ru: 'Ключевые слова' }

/**
 * Uputa za sažetak na jeziku studija (UNIZD: francuski). Zasebna od hrvatskog sažetka: tekst se piše na tom jeziku. Kad
 * hrvatski sažetak postoji, prevodi se (isti sadržaj, ne paralelno pisanje); kad ga još nema (red pisanja), piše se iz
 * poglavlja, isto kao hrvatski, ali na tom jeziku. Teza i pitanje iz plana služe samo za istu terminologiju.
 */
export function buildForeignSummaryInstruction(
  language: StudyLanguage,
  { croatianSummary = '', plan, body = [], spec, bodyChars = FULL_LIMITS.bodyChars, hasData = false, technical = false, review = false }: { croatianSummary?: string; plan?: AutopilotPlan | null; body?: BodyText[]; spec?: PaperSpec | null; bodyChars?: number; hasData?: boolean; technical?: boolean; review?: boolean },
): string {
  const target = spec?.sections.find((item) => item.role === 'sazetak_strani' && foreignAbstractLanguage(item.title)?.code === language.code)
  const size = target?.wordTarget ? ` Opseg oko ${target.wordTarget} riječi (raspon ${target.wordMin} do ${target.wordMax}).` : ''
  const keywords = keywordsRequirement(spec)
  const label = KEYWORDS_LABEL[language.code] ?? 'Keywords'
  const keywordsLine = keywords === null ? 'bez naslova i bez ključnih riječi' : `bez naslova; ključne riječi iz hrvatskog sažetka prevedi u zasebnom retku koji počinje "${label}:"`
  const onlyLanguage = `Jezik teksta je ${language.adjective} (cijeli tekst, ne hrvatski i ne engleski); ${keywordsLine}.`
  const rules = `Tekst slijedi pravopis i tipografiju tog jezika, ne hrvatska pravila; navodnike, URL-ove i DOI-je izvora ne mijenjaj.`
  const terms = [
    ...(plan?.thesis ? [`TEZA IZ PLANA (samo za jednaku terminologiju, ne dodaj tvrdnje): ${planThesis(plan.thesis)}`] : []),
    ...(plan?.question ? [`ISTRAŽIVAČKO PITANJE IZ PLANA (samo za jednaku terminologiju): ${plan.question}`] : []),
  ]
  if (croatianSummary.trim()) {
    return [
      `Prevedi ovaj hrvatski sažetak na ${language.adjective} jezik (sažetak na jeziku studija, jezik teksta: ${language.adjective}). Prevedi samo ono što piše: isti sadržaj, isti redoslijed, bez dodavanja i izostavljanja tvrdnji.${size} ${onlyLanguage}`,
      rules,
      ...terms,
      '',
      `HRVATSKI SAŽETAK:\n${fenceData('hrvatski sažetak', croatianSummary)}`,
    ].join('\n')
  }
  return [
    `Napiši sažetak rada na jeziku studija (${language.adjective}; hrvatski sažetak još ne postoji, pa ga ne prevodiš) isključivo iz poglavlja ispod. ${summaryContentLine(hasData, technical, { review, hypotheses: spec?.branch === 'psihologija' && spec.method?.kind === 'empirijski' })} Oblik: ${abstractParagraphs(spec)}, bez citata i bez novih tvrdnji.${size} ${onlyLanguage}`,
    rules,
    ...terms,
    '',
    'POGLAVLJA (nacrti, neka su još bez odluke autora):',
    fenceData('poglavlja rada', fitBody(body, bodyChars) || '[poglavlja izostavljena zbog ograničenja konteksta]'),
  ].join('\n')
}


export function buildStatementInstruction({ need, evidence, draftedChapters, total, english }: { need: AiStatementNeed; evidence?: string; draftedChapters: number; total: number; english?: boolean }): string {
  return [
    `Napiši kratak PRIJEDLOG izjave o korištenju AI alata za ovaj rad (3 do 5 rečenica, prvo lice, ${english ? 'engleski' : 'hrvatski'}, bez naslova).`,
    `Sadržaj: korišten je Katedrin AI asistent za sadržaj i proces (prijedlozi plana i nacrta poglavlja, provjera potpore citata); nacrta poglavlja uz asistenta ima ${draftedChapters} od ${total}; autor je pročitao, uredio ili odbacio prijedloge i odgovoran je za konačan sadržaj, tvrdnje i izvore.`,
    'Za podatke koje ne znaš (ime i prezime, datum, kolegij, mentor) stavi polja u obliku [DOPUNI: ...]. Ne izmišljaj tekst obrasca fakulteta ni pozivanje na njegove članke.',
    need === 'required'
      ? `Profil fakulteta traži izjavu${evidence ? ` (iz profila: ${evidence})` : ''}. Tvoj tekst je samo podloga: ako fakultet propisuje obrazac, vrijedi njegov.`
      : 'Nije poznato traži li fakultet izjavu. Na kraju dodaj jednu rečenicu u uglatim zagradama: [PROVJERI: traži li fakultet izjavu o korištenju AI alata; ako traži, vrijedi njegov obrazac].',
  ].join('\n')
}


const AUDIT_SCHEMA = `{"summary":"jedna do dvije rečenice ukupne ocjene sadržaja","findings":[{"severity":"kriticno|vazno|sitno","place":"poglavlje i odlomak","quote":"doslovan citat problematičnog mjesta, najviše 200 znakova","note":"što je problem i konkretna preporuka","fix":"mehanicki|treba_autora"}]}`

/** Poruke za "Završni pregled": doktrina review sažeta u jedan poziv (capability contextual_ai). */
export function buildAuditMessages({ manuscript, plan, body, profile, overlay, bodyChars = FULL_LIMITS.bodyChars, pass }: { manuscript: ManuscriptV1; plan?: AutopilotPlan | null; body: BodyText[]; profile?: DoctrineProfileHint | null; overlay?: FacultyOverlay | null; bodyChars?: number; pass?: { scope: 'dio' | 'medjusobni'; text: string } }): Array<{ role: 'user'; content: string }> {
  const lines = [
    'ZAVRŠNI PREGLED (sadržajna recenzija, kao mentor koji poznaje temu). Ne provjeravaš format dokumenta: margine, fontove, stilove, polja, sadržaj, numeraciju ni bibliografsku mehaniku provjerava isključivo Lekta. Ne izdaješ ocjenu usklađenosti ni tehnički rezultat.',
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `VRSTA: ${WORK_TYPE_LABEL[manuscript.workType]}`,
    ...planProfileLines(profile),
    citationDirective(resolveCitationChoice({ profile, student: manuscript.meta?.citationStyle, overlay: overlay?.citation, discipline: disciplineFor(manuscript, profile), unitId: overlay?.unitId || manuscript.meta?.unitId })),
    ...overlayPlanLines(overlay, manuscript.workType, { hasData: hasStudentData(manuscript) }),
    ...(overlay?.houseStyle?.length ? [`KUĆNI STIL USTANOVE (provjeri sadržajno, ne formu dokumenta): ${overlay.houseStyle.join(' ')}`] : []),
    ...(plan?.thesis ? [`TEZA IZ PLANA: ${planThesis(plan.thesis)}`] : []),
    ...(plan?.question ? [`ISTRAŽIVAČKO PITANJE IZ PLANA: ${plan.question}`] : []),
    '',
    'REDOSLIJED PROVJERE:',
    '1. Teza i zatvaranje kruga: postoji li obranjiva teza u uvodu, provlači li se kroz poglavlja, odgovara li zaključak na istraživačko pitanje istim riječima.',
    '2. Vlastiti doprinos naspram deskriptivnosti: ima li rad vlastitu analizu, tablicu ili izračun.',
    '3. Izvori i dokazna potpora: tvrdnje bez izvora, izvori bez citata, brojke koje se ne slažu kroz poglavlja, preostale oznake ' + `${MARKERS.needsSource} i ${MARKERS.checkPage}.`,
    '4. Proturječja među poglavljima: isti nalaz, razlika ili slaganje izvora opisani na dva mjesta suprotno; zaključak koji tvrdi više nego poglavlje na koje se oslanja; poglavlja koja ne nose svoj dio plana.',
    '5. Jezik: tragovi generiranog teksta (ravnomjerne rečenice, prazni šavovi), ponavljanja.',
    '6. Sažetak naspram tijela rada, ako postoji.',
    'Za svaki nalaz reci je li to nešto što automatska faza smije popraviti (jezik, ponavljanje: "mehanicki") ili treba autora (nedostaje izvor, sadržajna odluka: "treba_autora"). Kriterij za koji nemaš materijal je nepoznat, nikad ispunjen.',
    '',
    DATA_RULE,
    ...(pass ? [
      `POGLAVLJA RADA: ${manuscript.sections.map((section) => section.title).join('; ')}`,
      pass.scope === 'dio'
        ? 'Ovo je jedan DIO rada; ostatak se čita posebno. Ne prijavljuj da nešto nedostaje ako može biti u drugom dijelu. U isti JSON dodaj polje "claims": [{"chapter":"naslov poglavlja","points":["kratka tvrdnja, nalaz s brojkom ili zaključak"]}], najviše 6 kratkih točaka po poglavlju.'
        : 'MEĐUPOGLAVNI PREGLED: dolje su sažete tvrdnje po poglavljima, ne cijeli tekst. Provjeri samo odnose među poglavljima (teza i odgovor na pitanje, proturječja, neslaganje brojki, ponavljanja, zaključak koji tvrdi više od poglavlja). Ne sudi o jeziku ni o onome što sažetak ne pokazuje.',
      'RAD:',
      fenceData('poglavlja rada', pass.text),
    ] : [
      'RAD (skraćeni prikaz poglavlja, neka su još bez odluke autora):',
      fenceData('poglavlja rada', fitBody(body, bodyChars) || (body.length ? '[poglavlja izostavljena zbog ograničenja konteksta]' : '[nema teksta]')),
    ]),
    '',
    `Vrati ISKLJUČIVO JSON blok između ${AUDIT_JSON_OPEN} i ${AUDIT_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    AUDIT_JSON_OPEN,
    AUDIT_SCHEMA,
    AUDIT_JSON_CLOSE,
    'Ako nema nalaza, vrati prazan popis. "quote" mora biti doslovno kopiran iz teksta iznad.',
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}

