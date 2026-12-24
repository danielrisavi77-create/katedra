'use client'

import { useEffect, useState } from 'react'

import { AI_CAPABILITY_LABELS, type AiCapabilityId } from '../../../lib/academic-suite/process-facts'
import { AI_RULE_ANSWER_LABEL, aiRuleFor, loadAiRules, ruleDate, type AiRule, type AiRulePack } from '../../../lib/academic/ai-rules'
import type { LegacyWorkType } from '../../../lib/manuscript/types'

/** Što fakultet kaže o AI-ju za ovu vrstu rada, s izvorom i datumom. Samo obavijest: ništa ne zaključava ni ne odgađa. */
export function AiRuleNotice({ unitId, workType, className = 'pis-catalog-note' }: { unitId?: string | null; workType: LegacyWorkType; className?: string }) {
  const [loaded, setLoaded] = useState<AiRulePack | 'failed' | null>(null)
  useEffect(() => {
    let live = true
    loadAiRules().then((pack) => { if (live) setLoaded(pack) }).catch(() => { if (live) setLoaded('failed') })
    return () => { live = false }
  }, [])
  if (!loaded) return null
  if (loaded === 'failed') return <div className={className} role="note" data-ai-rule="failed"><p>Pravilo fakulteta o AI-ju trenutačno se ne može učitati.</p></div>
  const result = aiRuleFor(loaded, unitId, workType)
  if (result.state === 'other-work' || result.state === 'unknown') return (
    <div className={className} role="note" data-ai-rule={result.state}>
      <p>{!unitId ? 'Fakultet nije odabran, pa pravilo o AI-ju nije poznato.' : result.state === 'other-work' ? 'Službeni dokument tvojeg fakulteta o AI-ju ne govori izrijekom o ovoj vrsti rada.' : 'Pravilo tvojeg fakulteta o AI-ju nije nam poznato.'} Provjeri ga s mentorom ili nastavnikom.</p>
    </div>
  )
  return (
    <div className={className} role="note" data-ai-rule={result.state}>
      {result.state === 'known' ? <RuleDetails rule={result.rule} /> : <p>Pravilo o AI-ju koje bi vrijedilo za cijeli tvoj fakultet nije nam poznato. Našli smo samo ovo:</p>}
      {result.partial.map((rule) => <RuleDetails key={rule.id} rule={rule} />)}
    </div>
  )
}

function RuleDetails({ rule }: { rule: AiRule }) {
  const actions = Object.entries(rule.actions) as Array<[AiCapabilityId, NonNullable<(typeof rule.actions)[AiCapabilityId]>]>
  return (
    <>
      <p><strong>{rule.onlyFor ? `Vrijedi samo za ${rule.onlyFor}.` : 'Pravilo fakulteta o AI-ju.'}</strong> {rule.summary}</p>
      <details>
        <summary>Što smiješ, što prilažeš i odakle to znamo</summary>
        {actions.length > 0 && <ul>{actions.map(([id, line]) => <li key={id}><strong>{AI_CAPABILITY_LABELS[id]}: {AI_RULE_ANSWER_LABEL[line.answer].toLowerCase()}.</strong> {line.text} ({line.where})</li>)}</ul>}
        <p><strong>{rule.permission.from === 'mentor' ? 'Mentor' : 'Nastavnik'}:</strong> {rule.permission.text} ({rule.permission.where})</p>
        <p><strong>Izjava:</strong> {rule.statement.text} ({rule.statement.where})</p>
        <p>Dopuštenje upiši u Izjavu o AI-ju: razinu, svrhu i datum.</p>
      </details>
      <p>Izvor: <a href={rule.source.url} target="_blank" rel="noreferrer">{rule.source.title}</a>, {rule.source.publisher}, {ruleDate(rule.source.adoptedOn)}{rule.alsoSource && <> Vrijedi i <a href={rule.alsoSource.url} target="_blank" rel="noreferrer">{rule.alsoSource.title}</a>, {ruleDate(rule.alsoSource.adoptedOn)}</>} Provjereno {ruleDate(rule.checkedOn)}</p>
    </>
  )
}
