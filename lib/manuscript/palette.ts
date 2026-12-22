// Boje prikaza (tablice, grafikoni, dijagrami): paleta rada, gotove i nasumične palete, provjera čitljivosti i popravak.
// Izvor pravila: katedra-pkg v2.4.6, fpzg-diplomski/references/grafikoni.md (bijela podloga, boja nikad jedini nositelj
// informacije, razlika para ΔE >= 15 za puni vid i >= 8 za daltonizam, tekst na obojenoj plohi prema svjetlini plohe).
// ΔE je udaljenost u OKLab prostoru x 100. Čista funkcija bez preglednika: isti ključ daje istu paletu, pa rad ostaje
// dosljedan. Katedra ne tvrdi da je paleta jedinstvena na svijetu, samo da istom studentu ne nudi već viđenu.

/** Zapis boja u rukopisu: dosadašnji sivi izgled, crno-bijela paleta ili šest boja "#rrggbb" odvojenih zarezom. */
export type ColorsValue = string
export const LEGACY_COLORS = 'sivo'
export const MONO_COLORS = 'crno-bijelo'
export const SERIES_COUNT = 6

export type TableLook = 'obojeno' | 'crte' | 'mreza'
export const TABLE_LOOKS: Record<TableLook, string> = {
  obojeno: 'zaglavlje i redci u boji',
  crte: 'samo vodoravne crte, bez ispune',
  mreza: 'puna mreža (dosadašnji izgled)',
}

/** Izgled prikaza cijelog rada (meta.displayStyle). Bez njega rad zadržava dosadašnji sivi izgled. */
export interface DisplayStyleV1 {
  colors: ColorsValue
  tableLook: TableLook
  /** Otisci već ponuđenih paleta, da se ista ne ponudi dvaput. */
  seen?: string[]
}

/** Što profil fakulteta traži od prikaza; null znači da o tome šuti. */
export interface DisplayRule { mono: boolean; tableLook: TableLook | null; text: string }

export const PALETTE_LIMITS = {
  /** Kontrast boje serije prema bijelom papiru (WCAG 1.4.11 za grafičke elemente). */
  paperContrast: 3,
  /** Kontrast teksta prema plohi (WCAG 1.4.3). */
  textContrast: 4.5,
  /** Razlika prve tri serije za puni vid; većina prikaza ima najviše tri serije. */
  normalFirst: 15,
  /** Razlika svakog drugog para za puni vid. */
  normal: 10,
  /** Razlika svakog para za protanopiju, deuteranopiju i tritanopiju. */
  cvd: 8,
  /** Razlika svjetline (L*) svakog para u crno-bijelom ispisu. */
  gray: 7,
  seen: 500,
} as const

type Rgb = readonly [number, number, number]
const HEX = /^#[0-9a-f]{6}$/

export function normalizeHex(value: string): string | null {
  const text = value.trim().toLowerCase().replace(/^#?/, '#')
  if (HEX.test(text)) return text
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text)
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : null
}

const linear = (hex: string): Rgb => [1, 3, 5].map((at) => {
  const value = parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}) as unknown as Rgb
const encode = (value: number): string => {
  const clamped = Math.min(1, Math.max(0, value))
  const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
  return Math.round(srgb * 255).toString(16).padStart(2, '0')
}
const toHex = (rgb: Rgb): string => `#${rgb.map(encode).join('')}`

const luminanceOf = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b
export const luminance = (hex: string): number => luminanceOf(linear(hex))
/** L* (CIE) iz relativne svjetline: koliko su boje različite u crno-bijelom ispisu. */
const lightness = (y: number): number => (y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y)
const fromLightness = (l: number): number => (l > 8 ? ((l + 16) / 116) ** 3 : (l * 27) / 24389)

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

function fromOklch(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const lp = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mp = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const sp = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp, -1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp, -0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp]
}

const inGamut = (rgb: Rgb): boolean => rgb.every((value) => value >= -0.0005 && value <= 1.0005)

