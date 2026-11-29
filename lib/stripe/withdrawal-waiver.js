// Izričit zahtjev za trenutnim izvršenjem i potvrda gubitka prava na
// jednostrani raskid ugovora (Direktiva 2011/83/EU čl. 16(m); ZZP).
// Bez ove potvrde checkout ne otvara Stripe sesiju. Dokaz pristanka sprema se
// samo u Stripe Checkout Session metadata (bez nove tablice ili migracije).
//
// Kad se tekst potvrde promijeni, podigni verziju: stari klijent tada dobiva
// 400 i mora ponovno pokazati (i dobiti potvrdu za) novi tekst.
export const WITHDRAWAL_WAIVER_COPY_VERSION = 'uvjeti-s5-2026-11-29'

export const WITHDRAWAL_WAIVER_COPY = 'Izričito tražim da isporuka Passa (pristup digitalnom sadržaju i uslugama za ovaj projekt) počne odmah, prije isteka roka od 14 dana za jednostrani raskid ugovora, i potvrđujem da time gubim pravo na jednostrani raskid ugovora (odustajanje) od trenutka kad isporuka počne.'

export const WITHDRAWAL_WAIVER_REQUIRED_CODE = 'withdrawal_waiver_required'

// Svaka verzija teksta koju je checkout ikad prikazao, s točnim tekstom.
// Webhook prihvaća samo poznate verzije, a e-mail potvrde citira upravo tekst
// koji je kupac potvrdio. Kad se tekst promijeni, DODAJ novi unos; stari
// ostaje dok god se sesija stvorena s njim još može platiti.
export const WITHDRAWAL_WAIVER_COPIES = Object.freeze({
  [WITHDRAWAL_WAIVER_COPY_VERSION]: WITHDRAWAL_WAIVER_COPY,
})

/**
 * @param {{ withdrawalWaiver?: unknown, withdrawalWaiverVersion?: unknown }} input
 * @returns {{ ok: true } | { ok: false, status: 400, code: string, error: string }}
 */
export function validateWithdrawalWaiver({ withdrawalWaiver, withdrawalWaiverVersion } = {}) {
  if (withdrawalWaiver !== true || withdrawalWaiverVersion !== WITHDRAWAL_WAIVER_COPY_VERSION) {
    return {
      ok: false,
      status: 400,
      code: WITHDRAWAL_WAIVER_REQUIRED_CODE,
      error: 'Za kupnju potvrdi da tražiš trenutni početak isporuke i da time gubiš pravo na jednostrani raskid ugovora.',
    }
  }
  return { ok: true }
}

/**
 * Čita dokaz odricanja iz metapodataka plaćene Stripe sesije (webhook).
 * @param {Record<string, unknown> | null | undefined} metadata
 * @returns {{ ok: true, version: string, copy: string, acceptedAt: string | null }
 *   | { ok: false, reason: 'waiver_ack_missing' | 'waiver_version_unknown' }}
 */
export function readWithdrawalWaiverMetadata(metadata) {
  if (metadata?.withdrawal_waiver_ack !== 'true') return { ok: false, reason: 'waiver_ack_missing' }
  const version = metadata?.withdrawal_waiver_version
  if (typeof version !== 'string' || !Object.prototype.hasOwnProperty.call(WITHDRAWAL_WAIVER_COPIES, version)) {
    return { ok: false, reason: 'waiver_version_unknown' }
  }
  const acceptedAt = typeof metadata?.withdrawal_waiver_at === 'string' ? metadata.withdrawal_waiver_at : null
  return { ok: true, version, copy: WITHDRAWAL_WAIVER_COPIES[version], acceptedAt }
}

/**
 * Stripe metadata: sve vrijednosti su stringovi; vrijeme je poslužiteljsko.
 * @param {Date} [now]
 */
export function withdrawalWaiverMetadata(now = new Date()) {
  return {
    withdrawal_waiver_ack: 'true',
    withdrawal_waiver_at: now.toISOString(),
    withdrawal_waiver_version: WITHDRAWAL_WAIVER_COPY_VERSION,
  }
}
