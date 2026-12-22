'use client'

import { toBibtex, toRis } from '../../../../lib/manuscript/bibliography-export'
import type { ManuscriptSourceV1 } from '../../../../lib/manuscript/types'
import '../paper-review-panel.css'

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** Popis izvora za Zotero, Mendeley ili LaTeX (lib/manuscript/bibliography-export). */
export function SourceExport({ sources }: { sources: readonly ManuscriptSourceV1[] }) {
  if (!sources.length) return null
  return (
    <div data-source-export>
      <div className="pis-inline-actions">
        <button type="button" onClick={() => download('izvori.bib', toBibtex(sources), 'application/x-bibtex')}>Preuzmi BibTeX (.bib)</button>
        <button type="button" onClick={() => download('izvori.ris', toRis(sources), 'application/x-research-info-systems')}>Preuzmi RIS (.ris)</button>
      </div>
      <p className="pis-boundary-note">Svi izvori iz Literature projekta ({sources.length}), samo s podacima koje zapis ima. Što nedostaje, ostaje prazno.</p>
    </div>
  )
}
