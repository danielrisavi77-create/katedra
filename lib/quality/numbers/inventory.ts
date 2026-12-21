// Port `rad-audit/scripts/numbers_inventory.py` (+ `domains/__init__.py`): inventar brojcanih tvrdnji i kandidati za sukob.
//   1. brojevi po jedinici,
//   2. isti pojam s vise razlicitih vrijednosti iste jedinice (kandidat za nesklad koji rad mozda ne pomiruje),
//   3. skupovi kategorija koji tvore cjelinu bez uputnice (`zbroj_kategorija`, pravilo 15),
//   4. razlicite velicine UKUPNOG uzorka za istu imenicu (`uzorak_nalazi`, kvar 64/88).
// Ne zamjenjuje rucnu provjeru: daje popis za pregled. Svi nalazi su SIGNAL. Domenski paketi (celik, elektro, strojarstvo, it)
// su preneseni onakvi kakvi jesu; za humanisticke radove prepoznaje se "generic" s frekvencijskim rjecnikom.

import { py } from '../style/text'
import { bodyBeforeLiterature, commonSentences, cut, pySum, sortedStrings, type PaperText, type QualityFinding } from './common'

export const UNIT_ALTERNATION =
  'mm|cm|km|kg|kVA|kV|kW|kN|kHz|MHz|GHz|Hz|MPa|GPa|Pa|Nm|rpm|min-1|m/s|ms|MB|GB|TB|bar|mA|VA|°C|°|%|m|t|g|A|L|V|W|N|s'

interface DomainPack {
  label: string
  keywords: string[]
  claim_patterns: RegExp[]
}

export const DOMAINS: Record<string, DomainPack> = {
  celik: {
    label: 'čelične konstrukcije / građevinarstvo',
    keywords: ['strehi', 'sljemenu', 'duljin', 'širin', 'površin', 'raster', 'stup', 'gred', 'okvir', 'panel', 'sidr', 'ploč', 'stijenk', 'vijk', 'premaz', 'dizalic', 'čelik', 'profil', 'krovišt', 'temelj', 'armatur', 'beton'],
    claim_patterns: [
      py(String.raw`\b(?:IPE|HEA|HEB)\s?\d{3}\b`, 'gi'),
      py(String.raw`\bS\s?(?:185|235|275|355|420|450|460)(?:\s?[JKNM][RHL0-9]{0,2})?\b`, 'gi'),
      py(String.raw`\bM\d{1,2}(?:\s?[×x]\s?\d+)?\b`, 'gi'),
      py(String.raw`\bRAL ?\d{4}\b`, 'gi'),
    ],
  },
  elektro: {
    label: 'elektrotehnika',
    keywords: ['napon', 'struj', 'snag', 'otpor', 'transformator', 'kabel', 'sklopk', 'relej', 'frekvenc', 'faz', 'uzemljenj', 'osiguač', 'razvod', 'instalacij', 'generator', 'akumulator'],
    claim_patterns: [py(String.raw`\b\d+(?:,\d+)?\s?(?:V|kV|A|mA|W|kW|Hz|Ω|VA|kVA)\b`, 'gi'), py(String.raw`\bIP\d{2}\b`, 'gi')],
  },
  strojarstvo: {
    label: 'strojarstvo',
    keywords: ['moment', 'brzin', 'tlak', 'protok', 'ležaj', 'zupčanik', 'osovin', 'hidraulik', 'pneumatik', 'zavar', 'tolerancij', 'opterećenj', 'naprezanj', 'deformacij'],
    claim_patterns: [py(String.raw`\b\d+(?:,\d+)?\s?(?:Nm|bar|rpm|min-1|m/s|MPa|N)\b`, 'gi')],
  },
  it: {
    label: 'informatika / softversko inženjerstvo',
    keywords: ['algoritam', 'baz', 'upit', 'poslužitelj', 'korisnik', 'aplikacij', 'performans', 'latenc', 'propusnost', 'api', 'sustav', 'baza podataka', 'arhitektur', 'sučelj'],
    claim_patterns: [py(String.raw`\b\d+(?:,\d+)?\s?(?:ms|MB|GB|TB|req/s|fps)\b`, 'gi'), py(String.raw`\bHTTP\s?\d{3}\b`, 'gi')],
  },
  generic: { label: 'generički (nije prepoznat specifičan inženjerski domen)', keywords: [], claim_patterns: [] },
}