/** Boja zadanog tona i zasićenosti s točno zadanom svjetlinom (L*); zasićenost se smanji ako zaslon tu boju nema. */
function colorAt(lStar: number, chroma: number, hue: number): string {
  const target = fromLightness(lStar)
  let c = chroma
  for (;;) {
    let low = 0
    let high = 1
    for (let step = 0; step < 24; step += 1) {
      const middle = (low + high) / 2
      if (luminanceOf(fromOklch(middle, c, hue)) < target) low = middle
      else high = middle
    }
    const rgb = fromOklch((low + high) / 2, c, hue)
    if (inGamut(rgb) || c <= 0.004) return toHex(rgb)
    c *= 0.92
  }
}

/** Machado, Oliveira i Fernandes (2009), puna jačina, u linearnom RGB-u. */
const CVD: Record<'protanopija' | 'deuteranopija' | 'tritanopija', readonly Rgb[]> = {
  protanopija: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopija: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopija: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
}
const simulate = (rgb: Rgb, matrix: readonly Rgb[]): Rgb => matrix.map((row) => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]))) as unknown as Rgb
const distance = (a: Rgb, b: Rgb): number => 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

export interface PaletteIssue {
  kind: 'papir' | 'vid' | 'daltonizam' | 'ispis'
  /** Redni brojevi boja (od 1). */
  colors: number[]
  message: string
}

/** Nalazi čitljivosti za prvih `count` boja. Prazan popis znači da nijedna provjera nije ispod praga. */
export function checkSeries(series: readonly string[], count = series.length): PaletteIssue[] {
  const colors = series.slice(0, Math.max(1, count))
  const rgb = colors.map(linear)
  const lab = rgb.map(oklab)
  const light = rgb.map((value) => lightness(luminanceOf(value)))
  const blind = Object.values(CVD).map((matrix) => rgb.map((value) => oklab(simulate(value, matrix))))
  // Bezbojna paleta se namjerno oslanja na svjetlinu i uzorke, pa prag razlike tona za nju ne vrijedi (grafikoni.md).
  const mono = lab.every((value) => Math.hypot(value[1], value[2]) < 0.02)
  const issues: PaletteIssue[] = []
  colors.forEach((color, index) => {
    if (contrast(color, '#ffffff') < PALETTE_LIMITS.paperContrast) issues.push({ kind: 'papir', colors: [index + 1], message: `Boja ${index + 1} je presvijetla za bijeli papir.` })
  })
  for (let a = 0; a < colors.length; a += 1) {
    for (let b = a + 1; b < colors.length; b += 1) {
      const pair = [a + 1, b + 1]
      const floor = b < 3 ? PALETTE_LIMITS.normalFirst : PALETTE_LIMITS.normal
      if (!mono && distance(lab[a], lab[b]) < floor) issues.push({ kind: 'vid', colors: pair, message: `Boje ${pair[0]} i ${pair[1]} previše su slične.` })
      if (!mono && blind.some((view) => distance(view[a], view[b]) < PALETTE_LIMITS.cvd)) issues.push({ kind: 'daltonizam', colors: pair, message: `Boje ${pair[0]} i ${pair[1]} teško razlikuju čitatelji s daltonizmom.` })
      if (Math.abs(light[a] - light[b]) < PALETTE_LIMITS.gray) issues.push({ kind: 'ispis', colors: pair, message: `Boje ${pair[0]} i ${pair[1]} jednake su u crno-bijelom ispisu.` })
    }
  }
  return issues
}

// ---------------------------------------------------------------- slaganje paleta

