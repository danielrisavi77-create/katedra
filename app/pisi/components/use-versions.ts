'use client'

import { useEffect, useState } from 'react'

import { loadVersions, moveLocalVersions, type VersionList } from '../../../lib/manuscript/version-store'

const LOADING: VersionList = { status: 'loading', versions: [], damaged: [] }

/**
 * Povijest verzija otvorenog rada. Čitanje traje, pa vrijedi samo odgovor za rad koji je i dalje otvoren: zakašnjeli
 * odgovor za prethodni rad ili račun ne prikazuje se. `revision` traži novo čitanje, a dotad stoji zadnji popis.
 */
export function useVersions(projectId: string | undefined, open: boolean, revision: unknown): VersionList {
  const [loaded, setLoaded] = useState<{ projectId: string; list: VersionList } | null>(null)
  // Prijenos stare povijesti ne čeka da je student otvori.
  useEffect(() => { if (projectId) void moveLocalVersions(projectId).catch(() => undefined) }, [projectId])
  useEffect(() => {
    if (!projectId || !open) return
    let live = true
    void loadVersions(projectId).then((list) => { if (live) setLoaded({ projectId, list }) })
    return () => { live = false }
  }, [open, projectId, revision])
  return loaded && loaded.projectId === projectId ? loaded.list : LOADING
}
