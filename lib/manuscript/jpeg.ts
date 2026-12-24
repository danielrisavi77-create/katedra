/**
 * Čišćenje JPEG-a bez biblioteke: miče EXIF (i lokaciju), XMP, IPTC, komentare i sve iza kraja slike te čita dimenzije.
 * Isti kod radi u pregledniku prije slanja i na serveru prije AI pružatelja: Safari i iz platna upiše vlastiti EXIF,
 * a server klijentu ne vjeruje.
 */
export interface CleanJpeg { bytes: Uint8Array; width: number; height: number }

const ascii = (bytes: Uint8Array, at: number, text: string) => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0))

/** Ostaju samo JFIF, ICC profil boje i Adobe oznaka boja; svi drugi APPn segmenti i komentari ispadaju. */
function keepSegment(bytes: Uint8Array, marker: number, dataAt: number): boolean {
  if (marker === 0xfe) return false
  if (marker < 0xe0 || marker > 0xef) return true
  if (marker === 0xe0) return ascii(bytes, dataAt, 'JFIF\0')
  if (marker === 0xe2) return ascii(bytes, dataAt, 'ICC_PROFILE\0')
  return marker === 0xee && ascii(bytes, dataAt, 'Adobe')
}

/** Očišćeni JPEG ili null kad datoteka nije cjelovit JPEG. */
export function cleanJpeg(bytes: Uint8Array): CleanJpeg | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]
  let at = 2
  let width = 0
  let height = 0
  let scans = 0
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    if (marker === 0xff) { at += 1; continue }
    if (marker === 0xd9) {
      if (!scans || !width || !height) return null
      parts.push(bytes.subarray(at, at + 2))
      const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
      let offset = 0
      for (const part of parts) { out.set(part, offset); offset += part.length }
      return { bytes: out, width, height }
    }
    if (at + 4 > bytes.length) return null
    const length = (bytes[at + 2] << 8) | bytes[at + 3]
    let end = at + 2 + length
    if (length < 2 || end > bytes.length) return null
    // SOFn: visina pa širina. C4 (DHT), C8 i CC (DAC) nisu okviri.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 7) return null
      height = (bytes[at + 5] << 8) | bytes[at + 6]
      width = (bytes[at + 7] << 8) | bytes[at + 8]
    }
    if (marker === 0xda) {
      scans += 1
      // Podaci skena traju do prvog markera koji nije umetnuta nula ni RSTn.
      while (end + 1 < bytes.length && !(bytes[end] === 0xff && bytes[end + 1] !== 0 && bytes[end + 1] !== 0xff && !(bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7))) end += 1
    }
    if (keepSegment(bytes, marker, at + 4)) parts.push(bytes.subarray(at, end))
    at = end
  }
  return null
}
