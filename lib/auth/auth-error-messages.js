// Croatian, non-technical messages for Supabase auth errors. Raw provider
// messages (English, internal) are never shown to the user.

export const PASSWORD_TOO_WEAK = 'Lozinka je preslaba: barem 8 znakova. Odaberi dužu lozinku koju je teško pogoditi.'

export function passwordUpdateErrorMessage(error) {
  switch (error?.code) {
    case 'same_password': return 'Nova lozinka mora biti drukčija od stare.'
    case 'weak_password': return PASSWORD_TOO_WEAK
    default: return 'Lozinku trenutno nije moguće promijeniti. Pokušaj ponovno.'
  }
}

export function signUpErrorMessage(error) {
  switch (error?.code) {
    case 'user_already_exists':
    case 'email_exists':
      return 'Račun s ovom e-mail adresom već postoji. Prijavi se ili zatraži novu lozinku.'
    case 'email_address_invalid': return 'Provjeri e-mail adresu — čini se da nije ispravna.'
    case 'weak_password': return PASSWORD_TOO_WEAK
    default: return 'Registracija trenutno nije uspjela. Pokušaj ponovno.'
  }
}