/** Determinističan niz brojeva iz ključa (FNV-1a pa mulberry32). */
function randomFrom(key: string): () => number {
  let state = 2166136261
  for (let index = 0; index < key.length; index += 1) state = Math.imul(state ^ key.charCodeAt(index), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Svjetline (L*) od tamnije prema svjetlijoj: najsvjetlija još ima kontrast 3 : 1 prema papiru, razmak je iznad praga ispisa. */
const LEVELS = [15, 24.2, 33.4, 42.6, 51.8, 61]
/**
 * Redoslijed svjetlina po serijama. Prve tri međusobno su najudaljenije, a prva (zaglavlje tablice, okvir dijagrama) nikad
 * nije najtamnija ni najsvjetlija, da se njezin ton vidi, a ne izgleda kao crna.
 */
const ORDERS = [[1, 3, 5, 0, 4, 2], [1, 5, 3, 0, 2, 4], [2, 0, 4, 5, 1, 3], [2, 4, 0, 5, 3, 1], [2, 5, 0, 4, 1, 3], [2, 0, 5, 3, 1, 4], [3, 0, 5, 2, 4, 1], [3, 1, 5, 0, 2, 4], [3, 5, 1, 0, 4, 2]] as const
/** Rasporedi tonova oko početnoga (stupnjevi); zadnji je slobodan. */
const SCHEMES: ReadonlyArray<readonly number[] | null> = [[0, 180, 90, 270, 30, 210], [0, 120, 240, 60, 180, 300], [0, 150, 210, 60, 280, 100], [0, 200, 40, 160, 320, 100], [0, 72, 144, 216, 288, 36], null]

function compose(hue: number, scheme: number, order: number, chroma: number, jitter: () => number): string[] {
  const offsets = SCHEMES[scheme]
  const wanted = ORDERS[order]
  return wanted.map((level, index) => {
    const shift = offsets ? offsets[index] + (jitter() - 0.5) * 24 : jitter() * 360
    return colorAt(LEVELS[level] + (level > 0 && level < 5 ? (jitter() - 0.5) * 1.4 : 0), chroma * (0.75 + jitter() * 0.5), (hue + shift + 360) % 360)
  })
}

/** Paleta iz ključa: isti ključ, ista paleta; svaka prolazi checkSeries. */
export function paletteFromKey(key: string): string[] {
  const random = randomFrom(key)
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const series = compose(random() * 360, Math.floor(random() * SCHEMES.length), Math.floor(random() * ORDERS.length), 0.07 + random() * 0.13, random)
    if (!checkSeries(series).length) return series
  }
  // Mjereno na 10.000 ključeva: ovamo se ne dolazi. Gotova paleta je siguran povratak.
  return READY_PALETTES[0].colors.split(',')
}
/** Boja najbliža zadanoj koja uz već odabrane ne pravi nijedan nalaz; `level` je zadana svjetlina, inače se traži. */
function nearestFitting(color: string, chosen: readonly string[], level: number | null): string | null {
  const [, a, b] = oklab(linear(color))
  const chroma = Math.hypot(a, b)
  const hue = (Math.atan2(b, a) * 180) / Math.PI
  const own = lightness(luminance(color))
  const levels = level !== null ? [level] : Array.from({ length: 24 }, (_, index) => 15 + index * 2).sort((x, y) => Math.abs(x - own) - Math.abs(y - own))
  let best: { color: string; cost: number } | null = null
  for (const lStar of levels) {
    if (best && Math.abs(lStar - own) >= best.cost) break
    for (const turn of [0, 12, -12, 24, -24, 40, -40, 60, -60, 90, -90, 130, -130, 180]) {
      for (const c of [chroma, Math.max(chroma, 0.09), 0.15]) {
        const cost = Math.abs(lStar - own) + Math.abs(turn) / 3 + Math.abs(c - chroma) * 100
        if (best && cost >= best.cost) continue
        const candidate = colorAt(lStar, c, (hue + turn + 360) % 360)
        if (!checkSeries([...chosen, candidate]).length) best = { color: candidate, cost }
      }
    }
  }
  return best?.color ?? null
}

/**
 * Popravak vlastitih boja: svaka boja koja ne smeta ostaje, a sporna se pomakne na najbližu koja prolazi (najprije svjetlina,
 * pa ton). Kad se tako ne mogu smjestiti sve, boje zadrže poredak po svjetlini na zadanim razinama. Rezultat uvijek prolazi.
 */
export function repairSeries(series: readonly string[]): string[] {
  if (series.length && !checkSeries(series).length) return [...series]
  const greedy: string[] = []
  for (const color of series) {
    const fits = !checkSeries([...greedy, color]).length ? color : nearestFitting(color, greedy, null)
    if (!fits) break
    greedy.push(fits)
  }
  if (series.length && greedy.length === series.length) return greedy
  const rank = [...series.keys()].sort((a, b) => luminance(series[a]) - luminance(series[b]))
  const levelled: string[] = []
  for (const [index, color] of series.entries()) {
    const fits = nearestFitting(color, levelled, LEVELS[Math.round((rank.indexOf(index) * (LEVELS.length - 1)) / Math.max(1, series.length - 1))])
    if (!fits) break
    levelled.push(fits)
  }
  return series.length && levelled.length === series.length ? levelled : paletteFromKey(`popravak:${series.join(',')}`).slice(0, series.length || SERIES_COUNT)
}

/** Gotove palete; svaka prolazi iste provjere kao i nasumične (palette.test.ts). */
export const READY_PALETTES: ReadonlyArray<{ name: string; colors: ColorsValue }> = [
  { name: 'Bordo i grafit', colors: '#711426,#98938b,#1c2052,#355268,#945343,#99762a' },
  { name: 'Jadran', colors: '#0b3c5d,#1d8a99,#d67c4f,#7a466b,#6d5bbf,#012d10' },
  { name: 'Maslina', colors: '#4a5320,#a07329,#182832,#4fa378,#690f60,#3a6e64' },
  { name: 'Terakota', colors: '#863519,#c98443,#172830,#4b6b60,#4e2d58,#6a7c9e' },
  { name: 'Borova šuma', colors: '#052c1f,#578752,#724411,#8d5175,#093b65,#ac9120' },
  { name: 'Šljiva', colors: '#592750,#904d84,#2748a2,#c48643,#1a291d,#0682c5' },
  { name: 'Kamen i more', colors: '#182735,#607f96,#805f1f,#1a584a,#5d2c0a,#9e9373' },
  { name: 'Indigo', colors: '#2f3274,#6477c7,#a14c2d,#03585a,#ac912a,#490e2d' },
  { name: 'Trešnja i kadulja', colors: '#8a1538,#6f9a7a,#012749,#a76c32,#4b5fa0,#162d86' },
  { name: 'Lavanda i med', colors: '#4b3f8f,#c08a2e,#1e3b34,#a06aa8,#93443a,#34194a' },
]

/** Crno-bijela paleta: šest sivih tonova s istim razmakom svjetline; razliku nose i uzorci (charts.ts). */
export const MONO_SERIES: readonly string[] = ['#262626', '#686868', '#939393', '#393939', '#7d7d7d', '#4f4f4f']

/** Boje iz zapisa; null za dosadašnji sivi izgled i za zapis koji nije valjan. */
export function seriesOf(colors: ColorsValue | null | undefined): readonly string[] | null {
  if (!colors || colors === LEGACY_COLORS) return null
  if (colors === MONO_COLORS) return MONO_SERIES
  const list = colors.split(',').map(normalizeHex)
  return list.length === SERIES_COUNT && list.every((item): item is string => item !== null) ? list : null
}

/** Valjan zapis boja u ustaljenom obliku ili null; tako se čita svaka vrijednost iz snimke, teksta i sučelja. */
export function parseColors(value: unknown): ColorsValue | null {
  if (typeof value !== 'string' || value.length > 80) return null
  if (value === LEGACY_COLORS || value === MONO_COLORS) return value
  return seriesOf(value)?.join(',') ?? null
}

/** Iznimka jednog prikaza u tekstualnom obliku (zadnji redak odlomka), da obilazak tekst > rukopis > tekst ne izgubi boje. */
export function colorsLine(colors: ColorsValue | null | undefined): string[] {
  const parsed = parseColors(colors)
  return parsed ? [`Boje: ${parsed}`] : []
}

export function takeColorsLine(lines: string[]): { lines: string[]; colors: ColorsValue | null } {
  const colors = parseColors(/^Boje:\s*(\S+)$/.exec(lines[lines.length - 1] ?? '')?.[1])
  return colors ? { lines: lines.slice(0, -1), colors } : { lines, colors: null }
}

export function paletteName(colors: ColorsValue): string {
  if (colors === LEGACY_COLORS) return 'Dosadašnji sivi izgled'
  if (colors === MONO_COLORS) return 'Crno-bijelo'
  return READY_PALETTES.find((item) => item.colors === colors)?.name ?? 'Vlastita kombinacija'
}

/**
 * Otisak prve tri boje na grubo (ton na 30 stupnjeva, svjetlina na 9 L*): dvije palete istog otiska student doživljava kao
 * istu, pa se takva ne nudi ponovno iako joj se zapis razlikuje.
 */
export function paletteFingerprint(colors: ColorsValue): string {
  return (seriesOf(colors) ?? []).slice(0, 3).map((color) => {
    const [, a, b] = oklab(linear(color))
    const hue = Math.floor((((Math.atan2(b, a) * 180) / Math.PI + 360) % 360) / 30)
    return `${hue.toString(36)}${Math.floor(lightness(luminance(color)) / 9)}`
  }).join('')
}

/** Nova paleta koju student još nije vidio; `key` je proizvoljan (gumb šalje slučajan, novi rad svoj ID). */
export function unseenPalette(key: string, seen: Iterable<string>): { colors: ColorsValue; fingerprint: string } {
  const known = new Set(seen)
  let colors = ''
  let fingerprint = ''
  for (let attempt = 0; attempt < 2_000; attempt += 1) {
    colors = paletteFromKey(attempt ? `${key}#${attempt}` : key).join(',')
    fingerprint = paletteFingerprint(colors)
    if (!known.has(fingerprint)) break
  }
  return { colors, fingerprint }
}

/** Početni izgled novog rada iz njegova ID-a: isti rad uvijek dobiva istu paletu. */
export function initialDisplayStyle(projectId: string): DisplayStyleV1 {
  const { colors, fingerprint } = unseenPalette(`rad:${projectId}`, [])
  return { colors, tableLook: 'obojeno', seen: [fingerprint] }
}

export function rememberPalette(seen: readonly string[] | undefined, colors: ColorsValue): string[] {
  const fingerprint = paletteFingerprint(colors)
  return fingerprint ? [...(seen ?? []).filter((item) => item !== fingerprint), fingerprint].slice(-PALETTE_LIMITS.seen) : [...(seen ?? [])]
}

/** Izgled iz spremljenog rukopisa; oštećen zapis znači dosadašnji izgled, nikad odbijen rukopis. */
export function parseDisplayStyle(value: unknown): DisplayStyleV1 | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { colors, tableLook, seen } = value as Record<string, unknown>
  const parsed = parseColors(colors)
  if (!parsed) return undefined
  const known = Array.isArray(seen) ? seen.filter((item): item is string => typeof item === 'string' && /^[0-9a-z]{2,12}$/.test(item)).slice(-PALETTE_LIMITS.seen) : []
  return { colors: parsed, tableLook: typeof tableLook === 'string' && Object.hasOwn(TABLE_LOOKS, tableLook) ? tableLook as TableLook : 'obojeno', ...(known.length ? { seen: known } : {}) }
}

