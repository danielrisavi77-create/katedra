'use client'

import type { LegacyWorkType } from '../../../lib/manuscript/types'
import { isPassSellable } from './pass-dialog'

export type PassButtonStatus = 'idle' | 'checking' | 'active' | 'admin' | 'needed' | 'error'

export function passButtonLabel(status: PassButtonStatus, sellable: boolean): string {
  if (status === 'admin') return 'Admin pristup'
  if (status === 'active') return 'Pass aktivan'
  if (status === 'checking') return 'Provjera Passa…'
  return sellable ? 'Aktiviraj Pass' : 'Uskoro'
}

export function PassStatusButton({ status, workType, sellablePasses = [], onOpen }: {
  status: PassButtonStatus
  workType: LegacyWorkType
  sellablePasses?: readonly string[]
  onOpen: () => void
}) {
  const active = status === 'active' || status === 'admin'
  return (
    <button type="button" className="pis-pass-status" data-state={status} disabled={active || status === 'checking'} onClick={onOpen}>
      {passButtonLabel(status, isPassSellable(workType, sellablePasses))}
    </button>
  )
}