const STOPWORDS_HR = new Set(
  'i u na je su se za s sa od do ili ali kao koji koja koje kojeg kojem kojih te pa no već nego prema kroz kod bez iz što da ne li ovaj ova ovo taj ta to njegov njezin biti ima imaju tako kada gdje dok jer ako ni niti svaki svih sve ovim ovoj ovog ovih bio bila bilo bile također dakle stoga time ovdje gore dolje između'.split(' '),
)
const MIN_RAZLICITIH = 5

function domainScores(tl: string, pack: DomainPack) {
  const pogoci: Record<string, number> = {}
  for (const k of pack.keywords) {
    const n = Array.from(tl.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gu'))).length
    if (n) pogoci[k] = n
  }
  let claim = 0
  for (const pat of pack.claim_patterns) claim += (tl.match(new RegExp(pat.source, pat.flags.includes('i') ? pat.flags : `${pat.flags}i`)) ?? []).length
  const vals = Object.values(pogoci)
  return { bodovi: vals.reduce((a, b) => a + b, 0), razlicitih: vals.length, claim }
}

/** `detect_domain`: domena se prihvaca samo uz dovoljno bodova I (>= 5 razlicitih kljucnih rijeci ILI oznaka domene). */
export function detectDomain(text: string, minScore = 3): { domain: string; scores: Record<string, number> } {
  const tl = text.toLowerCase()
  const scores: Record<string, number> = {}
  const detalj: Record<string, ReturnType<typeof domainScores>> = {}
  for (const [name, pack] of Object.entries(DOMAINS)) {
    if (name === 'generic') continue
    detalj[name] = domainScores(tl, pack)
    scores[name] = detalj[name].bodovi
  }
  let best = ''
  for (const name of Object.keys(scores)) if (best === '' || scores[name] > scores[best]) best = name
  const d = detalj[best]
  if (d && d.bodovi >= minScore && (d.razlicitih >= MIN_RAZLICITIH || d.claim >= 1)) return { domain: best, scores }
  return { domain: 'generic', scores }
}

/** `generic_keywords`: rijeci koje se ponavljaju do tri tokena ispred broja (frekvencijski fallback, ne NLP). */
export function genericKeywords(text: string, top = 15, minCount = 3, window = 3): string[] {
  const rijeci = text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  const counts = new Map<string, number>()
  rijeci.forEach((w, i) => {
    if (!/^\d+([.,]\d+)?$/u.test(w)) return
    for (let back = 1; back <= window; back++) {
      const j = i - back
      if (j < 0) break
      const cand = rijeci[j]
      if (Array.from(cand).length >= 4 && !STOPWORDS_HR.has(cand)) counts.set(cand, (counts.get(cand) ?? 0) + 1)
    }
  })
  // Counter.most_common: stabilno po redoslijedu prvog pojavljivanja kod jednakih brojeva.
  const order = Array.from(counts.keys())
  return order
    .map((w, idx) => [w, counts.get(w)!, idx] as const)
    .sort((a, b) => b[1] - a[1] || a[2] - b[2])
    .slice(0, top)
    .filter(([, c]) => c >= minCount)
    .map(([w]) => w)
}

// ---------- v1.3 zbroj kategorija ----------

const BROJ_PRIBROJNIK = /(?<![\p{L}\p{N}_.,])(\d{1,6})(?![\p{L}\p{N}_]|[.,]\d)/gu
const RASPON_RE = py(
  String.raw`\b(?:izme[đd]u|od)\s+(\d{1,6}(?:[.,]\d+)?)\s*(?:%|posto|‰)?\s*\b(?:i|do|te)\b\s+(\d{1,6}(?:[.,]\d+)?)`,
  'gid',
)

function pribrojnici(recenica: string): number[] {
  const izuzeti: Array<[number, number]> = []
  for (const m of recenica.matchAll(RASPON_RE)) {
    const ind = (m as RegExpMatchArray & { indices: Array<[number, number]> }).indices
    izuzeti.push(ind[1], ind[2])
  }
  const out: number[] = []
  for (const m of recenica.matchAll(BROJ_PRIBROJNIK)) {
    if (izuzeti.some(([a, b]) => a <= m.index && m.index < b)) continue
    out.push(Number(m[1]))
  }
  return out
}

export interface CategorySum {
  vrsta: 'ZBROJ_KATEGORIJA'
  ukupno: number
  kategorije: number[]
  ima_uputnicu: boolean
  poruka: string
  recenica: string
}

export function sumOfCategories(recenice: string[], tolerancija = 0): CategorySum[] {
  const nalazi: CategorySum[] = []
  for (const r of recenice) {
    const rCist = r.replace(/\d+\s*\(\s*\d+(?:\s*[–-]\s*\d+)?\s*\)/gu, (x) => ' '.repeat(x.length))
    const brojevi = pribrojnici(rCist)
    if (brojevi.length < 4) continue
    const ukupno = Math.max(...brojevi)
    const ostali = brojevi.filter((b) => b !== ukupno)
    if (ostali.length < 3) continue
    for (let izostavi = -1; izostavi < ostali.length; izostavi++) {
      const skup = ostali.filter((_, i) => i !== izostavi)
      if (Math.abs(pySum(skup) - ukupno) <= tolerancija && skup.length >= 3 && ukupno >= 20 && skup.every((b) => b > 0)) {
        nalazi.push({
          vrsta: 'ZBROJ_KATEGORIJA',
          ukupno,
          kategorije: skup,
          ima_uputnicu: /\([^)]*\d{4}[^)]*\)/u.test(r),
          poruka:
            'skup kategorija tvori cjelinu; provjeri da SVAKA kategorija ima vlastitu uputnicu i da sve dolaze iz ISTOGA izvora s navedenim danom presjeka. Kategorija izvedena oduzimanjem nosi [TREBA IZVOR] i kad se zbroj slaže.',
          recenica: cut(r.trim(), 200),
        })
        break
      }
    }
  }
  return nalazi
}

