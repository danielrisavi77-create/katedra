// Port `katedra-lite/scripts/provjeri_brojke_u_tekstu.py` (kvar 48): brojke koje rad sam izvodi iz vlastitih prikaza
// ("pet od sedam koraka", "posljednja tri koraka", "na cetvrtome koraku") i koje isti pojam navode s razlicitom vrijednoscu.
// Alat PITA, ne presuduje (izvor istine je prikaz, ne tekst): svi nalazi su SIGNAL.

import { py } from '../style/text'
import { cmp, cut, docParagraphs, type QualityFinding } from './common'

const BROJEVI: Record<string, number> = {
  jedan: 1, jedna: 1, jedno: 1, jednoga: 1, jednog: 1, dva: 2, dvije: 2, dvaju: 2, dviju: 2, tri: 3, triju: 3, 'četiri': 4, 'četiriju': 4,
  pet: 5, 'šest': 6, sedam: 7, osam: 8, devet: 9, deset: 10, jedanaest: 11, dvanaest: 12, trinaest: 13, 'četrnaest': 14,
}
const REDNI: Record<string, number> = {
  prvom: 1, prvome: 1, drugom: 2, drugome: 2, 'trećem': 3, 'trećemu': 3, 'četvrtom': 4, 'četvrtome': 4, petom: 5, petome: 5, 'šestom': 6, 'šestome': 6,
  sedmom: 7, sedmome: 7,
}

const BROJ_ALT = Object.keys(BROJEVI).join('|')
/** "pet od sedam koraka", "6 od 7 mjesta" */
const UZORAK_OD = py(String.raw`\b(${BROJ_ALT}|\d{1,2})\s+od\s+(${BROJ_ALT}|\d{1,2})\s+(\w+?)(?:a|i|e|ā)?\b`, 'gi')
/** "posljednja tri koraka" */
const UZORAK_POSLJEDNJA = py(String.raw`\bposljedn\w+\s+(${BROJ_ALT}|\d{1,2})\s+(\w+)`, 'gi')
/** "na cetvrtome koraku" */
const UZORAK_REDNI = py(String.raw`\bna\s+(${Object.keys(REDNI).join('|')})\s+(\w+)`, 'gi')
const PRESKOCI = py(String.raw`^\s*(Slika|Tablica|Izvor:|Rb\.)`, 'i')

export interface TextClaim {
  /** Korijen pojma ("korak"). */
  pojam: string
  vrsta: 'od' | 'posljednjih' | 'na mjestu'
  vrijednost: number
  od: number | null
  poglavlje: string
  recenica: string
}

export interface ClaimConflict {
  pojam: string
  vrsta: string
  vrijednosti: Array<{ vrijednost: number; od: number | null; poglavlje: string; recenica: string }>
}

export interface TextClaimsResult {
  tvrdnji: number
  proturjecja: ClaimConflict[]
  findings: QualityFinding[]
}

function broj(s: string): number | null {
  const t = s.trim().toLowerCase()
  if (/^\d+$/.test(t)) return Number(t)
  return BROJEVI[t] ?? REDNI[t] ?? null
}

/** Grubi korijen: dovoljno da se "koraka" i "koracima" spoje. */
function koren(rijec: string): string {
  const r = rijec.trim().toLowerCase()
  for (const nastavak of ['ovima', 'evima', 'ima', 'ama', 'ova', 'eva', 'a', 'e', 'i', 'u', 'o']) {
    if (r.length > 4 && r.endsWith(nastavak)) return r.slice(0, -nastavak.length)
  }
  return r
}

/** `_poglavlja(doc)`: (oznaka poglavlja, odlomak) za tijelo rada. */
export function chapterParagraphs(paragraphs: string[]): Array<[string, string]> {
  let trenutno = '—'
  const out: Array<[string, string]> = []
  for (const t of paragraphs) {
    if (/^\d+(\.\d+)*\.?\s+\S/u.test(t) && Array.from(t).length < 90) {
      trenutno = t.split(/\s+/u)[0].replace(/\.+$/u, '')
      continue
    }
    const upper = t.toUpperCase()
    if (['POPIS LITERATURE', 'POPIS SLIKA', 'POPIS TABLICA'].some((p) => upper.startsWith(p))) break
    if (PRESKOCI.test(t)) continue
    out.push([trenutno, t])
  }
  return out
}

