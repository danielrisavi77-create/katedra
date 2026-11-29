// Jedini server-validirani popis Passova koji se prodaju (vlasnik, 2026-11-29:
// pri lansiranju se prodaju samo dokazani Passovi). Zadano je prazno: dok
// KATEDRA_SELLABLE_PASSES nije postavljen, nista nije kupljivo. Nepoznati
// kljucevi se ignoriraju. Ne mijenja entitlement/billing ugovore; sloj je
// ispod postojecih billing zastavica i iznad Stripe poziva.
import { KATEDRA_PACKAGES } from './catalog'

export function parseSellablePasses(raw) {
  if (typeof raw !== 'string') return []
  const keys = raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
  return [...new Set(keys)].filter((key) => Object.prototype.hasOwnProperty.call(KATEDRA_PACKAGES, key))
}

export function getSellablePasses(env = process.env) {
  return parseSellablePasses(env.KATEDRA_SELLABLE_PASSES)
}

export function isPassSellable(packageKey, env = process.env) {
  return typeof packageKey === 'string' && getSellablePasses(env).includes(packageKey)
}
