// Što o pravilima fakulteta zaista znamo za odabranu ustanovu i vrstu rada, i što student dobiva kad ne znamo. Pravilo koje nema
// potvrđen izvor ne popunjava se izmišljenom vrijednošću: vrijede opća pravila vrste rada i struke, a student to izričito vidi.
// Čisto i bez doktrine: isti izračun koriste sučelje (profile-hint-client) i test nad cijelom matricom.
import type { LegacyWorkType } from '../manuscript/types'
import { profileWithDraft, type DoctrineProfileHint } from './profile-hint'
import { statedLength } from './profile-length'
import { WORK_TYPE_EXPECTATIONS } from './work-type-expectations'

export type RuleTopic = 'opseg' | 'dijelovi' | 'izvori' | 'citiranje'
/** `opce`: fakultet o tome ne kaže ništa što imamo, vrijedi opće pravilo vrste rada i struke. */
export type RuleStatus = 'potvrdeno' | 'djelomicno' | 'nacrt' | 'opce'
export type CoverageSituation = 'profil' | 'odaberi_studij' | 'bez_profila' | 'bez_ustanove'

export const RULE_TOPIC_LABEL: Record<RuleTopic, string> = { opseg: 'opseg', dijelovi: 'dijelovi rada', izvori: 'broj izvora', citiranje: 'način citiranja' }
const TOPICS = Object.keys(RULE_TOPIC_LABEL) as RuleTopic[]

export interface RuleCoverage {
  situation: CoverageSituation
  rules: Record<RuleTopic, RuleStatus>
  /** Rečenice za studenta, važnije prve (na početnom zaslonu prve dvije); prazno samo kad su sva četiri pravila potvrđena. */
  messages: string[]
}

const LENGTH_KEYS = ['wordMin', 'wordMax', 'pageMin', 'pageMax', 'charMin', 'charMax'] as const

/** Status svakog pravila jednog profila; bez profila je sve opće. */
export function ruleStatuses(source: DoctrineProfileHint | null | undefined): Record<RuleTopic, RuleStatus> {
  const { profile, draftKeys } = profileWithDraft(source)
  const signed: RuleStatus = profile?.status === 'verified' ? 'potvrdeno' : 'djelomicno'
  const length = LENGTH_KEYS.filter((key) => profile?.[key] != null)
  return {
    opseg: length.length ? (length.some((key) => draftKeys.has(key)) ? 'nacrt' : signed) : profile && statedLength([...(profile.facts ?? []), ...(profile.submissionFacts ?? [])]) ? 'djelomicno' : 'opce',
    dijelovi: profile?.sections?.length ? (draftKeys.has('sections') ? 'nacrt' : signed) : 'opce',
    izvori: profile?.minReferences ? (draftKeys.has('minReferences') ? 'nacrt' : signed) : 'opce',
    // "custom" znači da fakultet ima vlastiti stil, ali ne i koji: za studenta je to nepoznato pravilo.
    citiranje: profile?.citation && profile.citation !== 'custom' ? (draftKeys.has('citation') ? 'nacrt' : signed) : 'opce',
  }
}

const list = (topics: readonly RuleTopic[]): string => {
  const names = topics.map((topic) => RULE_TOPIC_LABEL[topic])
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} i ${names[names.length - 1]}` : names[0] ?? ''
}

export function ruleCoverage(input: {
  workType: LegacyWorkType
  profile?: DoctrineProfileHint | null
  /** Naziv ustanove iz kataloga; bez njega ustanova nije prepoznata. */
  unitName?: string | null
  /** Broj profila ustanove za ovu vrstu rada (kad studij nije odabran). */
  profilesForType?: number
}): RuleCoverage {
  const { label, contribution } = WORK_TYPE_EXPECTATIONS[input.workType]
  const rules = ruleStatuses(input.profile)
  const expected = `Od takvog se rada očekuje: ${contribution}.`
  const check = `Provjeri opseg, dijelove rada, broj izvora i način citiranja u uputama fakulteta ili s mentorom.`
  if (!input.profile) {
    if (!input.unitName) return { situation: 'bez_ustanove', rules, messages: [`Ustanova nije na našem popisu. Katedra koristi opća pravila za ${label}.`, check, expected] }
    if (input.profilesForType) return { situation: 'odaberi_studij', rules, messages: [`Pravila za ${label} na ovoj ustanovi ovise o studiju. Odaberi studij da ih Katedra primijeni; dotad koristi opća pravila.`] }
    return { situation: 'bez_profila', rules, messages: [`Za ${label} na ustanovi ${input.unitName} nemamo pravila s potvrđenim izvorom, pa Katedra koristi opća.`, check, expected] }
  }
  const of = (...statuses: RuleStatus[]) => TOPICS.filter((topic) => statuses.includes(rules[topic]))
  const missing = of('opce')
  const unconfirmed = of('djelomicno', 'nacrt')
  const messages: string[] = []
  if (missing.length) messages.push(`Nemamo potvrđen izvor za ovo: ${list(missing)}. Tu Katedra koristi opća pravila za ${label}, pa ih provjeri u uputama ili s mentorom.`)
  if (unconfirmed.length) messages.push(`Iz uputa fakulteta, ali još nije do kraja potvrđeno: ${list(unconfirmed)}.`)
  return { situation: 'profil', rules, messages }
}
