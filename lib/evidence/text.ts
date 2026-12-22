// Zajednicki pomocnici za normalizaciju, tokenizaciju i brojeve (ciste funkcije).
const LIGATURES: Record<string, string> = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl' }

export function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[ﬀ-ﬄ]/g, (c) => LIGATURES[c] ?? c)
    .replace(/­/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .normalize('NFC')
    .replace(/[ \t ]+/g, ' ')
    .trim()
}

const STOPWORDS = new Set((
  'the and for that with this from are was were has have not but you your ' +
  'je su sam smo ste bio bila bilo bili ali ili jer kao ova ovaj ovo ove ovi taj ta to te ti sve svi ' +
  'koji koja koje kojih kojem kojoj kako sto što gdje kad kada ako pri pod nad iza iz od do na za po uz ' +
  'ima nema biti nije nisu samo vec već jos još tako vrlo cak čak ono ona oni one'
).split(/\s+/))

export function foldDiacritics(s: string): string {
  return s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Tokeni sa slozenim "stemom" (prvih 6 znakova) jer je hrvatski jako flektivan. */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const raw of foldDiacritics(text).split(/[^a-z0-9]+/)) {
    if (!raw) continue
    if (/^\d+$/.test(raw)) { if (raw.length >= 2) out.push(raw); continue }
    if (raw.length < 3 || STOPWORDS.has(raw)) continue
    out.push(raw.slice(0, 6))
  }
  return out
}

/** Brojevi u kanonskom obliku: tisucice bez separatora, decimalni zarez -> tocka. */
export function extractNumbers(text: string): string[] {
  const found = text.match(/\d+(?:[.,\s]\d+)*(?:[.,]\d+)?/g) ?? []
  const out: string[] = []
  for (const token of found) out.push(...canonicalNumbers(token))
  return out
}

function canonicalNumbers(raw: string): string[] {
  // "1 234" / "1.234" / "1,234" (tisucice) -> "1234"; "3,5" / "3.5" -> "3.5"
  const compact = raw.replace(/\s+/g, ' ').trim()
  if (/^\d{1,3}(?:[.,\s]\d{3})+$/.test(compact)) return [compact.replace(/[.,\s]/g, '')]
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(compact)) return [compact.replace(/\./g, '').replace(',', '.')] // hr: 1.234,56
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(compact)) return [compact.replace(/,/g, '')] // en: 1,234.56
  if (/^\d+[.,]\d+$/.test(compact)) return [compact.replace(',', '.')]
  if (/^\d+$/.test(compact)) return [compact]
  // Nepoznat mjesoviti oblik: svaki niz znamenki je zaseban broj (uvijek napreduje, bez rekurzije).
  return compact.match(/\d+/g) ?? []
}

