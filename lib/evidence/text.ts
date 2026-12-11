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
