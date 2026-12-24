'use client'

// Dijalog tablice i grafikona: student lijepi svoju tablicu (Excel, Google tablice, Word), upisuje natpis
// i izvor, a za grafikon bira vrstu. Brojke nikad ne dolaze od modela; bez natpisa i izvora prikaz se ne
// umeće (natpis s izvorom, Val 3). Grafikon crta kod iz zalijepljenih brojki.
import { useMemo, useState } from 'react'

import { chartSeries, chartSvg, type ChartKind } from '../../../lib/manuscript/charts'
import { parsePastedTable, TABLE_LIMITS, tableText, type TableData } from '../../../lib/manuscript/tables'
import { effectiveColors, LEGACY_COLORS, type ColorsValue, type DisplayRule, type DisplayStyleV1 } from '../../../lib/manuscript/palette'
import { FocusTrap } from './focus-trap'
import { OwnColorsField } from './palette-picker'

export type TableDialogResult = TableData & { kind?: ChartKind }

export function TableDialog({ initial, chart = false, style, rule, onSave, onClose }: {
  initial?: TableDialogResult | null
  /** Grafikon umjesto tablice: odabir vrste i provjera da barem jedan stupac ima brojke. */
  chart?: boolean
  /** Boje rada i pravilo fakulteta; prikaz može imati svoje boje. */
  style?: DisplayStyleV1
  rule?: DisplayRule
  onSave: (data: TableDialogResult) => void
  onClose: () => void
}) {
  const [kind, setKind] = useState<ChartKind>(initial?.kind ?? 'stupci')
  const [caption, setCaption] = useState(initial?.caption ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [pasted, setPasted] = useState(() => (initial ? initial.rows.map((row) => row.join('\t')).join('\n') : ''))
  const [colors, setColors] = useState<ColorsValue | undefined>(initial?.colors)
  const rows = useMemo(() => parsePastedTable(pasted), [pasted])
  const numeric = chart ? chartSeries(rows).series.length > 0 : true
  const missing = [
    !rows.length && 'zalijepi tablicu',
    rows.length > 0 && !numeric && 'barem jedan stupac iza prvog mora imati brojke',
    !caption.trim() && 'upiši natpis',
    !source.trim() && 'upiši izvor',
  ].filter(Boolean) as string[]
  const save = () => { if (!missing.length) onSave({ caption: caption.trim(), source: source.trim(), rows, ...(chart ? { kind } : {}), ...(colors ? { colors } : {}) }) }
  const noun = chart ? 'grafikon' : 'tablicu'

  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-table-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-table-title" tabIndex={-1}>
          <h2 id="pis-table-title">{chart ? (initial ? 'Uredi grafikon' : 'Novi grafikon') : (initial ? 'Uredi tablicu' : 'Nova tablica')}</h2>
          <p>{chart
            ? 'Zalijepi podatke iz Excela, Google tablica ili Worda: prvi stupac su kategorije (npr. godine), ostali stupci brojke, prvi redak nazivi. Grafikon crta Katedra iz tvojih brojki; ništa ne mijenja i ne izmišlja.'
            : 'Zalijepi tablicu iz Excela, Google tablica ili Worda. Prvi redak je zaglavlje. Katedra brojke ne mijenja i ne izmišlja.'}</p>
          {chart && (
            <fieldset className="pis-chart-kind">
              <legend>Vrsta</legend>
              <label><input type="radio" name="pis-chart-kind" checked={kind === 'stupci'} onChange={() => setKind('stupci')} /> Stupci</label>
              <label><input type="radio" name="pis-chart-kind" checked={kind === 'linija'} onChange={() => setKind('linija')} /> Linija (kretanje kroz vrijeme)</label>
            </fieldset>
          )}
          <label>Natpis<input value={caption} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setCaption(event.target.value)} placeholder="npr. Udio studenata po godinama studija" /></label>
          <label>Tablica<textarea value={pasted} rows={8} onChange={(event) => setPasted(event.target.value)} placeholder={'Godina\tUdio (%)\n2023\t12,5'} /></label>
          <label>Izvor<input value={source} maxLength={TABLE_LIMITS.captionChars} onChange={(event) => setSource(event.target.value)} placeholder="npr. DZS (2024) ili izradio autor prema podacima istraživanja" /></label>
          <p className="pis-import-note" role="status">{rows.length ? `${rows.length} ${rows.length === 1 ? 'redak' : 'redaka'}, ${rows[0].length} ${rows[0].length === 1 ? 'stupac' : 'stupaca'}.` : 'Tablica je prazna.'}{missing.length ? ` Još: ${missing.join(', ')}.` : ''}</p>
          <OwnColorsField value={colors} workColors={style?.colors ?? LEGACY_COLORS} locked={rule?.mono ? rule.text : undefined} seen={style?.seen} onChange={setColors} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {chart && rows.length > 0 && numeric && <img className="pis-chart-image pis-dialog-preview" alt="Pregled grafikona" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg({ caption, source, kind, rows }, { colors: effectiveColors({ own: colors, style, rule }) }))}`} />}
          {!chart && rows.length > 0 && <pre className="pis-table-preview" aria-label="Pregled tablice">{tableText({ caption, source, rows })}</pre>}
          <div className="pis-import-actions">
            <button type="button" className="pis-primary-button" disabled={missing.length > 0} onClick={save}>{initial ? `Spremi ${noun}` : `Umetni ${noun}`}</button>
            <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
