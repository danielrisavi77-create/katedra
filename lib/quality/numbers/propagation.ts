// Port `rad-audit/scripts/propagacija.py`: propagacija popravka. Rukopis je izvor istine za prozu, a natpisi, tablice,
// izvori prikaza, sazetak i alt-tekstovi zive u drugim slojevima. Alat NE presuduje: daje INVENTAR vrijednosti koje stoje u
// dva ili vise slojeva (provjeri stoji li ISTO) i vrijednosti kojih nema u tijelu (kandidati za nepropagirano). Svi nalazi su SIGNAL.
// Slojevi iz .docx-a (stil Caption, alt-tekst slika) i iz generatora grafikona nisu preneseni: ostaju na Lekti i
// pisacu dokumenta; ovdje se slojevi grade iz markdown rukopisa ili ih zadaje pozivatelj.

import { py } from '../style/text'
import { cmp, cut, plen, type QualityFinding } from './common'

export const LAYERS = ['rukopis', 'natpis', 'tablica', 'izvor', 'sazetak', 'alt', 'generator'] as const
export type Layer = (typeof LAYERS)[number]
export type Layers = Partial<Record<Layer, string[]>>

const RE_BROJ = /(?<![\p{L}\p{N}_.,])(\d{1,3}(?:[.\u00a0]\d{3})*(?:,\d+)?)(?![\p{L}\p{N}_])/gu
const RE_NATPIS = py(String.raw`^(Tablica|Grafikon|Slika|Shema|Prilog)\s+\d+[.:]`)
const RE_IZVOR = py(String.raw`^(Izvor|Napomena)\s*:`, 'i')

/** `_rukopis(mapa)`: redci markdown datoteka razvrstani u slojeve. */
export function layersFromMarkdown(files: string[]): Layers {
  const out: Layers = {}
  const push = (k: Layer, v: string) => {
    out[k] = [...(out[k] ?? []), v]
  }
  for (const text of files) {
    for (const red of text.split('\n')) {
      const g = red.trim()
      if (!g) continue
      if (g.startsWith('|')) push('tablica', g)
      else if (RE_NATPIS.test(g)) push('natpis', g)
      else if (RE_IZVOR.test(g)) push('izvor', g)
      else push('rukopis', g)
    }
  }
  return out
}

function values(redci: string[]): Set<string> {
  const v = new Set<string>()
  for (const r of redci) for (const m of r.matchAll(RE_BROJ)) v.add(m[1])
  return v
}

function contexts(redci: string[], vrijednost: string): string[] {
  const izl: string[] = []
  for (const r of redci) {
    let from = 0
    for (;;) {
      const at = r.indexOf(vrijednost, from)
      if (at < 0) break
      const lijevo = r.slice(Math.max(0, at - 40), at)
      const desno = r.slice(at + vrijednost.length, at + vrijednost.length + 25)
      izl.push(`${lijevo}«${vrijednost}»${desno}`.trim())
      from = at + vrijednost.length
    }
  }
  return izl
}

const digitsLen = (v: string): number => plen(v.replaceAll(',', '').replaceAll('.', ''))

export interface SharedValue {
  vrijednost: string
  slojevi: string[]
  konteksti: Record<string, string[]>
}
export interface LonelyValue {
  vrijednost: string
  sloj: string
  kontekst: string
}

const nonEmpty = (layers: Layers): Array<[string, string[]]> => Object.entries(layers).filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].length > 0)

/** Vrijednosti u dva ili vise slojeva, s kontekstima za rucnu prosudbu. */
export function compareLayers(layers: Layers, minDuljina = 2): SharedValue[] {
  const poSloju = new Map(nonEmpty(layers).map(([k, v]) => [k, values(v)] as const))
  const sve = new Set<string>()
  for (const s of poSloju.values()) for (const v of s) sve.add(v)
  const sorted = Array.from(sve).sort((a, b) => plen(b) - plen(a) || cmp(a, b))
  const out: SharedValue[] = []
  for (const vr of sorted) {
    if (digitsLen(vr) < minDuljina) continue
    const gdje = Array.from(poSloju.entries()).filter(([, s]) => s.has(vr)).map(([k]) => k)
    if (gdje.length < 2) continue
    const konteksti: Record<string, string[]> = {}
    for (const k of gdje) konteksti[k] = contexts(layers[k as Layer]!, vr).slice(0, 3)
    out.push({ vrijednost: vr, slojevi: gdje, konteksti })
  }
  return out
}

/** Brojke koje postoje SAMO u prikazu ili generatoru: kandidati za nepropagirano. */
export function lonelyValues(layers: Layers): LonelyValue[] {
  const poSloju = new Map(nonEmpty(layers).map(([k, v]) => [k, values(v)] as const))
  const tijelo = poSloju.get('rukopis') ?? new Set<string>()
  const izl: LonelyValue[] = []
  for (const sloj of ['natpis', 'tablica', 'izvor', 'alt', 'generator', 'sazetak'] as const) {
    for (const vr of Array.from(poSloju.get(sloj) ?? []).sort(cmp)) {
      if (digitsLen(vr) < 2) continue
      if (!tijelo.has(vr)) izl.push({ vrijednost: vr, sloj, kontekst: contexts(layers[sloj]!, vr)[0] ?? '' })
    }
  }
  return izl
}

export interface PropagationResult {
  zajednicke: SharedValue[]
  osamljene: LonelyValue[]
  findings: QualityFinding[]
}

export function checkPropagation(layers: Layers): PropagationResult {
  const zajednicke = compareLayers(layers)
  const osamljene = lonelyValues(layers)
  const findings: QualityFinding[] = osamljene.map((o) => ({
    id: 'propagacija-osamljena-brojka',
    check: 'propagacija',
    level: 'SIGNAL',
    severity: 'upozorenje',
    message: `vrijednost ${o.vrijednost} stoji samo u sloju "${o.sloj}", ne i u tijelu teksta`,
    advice: 'Inventar, ne presuda: provjeri je li prikaz ostao nepropagiran nakon popravka teksta.',
    excerpt: cut(o.kontekst, 70) || undefined,
  }))
  return { zajednicke, osamljene, findings }
}
