import { checkOfficialAct, type GazetteRecord } from '../../academic/official-act'
import { createIndependentCitationVerifier } from '../../agents/source-verification'
import { hasIndependentCitationVerification } from '../../agents/citation-provenance'
import { documentIdentity, type DocumentSnapshot } from './document-identity'
import type { ObranjeniSource } from './checks'

/** Only a separate, trusted registry export supplies evidence. Never follow manuscript URLs. */
export type RegistrySnapshot = Record<string, { checkedAt: string; body: { message?: { DOI?: string } } }>

export async function auditSources(sources: ObranjeniSource[], records: RegistrySnapshot = {}, acts: Record<string, GazetteRecord> = {}, documents: DocumentSnapshot = {}) {
  const verifier = createIndependentCitationVerifier({
    fetchImpl: async (input) => {
      const record = records[String(input).toLowerCase()]
      if (!record?.body?.message?.DOI || !Number.isFinite(Date.parse(record.checkedAt))) {
        return new Response(null, { status: 404 })
      }
      return Response.json(record.body)
    },
  })
  const results = await verifier.verify(sources.map((s, i) => ({
    id: s.id || String(i), title: s.title, authors: s.authors, doi: s.doi,
    year: s.year ? Number(String(s.year).replace(/^(\d{4})[a-z]$/, '$1')) : undefined, url: s.urlOrDoi || s.url, verified: false,
  })))
  return results.map((item, index) => {
    const url = item.url || ''
    const documentAudit = documentIdentity(sources[index], documents)
    const act = !sources[index].doi && checkOfficialAct(sources[index], url, acts[url])
    if (act) return { id: item.id, verified: act.status === 'verified', complete: Boolean(item.authors?.trim() && item.year),
      verification: act, claimSupport: 'not_checked', ...(documentAudit ? { documentAudit } : {}) }
    const record = item.verification?.method === 'crossref'
      ? records[item.verification.evidenceUrl?.toLowerCase() || ''] : undefined
    if (item.verification && record) item.verification.checkedAt = record.checkedAt
    const complete = Boolean(item.authors?.trim() && item.year)
    const verified = complete && hasIndependentCitationVerification(item)
    if (!documentAudit) return { id: item.id, verified, complete, verification: item.verification, claimSupport: 'not_checked' }

    // Only the offline comparison may use a trusted document in the absence of a registry.
    // Never override a registry finding (including retractions) or bypass the official-act check.
    const useDocument = !record && item.verification?.status !== 'blocked' && !/^https?:\/\/narodne-novine\.nn\.hr(?:[/:]|$)/i.test(url)
    return {
      id: item.id, complete, claimSupport: 'not_checked', documentAudit,
      verified: useDocument ? complete && documentAudit.status === 'verified' : verified,
      verification: useDocument ? documentAudit : item.verification,
    }
  })
}
