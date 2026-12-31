// PLAN GATE: port katedra-pkg katedra-lite/scripts/plan_gate.py i perspective_map.py (evaluate_map) nad
// planom autopilota, uz fiksnu banku pitanja iz grill_me.py. Čista funkcija, bez modela i bez I/O.
//
// plan.md §4: neuspio gate ne smije odobriti plan; full auto ne preskače gate. Odobrenje se veže na
// sadržaj plana (approval_payload, approval_hash): promjena teze, strukture, opisa, izvora ili vrste rada
// poništava odobrenje, a status i broj napisanih riječi ne.
//
// Prilagodbe appu (paket radi nad .katedra/plan.json i perspectives.json):
// - stanje.json i tip rada: app uvijek zna vrstu rada (s, z, d), pa provjere čitljivosti stanja otpadaju;
// - perspektive su dio plana; `topic` mape nema zaseban zapis, pa se provjerava samo istraživačko pitanje;
// - jedinica provjere je potpoglavlje kao u paketu; poglavlje tijela rada bez potpoglavlja provjerava se
//   samo (uvod i zaključak bez potpoglavlja paket ne provjerava, pa ni ovdje);
// - planirani izvor je id iz konteksta (`sources`) ili opis dodatnog ili empirijskog izvora
//   (`additionalSources`, legenda [D] i [E] iz plan.md §2 t. 5).
import type { LegacyWorkType } from '../manuscript/types'
import type { AutopilotPlan, PlanChapter, PlanSubchapter } from '../manuscript/autopilot'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { chapterEvidence, coverageExempt, COVERAGE_WORDS_PER_PAGE, type CoverageVerdict } from './evidence-coverage'

/** perspective_map.py BIG_WORKS: završni i diplomski traže najmanje dvije perspektive. */
const BIG_WORKS: ReadonlySet<LegacyWorkType> = new Set<LegacyWorkType>(['z', 'd'])

/** Dijelovi bez vlastitog argumenta: ne planiraju se po sadržaju ni izvorima. */
const APPARATUS_ROLES: ReadonlySet<string> = new Set(['literatura', 'prilozi', 'sazetak', 'summary', 'sazetak_strani'])
const FRAME_ROLES: ReadonlySet<string> = new Set(['uvod', 'zakljucak'])
const UNNUMBERED_ROLES: ReadonlySet<string> = new Set(['sazetak', 'summary', 'sazetak_strani', 'literatura', 'prilozi'])

/**
 * Uloge i potpoglavlja koji ne traže izvor: cilj rada (zasebno poglavlje u medicini i prirodnim znanostima), metodologija (postupak opisuje što je student radio), rezultati (nalazi su
 * studentovi), zaključak (nema novih izvora) te etika, postupak, ograničenja i struktura rada gdje god stoje (npr. u Uvodu). Test engina
 * 20. 12. 2026. pokazao je da je gate rušio plan baš zbog tih potpoglavlja.
 */
export const NO_SOURCE_ROLES: ReadonlySet<string> = new Set(['cilj', 'metodologija', 'rezultati', 'zakljucak'])
export const NO_SOURCE_TITLE = /(^|\s)(postupak|etik|struktur\w* rada|pregled struktur\w*|ogranicenj|pitanj\w*,? (cilj|i cilj)|cilj\w*,? (i|te) tez\w*|(obiljezja|opis|struktura) (uzorka|ispitanika|sudionika)|deskriptivn\w* (pokazatelj|statisti)|rezultati (ovog |vlastitog |provedenog )?(ankete|anketiranja|mjerenja|testiranja|intervjua|vlastitog istrazivanja|ovog istrazivanja)|istrazivacko pitanje|pristup i grad\w*)/u
export const foldTitle = (value: string) => value.toLocaleLowerCase('hr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')

/** plan_gate.py PLACEHOLDER_KORIJENI: kratice koje nisu plan nego rezervirano mjesto. */
export const PLACEHOLDER_ROOTS: ReadonlySet<string> = new Set(['x', 'xx', 'xxx', 'tbd', 'tba', 'tbc', 'todo', 'na', 'np', 'nema', 'nepoznato'])

