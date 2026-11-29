import { getSafeInternalRedirect } from './redirect'
import { buildProjectAuthRedirect } from './project-redirect'

export const PROJECT_MANIFEST_KEY = 'rp_manifest'
const DEFAULT_DESTINATION = '/pisi'

// Returns window.localStorage, or null when it is unavailable (server render,
// blocked storage, sandboxed frame). Never throws.
export function getBrowserStorage() {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage ?? null
  } catch {
    return null
  }
}

// Where to send the user after login, registration or a password change.
// An explicit ?redirect= wins and is always sanitised (an unsafe value falls
// back to /pisi and does not fall through to the project lookup). Without it,
// the locally remembered project is reopened; otherwise /pisi.
export function resolvePostAuthRedirect(requestedRedirect, storage = null) {
  if (requestedRedirect) return getSafeInternalRedirect(requestedRedirect)

  try {
    const manifest = JSON.parse(storage?.getItem?.(PROJECT_MANIFEST_KEY) || 'null')
    const projectId = typeof manifest?.projectId === 'string' ? manifest.projectId.trim() : ''
    return projectId ? buildProjectAuthRedirect(projectId) : DEFAULT_DESTINATION
  } catch {
    return DEFAULT_DESTINATION
  }
}
