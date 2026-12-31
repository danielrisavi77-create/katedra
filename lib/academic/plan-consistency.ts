// Dosljednost plana prije pisanja: tri nalaza koja PLAN GATE (port plan_gate.py) ne pokriva, a test engina 2026-12-20 ih
// je našao u odobrenim planovima. Savjetodavno, izvan evaluatePlanGate: gate i otisak odobrenja već odobrenih planova
// ostaju isti. Pozivatelj nalaze šalje modelu kao zahtjev za promjenu plana ili ih pokazuje studentu uz plan.
// 1. Potpoglavlje bez nosača s tekstom (izvori samo s metapodacima; definicije samo na sažetku).
// 2. Isti sadržaj u dva poglavlja (FPZG: "Očekivane implikacije" u Analizi i "Uvjetne preporuke" u Zaključku).
// 3. Zaključak s izvorom kojeg nijedno ranije poglavlje ne planira ("bez novih izvora").
// Čista funkcija, bez modela i bez I/O.
import { citationUsage } from '../manuscript/citation-check'
import { hasStudentData } from '../empirical/data/student-data'
import type { AutopilotPlan, PlanChapter, PlanSubchapter } from '../manuscript/autopilot'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../manuscript/types'
import { coverageExempt, sourceEvidenceLevel, type EvidenceLevel } from './evidence-coverage'
import { MARKERS } from './markers'
import { foldTitle, NO_SOURCE_ROLES, NO_SOURCE_TITLE } from './plan-gate'

export interface PlanConsistencyContext {
  sources: readonly ManuscriptSourceV1[]
  /** Izvori s pročitanim punim tekstom (id). */
  fullTextIds?: ReadonlySet<string>
  /** Najmanji broj citiranih izvora rada; bez njega raspored se ne provjerava. */
  minCited?: number | null
  /** Izračunati rezultati studenta (meta.studentData): plan tada nije nacrt bez podataka. */
  meta?: ManuscriptV1['meta']
}

const DEFINITION_TITLE = /(^|\s)(pojam|pojmov|pojmovn|definicij|odredenje|terminolog)/u
const IMPLICATION_TITLE = /(^|\s)(implikacij|preporuk)/u
/** Riječi koje ne govore o sadržaju dijela. */
const EMPTY_WORDS: ReadonlySet<string> = new Set(['plan', 'pregled', 'analiza', 'analize', 'rezultati', 'rasprava', 'rada', 'prema', 'izmedu', 'kroz', 'kao'])
const SAME_TITLE_SHARE = 0.75

const keyOf = (raw: string) => /^\[?(I\d+)\]?$/.exec(raw.trim())?.[1] ?? raw.trim()
const stems = (title: string): Set<string> => new Set((foldTitle(title).match(/[a-z0-9]{4,}/g) ?? []).filter((word) => !EMPTY_WORDS.has(word)).map((word) => word.slice(0, 6)))

/** Udio zajedničkih riječi opisa (prema kraćem) iznad kojeg dva opisa govore isto. */
const SAME_CONTENT_SHARE = 0.5

/**
 * Isti sadržaj, a ne samo sličan naslov: "Grafijska prilagodba" u teoriji i "Nacrt analize grafijske prilagodbe" imaju
 * različit zadatak. Opisi prekratki za usporedbu ne pobijaju jednak naslov.
 */
function sameContent(a: PlanSubchapter, b: PlanSubchapter): boolean {
  if (!sameSubject(a.title, b.title)) return false
  const left = contentStems(a.content)
  const right = contentStems(b.content)
  const smaller = Math.min(left.size, right.size)
  if (smaller < 3) return true
  return [...left].filter((item) => right.has(item)).length / smaller >= SAME_CONTENT_SHARE
}
const contentStems = (text: string): Set<string> => new Set((foldTitle(text).match(/[a-z0-9]{3,}/g) ?? []).filter((word) => !EMPTY_WORDS.has(word)).map((word) => word.slice(0, 4)))

function sameSubject(a: string, b: string): boolean {
  const left = stems(a)
  const right = stems(b)
  if (left.size < 2 || right.size < 2) return false
  const shared = [...left].filter((item) => right.has(item)).length
  return shared / new Set([...left, ...right]).size >= SAME_TITLE_SHARE
}

interface Unit { chapter: PlanChapter; chapterNumber: number; number: string; sub: PlanSubchapter }