/** plan_gate.py _korijen(): mala slova i znamenke, bez interpunkcije, zagrada i razmaka. */
function root(value: unknown): string {
  const text = String(value ?? '').toLocaleLowerCase('hr')
  return Array.from(text).filter((char) => /[\p{L}\p{N}]/u.test(char)).join('')
}

/** plan_gate.py je_sadrzajno(): true samo za stvaran plan, ne za rupu ("—", "?", "TBD.", "n / a"). */
export function isSubstantive(value: unknown): boolean {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return false
  const core = root(text)
  if (!core) return false
  return !PLACEHOLDER_ROOTS.has(core)
}

/** plan_gate.py izvori_planirani(): barem jedan planirani izvor je stvarno naveden. */
export function sourcesPlanned(sources: unknown): boolean {
  if (Array.isArray(sources)) return sources.some(isSubstantive)
  return isSubstantive(sources)
}

export interface PerspectiveReport {
  ready: boolean
  count: number
  distinct: number
  reasons: string[]
}

const norm = (value: string) => value.replace(/\s+/g, ' ').trim().toLocaleLowerCase('hr')

/** perspective_map.py evaluate_map() nad perspektivama plana. */
export function evaluatePerspectives(plan: Pick<AutopilotPlan, 'question' | 'perspectives'>, workType: LegacyWorkType): PerspectiveReport {
  const reasons: string[] = []
  if (!String(plan.question ?? '').trim()) reasons.push('istraživačko pitanje je prazno')
  const signatures = new Set<string>()
  let valid = 0
  plan.perspectives.forEach((item, index) => {
    const label = String(item.label ?? '').trim()
    const position = String(item.position ?? '').trim()
    const why = String(item.why ?? '').trim()
    if (!label || !position || !why) {
      reasons.push(`perspektiva ${index + 1} mora imati oznaku, stav i zašto je važna`)
      return
    }
    signatures.add(`${norm(label)}\n${norm(position)}`)
    valid += 1
  })
  if (BIG_WORKS.has(workType)) {
    if (valid < 2) reasons.push('završni i diplomski rad traže najmanje dvije perspektive')
    else if (signatures.size < 2) reasons.push('perspektive moraju biti međusobno različite, ne duplikati iste pozicije')
  } else if (plan.perspectives.length && valid < 1) {
    reasons.push('plan nema valjanu perspektivu')
  }
  return { ready: reasons.length === 0, count: valid, distinct: signatures.size, reasons }
}

export interface PlanGateChecks {
  thesis: boolean
  outline: boolean
  content_complete: boolean
  sources_planned: boolean
  perspective_map: boolean
}

export interface PlanGateResult {
  passed: boolean
  checks: PlanGateChecks
  /** Konkretni razlozi za studenta; prazno kad gate prolazi. */
  reasons: string[]
  perspectives: PerspectiveReport
}

interface Unit { number: string; title: string; content: string; sources: readonly string[]; own: readonly string[]; needsSource: boolean }

function chapterSources(chapter: Pick<PlanChapter, 'sources' | 'additionalSources'>): string[] {
  return [...(chapter.sources ?? []), ...(chapter.additionalSources ?? [])]
}

function subchapterSources(sub: Pick<PlanSubchapter, 'sources' | 'additionalSources'>): string[] {
  return [...sub.sources, ...(sub.additionalSources ?? [])]
}

/** Jedinice provjere: potpoglavlja, a poglavlje tijela rada bez potpoglavlja kao jedna jedinica. */
function gateUnits(chapters: readonly PlanChapter[]): { units: Unit[]; subchapters: number } {
  const units: Unit[] = []
  let subchapters = 0
  let number = 0
  for (const chapter of chapters) {
    if (UNNUMBERED_ROLES.has(chapter.role)) continue
    number += 1
    if (APPARATUS_ROLES.has(chapter.role)) continue
    const subs = chapter.subchapters ?? []
    if (subs.length) {
      subs.forEach((sub, index) => units.push({ number: `${number}.${index + 1}`, title: sub.title, content: sub.content, sources: subchapterSources(sub), own: sub.sources, needsSource: !NO_SOURCE_ROLES.has(chapter.role) && !NO_SOURCE_TITLE.test(foldTitle(sub.title)) }))
      subchapters += subs.length
    } else if (!FRAME_ROLES.has(chapter.role)) {
      units.push({ number: String(number), title: chapter.title, content: chapter.content, sources: chapterSources(chapter), own: chapter.sources ?? [], needsSource: !NO_SOURCE_ROLES.has(chapter.role) })
    }
  }
  return { units, subchapters }
}

