// Slike u rukopisu (Val 3): blok `figureImage` s natpisom, izvorom, licencijom i opisom. Bajtovi slike
// žive u spremištu slika na uređaju (figure-store.ts) pod `imageId`; rukopis nosi samo referencu, pa
// snimka i sinkronizacija ostaju male, a slika ne napušta uređaj. Slika bez licencije se ne umeće:
// Katedra ne preuzima tuđe slike s weba, student unosi svoju ili onu koju smije koristiti.
//
// Tekstualni oblik (documentText) je jedan odlomak:
//   Slika [img-abc]: Natpis
//   Izvor: Autor (2024)
//   Licencija: cc-by
import type { TiptapNode } from './types'

export const FIGURE_NODE = 'figureImage'
export const FIGURE_LIMITS = { textChars: 500, maxBytes: 3 * 1024 * 1024, maxSide: 1600 } as const

export type FigureLicense = 'vlastito' | 'cc0' | 'cc-by' | 'cc-by-sa' | 'javno-dobro' | 'dopustenje'
export const FIGURE_LICENSES: Record<FigureLicense, string> = {
  vlastito: 'vlastito djelo (fotografija, shema ili snimka zaslona koju sam izradio)',
  cc0: 'CC0 (bez ograničenja)',
  'cc-by': 'CC BY (uz navođenje autora)',
  'cc-by-sa': 'CC BY-SA (uz navođenje autora, pod istim uvjetima)',
  'javno-dobro': 'javno dobro (istekla autorska prava)',
  dopustenje: 'pisano dopuštenje nositelja prava',
}

export interface FigureData {
  imageId: string
  caption: string
  source: string
  license: FigureLicense
  /** Opis slike za čitače zaslona i za tekst rada koji model vidi. */
  alt: string
  mime: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

const text = (value: unknown) => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, FIGURE_LIMITS.textChars)
const isLicense = (value: unknown): value is FigureLicense => typeof value === 'string' && Object.hasOwn(FIGURE_LICENSES, value)
const ID = /^img-[a-z0-9-]{4,64}$/

export function figureData(node: TiptapNode | null | undefined): FigureData | null {
  if (node?.type !== FIGURE_NODE) return null
  const attrs = node.attrs ?? {}
  const width = Number(attrs.width)
  const height = Number(attrs.height)
  if (typeof attrs.imageId !== 'string' || !ID.test(attrs.imageId) || !isLicense(attrs.license)) return null
  if (attrs.mime !== 'image/png' && attrs.mime !== 'image/jpeg') return null
  if (!(width > 0 && height > 0 && width <= 10_000 && height <= 10_000)) return null
  return { imageId: attrs.imageId, caption: text(attrs.caption), source: text(attrs.source), license: attrs.license, alt: text(attrs.alt), mime: attrs.mime, width: Math.round(width), height: Math.round(height) }
}

export function figureNode(data: FigureData): TiptapNode {
  return { type: FIGURE_NODE, attrs: { ...data, caption: data.caption.trim(), source: data.source.trim(), alt: data.alt.trim() } }
}

export function isValidFigureNode(value: Record<string, unknown>): boolean {
  return value.content === undefined && figureData(value as TiptapNode) !== null
}

export function figureText(data: FigureData): string {
  return [`Slika [${data.imageId}]: ${data.caption}`.trimEnd(), `Izvor: ${data.source}`.trimEnd(), `Licencija: ${data.license}`, ...(data.alt ? [`Opis: ${data.alt}`] : [])].join('\n')
}

/**
 * Tekstualni oblik natrag u blok. Dimenzije i vrsta datoteke nisu u tekstu, pa ih daje `known`
 * (slika koja je već u rukopisu); nepoznata slika ostaje odlomak, jer bez bajtova nema što prikazati.
 */
export function parseFigureText(paragraph: string, known: ReadonlyMap<string, FigureData>): TiptapNode | null {
  const lines = paragraph.split('\n').map((line) => line.trim()).filter(Boolean)
  const head = /^Slika \[(img-[a-z0-9-]{4,64})\]:\s*(.*)$/.exec(lines[0] ?? '')
  const base = head ? known.get(head[1]) : undefined
  if (!head || !base) return null
  const field = (name: string) => lines.find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1).trim()
  const license = field('Licencija')
  return figureNode({ ...base, caption: head[2], source: field('Izvor') ?? base.source, license: isLicense(license) ? license : base.license, alt: field('Opis') ?? base.alt })
}

/** Sve slike dokumenta po id-u (za parseFigureText i izvoz). */
export function collectFigures(node: TiptapNode | null | undefined, into = new Map<string, FigureData>()): Map<string, FigureData> {
  if (!node) return into
  const data = figureData(node)
  if (data) into.set(data.imageId, data)
  else (node.content || []).forEach((child) => collectFigures(child, into))
  return into
}
