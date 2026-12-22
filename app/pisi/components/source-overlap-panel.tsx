'use client'

import { useState } from 'react'

import { createEvidenceStore, type EvidenceStore } from '../../../lib/evidence/store'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { findSourceOverlap, overlapSources, type OverlapReport } from '../../../lib/quality/overlap/overlap'
import './paper-review-panel.css'

/** Preklapanje s dohvaćenim izvorima (lib/quality/overlap): na zahtjev, u pregledniku, bez modela i bez slanja teksta. */
export function SourceOverlapPanel({ manuscript, store }: { manuscript: Pick<ManuscriptV1, 'projectId' | 'sections' | 'sources'>; store?: EvidenceStore }) {
  const [result, setResult] = useState<{ report: OverlapReport; of: ManuscriptV1['sections'] } | null>(null)
  const [error, setError] = useState('')
  const report = result?.report

  const run = async () => {
    setError('')
    try {
      const records = await (store ?? createEvidenceStore()).list(manuscript.projectId)
      setResult({ report: findSourceOverlap(manuscript, overlapSources(records, manuscript.sources)), of: manuscript.sections })
    } catch {
      setResult(null)
      setError('Tekst izvora na ovom uređaju nije moguće pročitati.')
    }
  }

  return (
    <div className="pis-review" data-source-overlap>
      <h4>Preklapanje s izvorima</h4>
      <p>Traži mjesta na kojima rad preuzima riječi dohvaćenog izvora bez navodnika. Uspoređuje samo s odlomcima i sažecima uz ovaj rad, ne s internetom ni s drugim radovima, pa nije provjera plagijata.</p>
      <button type="button" className="pis-primary-button" onClick={() => void run()}>{report ? 'Usporedi ponovno' : 'Usporedi s izvorima'}</button>
      {error && <p role="alert">{error}</p>}
      {result && result.of !== manuscript.sections && <p role="status">Rad se od usporedbe promijenio.</p>}
      {report && (
        <>
          <p role="status">{!report.sources ? 'Nema teksta nijednog izvora, pa ništa nije uspoređeno.' : report.findings.length ? `Mjesta za pregled: ${report.findings.length} (izvora s tekstom: ${report.sources}).` : `U uspoređenom tekstu (izvora: ${report.sources}) nema preuzetih nizova. To ne govori ništa o izvorima čiji tekst nije dohvaćen.`}</p>
          {report.findings.length > 0 && (
            <ul className="pis-tool-list">
              {report.findings.map((finding, index) => (
                <li key={`${finding.sectionId}:${finding.paragraph}:${index}`} data-kind={finding.kind}>
                  <div>
                    <b>{finding.kind === 'doslovno' ? `Isti niz od ${finding.words} riječi` : 'Vrlo slična rečenica'}</b>
                    <span>{finding.section}, odlomak {finding.paragraph}: „{finding.text}”</span>
                    <small>{finding.source}, {finding.where}: „{finding.sourceText}”</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {report.findings.length > 0 && <p className="pis-boundary-note">Za svako mjesto odluči: navodnici i stranica, ili prepiši svojim riječima uz uputnicu. Nazivi propisa i ustaljeni izrazi mogu se poklapati s razlogom.</p>}
        </>
      )}
    </div>
  )
}
