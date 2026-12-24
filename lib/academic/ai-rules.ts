// Službena pravila fakulteta o korištenju AI-ja, samo za prikaz studentu.
//
// Odluka vlasnika 2026-12-24: pravilo se pokazuje, ali NE zaustavlja pisanje. Zato podaci stoje u vlastitoj datoteci
// (public/katedra-ai-rules.json), a ne u katedra-process-facts.json: tamo bi verificirana zabrana zatvorila /api/chat i agentske
// poslove. Ovaj modul ne smije uvesti nijedna ruta ni provjera dopuštenja (ai-rules.test.ts).
import type { AiCapabilityId } from '../academic-suite/process-facts'
import type { LegacyWorkType } from '../manuscript/types'

export type AiRuleAnswer = 'allowed' | 'conditional' | 'not-allowed'
export const AI_RULE_ANSWER_LABEL: Readonly<Record<AiRuleAnswer, string>> = { allowed: 'Dopušteno', conditional: 'Uz uvjet', 'not-allowed': 'Nije dopušteno' }

export interface AiRuleLine { where: string; text: string }
export interface AiRuleSource { title: string; publisher: string; url: string; adoptedOn: string | null }
export interface AiRule {
  id: string
  unitId: string
  workTypes: LegacyWorkType[]
  /** Dokument vrijedi samo za dio ustanove, studij ili godinu. Takvo pravilo nikad ne stoji kao pravilo cijele ustanove. */
  onlyFor?: string
  /** adoptedOn: ISO datum, samo godina kad dokument nema točan datum, ili `null` kad datuma u njemu nema. */
  source: AiRuleSource
  /** Drugi važeći dokument iste ustanove, kad pravilo ne stoji samo u jednom. */
  alsoSource?: AiRuleSource
  /** Kad je pravilo zadnji put uspoređeno s izvornim dokumentom. */
  checkedOn: string
  summary: string
  /** Radnja koje nema ovdje: dokument o njoj ne govori. */
  actions: Partial<Record<AiCapabilityId, AiRuleLine & { answer: AiRuleAnswer }>>
  statement: AiRuleLine
  permission: AiRuleLine & { from: 'mentor' | 'nastavnik' }
}
export interface AiRulePack { schemaVersion: 1; displayOnly: true; entries: AiRule[] }

export type AiRuleResult = { state: 'known'; rule: AiRule; partial: AiRule[] } | { state: 'partial'; partial: AiRule[] } | { state: 'other-work' } | { state: 'unknown' }

/** Pravilo za fakultet i vrstu rada. Pravilo za drugu vrstu rada nikad se ne prenosi na ovu. */
export function aiRuleFor(pack: AiRulePack, unitId: string | null | undefined, workType: LegacyWorkType): AiRuleResult {
  const unit = pack.entries.filter((entry) => entry.unitId === unitId)
  const matching = unit.filter((entry) => entry.workTypes.includes(workType))
  const rule = matching.find((entry) => !entry.onlyFor)
  const partial = matching.filter((entry) => entry.onlyFor)
  return rule ? { state: 'known', rule, partial } : partial.length ? { state: 'partial', partial } : unit.length ? { state: 'other-work' } : { state: 'unknown' }
}

export function ruleDate(value: string | null): string {
  if (!value) return 'bez datuma.'
  const [year, month, day] = value.split('-')
  return month && day ? `${Number(day)}. ${Number(month)}. ${year}.` : `${year}.`
}

let pending: Promise<AiRulePack> | null = null
/** Paket se dohvaća jednom; neuspjeh ne ostaje u predmemoriji. */
export function loadAiRules(): Promise<AiRulePack> {
  pending ??= fetch('/katedra-ai-rules.json').then(async (response) => {
    if (!response.ok) throw new Error(`katedra-ai-rules: ${response.status}`)
    return await response.json() as AiRulePack
  }).catch((error) => { pending = null; throw error })
  return pending
}
