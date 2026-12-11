// Demo nacin rada za prezentacije fakultetima (PRODUCT_CONSTITUTION.md, "Smjer proizvoda").
// Zadano iskljucen. Ukljucuje se samo postavkom posluzitelja KATEDRA_DEMO_MODE=true i samo za
// racune prezentatora iz KATEDRA_DEMO_ACCOUNTS (potvrdeni e-mail, usporedba nakon normalizacije).
// Gard ne daje nikakvu novu ovlast: projekt nastaje kroz postojeci /api/state, a pisanje se
// naplacuje kao i svaki drugi rad. Skriva samo prezentacijsko sucelje.

export type DemoAccessReason =
  | 'allowlisted_confirmed_email'
  | 'demo_mode_disabled'
  | 'unauthenticated'
  | 'email_missing'
  | 'email_unconfirmed'
  | 'email_not_allowlisted'

/** HTTP status koji odgovara odluci: 404 kad je demo iskljucen, 401 bez prijave, 403 izvan popisa. */
export type DemoAccessStatus = 200 | 401 | 403 | 404

export interface DemoAccessUser {
  email?: string | null
  email_confirmed_at?: string | null
}

export interface DemoAccessResult {
  allowed: boolean
  status: DemoAccessStatus
  reason: DemoAccessReason
}

type DemoAccessRuntime = Record<string, string | undefined>

function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLocaleLowerCase('en-US') : ''
}

function configuredDemoAccounts(runtime: DemoAccessRuntime): Set<string> {
  return new Set(
    (runtime.KATEDRA_DEMO_ACCOUNTS || '')
      .split(',')
      .map(normalizeEmail)
      .filter(Boolean),
  )
}

export function isDemoModeEnabled(runtime: DemoAccessRuntime = process.env): boolean {
  return runtime.KATEDRA_DEMO_MODE === 'true'
}

export function getDemoAccess(
  user: DemoAccessUser | null | undefined,
  runtime: DemoAccessRuntime = process.env,
): DemoAccessResult {
  // Iskljucen demo ne otkriva da stranica postoji, ni prijavljenima ni gostima.
  if (!isDemoModeEnabled(runtime)) return { allowed: false, status: 404, reason: 'demo_mode_disabled' }
  if (!user) return { allowed: false, status: 401, reason: 'unauthenticated' }

  const email = normalizeEmail(user.email)
  if (!email) return { allowed: false, status: 403, reason: 'email_missing' }
  // Samo email_confirmed_at: user_metadata i confirmed_at nisu dokaz vlasnistva nad adresom.
  if (!user.email_confirmed_at) return { allowed: false, status: 403, reason: 'email_unconfirmed' }
  if (!configuredDemoAccounts(runtime).has(email)) {
    return { allowed: false, status: 403, reason: 'email_not_allowlisted' }
  }
  return { allowed: true, status: 200, reason: 'allowlisted_confirmed_email' }
}
