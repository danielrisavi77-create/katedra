import { META_PREFIX } from './cloud-sync'
import { claimProject, ownerOf } from './local-owner'

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>

/**
 * Radovi iz vremena prije nego što se vlasnik zapisivao. Rad koji je spremao na račun ima zapis s id-om računa, pa mu je
 * vlasnik poznat; bez toga bi ga na zajedničkom računalu preuzeo prvi sljedeći račun. Kad je isti rad spremalo više
 * računa, vlasnik nije jednoznačan i ništa se ne upisuje. Postojeći vlasnik se nikad ne mijenja.
 */
export function claimSyncedProjects(storage: KeyStore | null): void {
  if (!storage) return
  try {
    const accounts = new Map<string, Set<string>>()
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (!key?.startsWith(META_PREFIX)) continue
      const [userId, projectId, ...rest] = key.slice(META_PREFIX.length).split('.')
      if (!userId || !projectId || rest.length) continue
      accounts.set(projectId, (accounts.get(projectId) ?? new Set()).add(userId))
    }
    for (const [projectId, users] of accounts) {
      if (users.size === 1 && ownerOf(storage, projectId) === null) claimProject(storage, projectId, [...users][0])
    }
  } catch { /* blokirana pohrana: ostaje kao dosad */ }
}