/** Boje jednog prikaza: pravilo fakulteta, pa iznimka prikaza, pa izgled rada, pa dosadašnji sivi izgled. */
export function effectiveColors(input: { own?: ColorsValue | null; style?: DisplayStyleV1 | null; rule?: DisplayRule | null }): ColorsValue {
  const chosen = parseColors(input.own) ?? parseColors(input.style?.colors) ?? LEGACY_COLORS
  return input.rule?.mono && chosen !== LEGACY_COLORS ? MONO_COLORS : chosen
}

/** Izgled tablice: pravilo fakulteta pa izbor rada; sivi izgled bez izbora ostaje puna mreža. */
export function effectiveTableLook(colors: ColorsValue, style?: DisplayStyleV1 | null, rule?: DisplayRule | null): TableLook {
  if (rule?.tableLook) return rule.tableLook
  return colors === LEGACY_COLORS ? 'mreza' : style?.tableLook ?? 'obojeno'
}

/** Mješavina boje s bijelom; `share` je udio boje. */
export function tint(color: string, share: number): string {
  return toHex(linear(color).map((value) => share * value + (1 - share)) as unknown as Rgb)
}

export const INK = '#111111'

/** Boja teksta na plohi: bijela ili tinta, što god ima veći kontrast; jedna od njih uvijek prelazi 4,5 : 1 (crna kao zadnja). */
export function textOn(fill: string): string {
  const best = contrast('#ffffff', fill) >= contrast(INK, fill) ? '#ffffff' : INK
  return contrast(best, fill) >= PALETTE_LIMITS.textContrast ? best : '#000000'
}

export interface TableColors { header: string; headerText: string; band: string; rule: string }

/** Boje tablice iz palete: zaglavlje je prva boja, svaki drugi redak njezin vrlo svijetao ton. */
export function tableColors(series: readonly string[]): TableColors {
  return { header: series[0], headerText: textOn(series[0]), band: tint(series[0], 0.07), rule: series[0] }
}
