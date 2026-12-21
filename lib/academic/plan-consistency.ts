// Dosljednost plana prije pisanja: tri nalaza koja PLAN GATE (port plan_gate.py) ne pokriva, a test engina 2026-12-20 ih
// je našao u odobrenim planovima. Savjetodavno, izvan evaluatePlanGate: gate i otisak odobrenja već odobrenih planova
// ostaju isti. Pozivatelj nalaze šalje modelu kao zahtjev za promjenu plana ili ih pokazuje studentu uz plan.
// 1. Potpoglavlje bez nosača s tekstom (izvori samo s metapodacima; definicije samo na sažetku).
// 2. Isti sadržaj u dva poglavlja (FPZG: "Očekivane implikacije" u Analizi i "Uvjetne preporuke" u Zaključku).
// 3. Zaključak s izvorom kojeg nijedno ranije poglavlje ne planira ("bez novih izvora").
// Čista funkcija, bez modela i bez I/O.
import type { AutopilotPlan, PlanChapter, PlanSubchapter } from '../manuscript/autopilot'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { coverageExempt, sourceEvidenceLevel, type EvidenceLevel } from './evidence-coverage'
import { MARKERS } from './markers'
import { foldTitle, NO_SOURCE_ROLES, NO_SOURCE_TITLE } from './plan-gate'

export interface PlanConsistencyContext {
  sources: readonly ManuscriptSourceV1[]
  /** Izvori s pročitanim punim tekstom (id). */
  fullTextIds?: ReadonlySet<string>
}

const DEFINITION_TITLE = /(^|\s)(pojam|pojmov|pojmovn|definicij|odredenje|terminolog)/u
const IMPLICATION_TITLE = /(^|\s)(implikacij|preporuk)/u
/** Riječi koje ne govore o sadržaju dijela. */
const EMPTY_WORDS: ReadonlySet<string> = new Set(['plan', 'pregled', 'analiza', 'analize', 'rezultati', 'rasprava', 'rada', 'prema', 'izmedu', 'kroz', 'kao'])
const SAME_TITLE_SHARE = 0.75

const keyOf = (raw: string) => /^\[?(I\d+)\]?$/.exec(raw.trim())?.[1] ?? raw.trim()
const stems = (title: string): Set<string> => new Set((foldTitle(title).match(/[a-z0-9]{4,}/g) ?? []).filter((word) => !EMPTY_WORDS.has(word)).map((word) => word.slice(0, 6)))

function sameSubject(a: string, b: string): boolean {
  const left = stems(a)
  const right = stems(b)
  if (left.size < 2 || right.size < 2) return false
  const shared = [...left].filter((item) => right.has(item)).length
  return shared / new Set([...left, ...right]).size >= SAME_TITLE_SHARE
}

interface Unit { chapter: PlanChapter; chapterNumber: number; number: string; sub: PlanSubchapter }

/** Nalazi dosljednosti plana, spremni za zahtjev promjene plana; prazno kad ih nema. */
export function planConsistency(plan: Pick<AutopilotPlan, 'chapters'>, context: PlanConsistencyContext): string[] {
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
    if (NO_SOURCE_ROLES.has(unit.chapter.role) || NO_SOURCE_TITLE.test(title) || unit.sub.content.includes(MARKERS.needsSource)) continue
    // Rezultati opisuju vlastiti rad (isti izuzetak kao procjena građe plana): bez planiranih izvora ne traže nosača.
    if (unit.chapter.role === 'rezultati' && !unit.sub.sources.length) continue
    const found = unit.sub.sources.map((item) => levels.get(keyOf(item)) ?? 'metapodaci')
    if (!found.some((level) => level !== 'metapodaci')) noCarrier.push(label(unit))
    else if (anyFullText && DEFINITION_TITLE.test(title) && !found.includes('odlomci')) thinDefinition.push(`${label(unit)} (${unit.sub.sources.join(', ')})`)
  }
  if (noCarrier.length) reasons.push(`potpoglavlja bez ijednog nosača s tekstom (sažetak ili puni tekst): ${noCarrier.join('; ')}. Dodijeli im izvor s tekstom ili ih spoji sa srodnim; ako ostaju, u opis upiši ${MARKERS.needsSource} i smanji im opseg.`)
  if (thinDefinition.length) reasons.push(`definicije počivaju samo na sažetku: ${thinDefinition.join('; ')}. Dodijeli izvor s punim tekstom ako postoji; inače u opis upiši ${MARKERS.needsSource} i smanji opseg.`)

  // Bez priloženih podataka (izvor vrste dataset, kao hasStudentData) implikacije su uvjetne i smiju stajati samo na jednom mjestu.
  if (!context.sources.some((source) => source.type?.trim().toLowerCase() === 'dataset')) {
    const implications = units.filter((unit) => IMPLICATION_TITLE.test(foldTitle(unit.sub.title)))
    if (new Set(implications.map((unit) => unit.chapterNumber)).size > 1) reasons.push(`uvjetne implikacije i preporuke stoje u više poglavlja: ${implications.map(label).join('; ')}. Ostavi ih na jednom mjestu (Rasprava, a kad je nema, Zaključak).`)
  }
  for (let i = 0; i < units.length; i += 1) {
    for (let j = i + 1; j < units.length; j += 1) {
      if (units[i].chapterNumber !== units[j].chapterNumber && sameSubject(units[i].sub.title, units[j].sub.title)) reasons.push(`isti sadržaj u dva poglavlja: ${label(units[i])} i ${label(units[j])}. Zadrži jedno ili im jasno razdvoji zadatke i naslove.`)
    }
  }

  const fresh = newConclusionSources(plan)
  if (fresh.length) reasons.push(`Zaključak planira izvore kojih nema u ranijim poglavljima: ${fresh.join(', ')}. Zaključak ne uvodi nove izvore: ukloni ih ili ih dodijeli ranijem poglavlju.`)
  return reasons
}

const chapterKeys = (chapter: PlanChapter): string[] => [...(chapter.sources ?? []), ...(chapter.subchapters ?? []).flatMap((sub) => sub.sources)].map(keyOf)

/** Izvori Zaključka koje nijedno drugo poglavlje ne planira. */
export function newConclusionSources(plan: Pick<AutopilotPlan, 'chapters'>): string[] {
  const earlier = new Set(plan.chapters.filter((chapter) => chapter.role !== 'zakljucak').flatMap(chapterKeys))
  return [...new Set(plan.chapters.filter((chapter) => chapter.role === 'zakljucak').flatMap(chapterKeys))].filter((key) => key && !earlier.has(key))
}
