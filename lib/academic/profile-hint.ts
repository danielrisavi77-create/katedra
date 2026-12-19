/** Podskup Lektinog katedra-pack profila koji je sadržajno relevantan. Sve je informativno:
 *  Katedra iz toga ne izvodi nikakvu tvrdnju o usklađenosti (ustav §3, §4).
 *  Bez ovisnosti: preglednik ga smije uvesti bez da povuče doktrinu (lib/agents/doctrine.ts). */
export interface DoctrineProfileHint {
  label?: string
  status?: string
  citation?: string
  wordMin?: number
  wordMax?: number
  pageMin?: number
  pageMax?: number
  /** Opseg u znakovima s razmacima (Lekta char-count); Katedra ga pretvara u riječi. */
  charMin?: number
  charMax?: number
  minReferences?: number
  sections?: string[]
  manualChecks?: string[]
  submissionFacts?: string[]
  /** Kratke činjenice profila (npr. "5.000 do 6.000 riječi", "opseg 20 do 30 str."); iz njih se čita opseg kad profil nema polja. */
  facts?: string[]
  /** Pravila za pisanje sadržaja iz Lektinog profila (katedra-pack `writing`); samo polja koja profil navodi. */
  writing?: ProfileWriting
}

/** Lektin `writing` (src/integrations/katedra-pack.ts): pravila za sadržaj, ne forma dokumenta. */
export interface ProfileWriting {
  keywords?: { min?: number; max?: number }
  abstractMaxWords?: { hr?: number; en?: number }
  bilingualAbstract?: true
  headingMaxLevel?: number
  quoteLocator?: true
  accessDate?: true
  displaySources?: true
  language?: string
  legalFootnotes?: true
  footnotesInWordCount?: true
  captions?: { table?: 'above' | 'below'; figure?: 'above' | 'below' }
}

const posInt = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 100_000 ? value : undefined)
const flag = (value: unknown): true | undefined => (value === true ? true : undefined)
const position = (value: unknown): 'above' | 'below' | undefined => (value === 'above' || value === 'below' ? value : undefined)
const compact = <T extends object>(value: T): T | undefined => {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined)
  return entries.length ? (Object.fromEntries(entries) as T) : undefined
}

/** Provjera Lektinog `writing` iz paketa: nepoznato ili neispravno ispada, ništa se ne izmišlja. */
export function normalizeProfileWriting(value: unknown): ProfileWriting | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const sub = (key: string): Record<string, unknown> => (raw[key] && typeof raw[key] === 'object' ? raw[key] as Record<string, unknown> : {})
  return compact<ProfileWriting>({
    keywords: compact({ min: posInt(sub('keywords').min), max: posInt(sub('keywords').max) }),
    abstractMaxWords: compact({ hr: posInt(sub('abstractMaxWords').hr), en: posInt(sub('abstractMaxWords').en) }),
    bilingualAbstract: flag(raw.bilingualAbstract),
    headingMaxLevel: (posInt(raw.headingMaxLevel) ?? 0) <= 9 ? posInt(raw.headingMaxLevel) : undefined,
    quoteLocator: flag(raw.quoteLocator),
    accessDate: flag(raw.accessDate),
    displaySources: flag(raw.displaySources),
    language: typeof raw.language === 'string' && /^[a-z]{2}$/.test(raw.language) ? raw.language : undefined,
    legalFootnotes: flag(raw.legalFootnotes),
    footnotesInWordCount: flag(raw.footnotesInWordCount),
    captions: compact({ table: position(sub('captions').table), figure: position(sub('captions').figure) }),
  })
}

const LANGUAGE: Record<string, string> = { hr: 'hrvatski', en: 'engleski', de: 'njemački', it: 'talijanski' }

/**
 * Pravila za pisanje kao kratki izrazi za upute modelu. `part` bira što vrijedi za dio rada: sažetak i Summary
 * dobivaju ključne riječi i duljinu sažetka, ostali dijelovi pravila teksta, citiranja i prikaza.
 */
export function profileWritingRules(writing: ProfileWriting | undefined | null, part: 'cijeli' | 'sazetak' | 'tijelo' = 'cijeli'): string[] {
  if (!writing) return []
  const out: string[] = []
  const abstractPart = part !== 'tijelo'
  const bodyPart = part !== 'sazetak'
  if (abstractPart) {
    const { min, max } = writing.keywords ?? {}
    if (min && max) out.push(min === max ? `ključnih riječi ${min}` : `ključnih riječi ${min} do ${max}`)
    else if (min) out.push(`najmanje ${min} ključne riječi`)
    else if (max) out.push(`najviše ${max} ključnih riječi`)
    if (writing.abstractMaxWords?.hr) out.push(`sažetak najviše ${writing.abstractMaxWords.hr} riječi`)
    if (writing.abstractMaxWords?.en) out.push(`Summary najviše ${writing.abstractMaxWords.en} riječi`)
    if (writing.bilingualAbstract) out.push('sažetak i na engleskom (Summary)')
  }
  if (bodyPart) {
    if (writing.language && writing.language !== 'hr') out.push(`jezik rada: ${LANGUAGE[writing.language] ?? writing.language}`)
    if (writing.headingMaxLevel) out.push(`numeracija naslova najviše ${writing.headingMaxLevel} razine`)
    if (writing.quoteLocator) out.push('citat i preuzeta tvrdnja nose stranicu izvora')
    if (writing.accessDate) out.push('mrežni izvor s datumom pristupa')
    if (writing.displaySources) out.push('svaka tablica i slika ima redak izvora')
    if (writing.captions?.table) out.push(`natpis tablice ${writing.captions.table === 'above' ? 'iznad' : 'ispod'} tablice`)
    if (writing.captions?.figure) out.push(`natpis slike ${writing.captions.figure === 'above' ? 'iznad' : 'ispod'} slike`)
    if (writing.legalFootnotes) out.push('pravni izvori citiraju se u fusnotama')
    if (writing.footnotesInWordCount) out.push('fusnote se ubrajaju u opseg rada')
  }
  return out
}
