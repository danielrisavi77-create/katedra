// ============================================================
// KATEDRA — potvrda sklopljenog ugovora na trajnom mediju
// (Direktiva 2011/83/EU čl. 8(7); ZZP): nakon što webhook dodijeli Pass,
// kupac dobiva e-mail s Passom, cijenom, datumom, podacima o trgovcu, tekstom
// i verzijom potvrde o odricanju od prava na odustajanje te poveznicom na
// /uvjeti.
//
// Isti obrazac kao app/api/withdrawal (Resend, RESEND_API_KEY), uz vlastitu
// adresu pošiljatelja KATEDRA_PURCHASE_FROM_EMAIL. Bez konfiguracije slanje se
// preskače uz upozorenje; webhook nikad ne pada zbog e-maila.
//
// Idempotencija: Resend idempotencyKey izveden iz Stripe session id-a, a
// sadržaj je deterministički (vrijeme iz Stripe eventa, ne iz sata
// poslužitelja), pa ponovljena isporuka istog eventa ne šalje drugi e-mail.
// Resend pamti ključ ograničeno vrijeme (24 h); trajni zapis bez nove
// tablice ne postoji.
//
// Nikad ne stavljati tekst rukopisa ni korisnikov tekst (npr. temu) u e-mail.
// ============================================================
import { Resend } from 'resend'
import { safeOperationalEvent } from '../observability/operational-events'

export const PURCHASE_CONFIRMATION_FROM_ENV = 'KATEDRA_PURCHASE_FROM_EMAIL'

// Isti rezervirani podaci kao app/uvjeti/page.jsx §1 i §13 (test pazi da se ne
// raziđu). Zamijeniti na oba mjesta kad tvrtka bude upisana.
export const TRADER_IDENTITY = Object.freeze({
  name: '[NAZIV TVRTKE]',
  oib: '[OIB]',
  address: '[ADRESA]',
  country: 'Hrvatska',
  email: 'podrska@katedra.hr',
})

const DEFAULT_APP_URL = 'https://katedra.hr'

/** @param {string} sessionId */
export function purchaseConfirmationIdempotencyKey(sessionId) {
  return `katedra-pass-confirmation/${sessionId}`
}

function appBaseUrl() {
  const url = String(process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '')
  return /^https?:\/\//i.test(url) ? url : DEFAULT_APP_URL
}

/**
 * @param {{ sessionId: string, passName: string, amountTotal: number, currency: string,
 *   paidAt: Date, waiver: { version: string, copy: string, acceptedAt: string | null },
 *   windowDays: number }} input
 */
export function buildPurchaseConfirmationEmail({ sessionId, passName, amountTotal, currency, paidAt, waiver, windowDays }) {
  const zone = { timeZone: 'Europe/Zagreb' }
  const price = new Intl.NumberFormat('hr-HR', { style: 'currency', currency: String(currency || 'eur').toUpperCase() })
    .format(amountTotal / 100)
  const date = paidAt.toLocaleString('hr-HR', { dateStyle: 'long', timeStyle: 'medium', ...zone })
  const acceptedAt = waiver.acceptedAt && !Number.isNaN(Date.parse(waiver.acceptedAt))
    ? new Date(waiver.acceptedAt).toLocaleString('hr-HR', { dateStyle: 'long', timeStyle: 'medium', ...zone })
    : null
  const termsUrl = `${appBaseUrl()}/uvjeti`
  const t = TRADER_IDENTITY
  const text = [
    'Potvrđujemo sklopljeni ugovor za Katedra Pass.',
    '',
    `Proizvod: ${passName}`,
    `Cijena: ${price}`,
    `Datum: ${date}`,
    `Trajanje: ${windowDays} dana od aktivacije`,
    `Broj narudžbe: ${sessionId}`,
    '',
    'Trgovac:',
    `${t.name}, OIB ${t.oib}, ${t.address}, ${t.country}`,
    `E-mail: ${t.email}`,
    '',
    'Pravo na jednostrani raskid ugovora (odustajanje):',
    'Pri kupnji si izričito potvrdio/la sljedeće:',
    `"${waiver.copy}"`,
    `Verzija teksta: ${waiver.version}${acceptedAt ? `, potvrđeno: ${acceptedAt}` : ''}`,
    '',
    `Uvjeti korištenja: ${termsUrl}`,
    '',
    `Za pitanja odgovori na ovaj e-mail ili piši na ${t.email}.`,
    '',
    '— Katedra',
  ].join('\n')
  return { subject: `Potvrda kupnje: ${passName} — Katedra`, text }
}

/** @param {Parameters<typeof safeOperationalEvent>[0]} event */
function warn(event) {
  console.warn(JSON.stringify(safeOperationalEvent(event)))
}

/**
 * Nikad ne baca. Vraća ishod za logove i testove.
 * @param {{ to: string | null | undefined, userId?: string, projectId?: string }
 *   & Parameters<typeof buildPurchaseConfirmationEmail>[0]} input
 * @returns {Promise<{ status: 'sent' | 'skipped' | 'failed', reason?: string }>}
 */
export async function sendPurchaseConfirmation(input) {
  const { to, userId, projectId, sessionId } = input
  const base = { sessionId, userId, projectId }
  const apiKey = process.env.RESEND_API_KEY
  const from = String(process.env[PURCHASE_CONFIRMATION_FROM_ENV] || '').trim()
  const testSender = /@resend\.dev$/i.test(from)
  if (!apiKey || !from || (process.env.NODE_ENV === 'production' && testSender)) {
    warn({ ...base, eventName: 'purchase_confirmation_email_not_configured', outcome: 'skipped', reason: 'email_provider_not_configured' })
    return { status: 'skipped', reason: 'not_configured' }
  }
  if (typeof to !== 'string' || !to.includes('@')) {
    warn({ ...base, eventName: 'purchase_confirmation_email_recipient_missing', outcome: 'manual_review_required', reason: 'recipient_missing' })
    return { status: 'skipped', reason: 'recipient_missing' }
  }
  try {
    const { subject, text } = buildPurchaseConfirmationEmail(input)
    const resend = new Resend(apiKey)
    const sent = await resend.emails.send(
      { from, to, subject, text },
      { idempotencyKey: purchaseConfirmationIdempotencyKey(sessionId) },
    )
    // Resend vraća API greške kao { data: null, error } umjesto bacanja.
    if (sent?.error || !sent?.data?.id) throw sent?.error || new Error('Email acceptance unavailable')
    console.info(JSON.stringify(safeOperationalEvent({ ...base, eventName: 'purchase_confirmation_email_sent', outcome: 'sent' })))
    return { status: 'sent' }
  } catch (error) {
    console.error(JSON.stringify(safeOperationalEvent({
      ...base, eventName: 'purchase_confirmation_email_failed', outcome: 'manual_review_required', error,
    })))
    return { status: 'failed', reason: 'send_failed' }
  }
}
