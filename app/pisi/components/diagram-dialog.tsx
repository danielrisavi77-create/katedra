'use client'

// Dijalog dijagrama: vrsta, retci s podacima, natpis, izvor i opis, uz živi pregled. Prijedlog iz teksta sekcije samo
// popuni polja; u rad ulazi tek kad ga student pregleda i umetne.
import { useMemo, useState } from 'react'

import { DIAGRAM_KINDS, DIAGRAM_LABEL, DIAGRAM_LIMITS, diagramAlt, diagramRows, diagramSvg, type DiagramData, type DiagramKind } from '../../../lib/manuscript/diagrams'
import type { DiagramSuggestion } from '../../../lib/manuscript/diagram-suggestion'
import { effectiveColors, LEGACY_COLORS, type ColorsValue, type DisplayRule, type DisplayStyleV1 } from '../../../lib/manuscript/palette'
import { TABLE_LIMITS } from '../../../lib/manuscript/tables'
import { FocusTrap } from './focus-trap'
import { OwnColorsField } from './palette-picker'

const emptyRows = (kind: DiagramKind): string[][] => (kind === 'matrica'
  ? [['Snage', ''], ['Slabosti', ''], ['Prilike', ''], ['Prijetnje', '']]
  : kind === 'hijerarhija' ? [['1', ''], ['2', ''], ['2', '']] : [['', ''], ['', ''], ['', '']])

