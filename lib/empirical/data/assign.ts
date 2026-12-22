// Koje tablice i grafikone iz studentovih podataka nosi koji dio rada. Raspodjela je deterministička, pa dva
// potpoglavlja (dva poziva modela) nikad ne dobiju isti prikaz.
import { sectionRole } from '../../academic/section-roles'
import { planChapterFor, type AutopilotPlan } from '../../manuscript/autopilot'
import type { ManuscriptSectionV1 } from '../../manuscript/types'
import type { StudentDisplay, StudentResults } from './student-data'

type Section = Pick<ManuscriptSectionV1, 'id' | 'title' | 'kind'>

/** Kratke riječi koje nisu pojam ("spol" i "dob" jesu, pa se mjere i riječi od tri slova). */
const STOP = new Set('sto kao kad pri ili nad pod iza oko svi sve tri dva ova ovo ovi taj rad dio bez vec niz ima ako jer dok tko cim nego kod koji koja koje kako izmedu medu radu rada dijelu prema ovom ovog'.split(' '))
const ENDINGS = ['ovima', 'evima', 'ama', 'ima', 'oga', 'ega', 'omu', 'om', 'em', 'og', 'eg', 'oj', 'im', 'ih', 'a', 'e', 'i', 'o', 'u']
/** Korijen bez padežnog nastavka: "spol", "spola" i "spolu" daju "spol", "dob" i "dobi" daju "dob". */
function stem(word: string): string {
  const ending = ENDINGS.find((item) => word.endsWith(item) && word.length - item.length >= 3)
  return (ending ? word.slice(0, -ending.length) : word).slice(0, 6)
}
const stems = (text: string): Set<string> => new Set((text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((word) => !STOP.has(word)).map(stem))
/** Isti pojam: jednak korijen ili pridjev istog korijena ("spol" i "spolna", "dob" i "dobna", "student" i "studentica"). */
const same = (a: string, b: string): boolean => a === b || (Math.abs(a.length - b.length) <= 1 && (a.startsWith(b) || b.startsWith(a))) || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5))
const holds = (words: ReadonlySet<string>, word: string): boolean => words.has(word) || [...words].some((other) => same(other, word))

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

/** Riječi kojima plan naslovljava dio s takvim prikazom, a natpis ih nema. */
function hint(display: StudentDisplay): string {
  if (display.id === 'T-korelacije') return 'povezanost odnos korelacija'
  if (/^Linearna regresija/.test(display.caption)) return 'predviđanje doprinos prediktori model'
  return ''
}

/** Grafikon kojem tablica već nosi iste vrijednosti uz iste nazive (rezultati spremljeni prije te provjere). */
function repeatsTable(display: StudentDisplay, all: readonly StudentDisplay[]): boolean {
  if (display.kind !== 'grafikon') return false
  const rows = display.rows.slice(1)
  return rows.length > 0 && all.some((table) => table.kind === 'tablica' && rows.every(([name, value]) => table.rows.some((row) => (row[0] === name || row[0].endsWith(`: ${name}`)) && row.slice(1).includes(value))))
}

/** Prikazi koji ulaze u rad: bez grafikona koji ponavlja tablicu. */
export const usedDisplays = (results: Pick<StudentResults, 'displays'>): StudentDisplay[] => results.displays.filter((display) => !repeatsTable(display, results.displays))

export function displaysFor(saved: Pick<StudentResults, 'displays'>, plan: AutopilotPlan | null | undefined, section: Section, part?: number): StudentDisplay[] {
  if (!carriesDisplays(plan, section)) return []
  const results = { displays: usedDisplays(saved) }
  const subs = planChapterFor(plan, section)?.subchapters ?? []
  if (!part || !subs.length) return [...results.displays]
  const texts = subs.map((sub) => stems(`${sub.title} ${sub.title} ${sub.content}`))
  return results.displays.filter((display) => {
    // Skupina iza dvotočke ("znanje prema obilježju: odjel") razlikuje usporedbe istog ishoda, a riječ koja stoji u svim potpoglavljima ne.
    const by = stems(display.caption.split(':').slice(1).join(' '))
    const words = [...stems(`${display.caption} ${hint(display)}`)].filter((word) => !holds(COMMON, word)).map((word) => ({ word, weight: (holds(by, word) ? 4 : 2) / Math.max(1, texts.filter((text) => holds(text, word)).length) }))
    const sample = display.id === 'T-uzorak' || display.id === 'T-opis' || display.id.startsWith('G-V')
    const scores = texts.map((text) => words.reduce((sum, item) => sum + (holds(text, item.word) ? item.weight : 0), 0) + (sample && [...SAMPLE].some((word) => holds(text, word)) ? 3 : 0))
    const best = Math.max(...scores)
    // Bez ijedne zajedničke riječi prikaz ide u prvo potpoglavlje, da ne nestane iz rada.
    return (best > 0 ? scores.indexOf(best) : 0) === part - 1
  })
}
