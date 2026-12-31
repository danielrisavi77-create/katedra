import type { reviewQueue } from './passage-audit'

interface Identity {
  id: string
  agreed: boolean
  registryVerified: boolean
  documentAudit?: { status: string; doiMatch?: boolean; titleMatch?: boolean; issueMatch?: boolean; editionAmbiguous?: boolean }
  packageIdentity?: { status: string }
}

/** Retrospective diagnostic only. This cannot create a signed generation input. */
export function sourceReadiness(identities: Identity[], queue: ReturnType<typeof reviewQueue>) {
  const cited = new Set(queue.flatMap(q => q.claim.citationIds))
  const bound = new Set(queue.flatMap(q => q.claim.support?.map(s => s.citationId) ?? []))
  const decisions = identities.filter(i => cited.has(i.id)).map(i => {
    const doc = i.documentAudit
    const both = doc?.status === 'verified' && i.packageIdentity?.status === 'verified'
    const exactDoi = i.registryVerified && doc?.doiMatch && doc.titleMatch && doc.issueMatch && !doc.editionAmbiguous
    const reason = !i.agreed ? 'identity_required' : !doc ? 'missing_document' :
      doc.status === 'blocked' || i.packageIdentity?.status === 'conflict' || !(both || exactDoi)
        ? 'document_mismatch' : !bound.has(i.id) ? 'missing_passages' : 'ready'
    return { id: i.id, reason }
  })
  const eligible = decisions.filter(d => d.reason === 'ready').length
  const unbound = queue.reduce((n, q) => n + q.claim.citationIds.filter(id =>
    !q.claim.support?.some(s => s.citationId === id)).length, 0)
  return { cited: cited.size, eligible, unbound, decisions,
    complete: cited.size > 0 && eligible === cited.size && !unbound && !queue.some(q => q.flags.includes('unmatched')) }
}
