// Google sign-in je skriven dok provider nije uključen u Supabaseu.
// NEXT_PUBLIC_ varijabla mora se čitati doslovno da je Next ugradi u bundle.
export function isGoogleAuthEnabled() {
  return process.env.NEXT_PUBLIC_KATEDRA_GOOGLE_AUTH_ENABLED === 'true'
}

// Isti callback kao za e-mail potvrdu: /auth/callback razmjenjuje code za sesiju
// i vraća na već sanirani ?redirect= (resolvePostAuthRedirect).
export function buildOAuthRedirectTo(origin, authRedirect) {
  return `${origin}/auth/callback?redirect=${encodeURIComponent(authRedirect)}`
}

export async function startGoogleSignIn(supabase, { origin, authRedirect }) {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: buildOAuthRedirectTo(origin, authRedirect) },
  })
  return { error: error ?? null }
}
