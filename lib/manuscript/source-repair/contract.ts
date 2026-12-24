// Podaci zadatka source_repair (dio ugovora /api/chat): rečenice s nalazom i oznake odlomaka koji već idu uz zahtjev.
// Bez uputa modelu: uputu gradi server (lib/server/writing-engine/source-repair.ts).
import type { EvidenceSnapshot } from '../ai-task-contract'

export interface SourceRepairItem {
  /** Rečenica u kojoj su citati zamijenjeni oznakama ⟦1⟧, ⟦2⟧ ... */
  sentence: string
  /** Što oznaka zamjenjuje, redom ("Tao i sur. (2025)"). */
  marks: string[]
  problem: string
  note: string
  /** Odlomci za ovu rečenicu, redom P1, P2 ...: passageRef odlomka iz context.evidence ili abstractRef izvora. */
  passages: string[]
}

/** Najveći zahtjev (5 rečenica, 30 odlomaka po 700 znakova) stane pod TASK_INPUT_CAP u jednom pozivu (budget.test.ts). */
export const SOURCE_REPAIR_LIMITS = { items: 5, sentenceChars: 1_200, marks: 8, markChars: 120, noteChars: 300, passages: 6, refChars: 300 } as const

// Izvor bez paginacije broji odlomke po stranici datoteke, pa se isti broj ponavlja: početak teksta razlikuje odlomke.
export const passageRef = (item: Pick<EvidenceSnapshot, 'sourceId' | 'pageLabel' | 'passage' | 'text'>): string => `${item.sourceId}|${item.pageLabel ?? ''}|${item.passage}|${item.text.replace(/\s+/g, ' ').trim().slice(0, 40)}`
export const abstractRef = (sourceId: string): string => `sazetak|${sourceId}`

/** Oznaka odlomka u uputi (P1, P2 ...) po redu prvog pojavljivanja; isti račun na klijentu i serveru. */
export function passageKeys(items: readonly Pick<SourceRepairItem, 'passages'>[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const item of items) for (const ref of item.passages) if (!out.has(ref)) out.set(ref, `P${out.size + 1}`)
  return out
}