const unitLabel = (unit: Unit) => `${unit.number} ${unit.title}`.trim()

/** plan_gate.py evaluate_plan_gate(). Ne baca; neuspjeh je popis razloga. */
export function evaluatePlanGate(plan: AutopilotPlan | null | undefined, workType: LegacyWorkType): PlanGateResult {
  const empty: PerspectiveReport = { ready: false, count: 0, distinct: 0, reasons: [] }
  if (!plan) {
    return { passed: false, checks: { thesis: false, outline: false, content_complete: false, sources_planned: false, perspective_map: false }, reasons: ['plan ne postoji ili nije čitljiv'], perspectives: empty }
  }
  const reasons: string[] = []
  const thesis = isSubstantive(plan.thesis)
  if (!thesis) {
    const visible = String(plan.thesis ?? '').replace(/\s+/g, ' ').trim()
    reasons.push(visible ? `plan nema obranjivu tezu: "${visible.slice(0, 60)}" je rezervirano mjesto, a ne tvrdnja koja se brani` : 'plan nema obranjivu tezu')
  }
  const { units, subchapters } = gateUnits(plan.chapters)
  const outline = subchapters > 0
  if (!outline) reasons.push('plan nema potpoglavlja: za svako poglavlje razrade navedi potpoglavlja s opsegom, sadržajem i izvorima')
  const missingContent = units.filter((unit) => !isSubstantive(unit.content)).map(unitLabel)
  const missingSources = units.filter((unit) => unit.needsSource && !sourcesPlanned(unit.sources)).map(unitLabel)
  if (missingContent.length) reasons.push(`poglavlja ili potpoglavlja bez opisa sadržaja: ${missingContent.join(', ')}`)
  if (missingSources.length) reasons.push(`poglavlja ili potpoglavlja bez planiranih izvora: ${missingSources.join(', ')}`)
  const perspectives = evaluatePerspectives(plan, workType)
  const perspectiveRequired = BIG_WORKS.has(workType)
  const perspectiveOk = perspectiveRequired ? perspectives.ready : true
  if (perspectiveRequired && !perspectiveOk) reasons.push(...perspectives.reasons.map((reason) => `perspektive: ${reason}`))
  return {
    passed: reasons.length === 0,
    checks: { thesis, outline, content_complete: missingContent.length === 0, sources_planned: missingSources.length === 0, perspective_map: perspectiveOk },
    reasons,
    perspectives,
  }
}

/**
 * Razlozi zbog kojih se plan ne može ODOBRITI: gate i pravilo vlasnika da svaki dio koji govori o literaturi ima barem
 * jedan izvor s popisa ("tek naći" nije izvor). Pravilo vrijedi pri odobravanju, a ne u isPlanApproved, da ranija
 * odobrenja ostanu valjana.
 */
export function approvalBlocks(plan: AutopilotPlan, workType: LegacyWorkType): string[] {
  const unsourced = gateUnits(plan.chapters).units.filter((unit) => unit.needsSource && !unit.own.some((item) => item.trim())).map(unitLabel)
  const reasons = evaluatePlanGate(plan, workType).reasons
  return unsourced.length ? [...reasons, `svaki dio mora imati izvor s popisa, a nemaju ga: ${unsourced.join(', ')}. Dodaj izvore ili ga spoji sa srodnim dijelom`] : reasons
}

