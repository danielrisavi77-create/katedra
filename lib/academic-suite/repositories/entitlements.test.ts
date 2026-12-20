import { describe, expect, it } from 'vitest'

import { hasActiveProjectPass, lookupActiveProjectPass, lookupActiveProjectPassForProduct } from './entitlements'

type EntitlementFixture = {
  id: string
  user_id: string
  academic_project_id: string | null
  provider: string
  product_id: string | null
  work_type: string | null
  status: string
  purchase_expires_at: string
}

const NOW = new Date('2026-08-06T12:00:00.000Z')

const ACTIVE_PASS: EntitlementFixture = {
  id: 'entitlement-1',
  user_id: 'user-1',
  academic_project_id: 'project-1',
  provider: 'stripe',
  product_id: null,
  work_type: 'seminarski',
  status: 'active',
  purchase_expires_at: '2026-12-31T23:59:59.000Z',
}

function createEntitlementDb(rows: EntitlementFixture[]) {
  return {
    from(table: string) {
      if (table !== 'entitlements') throw new Error(`Unexpected table: ${table}`)

      const predicates: Array<(row: EntitlementFixture) => boolean> = []
      let limit = Number.POSITIVE_INFINITY

      const query = {
        select() {
          return query
        },
        eq(column: keyof EntitlementFixture, value: string) {
          predicates.push((row) => row[column] === value)
          return query
        },
        is(column: keyof EntitlementFixture, value: null) {
          predicates.push((row) => row[column] === value)
          return query
        },
        or(filter: string) {
          const allowed: string[] = filter.match(/katedra_pass_[a-z]+/g) || []
          const workTypeMatch = filter.match(/work_type\.in\.\(([^)]+)\)/)
          const allowedWorkTypes = workTypeMatch?.[1].split(',') || []
          predicates.push((row) => allowed.includes(row.product_id || '')
            || (row.product_id === null && allowedWorkTypes.includes(row.work_type || '')))
          return query
        },
        gt(column: keyof EntitlementFixture, value: string) {
          predicates.push((row) => String(row[column]) > value)
          return query
        },
        limit(value: number) {
          limit = value
          return query
        },
        async maybeSingle() {
          const data = rows
            .filter((row) => predicates.every((predicate) => predicate(row)))
            .slice(0, limit)[0] ?? null
          return { data, error: null }
        },
      }

      return query
    },
  }
}

async function resolvePass(rows: EntitlementFixture[], overrides: Partial<{ userId: string; projectId: string }> = {}) {
  return hasActiveProjectPass(createEntitlementDb(rows) as never, {
    userId: overrides.userId ?? 'user-1',
    projectId: overrides.projectId ?? 'project-1',
    now: NOW,
  })
}

describe('hasActiveProjectPass', () => {
  it('accepts an active non-expired Katedra Project Pass bound to the same project', async () => {
    await expect(resolvePass([ACTIVE_PASS])).resolves.toBe(true)
  })

  it('rejects an expired entitlement', async () => {
    await expect(
      resolvePass([
        {
          ...ACTIVE_PASS,
          purchase_expires_at: '2026-08-06T11:59:59.000Z',
        },
      ]),
    ).resolves.toBe(false)
  })

  it('rejects an entitlement owned by another user', async () => {
    await expect(resolvePass([{ ...ACTIVE_PASS, user_id: 'user-2' }])).resolves.toBe(false)
  })

  it('rejects an entitlement bound to another academic project', async () => {
    await expect(
      resolvePass([{ ...ACTIVE_PASS, academic_project_id: 'project-2' }]),
    ).resolves.toBe(false)
  })

  it('rejects a non-active entitlement', async () => {
    await expect(resolvePass([{ ...ACTIVE_PASS, status: 'consumed' }])).resolves.toBe(false)
  })

  it('rejects a Lekta retail entitlement even when it is active and project-bound', async () => {
    await expect(
      resolvePass([
        {
          ...ACTIVE_PASS,
          provider: 'lemonsqueezy',
          product_id: 'pass_semestralni',
        },
      ]),
    ).resolves.toBe(false)
  })

  it('rejects an unknown Stripe catalog product', async () => {
    await expect(
      resolvePass([{ ...ACTIVE_PASS, product_id: 'some-catalog-product' }]),
    ).resolves.toBe(false)
  })

  it('rejects a null-product entitlement for a work type outside the Katedra catalog', async () => {
    await expect(
      resolvePass([{ ...ACTIVE_PASS, work_type: 'doktorski' }]),
    ).resolves.toBe(false)
  })

  it('accepts a known Katedra catalog Pass product', async () => {
    await expect(
      resolvePass([{ ...ACTIVE_PASS, product_id: 'katedra_pass_diplomski' }]),
    ).resolves.toBe(true)
  })

  it('accepts the new specijalisticki and doktorski catalog Pass products in the account-level lookup', async () => {
    await expect(resolvePass([{ ...ACTIVE_PASS, product_id: 'katedra_pass_specijalisticki' }])).resolves.toBe(true)
    await expect(resolvePass([{ ...ACTIVE_PASS, product_id: 'katedra_pass_doktorski' }])).resolves.toBe(true)
    await expect(resolvePass([{ ...ACTIVE_PASS, product_id: 'katedra_pass_doktorat' }])).resolves.toBe(false)
    await expect(resolvePass([{ ...ACTIVE_PASS, product_id: null, work_type: 'specijalisticki' }])).resolves.toBe(false)
  })

  it('returns false when there is no matching entitlement', async () => {
    await expect(resolvePass([])).resolves.toBe(false)
  })

  it('fails closed when the entitlement client throws', async () => {
    await expect(hasActiveProjectPass({
      from() { throw new Error('database unavailable') },
    } as never, { userId: 'user-1', projectId: 'project-1', now: NOW })).resolves.toBe(false)
  })

  it('preserves entitlement lookup errors for strict callers', async () => {
    await expect(lookupActiveProjectPass({
      from() { throw new Error('database unavailable') },
    } as never, { userId: 'user-1', projectId: 'project-1', now: NOW })).resolves.toMatchObject({ ok: false })
  })
})

