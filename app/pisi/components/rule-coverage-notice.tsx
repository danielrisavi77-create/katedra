'use client'

import { useEffect, useState } from 'react'

import { loadRuleCoverage } from '../../../lib/academic/profile-hint-client'
import type { RuleCoverage } from '../../../lib/academic/rule-coverage'
import type { LegacyWorkType } from '../../../lib/manuscript/types'

/**
 * Što o pravilima fakulteta za ovu vrstu rada znamo, a što je opće pravilo. Bez podataka o paketu ne prikazuje ništa (ne tvrdi ni da
 * pravila ima ni da ih nema).
 */
export function RuleCoverageNotice({ workType, unitId, profileId, className = 'pis-catalog-note', short = false }: { workType: LegacyWorkType; unitId?: string; profileId?: string; className?: string; /** Početni zaslon: samo dvije najvažnije rečenice. */ short?: boolean }) {
  const key = `${workType}|${unitId ?? ''}|${profileId ?? ''}`
  const [loaded, setLoaded] = useState<{ key: string; coverage: RuleCoverage | null } | null>(null)
  useEffect(() => {
    let live = true
    loadRuleCoverage({ workType, unitId, profileId }).then((coverage) => { if (live) setLoaded({ key, coverage }) }).catch(() => { if (live) setLoaded({ key, coverage: null }) })
    return () => { live = false }
  }, [key, workType, unitId, profileId])
  const coverage = loaded?.key === key ? loaded.coverage : null
  if (!coverage?.messages.length) return null
  return <div className={className} role="note" data-rule-coverage={coverage.situation}>{(short ? coverage.messages.slice(0, 2) : coverage.messages).map((message) => <p key={message} style={{ margin: '0 0 6px' }}>{message}</p>)}</div>
}
