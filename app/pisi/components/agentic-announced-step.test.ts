import { describe, expect, it } from 'vitest'
import { selectAnnouncedStep } from './agentic-dashboard'

const s = (id: string, status: string) => ({ id, status })

describe('selectAnnouncedStep', () => {
  it('announces the running step, not the final planned step', () => {
    expect(selectAnnouncedStep([s('intake', 'verified'), s('research', 'running'), s('export', 'pending')])?.id).toBe('research')
  })
  it('announces a retrying step as in progress', () => {
    expect(selectAnnouncedStep([s('intake', 'verified'), s('writing', 'retrying'), s('export', 'pending')])?.id).toBe('writing')
  })
  it('announces a blocked step when nothing runs', () => {
    expect(selectAnnouncedStep([s('intake', 'verified'), s('research', 'blocked'), s('export', 'pending')])?.id).toBe('research')
  })
  it('announces the next pending step before start', () => {
    expect(selectAnnouncedStep([s('intake', 'pending'), s('export', 'pending')])?.id).toBe('intake')
  })
  it('announces the last step when all are done', () => {
    expect(selectAnnouncedStep([s('intake', 'verified'), s('export', 'verified')])?.id).toBe('export')
  })
  it('returns undefined without steps', () => {
    expect(selectAnnouncedStep([])).toBeUndefined()
  })
})