describe('lookupActiveProjectPassForProduct', () => {
  it('accepts the legacy null-product Pass when its work type matches the requested SKU', async () => {
    await expect(lookupActiveProjectPassForProduct(createEntitlementDb([ACTIVE_PASS]) as never, {
      userId: 'user-1',
      projectId: 'project-1',
      productId: 'katedra_pass_seminarski',
      now: NOW,
    })).resolves.toEqual({ ok: true, active: true })
  })

  it('prepoznaje specijalisticki i doktorski Pass samo po tocnom product_id', async () => {
    for (const [productId, workType] of [['katedra_pass_specijalisticki', 'specijalisticki'], ['katedra_pass_doktorski', 'doktorski']] as const) {
      await expect(lookupActiveProjectPassForProduct(createEntitlementDb([{ ...ACTIVE_PASS, product_id: productId, work_type: workType }]) as never, {
        userId: 'user-1', projectId: 'project-1', productId, now: NOW,
      })).resolves.toEqual({ ok: true, active: true })
      // Naslijedeni red bez product_id nikad ne vrijedi za nove Passove (negativna kontrola).
      await expect(lookupActiveProjectPassForProduct(createEntitlementDb([{ ...ACTIVE_PASS, product_id: null, work_type: workType }]) as never, {
        userId: 'user-1', projectId: 'project-1', productId, now: NOW,
      })).resolves.toEqual({ ok: true, active: false })
    }
  })

  it('doktorski Pass ne otkljucava specijalisticki projekt i obratno', async () => {
    await expect(lookupActiveProjectPassForProduct(createEntitlementDb([{ ...ACTIVE_PASS, product_id: 'katedra_pass_doktorski', work_type: 'doktorski' }]) as never, {
      userId: 'user-1', projectId: 'project-1', productId: 'katedra_pass_specijalisticki', now: NOW,
    })).resolves.toEqual({ ok: true, active: false })
    await expect(lookupActiveProjectPassForProduct(createEntitlementDb([{ ...ACTIVE_PASS, product_id: 'katedra_pass_diplomski', work_type: 'diplomski' }]) as never, {
      userId: 'user-1', projectId: 'project-1', productId: 'katedra_pass_doktorski', now: NOW,
    })).resolves.toEqual({ ok: true, active: false })
  })

  it('does not use a legacy Pass from another work type for the requested capability tier', async () => {
    await expect(lookupActiveProjectPassForProduct(createEntitlementDb([{
      ...ACTIVE_PASS,
      work_type: 'zavrsni',
    }]) as never, {
      userId: 'user-1',
      projectId: 'project-1',
      productId: 'katedra_pass_seminarski',
      now: NOW,
    })).resolves.toEqual({ ok: true, active: false })
  })
})
