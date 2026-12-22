'use client'

// Odabir boja prikaza: gotove palete, nasumična nova kombinacija i vlastite boje. Loša vlastita kombinacija se ne
// zabranjuje: nalazi se ispišu i ponudi se popravak (lib/manuscript/palette.ts).
import { useState } from 'react'

import { getBrowserStorage, readStorage, writeStorage } from '../../../lib/manuscript/browser-storage'
import { checkSeries, LEGACY_COLORS, MONO_COLORS, normalizeHex, PALETTE_LIMITS, paletteName, READY_PALETTES, rememberPalette, repairSeries, seriesOf, unseenPalette, type ColorsValue } from '../../../lib/manuscript/palette'

const SEEN_KEY = 'katedra_seen_palettes'

/** Palete koje je student već vidio, u svim radovima na ovom uređaju. */
export function readSeenPalettes(): string[] {
  try {
    const value: unknown = JSON.parse(readStorage(getBrowserStorage(), SEEN_KEY) || '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-PALETTE_LIMITS.seen) : []
  } catch { return [] }
}

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`

export function PalettePicker({ value, seen = [], onChange }: {
  value: ColorsValue
  /** Otisci paleta koje rad već pamti; spajaju se s popisom uređaja. */
  seen?: readonly string[]
  onChange: (colors: ColorsValue) => void
}) {
  const series = seriesOf(value)
  const editable = series !== null && value !== MONO_COLORS
  const [draft, setDraft] = useState<Record<number, string>>({})
  const issues = editable ? checkSeries(series) : []
  const messages = [...new Set(issues.map((issue) => issue.message))]
  const pick = (colors: ColorsValue) => { setDraft({}); onChange(colors) }

  const shuffle = () => {
    // I trenutačna paleta je viđena, pa je gumb ne može vratiti kao "novu".
    const known = [...readSeenPalettes(), ...rememberPalette(seen, value)]
    const { colors } = unseenPalette(newKey(), known)
    writeStorage(getBrowserStorage(), SEEN_KEY, JSON.stringify(rememberPalette([...new Set(known)], colors)))
    pick(colors)
  }
  const setColor = (index: number, text: string) => {
    const color = normalizeHex(text)
    setDraft((current) => ({ ...current, [index]: text }))
    if (color && series) onChange(series.map((item, at) => (at === index ? color : item)).join(','))
  }
  const swatches = (colors: readonly string[]) => <span className="pis-swatches" aria-hidden="true">{colors.map((color, index) => <i key={index} style={{ background: color }} />)}</span>
  const option = (colors: ColorsValue, shown: readonly string[]) => (
    <button key={colors} type="button" className="pis-palette-option" aria-pressed={value === colors} onClick={() => pick(colors)}>{swatches(shown)}<span>{paletteName(colors)}</span></button>
  )
  const custom = editable && !READY_PALETTES.some((item) => item.colors === value)

  return (
    <div className="pis-palette">
      <div className="pis-palette-actions">
        <button type="button" className="pis-primary-button" onClick={shuffle}>Nova kombinacija</button>
        <p className="pis-import-note" role="status" data-palette-name>{`Odabrano: ${paletteName(value)}`}</p>
      </div>
      <div className="pis-palette-list" role="group" aria-label="Gotove palete">
        {custom && <button type="button" className="pis-palette-option" aria-pressed="true">{swatches(series)}<span>{paletteName(value)}</span></button>}
        {READY_PALETTES.map((item) => option(item.colors, seriesOf(item.colors) ?? []))}
        {option(MONO_COLORS, seriesOf(MONO_COLORS) ?? [])}
        {option(LEGACY_COLORS, ['#222222', '#7a7a7a', '#b5b5b5', '#4d4d4d', '#9a9a9a', '#d0d0d0'])}
      </div>
      {editable ? (
        <fieldset className="pis-palette-custom">
          <legend>Vlastite boje</legend>
          {series.map((color, index) => (
            <div key={index}>
              <input type="color" aria-label={`Boja ${index + 1}`} value={color} onChange={(event) => setColor(index, event.target.value)} />
              <input type="text" aria-label={`Boja ${index + 1}, zapis`} value={draft[index] ?? color} maxLength={7} spellCheck={false} aria-invalid={draft[index] !== undefined && !normalizeHex(draft[index])} onChange={(event) => setColor(index, event.target.value)} onBlur={() => setDraft({})} />
            </div>
          ))}
        </fieldset>
      ) : <p className="pis-import-note">Za vlastite boje najprije odaberi paletu ili Nova kombinacija.</p>}
      {messages.length > 0 && (
        <div className="pis-palette-issues" role="alert">
          <p>Ove boje možeš zadržati, ali prikaz neće biti jednako čitljiv svima:</p>
          <ul>{messages.slice(0, 4).map((message) => <li key={message}>{message}</li>)}</ul>
          {messages.length > 4 && <p>{`I još ${messages.length - 4}.`}</p>}
          <button type="button" className="pis-text-button" onClick={() => series && pick(repairSeries(series).join(','))}>Popravi boje</button>
        </div>
      )}
    </div>
  )
}

/** Iznimka boja za jedan prikaz: zadano vrijede boje rada. */
export function OwnColorsField({ value, workColors, locked, seen, onChange }: { value: ColorsValue | undefined; workColors: ColorsValue; locked?: string; seen?: readonly string[]; onChange: (colors: ColorsValue | undefined) => void }) {
  if (locked) return <p className="pis-import-note" data-display-rule>{`${locked} Boje se zato ne biraju.`}</p>
  return (
    <div className="pis-own-colors">
      <label><input type="checkbox" checked={value !== undefined} onChange={(event) => onChange(event.target.checked ? workColors : undefined)} /> Ovaj prikaz ima svoje boje</label>
      {value !== undefined && <PalettePicker value={value} seen={seen} onChange={onChange} />}
    </div>
  )
}
