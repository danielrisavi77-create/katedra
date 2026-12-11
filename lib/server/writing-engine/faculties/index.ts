// Registar slojeva fakulteta, po Lektinom unitId (i po želji profileId).
import { FPZG_OVERLAY } from './fpzg'
import type { FacultyOverlay } from './types'

export type { FacultyOverlay } from './types'

export const FACULTY_OVERLAYS: readonly FacultyOverlay[] = [FPZG_OVERLAY]

/** Sloj za profil ili jedinicu: najprije sloj vezan uz točan profil, zatim sloj cijele jedinice. */
export function resolveFacultyOverlay(input: { unitId?: string | null; profileId?: string | null }): FacultyOverlay | null {
  const unitId = String(input.unitId || '').trim().toLowerCase()
  const profileId = String(input.profileId || '').trim()
  if (profileId) {
    const byProfile = FACULTY_OVERLAYS.find((overlay) => overlay.profileIds?.includes(profileId))
    if (byProfile) return byProfile
  }
  if (!unitId) return null
  return FACULTY_OVERLAYS.find((overlay) => !overlay.profileIds?.length && overlay.unitId === unitId) ?? null
}
