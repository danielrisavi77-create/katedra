'use client'

import { useEffect, useRef } from 'react'

import { getBrowserStorage } from '../../../../lib/manuscript/browser-storage'
import { rememberedCheck, writeCheck } from '../../../../lib/manuscript/citation-check-memory'
import type { LiveSession } from '../../../../lib/manuscript/live-writing'
import { sourcesForAi } from '../../../../lib/manuscript/source-verdict'
import type { ManuscriptV1 } from '../../../../lib/manuscript/types'

/** Pamti ishod dovršene provjere citata, da ga ploča citata pokaže i nakon zatvaranja studija. Ne pokreće provjeru. */
export function useCitationCheckMemory(manuscript: ManuscriptV1 | null, session: LiveSession): void {
  const seen = useRef(new WeakSet<object>())
  useEffect(() => {
    if (!manuscript) return
    for (const chapter of Object.values(session.chapters)) {
      const check = chapter.citations
      // Neuspjela, prekinuta ili zastarjela provjera ne govori ništa o tekstu.
      if (!check || check.status !== 'done' || check.stale || seen.current.has(check)) continue
      if (!manuscript.sections.some((section) => section.id === chapter.sectionId)) continue
      seen.current.add(check)
      writeCheck(getBrowserStorage(), manuscript.projectId, chapter.sectionId, rememberedCheck({ text: chapter.text, findings: check.findings, sources: sourcesForAi(manuscript), at: new Date().toISOString() }))
    }
  }, [manuscript, session.chapters])
}
