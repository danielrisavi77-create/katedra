// Studio između poglavlja namjerno zastane (HOLD_MS u use-chat-live-writing.ts) da student stigne vidjeti
// korak. U testovima je to čisto čekanje (oko 40 puta po 450 ms), pa se baš ta odgoda skraćuje na nulu.
// Svi ostali tajmeri (waitFor, rokovi, provjera servera) ostaju kakvi jesu.
import { vi } from 'vitest'

export const STUDIO_HOLD_MS = 450

export function skipStudioHold(): void {
  const real = globalThis.setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: TimerHandler, ms?: number, ...args: unknown[]) =>
    real(handler as () => void, ms === STUDIO_HOLD_MS ? 0 : ms, ...args)) as unknown as typeof setTimeout)
}