// ---------- v1.9.5 cijeli broj + imenica ----------

const IMENICE_UZORKA = [
  'ispitanik', 'ispitanica', 'sudionik', 'sudionica', 'student', 'studentica', 'predmet', 'slučaj', 'slucaj', 'jedinica', 'opažanje', 'opazanje', 'odgovor', 'anketa',
  'intervju', 'dokument', 'rad', 'članak', 'clanak', 'škola', 'skola', 'poduzeće', 'poduzece', 'općina', 'opcina', 'županija', 'zupanija', 'država', 'drzava', 'zemlja',
]

function osnova(rijec: string): string {
  const r = rijec.toLowerCase()
  for (const n of ['ijima', 'ima', 'ove', 'ovi', 'ama', 'ika', 'aka', 'e', 'a', 'i', 'u', 'o']) {
    if (Array.from(r).length - n.length >= 4 && r.endsWith(n)) return r.slice(0, -n.length)
  }
  return r
}

const OKVIR_UKUPNO = py(
  String.raw`\b(?:ukupno|sveukupno|u\s+analizu\s+je\s+u[šs]lo|analizom\s+je\s+obuhva[ćc]en\w*|obuhva[ćc]en\w*\s+je|obuhvatil\w+|sudjeloval\w+\s+je|sudjelovalo|uzork\w+\s+(?:od|je\s+[čc]inil\w+)|ispunil\w+\s+je|odazval\w+\s+se|kona[čc]n\w+\s+uzor\w+|N\s*=)\W{0,20}$`,
  'i',
)
const OZNAKA_PODSKUPINE = py(
  String.raw`(od\s+toga|njih\b|%|posto\b|skupin\w+|kategorij\w+|podskupin\w+|me[đd]u\s+|prema\s+(?:spolu|dobi|godini|studij\w+)|tablic\w+|slik\w+|redak|stupac|u\s+dobi|starij\w+|mla[đd]\w+)`,
  'i',
)

export interface SampleMismatch {
  vrsta: 'UZORAK_NESUGLASAN'
  pojam: string
  vrijednosti: number[]
  recenice: string[]
}

// Izvor tvrdnje: citat autor-godina u rečenici ("Sviličić i Mihanović Ijevljev (2024: 33)", "(Bogić, 2019)"). Isti pojam s različitim
// brojem u dva IZVORA nije sukob nego dva nalaza; sukob postoji samo unutar istog izvora (rečenice bez citata čine skupinu vlastitih
// podataka). Između imena i godine mora stajati zagrada ili zarez (ili iza godine zagrada), inače bi "u Hrvatskoj 2024." bio "izvor".
const CITAT_IZVORA = /((?:\p{Lu}[\p{L}'’-]+)(?:[^\S\n]+(?:i|et al\.?|i sur\.?|\p{Lu}[\p{L}'’-]+))*)(?:\s*\(\s*|,\s*|\s+(?=(?:19|20)\d{2}[a-z]?\s*[):;]))((?:19|20)\d{2}[a-z]?)(?![\p{L}\p{N}])/gu
const PRIJEDLOZI_NA_POCETKU = new Set(['prema', 'kod', 'za', 'po', 'u', 'od', 'kao', 'autor', 'autori', 'vidi', 'usp', 'također', 'dok'])

