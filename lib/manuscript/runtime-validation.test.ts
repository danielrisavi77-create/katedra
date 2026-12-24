import { describe, expect, it } from 'vitest'

import { createManuscript } from './model'
import { validateLocalManuscript, validateStoredManuscript } from './runtime-validation'

describe('stored manuscript validation', () => {
  it('accepts a valid manuscript for the requested project', () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })

    expect(validateStoredManuscript(manuscript, 'project-1')).toEqual(manuscript)
  })

  it('rejects malformed or cross-project stored values', () => {
    const manuscript = createManuscript({ projectId: 'project-1', workType: 'z' })

    expect(validateStoredManuscript({ ...manuscript, sections: null }, 'project-1')).toBeNull()
    expect(validateStoredManuscript(manuscript, 'project-2')).toBeNull()
  })

  it('rad s ovog uređaja otvara se i kad je poglavlje iznad granice poslužitelja, ali ne kad mu je oblik neispravan', () => {
    const base = createManuscript({ projectId: 'project-1', workType: 's' })
    const text = 'a'.repeat(400_001)
    const large = { ...base, sections: base.sections.map((section, index) => index ? section : { ...section, title: 'n'.repeat(400), content: { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } }) }
    expect(validateLocalManuscript(large, 'project-1')).toEqual(large)
    // Negativne kontrole: poslužitelj ima svoju granicu, a tuđi i oštećeni rad se ni ovdje ne otvara.
    expect(validateStoredManuscript(large, 'project-1')).toBeNull()
    expect(validateLocalManuscript(large, 'project-2')).toBeNull()
    expect(validateLocalManuscript({ ...large, sections: null }, 'project-1')).toBeNull()
  })
})
