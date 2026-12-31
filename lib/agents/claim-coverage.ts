import type { ClaimSupport } from './contracts'

/** One passage cannot vouch for a different source. Quotation matching alone
 * also cannot establish that the quoted statement entails the claim. */
export function hasCompleteSupport(ids: readonly string[], support: readonly ClaimSupport[]): boolean {
  const cited = new Set(ids)
  const checked = new Set<string>()
  if (!cited.size || cited.has('')) return false
  for (const item of support) {
    const v = item.verification
    if (!cited.has(item.citationId) || !item.quote?.trim() || !item.locator?.trim()
      || v?.status !== 'verified' || v.claimSupported !== 'supported'
      || v.method !== 'independent_gateway' || !Number.isFinite(Date.parse(v.checkedAt))) return false
    checked.add(item.citationId)
  }
  return checked.size === cited.size
}
