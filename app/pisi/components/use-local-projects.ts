'use client'

import { useEffect, useState } from 'react'

import { getBrowserStorage } from '../../../lib/manuscript/browser-storage'
import { localProjectsOf } from '../../../lib/manuscript/local-owner'
import { createManuscriptStore } from '../../../lib/manuscript/storage'

type LocalProject = { projectId: string; title: string }
const NONE: LocalProject[] = []

/** Ostali radovi ovog računa na uređaju. Gost ih nema: rad bez vlasnika mogao je ostaviti bilo tko. */
export function useLocalProjects(viewer: string | null, currentProjectId: string | undefined): LocalProject[] {
  const [loaded, setLoaded] = useState<{ viewer: string; projects: LocalProject[] } | null>(null)
  useEffect(() => {
    if (!viewer) return
    let live = true
    const store = createManuscriptStore()
    void store.list()
      .then((projects) => { if (live) setLoaded({ viewer, projects: localProjectsOf(getBrowserStorage(), viewer, projects) }) })
      .catch(() => undefined)
      .finally(() => store.close())
    return () => { live = false }
  }, [currentProjectId, viewer])
  return loaded && loaded.viewer === viewer ? loaded.projects.filter((project) => project.projectId !== currentProjectId) : NONE
}
