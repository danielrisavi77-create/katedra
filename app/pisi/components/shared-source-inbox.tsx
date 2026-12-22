'use client'

import { useEffect, useRef, useState } from 'react'

import type { ManuscriptSourceV1 } from '../../../lib/manuscript/types'
import { claimConfirmedLinks } from '../../../lib/share/store'

/** Poveznice potvrđene na /podijeli ulaze u literaturu kroz isti put kao ručni unos (neprovjereni izvor studenta). */
export function SharedSourceInbox({ projectId, onAddSource }: { projectId: string; onAddSource: (source: ManuscriptSourceV1) => void }) {
  const [added, setAdded] = useState(0)
  const add = useRef(onAddSource)
  useEffect(() => { add.current = onAddSource })

  useEffect(() => {
    if (typeof indexedDB === 'undefined') return
    claimConfirmedLinks(projectId).then((links) => {
      links.forEach((link) => add.current({ id: `source-${link.id}`, title: link.title, urlOrDoi: link.url, origin: 'student', verified: false }))
      if (links.length) setAdded(links.length)
    }).catch(() => { /* stavka ostaje za sljedeće otvaranje */ })
  }, [projectId])

  if (!added) return null
  return <div className="pis-storage-warning" role="status">Poveznica je dodana u literaturu. Provjeri je u alatima rada pod Literatura. <button type="button" onClick={() => setAdded(0)}>U redu</button></div>
}
