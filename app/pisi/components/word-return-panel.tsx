'use client'

import { useState } from 'react'

import { getBrowserStorage } from '../../../lib/manuscript/browser-storage'
import { importDocxFile, docxImportErrorMessage } from '../../../lib/manuscript/docx-import-client'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import { applyReturnChanges, compareReturned, exportRecord, readExport, readRevisionMarks, type ReturnChange, type RevisionMarks, type WordComparison } from '../../../lib/manuscript/word-return'
import './paper-review-panel.css'

const KIND: Record<ReturnChange['kind'], string> = { izmijenjeno: 'Izmijenjen odlomak', dodano: 'Dodan odlomak', uklonjeno: 'Uklonjen odlomak' }

interface Result { file: string; exportedAt: string | null; comparison: WordComparison; marks: RevisionMarks }

function marksNote(marks: RevisionMarks): string {
  if (!marks.checked) return 'Nije se moglo provjeriti ima li dokument praćene izmjene. Ako ih ima, pročitan je tekst kao da su prihvaćene.'
  if (!marks.insertions && !marks.deletions && !marks.moves) return 'Dokument nema praćenih izmjena.'
  return `Dokument ima praćene izmjene (umetanja: ${marks.insertions}, brisanja: ${marks.deletions}, premještanja: ${marks.moves}). Pročitan je pogled kao da su prihvaćene: umetnuto je uključeno, obrisano nije. U datoteci ništa nije prihvaćeno.${marks.moves ? ' Premješteni tekst čitač ne vidi na novom mjestu: riješi premještanja u Wordu, spremi i učitaj ponovno.' : ''}`
}

/** Vraćeni Word prema zadnjem izvozu (lib/manuscript/word-return): datoteka se čita u pregledniku i ne mijenja se. */
export function WordReturnPanel({ manuscript, onApply, readFile = importDocxFile }: { manuscript: ManuscriptV1; onApply: (next: ManuscriptV1) => void; readFile?: typeof importDocxFile }) {
  const [result, setResult] = useState<Result | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  const compare = async (file: File) => {
    setBusy(true); setStatus(''); setResult(null); setChosen(new Set())
    try {
      const imported = await readFile(file)
      if (imported.ok === false) { setStatus(docxImportErrorMessage(imported.reason)); return }
      const record = readExport(getBrowserStorage(), manuscript.projectId)
      const marks = await readRevisionMarks(new Uint8Array(await file.arrayBuffer()))
      setResult({ file: file.name, exportedAt: record?.at ?? null, comparison: compareReturned(record ?? exportRecord(manuscript), imported.sections), marks })
    } catch {
      setStatus('Datoteku nije moguće pročitati.')
    } finally {
      setBusy(false)
    }
  }

  const apply = () => {
    if (!result) return
    const done = applyReturnChanges(manuscript, result.comparison.changes.filter((change) => chosen.has(change.id)))
    if (done.applied.length) onApply(done.manuscript)
    setStatus(`Uneseno promjena: ${done.applied.length}.${done.skipped.length ? ` Nije uneseno: ${done.skipped.length}, jer je to mjesto u Katedri u međuvremenu promijenjeno ili se ne može jednoznačno naći. Prenesi ga ručno.` : ''}`)
    setResult({ ...result, comparison: { ...result.comparison, changes: result.comparison.changes.filter((change) => !done.applied.includes(change.id)) } })
    setChosen(new Set())
  }

  const toggle = (id: string) => setChosen((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next })
  const comparison = result?.comparison

  return (
    <div className="pis-review" data-word-return>
      <h4>Vraćeni Word</h4>
      <p>Učitaj Word koji ti je netko vratio ili koji si uređivao izvan Katedre. Vidjet ćeš što je promijenjeno po odlomcima i sam odabrati što ulazi u rukopis. Uspoređuje se tekst, ne izgled.</p>
      <label>Odaberi .docx<input type="file" accept=".docx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void compare(file) }} /></label>
      {status && <p role="status">{status}</p>}
      {result && comparison && (
        <>
          <p data-basis>{result.exportedAt ? `${result.file} uspoređen je s Wordom izvezenim ${new Date(result.exportedAt).toLocaleString('hr-HR')} na ovom uređaju.` : `Na ovom uređaju nema zapisa o izvozu, pa je ${result.file} uspoređen s trenutnim rukopisom. Razlike mogu biti i tvoje kasnije izmjene u Katedri.`}</p>
          <p data-marks>{marksNote(result.marks)}</p>
          {comparison.lost.length > 0 && (
            <>
              <h4>Čega u vraćenom nema</h4>
              <ul className="pis-tool-list">{comparison.lost.map((item) => <li key={`${item.kind}:${item.value}`} data-lost={item.kind}><div><b>{item.kind === 'citat' ? 'Citat' : 'Brojka'}: {item.value}</b><small>{item.section}{item.count > 1 ? `, ${item.count} puta manje` : ''}</small></div></li>)}</ul>
            </>
          )}
          {comparison.missingSections.length > 0 && <p>Poglavlja kojih nema pod istim naslovom: {comparison.missingSections.join('; ')}.</p>}
          {comparison.extraSections.length > 0 && <p>Nije uspoređeno (naslovnica, popisi, nova ili preimenovana poglavlja): {comparison.extraSections.join('; ')}.</p>}
          {!comparison.changes.length ? <p>U uspoređenim poglavljima nema razlika u odlomcima.</p> : (
            <>
              <ul className="pis-tool-list">
                {comparison.changes.map((change) => (
                  <li key={change.id} data-change={change.kind}>
                    <label>
                      <input type="checkbox" checked={chosen.has(change.id)} onChange={() => toggle(change.id)} />
                      <span><b>{KIND[change.kind]}</b> · {change.section}</span>
                    </label>
                    {change.before !== undefined && <del>− {change.before}</del>}
                    {change.after !== undefined && <ins>+ {change.after}</ins>}
                  </li>
                ))}
              </ul>
              <button type="button" className="pis-primary-button" disabled={!chosen.size} onClick={apply}>Unesi odabrano u rukopis</button>
              <p className="pis-boundary-note">Prije unosa sprema se verzija trenutnog teksta. Unesen odlomak dolazi iz vraćene datoteke, pa mu poveznice ne ostaju.</p>
            </>
          )}
        </>
      )}
    </div>
  )
}
