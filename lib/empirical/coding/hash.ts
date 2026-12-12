// Kanonski JSON i SHA-256 za id-ove jedinica, verziju kodne knjige i ključeve naplate. Isti sadržaj daje isti hash bez
// obzira na redoslijed ključeva objekta; redoslijed elemenata niza je dio sadržaja.
import { sha256Hex } from '../provenance'

/** JSON s ključevima objekata poredanima po kodnim točkama; `undefined` u objektu se izostavlja, u nizu je greška. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('canonicalJson: broj mora biti konačan')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => {
      if (item === undefined) throw new RangeError('canonicalJson: undefined u nizu')
      return canonicalJson(item)
    }).join(',')}]`
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
  }
  throw new RangeError(`canonicalJson: nepodržan tip ${typeof value}`)
}

export function sha256Text(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text))
}

export function sha256Canonical(value: unknown): Promise<string> {
  return sha256Text(canonicalJson(value))
}

export const SHA256_HEX = /^[0-9a-f]{64}$/
