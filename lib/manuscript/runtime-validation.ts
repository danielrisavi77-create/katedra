import { LOCAL_LIMITS, validateManuscriptBackup } from './backup-validation'
import type { ManuscriptV1 } from './types'

export function validateStoredManuscript(value: unknown, projectId: string): ManuscriptV1 | null {
  const result = validateManuscriptBackup(value, projectId)
  return result.ok ? result.value : null
}

/** Rad spremljen na ovom uređaju: provjerava se oblik, bez granica veličine. */
export function validateLocalManuscript(value: unknown, projectId: string): ManuscriptV1 | null {
  const result = validateManuscriptBackup(value, projectId, LOCAL_LIMITS)
  return result.ok ? result.value : null
}