export function collectClaims(paragraphs: string[]): TextClaim[] {
  const out: TextClaim[] = []
  for (const [pogl, odlomak] of chapterParagraphs(paragraphs)) {
    for (const rec of odlomak.split(/(?<=[.!?])\s+/u)) {
      for (const m of rec.matchAll(UZORAK_OD)) {
        const a = broj(m[1])
        const b = broj(m[2])
        if (a && b) out.push({ pojam: koren(m[3]), vrsta: 'od', vrijednost: a, od: b, poglavlje: pogl, recenica: rec.trim() })
      }
      for (const m of rec.matchAll(UZORAK_POSLJEDNJA)) {
        const a = broj(m[1])
        if (a) out.push({ pojam: koren(m[2]), vrsta: 'posljednjih', vrijednost: a, od: null, poglavlje: pogl, recenica: rec.trim() })
      }
      for (const m of rec.matchAll(UZORAK_REDNI)) {
        const a = broj(m[1])
        if (a) out.push({ pojam: koren(m[2]), vrsta: 'na mjestu', vrijednost: a, od: null, poglavlje: pogl, recenica: rec.trim() })
      }
    }
  }
  return out
}

/** Isti pojam i ista vrsta tvrdnje, a razlicita vrijednost. */
export function claimConflicts(claims: TextClaim[]): ClaimConflict[] {
  const groups = new Map<string, TextClaim[]>()
  for (const c of claims) {
    const key = JSON.stringify([c.pojam, c.vrsta])
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  const keys = Array.from(groups.keys()).sort((x, y) => {
    const [p1, v1] = JSON.parse(x) as [string, string]
    const [p2, v2] = JSON.parse(y) as [string, string]
    return cmp(p1, p2) || cmp(v1, v2)
  })
  const out: ClaimConflict[] = []
  for (const key of keys) {
    const items = groups.get(key)!
    const distinct = new Set(items.map((c) => `${c.vrijednost}/${c.od}`))
    if (distinct.size > 1) {
      const [pojam, vrsta] = JSON.parse(key) as [string, string]
      out.push({
        pojam,
        vrsta,
        vrijednosti: items.map((c) => ({ vrijednost: c.vrijednost, od: c.od, poglavlje: c.poglavlje, recenica: cut(c.recenica, 200) })),
      })
    }
  }
  return out
}

/** Ulaz: tekst rada (markdown/obican tekst) ili vec izvuceni odlomci. */
export function checkTextClaims(input: string | string[]): TextClaimsResult {
  const paragraphs = typeof input === 'string' ? docParagraphs(input) : input
  const claims = collectClaims(paragraphs)
  const proturjecja = claimConflicts(claims)
  const findings: QualityFinding[] = proturjecja.map((s) => ({
    id: 'brojka-u-tekstu-razlicita',
    check: 'provjeri_brojke_u_tekstu',
    level: 'SIGNAL',
    severity: 'upozorenje',
    message: `"${s.pojam}" (${s.vrsta}) nosi ${s.vrijednosti.length} navoda s razlicitim vrijednostima: ${s.vrijednosti
      .map((v) => `${v.poglavlje}: ${v.od ? `${v.vrijednost} od ${v.od}` : v.vrijednost}`)
      .join('; ')}`,
    advice: 'Pitanje, ne nalaz: razlicite vrijednosti mogu opisivati razlicite stvari. Ako opisuju istu, prebroji u prikazu pa uskladi sva mjesta.',
    excerpt: cut(s.vrijednosti[0].recenica, 200),
  }))
  return { tvrdnji: claims.length, proturjecja, findings }
}