export function DiagramDialog({ initial, style, rule, onSuggest, onSave, onClose }: {
  initial?: DiagramData | null
  style?: DisplayStyleV1
  rule?: DisplayRule
  /** Prijedlog iz teksta sekcije; bez njega (npr. bez prijave) gumba nema. Baca grešku s porukom za studenta. */
  onSuggest?: (kind: DiagramKind) => Promise<DiagramSuggestion>
  onSave: (data: DiagramData) => void
  onClose: () => void
}) {
  const [kind, setKind] = useState<DiagramKind>(initial?.kind ?? 'tijek')
  const [rows, setRows] = useState<string[][]>(() => initial?.rows.map((row) => [...row]) ?? emptyRows('tijek'))
  const [caption, setCaption] = useState(initial?.caption ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [alt, setAlt] = useState(initial?.alt ?? '')
  const [colors, setColors] = useState<ColorsValue | undefined>(initial?.colors)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState<DiagramSuggestion | null>(null)
  const spec = DIAGRAM_LABEL[kind]
  const valid = useMemo(() => diagramRows(kind, rows), [kind, rows])
  const shown = effectiveColors({ own: colors, style, rule })
  const preview = useMemo(() => (valid.length ? diagramSvg({ kind, rows: valid, caption: '', source: '' }, { colors: shown }).svg : null), [kind, valid, shown])
  const filled = rows.some((row) => row.some((cell, index) => cell.trim() && !(kind === 'hijerarhija' && index === 0) && !(kind === 'matrica' && index === 0)))
  const missing = [!valid.length && (kind === 'matrica' ? 'imenuj sva četiri polja' : `popuni barem ${spec.min === 1 ? 'jedan redak' : 'dva retka'}`), kind === 'matrica' && !filled && 'upiši stavke', !caption.trim() && 'upiši natpis', !source.trim() && 'upiši izvor'].filter(Boolean) as string[]

  const changeKind = (next: DiagramKind) => {
    setKind(next)
    setSuggestion(null)
    // Upisano se ne briše: između vrsta s dva slobodna stupca retci ostaju, inače samo kad je obrazac prazan.
    const free = (item: DiagramKind) => item === 'tijek' || item === 'uzrok' || item === 'crta'
    if (!filled || !(free(kind) && free(next))) setRows(filled && next === 'hijerarhija' ? rows.map((row, index) => [index ? '2' : '1', row[0]]) : filled && kind === 'hijerarhija' && free(next) ? rows.map((row) => [row[1], '']) : emptyRows(next))
  }
  const setCell = (at: number, column: number, value: string) => setRows((current) => current.map((row, index) => (index === at ? row.map((cell, i) => (i === column ? value : cell)) : row)))
  const move = (at: number, by: number) => setRows((current) => {
    const next = [...current]
    const [row] = next.splice(at, 1)
    next.splice(at + by, 0, row)
    return next
  })
  const suggest = async () => {
    if (!onSuggest) return
    setBusy(true)
    setError('')
    try {
      const result = await onSuggest(kind)
      setSuggestion(result)
      setRows(result.rows.map((row) => [...row]))
      if (!caption.trim()) setCaption(result.caption)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Prijedlog nije uspio.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-table-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-diagram-title" tabIndex={-1}>
          <h2 id="pis-diagram-title">{initial ? 'Uredi dijagram' : 'Novi dijagram'}</h2>
          <label>Vrsta
            <select value={kind} onChange={(event) => changeKind(event.target.value as DiagramKind)}>
              {DIAGRAM_KINDS.map((key) => <option key={key} value={key}>{DIAGRAM_LABEL[key].name}</option>)}
            </select>
          </label>
          <p className="pis-import-note">{spec.hint}</p>
          {onSuggest && (
            <div className="pis-diagram-suggest">
              <button type="button" className="pis-text-button" disabled={busy} onClick={() => void suggest()}>{busy ? 'Čitam tekst sekcije' : 'Predloži iz teksta ove sekcije'}</button>
              {filled && !busy && <span className="pis-import-note">Zamjenjuje upisane retke.</span>}
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {suggestion && <p className="pis-import-note" role="note" data-diagram-suggestion>{`Prijedlog je složen samo iz teksta sekcije. Provjeri redoslijed i veze prije umetanja.${suggestion.dropped.length ? ` Izostavljeno jer toga nema u tekstu: ${suggestion.dropped.join('; ')}.` : ''}`}</p>}
          <div className="pis-diagram-rows">
            {rows.map((row, index) => (
              <div key={index} role="group" aria-label={`Redak ${index + 1}`} data-kind={kind}>
                {kind === 'hijerarhija'
                  ? <select aria-label={`Razina, redak ${index + 1}`} value={row[0]} onChange={(event) => setCell(index, 0, event.target.value)}>{Array.from({ length: DIAGRAM_LIMITS.levels }, (_, level) => <option key={level} value={String(level + 1)}>{`Razina ${level + 1}`}</option>)}</select>
                  : <input aria-label={`${spec.columns[0]}, redak ${index + 1}`} placeholder={spec.columns[0]} value={row[0]} maxLength={DIAGRAM_LIMITS.cellChars} onChange={(event) => setCell(index, 0, event.target.value)} />}
                <input aria-label={`${spec.columns[1]}, redak ${index + 1}`} placeholder={spec.columns[1]} value={row[1]} maxLength={DIAGRAM_LIMITS.cellChars} onChange={(event) => setCell(index, 1, event.target.value)} />
                {kind !== 'matrica' && (
                  <span>
                    <button type="button" aria-label={`Pomakni redak ${index + 1} gore`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                    <button type="button" aria-label={`Pomakni redak ${index + 1} dolje`} disabled={index === rows.length - 1} onClick={() => move(index, 1)}>↓</button>
                    <button type="button" aria-label={`Ukloni redak ${index + 1}`} disabled={rows.length === 1} onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>×</button>
                  </span>
                )}
              </div>
            ))}
            {rows.length < spec.max && <button type="button" className="pis-text-button" onClick={() => setRows((current) => [...current, kind === 'hijerarhija' ? [current[current.length - 1]?.[0] ?? '1', ''] : ['', '']])}>Dodaj redak</button>}
          </div>
          <label>Natpis<input value={caption} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setCaption(event.target.value)} placeholder="npr. Tijek istraživanja" /></label>
          <label>Izvor<input value={source} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setSource(event.target.value)} placeholder="npr. vlastita izrada prema Ivić (2020)" /></label>
          <label>Opis za čitače zaslona (nije obvezno)<input value={alt} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setAlt(event.target.value)} placeholder={valid.length ? diagramAlt({ kind, rows: valid, caption: '', source: '' }).slice(0, 120) : ''} /></label>
          <OwnColorsField value={colors} workColors={style?.colors ?? LEGACY_COLORS} locked={rule?.mono ? rule.text : undefined} seen={style?.seen} onChange={setColors} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {preview && <img className="pis-chart-image pis-dialog-preview" alt="Pregled dijagrama" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview)}`} />}
          <p className="pis-import-note" role="status">{missing.length ? `Još: ${missing.join(', ')}.` : 'Spremno.'}</p>
          <div className="pis-import-actions">
            <button type="button" className="pis-primary-button" disabled={missing.length > 0} onClick={() => onSave({ kind, rows: valid, caption: caption.trim(), source: source.trim(), ...(alt.trim() ? { alt: alt.trim() } : {}), ...(colors ? { colors } : {}) })}>{initial ? 'Spremi dijagram' : 'Umetni dijagram'}</button>
            <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
