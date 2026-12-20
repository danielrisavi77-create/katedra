import { describe, expect, it } from 'vitest'

import { validateCheckoutConfirmation, validateCheckoutProject } from './checkout-validation'

const PROJECT_ID = '3f2b8a54-6c1d-4e0a-9b7e-1d2c3a4b5c6d'

describe('validateCheckoutConfirmation', () => {
  it('fails closed when the canonical stored topic is not a string', () => {
    expect(validateCheckoutConfirmation({
      topic: 'Nova tema',
      projectTopic: { prompt: 'kontaminirani zapis' },
      lockConfirmation: true,
    })).toMatchObject({ ok: false, status: 409 })
  })

  it('rejects oversized or control-character topics', () => {
    expect(validateCheckoutConfirmation({
      topic: 'x'.repeat(501),
      projectTopic: 'Tema',
      lockConfirmation: true,
    })).toMatchObject({ ok: false, status: 400 })

    expect(validateCheckoutConfirmation({
      topic: 'Tema\nsa kontrolnim znakom',
      projectTopic: 'Tema\nsa kontrolnim znakom',
      lockConfirmation: true,
    })).toMatchObject({ ok: false, status: 400 })
  })
})

describe('validateCheckoutProject za specijalisticki i doktorski paket', () => {
  it('prihvaca paket samo za projekt odgovarajuce kanonske vrste', () => {
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'specialist' }, 'specijalisticki')).toEqual({ ok: true })
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'doctoral' }, 'doktorski')).toEqual({ ok: true })
  })

  it('odbija doktorski paket za diplomski projekt i obratno (negativna kontrola)', () => {
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'graduate' }, 'doktorski')).toMatchObject({ ok: false, status: 400 })
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'doctoral' }, 'diplomski')).toMatchObject({ ok: false, status: 400 })
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'specialist' }, 'doktorski')).toMatchObject({ ok: false, status: 400 })
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'doctoral' }, 'specijalisticki')).toMatchObject({ ok: false, status: 400 })
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'final' }, 'specijalisticki')).toMatchObject({ ok: false, status: 400 })
  })

  it('odbija nepoznat paket', () => {
    expect(validateCheckoutProject({ projectId: PROJECT_ID, workTypeCanonical: 'doctoral' }, 'doktorat')).toMatchObject({ ok: false, status: 400 })
  })
})
