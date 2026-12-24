import { validateLocalManuscript } from './runtime-validation'
import type { ManuscriptSnapshotV1 } from './types'
import { manuscriptFingerprint, manuscriptWordCount, type ManuscriptVersion } from './versions-history'

/**
 * Zapisi iz IndexedDB (povremene i ručne verzije te kopije prije prihvata, uvoza, plana i sukoba) u obliku povijesti
 * verzija, da ih student vidi, usporedi i vrati na istom mjestu. Kopija koja se ne može otvoriti nije
 * ponuđena za vraćanje, ali se može preuzeti.
 */
export function snapshotVersions(snapshots: readonly ManuscriptSnapshotV1[], projectId: string): { versions: ManuscriptVersion[]; damaged: ManuscriptSnapshotV1[] } {
  const versions: ManuscriptVersion[] = []
  const damaged: ManuscriptSnapshotV1[] = []
  for (const snapshot of snapshots) {
    const manuscript = validateLocalManuscript(snapshot.manuscript, projectId)
    if (!manuscript) { damaged.push(snapshot); continue }
    versions.push({
      id: `copy:${snapshot.id}`,
      createdAt: snapshot.savedAt ?? snapshot.createdAt,
      reason: snapshot.auto ? 'auto' : snapshot.manual ? 'manual' : 'copy',
      label: snapshot.reason,
      wordCount: manuscriptWordCount(manuscript),
      sectionCount: manuscript.sections.length,
      fingerprint: manuscriptFingerprint(manuscript),
      manuscript,
    })
  }
  return { versions, damaged }
}

/** Jedan popis, najstarije prvo. Ista verzija spremljena na oba mjesta s istim opisom prikazuje se jednom. */
export function mergeVersions(history: readonly ManuscriptVersion[], copies: readonly ManuscriptVersion[]): ManuscriptVersion[] {
  const seen = new Set(history.map((version) => `${version.fingerprint}|${version.label}`))
  return [...history, ...copies.filter((copy) => !seen.has(`${copy.fingerprint}|${copy.label}`))]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}