/** plan_gate.py approval_payload(): kanonski dio plana na koji se odobrenje odnosi (uz vrstu rada). */
export function approvalPayload(plan: AutopilotPlan, workType: LegacyWorkType): unknown {
  return {
    teza: plan.thesis,
    tip: workType,
    // Samo kad je poznata, da otisci starijih odobrenja ostanu valjani.
    ...(plan.research ? { vrsta: plan.research.kind } : {}),
    poglavlja: plan.chapters.map((chapter) => ({
      naslov: chapter.title,
      uloga: chapter.role,
      stranice: chapter.pages,
      sadrzaj: chapter.content,
      izvori: chapterSources(chapter),
      potpoglavlja: (chapter.subchapters ?? []).map((sub) => ({ naslov: sub.title, rijeci: sub.words, sadrzaj: sub.content, izvori: subchapterSources(sub) })),
    })),
  }
}

/**
 * Otisak odobrenog sadržaja: dva neovisna 32-bitna sažetka (FNV-1a i djb2) nad kanonskim JSON-om.
 * Služi za otkrivanje promjene plana nakon odobrenja, ne kao zaštita od namjerne krivotvorine.
 */
export function approvalFingerprint(plan: AutopilotPlan, workType: LegacyWorkType): string {
  const text = JSON.stringify(approvalPayload(plan, workType))
  let fnv = 0x811c9dc5
  let djb = 5381
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    fnv = Math.imul(fnv ^ code, 0x01000193) >>> 0
    djb = (Math.imul(djb, 33) + code) >>> 0
  }
  return `plan1:${fnv.toString(16).padStart(8, '0')}${djb.toString(16).padStart(8, '0')}`
}

/**
 * Plan izgrađen za drugu vrstu istraživanja od one koju student želi (empirijski ima Metodologiju, teorijski
 * Pristup i građu u Uvodu): takav plan se ne smije odobriti. Bez zapisa o vrsti u planu nema što usporediti.
 */
export function researchKindMismatch(plan: Pick<AutopilotPlan, 'research'>, chosen: 'empirijski' | 'teorijski' | null | undefined): boolean {
  return Boolean(chosen && plan.research && plan.research.kind !== chosen)
}

/**
 * Plan s izričitim odobrenjem studenta; null kad gate ne prolazi (neuspio gate ne smije odobriti) ili kad je plan
 * izgrađen za drugu vrstu istraživanja od odabrane (`chosenKind`).
 */
export function approvePlan(plan: AutopilotPlan, workType: LegacyWorkType, at: string = new Date().toISOString(), chosenKind?: 'empirijski' | 'teorijski' | null): AutopilotPlan | null {
  if (researchKindMismatch(plan, chosenKind)) return null
  if (approvalBlocks(plan, workType).length) return null
  return { ...plan, approval: { actor: 'student', at, fingerprint: approvalFingerprint(plan, workType) } }
}

/** plan_gate.py approval_is_valid(): gate prolazi i odobrenje se odnosi na sadašnji plan. */
export function isPlanApproved(plan: AutopilotPlan | null | undefined, workType: LegacyWorkType): boolean {
  if (!plan?.approval) return false
  if (plan.approval.fingerprint !== approvalFingerprint(plan, workType)) return false
  return evaluatePlanGate(plan, workType).passed
}

export type GrillCategory = 'teza' | 'metodologija' | 'dokazi' | 'struktura' | 'doprinos' | 'obrana'

/** grill_me.py PITANJA: sokratski stress-test plana (savjetodavno, ne blokira gate). */
export const GRILL_QUESTIONS: ReadonlyArray<{ category: GrillCategory; question: string }> = [
  { category: 'teza', question: 'Može li se s tvojom tezom NE složiti? Ako ne, to nije teza nego opis.' },
  { category: 'teza', question: 'Koji je najjači protuargument tvojoj tezi, i zašto ga rad ipak nadglasava?' },
  { category: 'teza', question: 'Koji jedan podatak, kad bi se pokazao netočnim, najviše bi oslabio tvoj zaključak?' },
  { category: 'metodologija', question: 'Zašto baš ova metoda/pristup, a ne očita alternativa koju bi netko predložio?' },
  { category: 'metodologija', question: 'Koje je najveće metodološko ograničenje, i kako ga rad priznaje umjesto da ga sakriva?' },
  { category: 'dokazi', question: 'Koja tvrdnja u radu ima najslabiju izvornu potporu, i zašto je ipak ostala unutra?' },
  { category: 'dokazi', question: 'Kad bi tvoj najvažniji izvor bio povučen/osporen, koji bi dio zaključka pao s njim?' },
  { category: 'struktura', question: 'Koje bi se poglavlje moglo izbaciti bez da se argument sruši? Zašto ipak ostaje?' },
  { category: 'struktura', question: 'Gdje je prijelaz između poglavlja najslabiji, gdje čitatelj mora sam popuniti prazninu?' },
  { category: 'doprinos', question: 'Što je u radu stvarno novo, a što je sažetak tuđeg rada s tvojim komentarom?' },
  { category: 'doprinos', question: 'Kad bi netko drugi imao isti materijal, bi li došao do istog zaključka? Zašto/zašto ne?' },
  { category: 'obrana', question: 'Koje pitanje bi te najviše dovelo u nezgodnu poziciju na obrani, i imaš li već odgovor?' },
]

