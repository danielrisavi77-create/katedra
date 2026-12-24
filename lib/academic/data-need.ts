// Treba li prije plana pitati "Imaš li podatke?" i što student bez podataka smije odabrati. Procjena je namjerno
// jednostavna i samo otvara pitanje; vrstu istraživanja i dalje određuje server, a student je potvrđuje uz plan.
import { hasStudentData, type StudentDataV1 } from '../empirical/data/student-data'
import { disciplineFor } from '../manuscript/autopilot'
import type { ManuscriptV1 } from '../manuscript/types'
import type { DisciplineId } from './disciplines'
import { workKindRule, type WorkKindRule } from './work-kinds'

/** Struke čiji završni i diplomski radovi u pravilu imaju vlastito istraživanje, mjerenje ili obradu podataka. */
const DATA_DISCIPLINES: ReadonlySet<DisciplineId> = new Set<DisciplineId>(['drustvene', 'ekonomija', 'medicina', 'tehnika', 'prirodne'])

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
/** Tema koja sama najavljuje prikupljanje ili mjerenje, u bilo kojoj struci i vrsti rada. */
const OWN_DATA_TOPIC = /\b(?:anket|upitni[kc]|intervju|ispitani[kc]|eksperiment|mjerenj|ispitivanj|empirijsk|stavov|percepcij|zadovoljstv|uzork|uzorak|ucestalost|korelacij|regresij)/

export function dataQuestionNeeded(manuscript: Pick<ManuscriptV1, 'title' | 'workType' | 'meta' | 'sources'>): boolean {
  if (manuscript.meta.studentData || manuscript.meta.researchKind === 'teorijski' || hasStudentData(manuscript)) return false
  if (OWN_DATA_TOPIC.test(fold(manuscript.title))) return true
  if (manuscript.meta.researchKind === 'empirijski') return true
  return manuscript.workType !== 's' && DATA_DISCIPLINES.has(disciplineFor(manuscript))
}

export interface NoDataOptions {
  /** Pregledni rad: dopušten izričito, zabranjen (fakultet traži istraživanje) ili nepotvrđen. */
  review: 'dopusten' | 'nepotvrdeno' | 'zabranjen'
  caseStudy: boolean
  source: string | null
}

export function noDataOptions(profileId: string | null | undefined): NoDataOptions {
  const rule: WorkKindRule | null = workKindRule(profileId)
  return { review: !rule ? 'nepotvrdeno' : rule.review === 'dopusten' ? 'dopusten' : 'zabranjen', caseStudy: rule?.caseStudy === true, source: rule?.source ?? null }
}

/** Tehnički rad i bez mjerenja može imati proračun s označenim ulaznim podacima. */
export const calculationOffered = (manuscript: Pick<ManuscriptV1, 'meta'>): boolean => disciplineFor(manuscript) === 'tehnika'

/** Upis odgovora u rukopis: vrsta istraživanja slijedi iz njega, a stari rezultati nestaju kad ih student ukloni. */
export function withStudentData<T extends Pick<ManuscriptV1, 'meta'>>(manuscript: T, data: StudentDataV1): T {
  const researchKind = data.status === 'nemam' && data.alternative !== 'prikaz_slucaja' && data.alternative !== 'proracun' ? 'teorijski' as const : 'empirijski' as const
  return { ...manuscript, meta: { ...manuscript.meta, researchKind, studentData: data } }
}