interface CitatIzvora { kljuc: string; prezimena: string[]; na: number }

function citatiIzvora(recenica: string): CitatIzvora[] {
  const out: CitatIzvora[] = []
  for (const m of recenica.matchAll(CITAT_IZVORA)) {
    const rijeci = m[1].split(/\s+/u).filter((r) => r.length > 0)
    while (rijeci.length > 1 && PRIJEDLOZI_NA_POCETKU.has(rijeci[0].toLowerCase())) rijeci.shift()
    const prezimena = rijeci.filter((r) => /^\p{Lu}/u.test(r)).map((r) => r.toLowerCase())
    if (!prezimena.length) continue
    out.push({ kljuc: `${prezimena.join(' ')} ${m[2]}`, prezimena, na: m.index })
  }
  return out
}

/** Izvor broja na mjestu `na`: zadnji citat ispred njega, inače prvi iza ("135 ispitanika (Marić, 2020)"); bez citata prazno. */
function izvorBroja(citati: CitatIzvora[], na: number): string {
  return (citati.filter((c) => c.na < na).pop() ?? citati[0])?.kljuc ?? ''
}

export function sampleMismatches(recenice: string[]): SampleMismatch[] {
  const poPojmu = new Map<string, Map<number, string>>()
  const uzorak = /(?<![\p{L}\p{N}_.,])(\d{1,6})\s+([A-Za-zČĆŽŠĐčćžšđ]{4,})/gu
  for (const r of recenice) {
    if (OZNAKA_PODSKUPINE.test(r)) continue
    const citati = citatiIzvora(r)
    for (const m of r.matchAll(uzorak)) {
      if (!OKVIR_UKUPNO.test(r.slice(0, m.index))) continue
      const osn = osnova(m[2])
      if (!IMENICE_UZORKA.some((i) => osn.startsWith(osnova(i).slice(0, 5)))) continue
      const kljuc = `${osn}\u0000${izvorBroja(citati, m.index)}`
      const inner = poPojmu.get(kljuc) ?? new Map<number, string>()
      if (!inner.has(Number(m[1]))) inner.set(Number(m[1]), cut(r.trim(), 160))
      poPojmu.set(kljuc, inner)
    }
  }
  const out: SampleMismatch[] = []
  for (const kljuc of sortedStrings(poPojmu.keys())) {
    const v = poPojmu.get(kljuc)!
    const pojam = kljuc.split('\u0000')[0]
    if (v.size < 2) continue
    const keys = Array.from(v.keys()).sort((a, b) => a - b)
    out.push({ vrsta: 'UZORAK_NESUGLASAN', pojam, vrijednosti: keys, recenice: keys.map((k) => v.get(k)!) })
  }
  return out
}

// ---------- inventar ----------

export interface InventoryResult {
  domena: string
  bodovi: Record<string, number>
  po_jedinici: Record<string, string[]>
  sukobi: Array<{ pojam: string; jedinica: string; vrijednosti: string[]; izvor?: string }>
  raspodjele: number
  izrecene: number
  zbrojevi: CategorySum[]
  uzorci: SampleMismatch[]
  findings: QualityFinding[]
}

const NAJVISE_VRIJEDNOSTI = 3
const NIJE_POJAM = new Set(
  'samo odnosno naspram dakle ukupno također takoder godina godine godini cjelina cjelini dok već vec više vise manje oko gotovo približno priblizno prosječno prosjecno otprilike barem najmanje najviše najvise svega tek čak cak iznad ispod između izmedu prema unutar putem pomoću pomocu'.split(' '),
)

const floatOf = (s: string): number => Number(s.replace(',', '.'))

