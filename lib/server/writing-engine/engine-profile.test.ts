import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentBillingReconciliationError, AgentInputUnavailableError } from '../../agents/billing-errors'

const { packProfileRecord } = vi.hoisted(() => ({ packProfileRecord: vi.fn() }))
vi.mock('../../agents/pack-profile.server', () => ({ packProfileRecord }))

import { resolveEngineProfile } from './index'

beforeEach(() => {
  packProfileRecord.mockReset()
})

// RP11: profil je dio uputa autopilota, a upute su dio identiteta naplaćenog koraka.
describe('resolveEngineProfile je deterministički', () => {
  it('prolazni pad paketa baca AgentInputUnavailableError, nikad upute bez profila', async () => {
    packProfileRecord.mockImplementation(async () => { throw Object.assign(new Error('EIO /srv/private/path'), { code: 'EIO' }) })
    const failure = await resolveEngineProfile({ profileId: 'fpzg-politologija-diplomski' }).catch((error: unknown) => error)
    // Worker ga vodi kao reconciliation_pending: isti pokušaj nakon isteka leasea, bez nove naplate.
    expect(failure).toBeInstanceOf(AgentInputUnavailableError)
    expect(failure).toBeInstanceOf(AgentBillingReconciliationError)
    expect(String((failure as Error).message)).not.toContain('EIO')
  })

  it('negativna kontrola: nepoznat profil je null bez greške', async () => {
    packProfileRecord.mockResolvedValue(null)
    await expect(resolveEngineProfile({ profileId: 'ne-postoji' })).resolves.toEqual({ profile: null, overlay: null })
  })
})
