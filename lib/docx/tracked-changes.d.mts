export interface RevisionMarks {
  insertions: number
  deletions: number
  moves: number
  checked: boolean
}

export function acceptTrackedMoves<T extends ArrayBuffer | Uint8Array>(data: T): Promise<{ data: T | Uint8Array; marks: RevisionMarks }>
export function trackedChangesNote(marks: RevisionMarks): string | null
