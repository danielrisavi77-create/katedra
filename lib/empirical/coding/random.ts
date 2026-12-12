// Nasumičnost sa zapisanim sjemenom (E5: redoslijed jedinica, validacijski poduzorak, raspodjela neslaganja). Isto sjeme
// uvijek daje isti redoslijed, pa se svaki izbor može ponoviti iz zapisa (paket za replikaciju, E9). Generator nije
// kriptografski i ne smije služiti za tajne; služi samo za ponovljiv izbor.
//
// cyrb128 (raspršivanje niza u četiri 32-bitne riječi) i sfc32 (Chris Doty-Humphrey, PractRand), javna domena.

const SEED_RE = /^[\x21-\x7e]{1,200}$/

/** Sjeme je zapisivo: ispisivi ASCII bez razmaka, do 200 znakova. */
export function isValidSeed(seed: unknown): seed is string {
  return typeof seed === 'string' && SEED_RE.test(seed)
}

function cyrb128(text: string): [number, number, number, number] {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  h1 ^= h2 ^ h3 ^ h4
  h2 ^= h1
  h3 ^= h1
  h4 ^= h1
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0]
}

/** Generator u [0, 1) iz sjemena; isto sjeme, isti niz. */
export function seededRandom(seed: string): () => number {
  if (!isValidSeed(seed)) throw new RangeError('sjeme mora biti ispisiv ASCII niz bez razmaka (1 do 200 znakova)')
  let [a, b, c, d] = cyrb128(seed)
  const next = (): number => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0
    let t = (a + b) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    d = (d + 1) | 0
    t = (t + d) | 0
    c = (c + t) | 0
    return (t >>> 0) / 4294967296
  }
  for (let i = 0; i < 15; i++) next()
  return next
}

/** Fisher-Yates miješanje sa sjemenom; ulaz se ne mijenja. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  const out = items.slice()
  const random = seededRandom(seed)
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

/** Novo sjeme za pokretanje (zapisuje se uz pokretanje; ponavljanje koristi zapisano, ne novo). */
export function newSeed(random: (bytes: Uint8Array) => Uint8Array = (bytes) => globalThis.crypto.getRandomValues(bytes)): string {
  return Array.from(random(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Izvedeno sjeme za jedan izbor (npr. koder A, koder B, validacija), da izbori ne dijele isti niz. */
export function deriveSeed(seed: string, purpose: string): string {
  if (!isValidSeed(seed)) throw new RangeError('sjeme mora biti ispisiv ASCII niz bez razmaka (1 do 200 znakova)')
  const derived = `${seed}:${purpose}`
  if (!isValidSeed(derived)) throw new RangeError(`izvedeno sjeme nije valjano: ${purpose}`)
  return derived
}
