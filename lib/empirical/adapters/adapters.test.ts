import { describe, expect, it } from 'vitest'

import { DISCIPLINE_IDS } from '../../academic/disciplines'
import { SOURCE_POLICY_ROWS, SOURCE_REGISTER } from '../source-policy'
import type { EmpiricalAdapter, SourcePolicyId } from '../types'
import { adapterFor, EMPIRICAL_ADAPTERS, validateAdapter } from './index'

describe('adapteri struka', () => {
  it('svaka struka iz DISCIPLINE_IDS ima adapter s istom strukom', () => {
    expect(Object.keys(EMPIRICAL_ADAPTERS).sort()).toEqual([...DISCIPLINE_IDS].sort())
    for (const id of DISCIPLINE_IDS) expect(adapterFor(id).discipline).toBe(id)
  })

  it('svaki adapter navodi samo izvore iz registra, dizajne u opsegu i poznate metode', () => {
    for (const id of DISCIPLINE_IDS) expect(validateAdapter(adapterFor(id)), id).toEqual([])
  })

  it('negativna kontrola: izmišljen izvor pada', () => {
    const fake = { ...adapterFor('drustvene'), sources: ['sabor', 'index-hr-portal'] as unknown as SourcePolicyId[] }
    expect(validateAdapter(fake).join('\n')).toMatch(/"index-hr-portal" nije u registru/)
  })

  it('negativna kontrola: izvor čiji redak nema provjerene uvjete pada', () => {
    const register = { rows: SOURCE_POLICY_ROWS.map((row) => (row.id === 'eurostat' ? { ...row, verifiedAt: '' } : row)), deny: SOURCE_REGISTER.deny }
    expect(validateAdapter(adapterFor('ekonomija'), register).join('\n')).toMatch(/"eurostat" nije u registru/)
  })

  it('negativna kontrola: dizajn izvan opsega (D7), nepoznata metoda i duplikat padaju', () => {
    const base = adapterFor('tehnika')
    expect(validateAdapter({ ...base, designs: ['D5', 'D7'] }).join('\n')).toMatch(/"D7" nije u opsegu/)
    expect(validateAdapter({ ...base, methods: ['welch_t', 'llm_estimate'] } as unknown as EmpiricalAdapter).join('\n')).toMatch(/nepoznata metoda "llm_estimate"/)
    expect(validateAdapter({ ...base, sources: ['eurostat', 'eurostat'] }).join('\n')).toMatch(/dvostruki izvor/)
  })

  it('nijedan adapter ne nudi zabranjen izvor ni portal', () => {
    const all = new Set(DISCIPLINE_IDS.flatMap((id) => adapterFor(id).sources as readonly string[]))
    for (const deny of SOURCE_REGISTER.deny) expect(all.has(deny.id), deny.id).toBe(false)
  })

  it('zadana postavka t-testa je Welch, a medicina ne prima podatke pacijenata', () => {
    for (const id of DISCIPLINE_IDS) expect(adapterFor(id).defaults.tTest).toBe('welch_t')
    expect(adapterFor('medicina').studentOnly.join(' ')).toMatch(/ne prima ni kao upload/)
  })
})