/** grill_me.py _TIP_NAPOMENA po vrsti rada. */
export const GRILL_NOTE: Readonly<Record<LegacyWorkType, string>> = {
  s: 'Za seminarski dovoljno je odgovoriti na teza + jedno pitanje iz dokazi/struktura.',
  z: 'Preporučeno: sve kategorije, barem jedno pitanje po kategoriji.',
  d: 'Preporučeno: sve kategorije, uključujući obranu, jer diplomski ide pred komisiju.',
  p: 'Preporučeno: sve kategorije, uključujući obranu, jer specijalistički rad ide pred povjerenstvo.',
  r: 'Preporučeno: sve kategorije, osobito doprinos (što je izvorno novo), metodologiju i obranu, jer doktorski rad ide pred povjerenstvo za ocjenu i obranu disertacije.',
}

/** Građa koja nosi manje od ovog udjela cilja je velika razlika: student dodaje izvore prije pisanja. */
export const EVIDENCE_LARGE_GAP_SHARE = 0.8
/** Zaokruživanje procjene na desetke riječi (procjena nije mjerenje). */
const ROUND_WORDS = 10
const roundWords = (value: number): number => Math.round(value / ROUND_WORDS) * ROUND_WORDS

/** Dijelovi koji bez planiranih izvora ne traže izvor (isti skup kao lib/quality/source-roles OWN_WORK_ROLES). */
const OWN_WORK_ROLES: ReadonlySet<string> = new Set(['zakljucak', 'metodologija', 'rezultati'])

export interface PlanEvidenceChapter {
  title: string
  verdict: CoverageVerdict | 'bez_izvora_po_ulozi'
  plannedWords: number
  carriedWords: number
  /** Planirani izvori bez punog teksta (autor i godina): student ih treba pročitati ili priložiti. */
  toRead: string[]
}

export interface PlanEvidenceEstimate {
  /** Riječi koje izvori što ih plan imenuje stvarno nose (puni tekst: cijeli udio; sažetak: koliko sažetak nosi; metapodaci: ništa). */
  carriedWords: number
  /** Cilj: opseg dijelova plana koji traže izvore (ili cilj profila kad je zadan). */
  targetWords: number
  /** Najmanji opseg po profilu kad je poznat: cilj se ne smanjuje ispod njega. */
  profileMinWords: number | null
  shortfallWords: number
  level: 'dovoljno' | 'manjak' | 'velik_manjak'
  chapters: PlanEvidenceChapter[]
  /** Retci za izvješće koraka plana i za studenta; prazno kad je građa dovoljna. */
  lines: string[]
}

/**
 * Procjena građe protiv opsega plana (savjetodavno, ne gate): koliko riječi planirani izvori nose naspram cilja.
 * Poglavlje bez planiranih izvora čiji dio po ulozi izvore ne traži (zaključak, metodologija, rezultati) ne ulazi u račun;
 * sažetak, summary, literatura i prilozi također ne. Procjena NE smanjuje cilj (ni ispod minimuma profila) i ne traži
 * punjenje opsega: kad je razlika velika, preporuka je dodati ili pročitati izvore prije pisanja.
 */
