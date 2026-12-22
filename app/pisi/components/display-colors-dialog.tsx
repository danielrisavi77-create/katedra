'use client'

// Boje i izgled svih prikaza rada na jednom mjestu, s uzorkom grafikona i tablice.
import { useState } from 'react'

import { chartSvg, type ChartData } from '../../../lib/manuscript/charts'
import { effectiveColors, effectiveTableLook, INK, LEGACY_COLORS, rememberPalette, seriesOf, TABLE_LOOKS, tableColors, type DisplayRule, type DisplayStyleV1, type TableLook } from '../../../lib/manuscript/palette'
import { FocusTrap } from './focus-trap'
import { PalettePicker } from './palette-picker'

const SAMPLE: ChartData = { caption: 'Uzorak', source: '', kind: 'stupci', rows: [['Godina', 'Niz A', 'Niz B', 'Niz C'], ['2023', '12', '18', '9'], ['2024', '15', '14', '11'], ['2025', '19', '16', '13']] }

export function DisplayColorsDialog({ style, rule, onSave, onClose }: { style?: DisplayStyleV1; rule?: DisplayRule; onSave: (style: DisplayStyleV1) => void; onClose: () => void }) {
  const [colors, setColors] = useState(style?.colors ?? LEGACY_COLORS)
  const [look, setLook] = useState<TableLook>(style?.tableLook ?? 'obojeno')
  const shown = effectiveColors({ own: colors, rule })
  const shownLook = effectiveTableLook(shown, { colors, tableLook: look }, rule)
  const table = tableColors(seriesOf(shown) ?? [INK])
  return (
    <div className="legal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <FocusTrap onEscape={onClose}>
        <div className="legal-modal pis-table-dialog" role="dialog" aria-modal="true" aria-labelledby="pis-colors-title" tabIndex={-1}>
          <h2 id="pis-colors-title">Boje prikaza</h2>
          <p>Vrijede za sve tablice, grafikone i dijagrame u radu. Pojedini prikaz može imati svoje boje.</p>
          {rule && <p className="pis-import-note" role="note" data-display-rule>{`${rule.text} To vrijedi bez obzira na odabir ispod.`}</p>}
          <figure className="pis-colors-sample" aria-label="Uzorak">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Uzorak grafikona u odabranim bojama" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(chartSvg(SAMPLE, { colors: shown }))}`} />
            <table data-look={shownLook} style={shownLook === 'obojeno' ? { '--pis-t-head': table.header, '--pis-t-text': table.headerText, '--pis-t-band': table.band } as React.CSSProperties : undefined}>
              <thead><tr>{SAMPLE.rows[0].map((cell) => <th key={cell}>{cell}</th>)}</tr></thead>
              <tbody>{SAMPLE.rows.slice(1).map((row) => <tr key={row[0]}>{row.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
            </table>
          </figure>
          {!rule?.mono && <PalettePicker value={colors} seen={style?.seen} onChange={setColors} />}
          {!rule?.tableLook && colors !== LEGACY_COLORS && (
            <label>Izgled tablice
              <select value={look} onChange={(event) => setLook(event.target.value as TableLook)}>
                {(Object.keys(TABLE_LOOKS) as TableLook[]).map((key) => <option key={key} value={key}>{TABLE_LOOKS[key]}</option>)}
              </select>
            </label>
          )}
          <div className="pis-import-actions">
            <button type="button" className="pis-primary-button" onClick={() => onSave({ colors, tableLook: look, seen: rememberPalette(style?.seen, colors) })}>Primijeni na rad</button>
            <button type="button" className="pis-text-button" onClick={onClose}>Odustani</button>
          </div>
        </div>
      </FocusTrap>
    </div>
  )
}
