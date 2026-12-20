import { describe, expect, it } from 'vitest'

import { FIXED_MARKERS, metaNoteFindings } from './meta-notes'

describe('FIXED_MARKERS', () => {
  it('uz četiri oznake izvora sadrži oznaku za podatak, pa ju savjet o napomenama navodi kao dopuštenu', () => {
    expect(FIXED_MARKERS).toContain('[PODATAK: opis]')
    const [finding] = metaNoteFindings([{ chapter: 'Uvod', sentence: 'Napomena za studenta: dopuni.' }])
    expect(finding.advice).toContain('[PODATAK: opis]')
  })

  it('negativna kontrola: izmišljena oznaka nije na popisu', () => {
    expect(FIXED_MARKERS).not.toContain('[IZMISLI: opis]' as never)
  })
})
