// Koje tablice i grafikone iz studentovih podataka nosi koji dio rada. Raspodjela je deterministička, pa dva
// potpoglavlja (dva poziva modela) nikad ne dobiju isti prikaz.
import { sectionRole } from '../../academic/section-roles'
import { planChapterFor, type AutopilotPlan } from '../../manuscript/autopilot'
import type { ManuscriptSectionV1 } from '../../manuscript/types'
import type { StudentDisplay, StudentResults } from './student-data'

type Section = Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>

const stems = (text: string): Set<string> => new Set((text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((word) => word.slice(0, 5)))
/** Riječi koje stoje u gotovo svakom naslovu rezultata i ne razlikuju potpoglavlja. */
const COMMON = stems('rezultati prikaz analiza prema obilježju podaci razlika prosjek pokazatelji')
const SAMPLE = stems('uzorak uzorka ispitanici sudionici obilježja sociodemografska deskriptivni opis')

/** Poglavlje koje nosi prikaze: Rezultati, a kad ih plan nema, prva Analiza. */
function carriesDisplays(plan: AutopilotPlan | null | undefined, section: Section): boolean {
  const chapter = planChapterFor(plan, section)
  const own = chapter?.role ?? sectionRole(section.title, section.kind)
  if (own !== 'rezultati' && own !== 'analiza') return false
  if (!plan || !chapter) return true
  return chapter === (plan.chapters.find((item) => item.role === 'rezultati') ?? plan.chapters.find((item) => item.role === 'analiza'))
}

export function displaysFor(results: Pick<StudentResults, 'displays'>, plan: AutopilotPlan | null | undefined, section: Section, part?: number): StudentDisplay[] {
  if (!carriesDisplays(plan, section)) return []
  const subs = planChapterFor(plan, section)?.subchapters ?? []
  if (!part || !subs.length) return [...results.displays]
  const texts = subs.map((sub) => stems(`${sub.title} ${sub.title} ${sub.content}`))
  return results.displays.filter((display) => {
    // Skupina iza dvotočke ("znanje prema obilježju: odjel") razlikuje usporedbe istog ishoda, a riječ koja stoji u svim potpoglavljima ne.
    const by = stems(display.caption.split(':').slice(1).join(' '))
    const words = [...stems(display.caption)].filter((word) => !COMMON.has(word)).map((word) => ({ word, weight: (by.has(word) ? 4 : 2) / Math.max(1, texts.filter((text) => text.has(word)).length) }))
    const sample = display.id === 'T-uzorak' || display.id === 'T-opis' || display.id.startsWith('G-V')
    const scores = texts.map((text) => words.reduce((sum, item) => sum + (text.has(item.word) ? item.weight : 0), 0) + (sample && [...SAMPLE].some((word) => text.has(word)) ? 3 : 0))
    const best = Math.max(...scores)
    // Bez ijedne zajedničke riječi prikaz ide u prvo potpoglavlje, da ne nestane iz rada.
    return (best > 0 ? scores.indexOf(best) : 0) === part - 1
  })
}