/** Nalazi dosljednosti plana, spremni za zahtjev promjene plana; prazno kad ih nema. */
export function planConsistency(plan: Pick<AutopilotPlan, 'chapters'> & Partial<Pick<AutopilotPlan, 'question'>>, context: PlanConsistencyContext): string[] {
  const levels = new Map<string, EvidenceLevel>()
  context.sources.forEach((source, index) => {
    // Službeni tekst propisa engine dodaje pri pisanju (legal-texts), pa akt nije "samo sažetak".
    const level = source.type === 'legal' ? 'odlomci' : sourceEvidenceLevel(source, context.fullTextIds?.has(source.id) ? 1 : 0)
    levels.set(`I${index + 1}`, level)
    levels.set(source.id, level)
  })
  const chapters = plan.chapters.filter((chapter) => !coverageExempt(chapter))
  const units: Unit[] = chapters.flatMap((chapter, at) => (chapter.subchapters ?? []).map((sub, index) => ({ chapter, chapterNumber: at + 1, number: `${at + 1}.${index + 1}`, sub })))
  const label = (unit: Unit) => `${unit.number} ${unit.sub.title}`
  const reasons: string[] = []

  // Kad rad nema nijedan puni tekst, promjena plana to ne može popraviti: pokrivenost to javlja studentu.
  const anyFullText = Boolean(context.fullTextIds?.size)
  const noCarrier: string[] = []
  const thinDefinition: string[] = []
  for (const unit of units) {
    const title = foldTitle(unit.sub.title)
    if (NO_SOURCE_ROLES.has(unit.chapter.role) || NO_SOURCE_TITLE.test(title) || (unit.sub.content.includes(MARKERS.needsSource) && unit.sub.sources.length)) continue
    // Rezultati opisuju vlastiti rad (isti izuzetak kao procjena građe plana): bez planiranih izvora ne traže nosača.
    if (unit.chapter.role === 'rezultati' && !unit.sub.sources.length) continue
    const found = unit.sub.sources.map((item) => levels.get(keyOf(item)) ?? 'metapodaci')
    if (!found.some((level) => level !== 'metapodaci')) noCarrier.push(label(unit))
    else if (anyFullText && DEFINITION_TITLE.test(title) && !found.includes('odlomci')) thinDefinition.push(`${label(unit)} (${unit.sub.sources.join(', ')})`)
  }
  if (noCarrier.length) reasons.push(`potpoglavlja bez ijednog nosača s tekstom (sažetak ili puni tekst): ${noCarrier.join('; ')}. Dodijeli im izvor s tekstom s popisa ili ih spoji sa srodnim; dio bez ijednog izvora ne ostaje u planu.`)
  if (thinDefinition.length) reasons.push(`definicije počivaju samo na sažetku: ${thinDefinition.join('; ')}. Dodijeli izvor s punim tekstom ako postoji; inače u opis upiši ${MARKERS.needsSource} i smanji opseg.`)

  // Bez priloženih podataka (izvor vrste dataset, kao hasStudentData) implikacije su uvjetne i smiju stajati samo na jednom mjestu.
  if (!hasStudentData({ sources: context.sources, meta: context.meta })) {
    const implications = units.filter((unit) => IMPLICATION_TITLE.test(foldTitle(unit.sub.title)))
    if (new Set(implications.map((unit) => unit.chapterNumber)).size > 1) reasons.push(`uvjetne implikacije i preporuke stoje u više poglavlja: ${implications.map(label).join('; ')}. Ostavi ih na jednom mjestu (Rasprava, a kad je nema, Zaključak).`)
  }
  for (let i = 0; i < units.length; i += 1) {
    for (let j = i + 1; j < units.length; j += 1) {
      if (units[i].chapterNumber !== units[j].chapterNumber && sameContent(units[i].sub, units[j].sub)) reasons.push(`isti sadržaj u dva poglavlja: ${label(units[i])} i ${label(units[j])}. Zadrži jedno ili im jasno razdvoji zadatke i naslove.`)
    }
  }

  const mismatch = questionMethodMismatch(plan)
  if (mismatch) reasons.push(mismatch)

  const fresh = newConclusionSources(plan)
  if (fresh.length) reasons.push(`Zaključak planira izvore kojih nema u ranijim poglavljima: ${fresh.join(', ')}. Zaključak ne uvodi nove izvore: ukloni ih ili ih dodijeli ranijem poglavlju.`)
  const spread = sourceSpread(plan, context)
  if (spread && spread.unused.length) reasons.push(`plan potpoglavljima raspoređuje ${spread.planned} izvora s građom, a rad traži najmanje ${context.minCited} citiranih: neraspoređeni s građom su ${spread.unused.join(', ')}. Dodijeli ih potpoglavljima čiju temu njihova građa nosi; izvor koji ne odgovara nijednom ostavi izvan plana.`)
  return reasons
}

/** Pitanje o učinku mjere ili postupka; "utječe" i "povezanost" nisu ovdje jer ih studije s anketom uobičajeno ispituju. */
const EFFECT_QUESTION = /\b(sprjecav|sprecav|sprijec|smanjuj|ucinkovit|poboljsav|djelotvorn|preveniraj)/u
const SURVEY = /\b(anket|upitnik)/u
const EFFECT_DESIGN = /\b(pokus|eksperiment|kontroln\w* skupin|prije i poslije|prije i nakon|pregled\w* (istrazivanj|literatur|dokaz)|meta-?analiz|medicinsk\w* dokumentacij|kohort)/u

