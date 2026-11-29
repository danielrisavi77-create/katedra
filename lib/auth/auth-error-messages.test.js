import { describe, expect, it } from 'vitest'

import { PASSWORD_TOO_WEAK, passwordUpdateErrorMessage, signUpErrorMessage } from './auth-error-messages'

describe('passwordUpdateErrorMessage', () => {
  it('maps known Supabase codes to Croatian copy', () => {
    expect(passwordUpdateErrorMessage({ code: 'same_password' })).toBe('Nova lozinka mora biti drukčija od stare.')
    expect(passwordUpdateErrorMessage({ code: 'weak_password' })).toBe(PASSWORD_TOO_WEAK)
  })

  it('never leaks the raw provider message', () => {
    expect(passwordUpdateErrorMessage({ code: 'x', message: 'Internal error' })).toBe('Lozinku trenutno nije moguće promijeniti. Pokušaj ponovno.')
    expect(passwordUpdateErrorMessage(null)).not.toContain('Internal')
  })
})

describe('signUpErrorMessage', () => {
  it('maps known Supabase codes to Croatian copy', () => {
    expect(signUpErrorMessage({ code: 'user_already_exists' })).toContain('već postoji')
    expect(signUpErrorMessage({ code: 'email_address_invalid' })).toContain('e-mail adresu')
    expect(signUpErrorMessage({ code: 'weak_password' })).toBe(PASSWORD_TOO_WEAK)
  })

  it('falls back to a generic message', () => {
    expect(signUpErrorMessage({ code: 'unexpected_failure', message: 'Database error saving new user' })).toBe('Registracija trenutno nije uspjela. Pokušaj ponovno.')
  })
})