export function planEvidenceEstimate(
  plan: Pick<AutopilotPlan, 'chapters'>,
  sources: readonly ManuscriptSourceV1[],
  options: { passages?: readonly EvidenceSnapshot[]; profileWords?: { min?: number | null; target?: number | null } | null } = {},
): PlanEvidenceEstimate {
  const chapters: PlanEvidenceChapter[] = []
  for (const chapter of plan.chapters) {
    if (coverageExempt(chapter)) continue
    const merged = [...new Set([...(chapter.sources ?? []), ...(chapter.subchapters ?? []).flatMap((sub) => sub.sources)].map((item) => item.trim()).filter(Boolean))]
    const subWords = (chapter.subchapters ?? []).reduce((sum, sub) => sum + (sub.words > 0 ? sub.words : 0), 0)
    const plannedWords = Math.round(subWords > 0 ? subWords : chapter.pages > 0 ? chapter.pages * COVERAGE_WORDS_PER_PAGE : 0)
    if (!(plannedWords > 0)) continue
    if (!merged.length && OWN_WORK_ROLES.has(chapter.role)) {
      chapters.push({ title: chapter.title, verdict: 'bez_izvora_po_ulozi', plannedWords, carriedWords: plannedWords, toRead: [] })
      continue
    }
    const evidence = chapterEvidence({ title: chapter.title, content: chapter.content, words: plannedWords, sources: merged, role: chapter.role }, sources, options.passages ?? [])
    const carried = evidence.verdict === 'dovoljno' ? plannedWords : evidence.verdict === 'smanjen_opseg' ? Math.min(plannedWords, evidence.recommendedWords ?? plannedWords) : 0
    chapters.push({ title: chapter.title, verdict: evidence.verdict, plannedWords, carriedWords: carried, toRead: evidence.toRead.map((item) => item.label) })
  }
  const planned = chapters.reduce((sum, item) => sum + item.plannedWords, 0)
  const carriedRaw = chapters.reduce((sum, item) => sum + item.carriedWords, 0)
  const profileTarget = options.profileWords?.target && options.profileWords.target > 0 ? options.profileWords.target : null
  const targetWords = roundWords(profileTarget ?? planned)
  const carriedWords = roundWords(Math.min(carriedRaw, targetWords))
  const shortfallWords = Math.max(0, targetWords - carriedWords)
  const share = targetWords > 0 ? carriedWords / targetWords : 1
  const level: PlanEvidenceEstimate['level'] = share >= 0.999 ? 'dovoljno' : share >= EVIDENCE_LARGE_GAP_SHARE ? 'manjak' : 'velik_manjak'
  const profileMinWords = options.profileWords?.min && options.profileWords.min > 0 ? options.profileWords.min : null
  const lines: string[] = []
  if (level !== 'dovoljno' && targetWords > 0) {
    lines.push(`GRAĐA NASUPROT OPSEGU: izvori koje plan imenuje nose oko ${carriedWords} od ${targetWords} riječi cilja${profileMinWords ? ` (profil traži najmanje ${profileMinWords})` : ''}; razlika je oko ${shortfallWords} riječi.`)
    const weakest = chapters.filter((item) => item.carriedWords < item.plannedWords).sort((a, b) => (b.plannedWords - b.carriedWords) - (a.plannedWords - a.carriedWords)).slice(0, 3)
    const toRead = [...new Set(weakest.flatMap((item) => item.toRead))].slice(0, 4)
    if (level === 'velik_manjak') lines.push(`PREPORUKA: razlika je velika, pa prije pisanja dodaj izvore ili priloži puni tekst${toRead.length ? ` (najprije pročitaj: ${toRead.join('; ')})` : ''}${weakest.length ? `; najviše nedostaje u dijelovima: ${weakest.map((item) => item.title).join('; ')}` : ''}.`)
    lines.push(`Cilj opsega ostaje${profileMinWords ? ` (ne ispod minimuma profila od ${profileMinWords} riječi)` : ''}: opseg se ne puni bez građe, a dio koji građa ne nosi piše se kraće uz oznaku [TREBA IZVOR].`)
  }
  return { carriedWords, targetWords, profileMinWords, shortfallWords, level, chapters, lines }
}