export function inventoryNumbers(paper: PaperText, domainOverride?: string): InventoryResult {
  const cells = paper.cells ?? []
  const text = `${paper.body}\n${cells.join('\n')}`
  const { domain, scores } = domainOverride ? { domain: domainOverride, scores: {} } : detectDomain(text)
  const generic = domain === 'generic' || !DOMAINS[domain]?.keywords.length
  const prezimenaCitata = new Set(commonSentences(text).flatMap((r) => citatiIzvora(r).flatMap((c) => c.prezimena)))
  // Prezime autora iz citata nije pojam rada ("bogić 30 %" nije mjera nego citirani autor).
  const keywords = generic ? genericKeywords(text).filter((k) => !prezimenaCitata.has(k)) : DOMAINS[domain].keywords
  const unitRe = new RegExp(`(\\d+(?:,\\d+)?)\\s?(${UNIT_ALTERNATION})(?![\\p{L}\\p{N}_])`, 'gu')
  const byUnit = new Map<string, Set<string>>()
  for (const m of text.matchAll(unitRe)) byUnit.set(m[2], (byUnit.get(m[2]) ?? new Set()).add(m[1]))
  const poJedinici: Record<string, string[]> = {}
  for (const u of sortedStrings(byUnit.keys())) poJedinici[u] = Array.from(byUnit.get(u)!).sort((a, b) => floatOf(a) - floatOf(b))

  const kw = new Map<string, Map<string, Set<string>>>()
  const recenice = commonSentences(text)
  const KLJUC_SEP = '\u0000'
  for (const s of recenice) {
    const sl = s.toLowerCase()
    const citati = citatiIzvora(s)
    for (const k of keywords) {
      if (!sl.includes(k)) continue
      for (const m of s.matchAll(unitRe)) {
        const kljuc = `${k}${KLJUC_SEP}${izvorBroja(citati, m.index)}`
        const units = kw.get(kljuc) ?? new Map<string, Set<string>>()
        units.set(m[2], (units.get(m[2]) ?? new Set()).add(m[1]))
        kw.set(kljuc, units)
      }
    }
  }
  const izrecena = (vrijednosti: string[]) => recenice.some((r) => vrijednosti.every((v) => r.includes(v)))
  const sukobi: InventoryResult['sukobi'] = []
  let raspodjele = 0
  let izrecene = 0
  for (const kljuc of sortedStrings(kw.keys())) {
    const [k, izvorSkupine] = kljuc.split(KLJUC_SEP)
    if (NIJE_POJAM.has(k.toLowerCase()) || Array.from(k).length < 4 || /^\d+$/u.test(k)) continue
    const units = kw.get(kljuc)!
    for (const u of sortedStrings(units.keys())) {
      const vals = units.get(u)!
      if (vals.size < 2) continue
      const vv = Array.from(vals).sort((a, b) => floatOf(a) - floatOf(b))
      if (vv.length > NAJVISE_VRIJEDNOSTI) {
        raspodjele += 1
        continue
      }
      if (izrecena(vv)) {
        izrecene += 1
        continue
      }
      sukobi.push({ pojam: k, jedinica: u, vrijednosti: vv, ...(izvorSkupine ? { izvor: izvorSkupine } : {}) })
    }
  }
  const tekstRada = `${bodyBeforeLiterature(paper.body)}\n${cells.join('\n')}`
  const recRada = tekstRada.split(/(?<=[.!?])\s+/u).filter((r) => r.trim())
  const zbrojevi = sumOfCategories(recRada)
  const uzorci = sampleMismatches(recRada)
  const findings: QualityFinding[] = [
    ...sukobi.map((s) => ({
      id: 'inventar-sukob-vrijednosti',
      check: 'numbers_inventory',
      level: 'SIGNAL' as const,
      severity: 'upozorenje' as const,
      message: `"${s.pojam}" + ${s.jedinica}${s.izvor ? ` (izvor ${s.izvor})` : ''}: ${s.vrijednosti.join(', ')}; provjeri je li razlika deklarirana u radu`,
    })),
    ...zbrojevi.map((z) => ({
      id: 'inventar-zbroj-kategorija',
      check: 'numbers_inventory',
      level: 'SIGNAL' as const,
      severity: 'upozorenje' as const,
      message: `ukupno ${z.ukupno} = ${z.kategorije.join(' + ')}${z.ima_uputnicu ? '' : ' (bez uputnice u rečenici)'}`,
      advice: z.poruka,
      excerpt: z.recenica,
    })),
    ...uzorci.map((u) => ({
      id: 'inventar-uzorak-nesuglasan',
      check: 'numbers_inventory',
      level: 'SIGNAL' as const,
      severity: 'upozorenje' as const,
      message: `"${u.pojam}": ${u.vrijednosti.join(', ')}; ista imenica, različiti brojevi`,
      excerpt: u.recenice[0],
    })),
  ]
  return { domena: domain, bodovi: scores, po_jedinici: poJedinici, sukobi, raspodjele, izrecene, zbrojevi, uzorci, findings }
}

