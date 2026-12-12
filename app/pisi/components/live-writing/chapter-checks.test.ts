// RP7: provjere nacrta nakon studentove izmjene ne smiju tvrditi da je uredeni tekst provjeren.
import { describe, expect, it } from 'vitest'

import { summarizeChecks } from '../../../../lib/agents/autopilot-checks'
import { checksHeadline } from './chapter-checks'

describe('checksHeadline', () => {
  const verified = summarizeChecks({ text: 'Tekst.', run: { findings: [], questions: [], failed: [], notRun: [], notApplicable: [] }, coverage: null, parts: null, fix: null })

  it('zastarjele provjere ne kazu da je tekst provjeren', () => {
    expect(verified.verified).toBe(true)
    expect(checksHeadline(verified)).toContain('nisu našle blokirajući nalaz')
    expect(checksHeadline(verified, true)).toContain('uređeni tekst nije provjeren')
    expect(checksHeadline(verified, true)).not.toContain('nisu našle blokirajući nalaz')
  })
})
