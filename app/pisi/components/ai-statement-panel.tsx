'use client'

import { useMemo, useState } from 'react'

import { readAiLedger } from '../../../lib/manuscript/ai-ledger'
import {
  acceptedRecords, buildAiStatement, emptyStatementInput, EXTERNAL_PURPOSES, ledgerRecordText, LEVEL_NAME, readStatementInput, writeStatementInput,
  type AiLevel, type AiStatementInput, type ExternalPurpose, type ExternalTool,
} from '../../../lib/manuscript/ai-statement'
import { getBrowserStorage } from '../../../lib/manuscript/browser-storage'
import type { ManuscriptV1 } from '../../../lib/manuscript/types'
import './ai-statement-panel.css'

function download(name: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url; anchor.download = name; anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** Izjava o korištenju AI-ja iz zapisa na uređaju: student dopuni što Katedra ne zna i potvrdi točan tekst. */
export function AiStatementPanel({ manuscript }: { manuscript: ManuscriptV1 }) {
  const { projectId } = manuscript
  const [records] = useState(() => ({ ledger: readAiLedger(getBrowserStorage(), projectId), accepted: acceptedRecords(getBrowserStorage(), projectId) }))
  const [input, setInput] = useState<AiStatementInput>(() => readStatementInput(getBrowserStorage(), projectId) ?? emptyStatementInput())
  const [notice, setNotice] = useState('')
  const statement = useMemo(() => buildAiStatement({ manuscript, ...records, input }), [input, manuscript, records])
  const change = (patch: Partial<AiStatementInput>) => {
    const next = { ...input, ...patch }
    setInput(next)
    setNotice(writeStatementInput(getBrowserStorage(), projectId, next) ? '' : 'Unos nije spremljen na uređaj. Preuzmi izjavu prije zatvaranja.')
  }
  const changeTool = (id: string, patch: Partial<ExternalTool>) => change({ external: input.external.map((tool) => tool.id === id ? { ...tool, ...patch } : tool) })
  const approval = (patch: Partial<AiStatementInput['approval']>) => change({ approval: { ...input.approval, ...patch } })
  const copy = async () => {
    try { await navigator.clipboard.writeText(statement.text); setNotice('Izjava je kopirana.') } catch { setNotice('Kopiranje nije uspjelo. Preuzmi izjavu kao datoteku.') }
  }
  const used = statement.state === 'korišteno'
  const { level } = statement

  return (
    <div className="pis-izjava">
      <h3>Izjava o korištenju AI-ja</h3>
      <p>Složena je iz zapisa na ovom uređaju, bez AI-ja. Dopuni što Katedra ne može znati i potvrdi. Ne utječe na pisanje ni izvoz rada.</p>

      <label className="pis-izjava-check">
        <input type="checkbox" checked={input.unused && !statement.unusedBlocked} disabled={Boolean(statement.unusedBlocked)} onChange={(event) => change({ unused: event.target.checked })} />
        <span>Nisam koristio/la AI alate pri izradi ovog rada</span>
      </label>
      {statement.unusedBlocked && <p className="pis-izjava-note">{statement.unusedBlocked}</p>}
      {statement.gaps.length > 0 && <div className="pis-izjava-warning" role="status"><b>Zapis nije potpun. To piše i u izjavi.</b><ul>{statement.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul></div>}

      <h4>Drugi AI alati</h4>
      <p>Upiši i alate izvan Katedre, na primjer ChatGPT, DeepL ili InstaText.</p>
      {input.external.map((tool, index) => (
        <fieldset key={tool.id}>
          <legend>Alat {index + 1}</legend>
          <label>Naziv<input value={tool.name} maxLength={300} onChange={(event) => changeTool(tool.id, { name: event.target.value })} /></label>
          <label>Verzija ili model<input value={tool.version} maxLength={300} placeholder="Ako je poznata" onChange={(event) => changeTool(tool.id, { version: event.target.value })} /></label>
          <label>Svrha<select value={tool.purpose} onChange={(event) => changeTool(tool.id, { purpose: event.target.value as ExternalPurpose })}>{Object.entries(EXTERNAL_PURPOSES).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}</select></label>
          <label>{tool.purpose === 'drugo' ? 'Opiši svrhu' : 'U kojem dijelu i kako'}<input value={tool.detail} maxLength={1000} onChange={(event) => changeTool(tool.id, { detail: event.target.value })} /></label>
          <label>Faza rada<input value={tool.phase} maxLength={300} placeholder="Na primjer pisanje" onChange={(event) => changeTool(tool.id, { phase: event.target.value })} /></label>
          {statement.form === 'fpzg' && <label>Gdje je ispis razgovora<input value={tool.transcript} maxLength={1000} placeholder="Na primjer Prilog 2" onChange={(event) => changeTool(tool.id, { transcript: event.target.value })} /></label>}
          <button type="button" onClick={() => change({ external: input.external.filter((item) => item.id !== tool.id) })}>Ukloni alat {index + 1}</button>
        </fieldset>
      ))}
      <button type="button" onClick={() => change({ noExternal: false, external: [...input.external, { id: `alat-${Date.now().toString(36)}-${input.external.length}`, name: '', version: '', purpose: 'jezik', detail: '', phase: '', transcript: '' }] })}>Dodaj alat</button>
      {input.external.length === 0 && used && <label className="pis-izjava-check"><input type="checkbox" checked={input.noExternal} onChange={(event) => change({ noExternal: event.target.checked })} /><span>Osim Katedre nisam koristio/la druge AI alate</span></label>}

      {level && used && <>
        <h4>Razina korištenja prema ERF-u</h4>
        <p>{level.proposed === null ? '' : `Prijedlog iz zapisa: ${LEVEL_NAME[level.proposed]}. `}{level.reason} Razinu potvrđuješ ti.</p>
        <label>Razina<select value={input.level !== null && input.level >= Math.max(level.min, 1) ? input.level : ''} onChange={(event) => change({ level: event.target.value === '' ? null : Number(event.target.value) as AiLevel })}>
          <option value="">Odaberi razinu</option>
          {([1, 2, 3, 4] as const).map((value) => <option key={value} value={value} disabled={value < level.min}>{LEVEL_NAME[value]}{value < level.min ? ' (zapis pokazuje više)' : ''}</option>)}
        </select></label>
        {input.level === 2 && level.min <= 2 && <label>Baze u kojima si provjerio/la izvore<input value={input.databases} maxLength={300} placeholder="Na primjer Hrčak, Scopus" onChange={(event) => change({ databases: event.target.value })} /></label>}
        {input.level === 4 && <label>Prilog s upitima i osvrtom<input value={input.appendix} maxLength={300} placeholder="Na primjer Prilogu 3" onChange={(event) => change({ appendix: event.target.value })} /></label>}
      </>}

      {statement.claims.length > 0 && <>
        <h4>Potvrdi samo ono što je točno</h4>
        <p>Ove rečenice dolaze iz obrasca fakulteta. Katedra ih ne može znati iz zapisa.</p>
        {statement.claims.map((claim) => <label key={claim.id} className="pis-izjava-check"><input type="checkbox" checked={claim.confirmed} onChange={(event) => change({ claims: event.target.checked ? [...input.claims, claim.id] : input.claims.filter((id) => id !== claim.id) })} /><span>{claim.sentence}</span></label>)}
      </>}

      {used && <>
        <h4>Odobrenje mentora ili nastavnika</h4>
        <p>Upiši samo ako ga imaš. Bez njega u izjavi ostaje vidljivo prazno mjesto.</p>
        <label>Ime<input value={input.approval.name} maxLength={300} onChange={(event) => approval({ name: event.target.value })} /></label>
        <label>Datum<input value={input.approval.date} maxLength={300} placeholder="Na primjer 12. 1. 2027." onChange={(event) => approval({ date: event.target.value })} /></label>
        <label>Odobrena svrha<input value={input.approval.purpose} maxLength={1000} onChange={(event) => approval({ purpose: event.target.value })} /></label>
        <label>Odobrena razina ili opseg<input value={input.approval.level} maxLength={300} onChange={(event) => approval({ level: event.target.value })} /></label>
        {level && manuscript.workType !== 's' && <label>Gdje je zapisano<select value={input.approval.where} onChange={(event) => approval({ where: event.target.value })}><option value="">Odaberi</option><option value="prijavi teme">U prijavi teme</option><option value="posebnoj pisanoj suglasnosti">U posebnoj pisanoj suglasnosti</option></select></label>}
      </>}

      {statement.warnings.length > 0 && <ul className="pis-izjava-warning">{statement.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}

      <h4>Tekst izjave</h4>
      <pre tabIndex={0} role="region" aria-label="Tekst izjave">{statement.text}</pre>
      {statement.state !== 'neodređeno' && <label className="pis-izjava-check">
        <input type="checkbox" checked={statement.confirmed} onChange={(event) => change({ confirmed: event.target.checked ? statement.fingerprint : '' })} />
        <span>Pročitao/la sam izjavu i potvrđujem da je točna i potpuna</span>
      </label>}
      {input.confirmed && !statement.confirmed && <p className="pis-izjava-note" role="status">Izjava se promijenila nakon tvoje potvrde. Pročitaj je i potvrdi ponovno.</p>}
      <div className="pis-inline-actions">
        <button type="button" onClick={() => void copy()}>Kopiraj izjavu</button>
        <button type="button" onClick={() => download(`izjava-o-ai-${projectId}.txt`, statement.text)}>Preuzmi izjavu (.txt)</button>
        <button type="button" onClick={() => download(`zapis-koraka-${projectId}.txt`, ledgerRecordText(manuscript, records.ledger))}>Preuzmi popis koraka (.txt)</button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </div>
  )
}