export function stableHash(input: string): string {
  // Dva neovisna 32-bitna FNV-1a / djb2 hasha, deterministicno i bez crypto API-ja.
  let h1 = 0x811c9dc5
  let h2 = 5381
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = (Math.imul(h2, 33) ^ c) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

const SENTENCE_END = /[.!?…;:]["')\]»”’]*$/

/**
 * Odlomak koji je samo naslov ili zaglavlje ("UVOD", "5. Anglicismes adjectivaux", naslov clanka u zaglavlju stranice, broj
 * stranice): kratak, bez zavrsnog znaka recenice, ili numerirani/velikim slovima pisani kratki redak. Nije dokaz za tvrdnju.
 */
export function looksLikeHeading(text: string): boolean {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return true
  const words = flat.split(' ').length
  if (flat.length <= 140 && words <= 18 && !SENTENCE_END.test(flat)) return true
  // Numerirani naslov i s tockom na kraju ("1. Introduction.", "IV. Zakljucak"): kratak, bez zareza.
  if (flat.length <= 60 && words <= 7 && !flat.includes(',') && /^(?:\d+(?:\.\d+)*\.?|[IVXLC]+\.|[A-Z]\d+(?:\.\d+)*)\s+\S/.test(flat)) return true
  // Cijeli redak velikim slovima ("POGLAVLJE 2. METODA").
  const letters = flat.replace(/[^\p{L}]/gu, '')
  return letters.length >= 3 && flat.length <= 140 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()
}

/** Kratice nakon kojih tocka ne zavrsava recenicu (hrvatske i engleske). */
const ABBREVIATION = /(?:^|[\s(])(?:al|npr|tj|tzv|itd|usp|str|sl|vs|cf|etc|fig|no|dr|prof|sc|mr|sur|oko|vidi|ibid|ur|prir|god|izd|br)\.$/i
const SENTENCE_BOUNDARY = /[.!?]["')\]»”’]*(?=\s+[A-ZČĆŽŠĐ„"“«(\[\d])/g

/**
 * Kraj (iskljuciv indeks) zadnje cijele recenice koja stane u `limit` znakova, ili -1. Recenica zavrsava na . ! ? iza kojeg
 * slijedi veliko slovo, znamenka ili navodnik; kratica ("et al.", "npr."), inicijal ("J. Smith") i redni broj ("2. poglavlje") ne zavrsavaju recenicu.
 */
function lastSentenceEnd(flat: string, limit: number): number {
  let found = -1
  const re = new RegExp(SENTENCE_BOUNDARY.source, 'g')
  for (let m = re.exec(flat); m && m.index + m[0].length <= limit; m = re.exec(flat)) {
    const before = flat.slice(0, m.index + 1)
    if (flat[m.index] === '.' && (ABBREVIATION.test(before) || /(?:^|\s)\p{Lu}\.$/u.test(before) || /(?:^|\s)\d+\.$/.test(before))) continue
    found = m.index + m[0].length
  }
  return found
}

/**
 * Skracivanje odlomka za uputu modelu: do `max` znakova, REZE SE NA KRAJU RECENICE (zadnja cijela recenica koja stane, ako
 * ostaje bar petina granice), da navod ne zavrsava usred misli ("... has not significantly"). Tek kad prva recenica sama
 * nadmasuje granicu, rez pada na zadnji razmak. "…" se dodaje samo kad je nesto odrezano.
 */
export function clipAtWord(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const end = lastSentenceEnd(flat, max - 1)
  if (end >= max * 0.2) return `${flat.slice(0, end).trimEnd()}…`
  const head = flat.slice(0, max - 1)
  // Cijela rijec: granica na kojoj sljedeci znak izvornog teksta je razmak vec je cista; inace odbaci nedovrsenu rijec.
  const atBoundary = /\s/.test(flat[max - 1] ?? '')
  const base = atBoundary ? head : head.slice(0, Math.max(head.lastIndexOf(' '), 0)) || head
  return `${base.trimEnd().replace(/[,;:\-–]+$/, '')}…`
}

/** Uklanja citatne oznake i lokatore iz recenice prije usporedbe: (Autor, 2019, str. 12), [1], [TREBA IZVOR]. */
const CITE_YEAR = String.raw`(?:1[5-9]|20)\d{2}[a-z]?`
// Prepoznatljivi oblici: (Prezime, 2020), (Prezime 2020: 12), (Prezime i Drugi, 2020, str. 5), (vidi Prezime 2020), vise navoda s ";".
const AUTHOR = String.raw`(?:vidi\s+|usp\.\s+|v\.\s+)?\p{Lu}[\p{L}'’.-]*(?:\s+(?:i|et al\.?|and|&)\s+\p{Lu}[\p{L}'’.-]*|\s+et al\.?)?`
const ONE_CITE = String.raw`${AUTHOR},?\s+${CITE_YEAR}(?:\s*[:,]\s*(?:str\.?\s*|p\.?\s*|pp\.?\s*)?\d+(?:\s*[-–]\s*\d+)?)?`
const AUTHOR_YEAR_RE = new RegExp(String.raw`\(\s*${ONE_CITE}(?:\s*;\s*${ONE_CITE})*\s*\)`, 'gu')
const NUMERIC_REF_RE = /\(\s*\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*\)/g

/** Uklanja samo prepoznatljive citatne oblike i lokatore; cinjenicne zagrade, npr. (n = 2020), ostaju. */
export function stripCitations(sentence: string): string {
  return sentence
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(AUTHOR_YEAR_RE, ' ')
    .replace(NUMERIC_REF_RE, ' ')
    .replace(/\b(?:str|p|pp)\.?\s*\d+(?:\s*[-–]\s*\d+)?/gi, ' ')
}