/** Anketa ne može odgovoriti na pitanje o učinku (test engina 2026-12-22, sestrinstvo). Prazno kad se slažu ili plan nema metode. */
export function questionMethodMismatch(plan: Pick<AutopilotPlan, 'chapters'> & Partial<Pick<AutopilotPlan, 'question'>>): string | null {
  if (!plan.question || !EFFECT_QUESTION.test(foldTitle(plan.question))) return null
  const method = plan.chapters.filter((chapter) => chapter.role === 'metodologija')
    .flatMap((chapter) => [chapter.content, ...(chapter.subchapters ?? []).flatMap((sub) => [sub.title, sub.content])])
    .map((text) => foldTitle(text).replace(/zasto n(?:e|ije)\b[^.;]*/gu, '')).join(' . ')
  if (!SURVEY.test(method) || EFFECT_DESIGN.test(method)) return null
  return 'istraživačko pitanje pita što djeluje, a metoda je anketa: anketa pokazuje što ispitanici znaju, misle ili kažu da rade, ne djeluje li mjera. Odaberi pregled istraživanja učinka ili usporedbu ishoda, ili pitanje preformuliraj prema onome što anketa može pokazati (npr. koje mjere ispitanici navode da primjenjuju).'
}

/**
 * Ključevi izvora s građom (sažetak ili puni tekst), redom popisa. Propis čiji službeni tekst engine nosi uvijek ima i sažetak; presuda
 * ili propis s weba bez ijednog nema građu, pa se ne traži da ga plan rasporedi (uputa ga vodi kao "samo metapodaci").
 */
export function materialKeys(sources: readonly ManuscriptSourceV1[], fullTextIds: ReadonlySet<string> = new Set()): string[] {
  return sources.flatMap((source, index) => (sourceEvidenceLevel(source, fullTextIds.has(source.id) ? 1 : 0) !== 'metapodaci' ? [`I${index + 1}`] : []))
}

/** Raspoređeni i neraspoređeni izvori s građom kad ih je u planu manje od najmanjeg broja citiranih; inače null. */
function sourceSpread(plan: Pick<AutopilotPlan, 'chapters'>, context: PlanConsistencyContext): { planned: number; material: number; unused: string[] } | null {
  if (!context.minCited || !context.sources.length) return null
  const material = materialKeys(context.sources, context.fullTextIds)
  const byId = new Map(context.sources.map((source, index) => [source.id, `I${index + 1}`]))
  const used = new Set(plan.chapters.flatMap(chapterKeys).map((key) => byId.get(key) ?? key))
  const unused = material.filter((key) => !used.has(key))
  const planned = material.length - unused.length
  return planned < context.minCited ? { planned, material: material.length, unused } : null
}

/** Minimum koji nijedan raspored ne može dosegnuti: izvora s građom je premalo. Za studenta, ne za promjenu plana. */
export function unreachableMinimum(plan: Pick<AutopilotPlan, 'chapters'>, context: PlanConsistencyContext): string | null {
  const spread = sourceSpread(plan, context)
  if (!spread || !context.minCited || spread.material >= context.minCited) return null
  return `rad traži najmanje ${context.minCited} citiranih izvora, a sažetak ili puni tekst ima ih ${spread.material}: raspored plana to ne može nadoknaditi. Dodaj još najmanje ${context.minCited - spread.material} izvora s građom ili priloži tekst postojećih.`
}

const chapterKeys = (chapter: PlanChapter): string[] => [...(chapter.sources ?? []), ...(chapter.subchapters ?? []).flatMap((sub) => sub.sources)].map(keyOf)

/** Izvori Zaključka koje nijedno drugo poglavlje ne planira. */
export function newConclusionSources(plan: Pick<AutopilotPlan, 'chapters'>): string[] {
  const earlier = new Set(plan.chapters.filter((chapter) => chapter.role !== 'zakljucak').flatMap(chapterKeys))
  return [...new Set(plan.chapters.filter((chapter) => chapter.role === 'zakljucak').flatMap(chapterKeys))].filter((key) => key && !earlier.has(key))
}

/** Nakon pisanja: koliko izvora s popisa tekst doista citira naspram najmanjeg broja; null kad je dosta ili minimum nije poznat. */
export function citedShortfall(bodyText: string, sources: readonly ManuscriptSourceV1[], minCited: number | null | undefined): string | null {
  if (!minCited || !bodyText.trim()) return null
  const cited = new Set(citationUsage(bodyText, sources).cited)
  if (cited.size >= minCited) return null
  const unused = sources.flatMap((source, index) => (cited.has(index) ? [] : [source.title || source.authors || `I${index + 1}`]))
  const listed = unused.slice(0, 5).join('; ') + (unused.length > 5 ? ` i još ${unused.length - 5}` : '')
  return `Tekst citira ${cited.size} izvora, a rad traži najmanje ${minCited}.${unused.length ? ` Necitirani s popisa: ${listed}.` : ''}`
}
