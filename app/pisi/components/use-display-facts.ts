'use client'

import { useEffect, useMemo, useState } from 'react'

import { resolveDocumentFormat, type DocumentFacts } from '../../../lib/academic/document-format'
import { loadDocumentFacts } from '../../../lib/academic/profile-hint-client'
import type { DisplayRule } from '../../../lib/manuscript/palette'

/**
 * Što profil fakulteta kaže o prikazima i o mjestu citiranja, za uređivač. Isti izvor kao dijalog izvoza, pa se boje na
 * zaslonu i u Wordu ne razilaze. Dok se profil ne učita (ili ga nema), pravila nema i stil je nepoznat.
 */
export function useDisplayFacts(profileId?: string, unitId?: string, citationStyle?: string): { rule?: DisplayRule; citesInText: boolean | null; language?: 'en' } {
  const [facts, setFacts] = useState<DocumentFacts>({ profileFound: false })
  useEffect(() => {
    let alive = true
    loadDocumentFacts(profileId, unitId).then((loaded) => { if (alive) setFacts(loaded) }).catch(() => { if (alive) setFacts({ profileFound: false }) })
    return () => { alive = false }
  }, [profileId, unitId])
  return useMemo(() => {
    const format = resolveDocumentFormat(facts, { citationStyle })
    const layout = format.citation.value.layout
    return { rule: format.displayRule, citesInText: layout === 'nepoznato' ? null : layout !== 'biljeske', ...(format.language ? { language: format.language } : {}) }
  }, [facts, citationStyle])
}
