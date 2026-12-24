/** Podskup Lektinog katedra-pack profila koji je sadržajno relevantan. Sve je informativno:
 *  Katedra iz toga ne izvodi nikakvu tvrdnju o usklađenosti (ustav §3, §4).
 *  Bez ovisnosti: preglednik ga smije uvesti bez da povuče doktrinu (lib/agents/doctrine.ts). */
export interface DoctrineProfileHint {
  /** Lektin id profila (npr. "vub-zavrsni-sestrinstvo"); za pravila vezana uz točan dokument, nikad u tekst upute. */
  id?: string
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
  /** Nepotpisani nacrti iz uputa fakulteta (katedra-pack `draft`): Lekta ih ne boduje; Katedra ih koristi uz oznaku. */
  draft?: ProfileDraft
}

/** Lektin sloj `draft`: samo ključevi koje potpisani sloj nema. */
export interface ProfileDraft {
  citation?: string
  wordMin?: number
  wordMax?: number
  pageMin?: number
  pageMax?: number
  charMin?: number
  charMax?: number
  minReferences?: number
  sections?: string[]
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
    if (writing.quoteLocator) out.push('doslovni navod obvezno nosi stranicu izvora')
    if (writing.accessDate) out.push('mrežni izvor s datumom pristupa')
    if (writing.displaySources) out.push('svaka tablica i slika ima redak izvora')
    if (writing.captions?.table) out.push(`natpis tablice ${writing.captions.table === 'above' ? 'iznad' : 'ispod'} tablice`)
    if (writing.captions?.figure) out.push(`natpis slike ${writing.captions.figure === 'above' ? 'iznad' : 'ispod'} slike`)
    if (writing.legalFootnotes) out.push('pravni izvori citiraju se u fusnotama')
    if (writing.footnotesInWordCount) out.push('fusnote se ubrajaju u opseg rada')
  }
  return out
}

const DRAFT_NUMBERS = ['wordMin', 'wordMax', 'pageMin', 'pageMax', 'charMin', 'charMax', 'minReferences'] as const

/** Lektin `draft` u siguran oblik; nepoznato i krivo tipizirano otpada. */
export function normalizeProfileDraft(value: unknown): ProfileDraft | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const out: ProfileDraft = {}
  for (const key of DRAFT_NUMBERS) {
    const n = raw[key]
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[key] = n
  }
  if (typeof raw.citation === 'string' && raw.citation.trim()) out.citation = raw.citation.trim()
  if (Array.isArray(raw.sections)) {
    const sections = raw.sections.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    if (sections.length) out.sections = sections
  }
  const writing = normalizeProfileWriting(raw.writing)
  if (writing) out.writing = writing
  return Object.keys(out).length ? out : undefined
}

/** Gornja granica opsega ispod ove vrijednosti (riječi) pripada dijelu rada, a ne radu: i seminarski je dulji. */
export const MIN_WORK_WORDS = 500

/**
 * Opseg u riječima koji zapravo opisuje sažetak (MEF: wordMin 200, wordMax 400 uz sažetak od najviše 400 riječi) nije opseg
 * rada. Izostavlja se, pa vrijedi sljedeći izvor opsega; vrijednost se ne zamjenjuje drugom.
 */
function withoutAbstractLength(profile: DoctrineProfileHint): DoctrineProfileHint {
  const top = profile.wordMax ?? profile.wordMin
  if (top == null || top > MIN_WORK_WORDS) return profile
  const { wordMin: _min, wordMax: _max, ...rest } = profile
  return rest
}

/** Ključevi profila koje je popunio nacrt (za podrijetlo u specifikaciji). */
export type DraftKey = (typeof DRAFT_NUMBERS)[number] | 'citation' | 'sections'

/**
 * Profil s nacrtom spojenim tamo gdje potpisani sloj šuti. Opseg je jedna cjelina: ako potpisani
 * sloj ima ijednu granicu, nacrt opsega se ne koristi. Vraća i popis ključeva iz nacrta.
 */
export function profileWithDraft(source?: DoctrineProfileHint | null): { profile: DoctrineProfileHint | null | undefined; draftKeys: Set<DraftKey>; draftWriting: ProfileWriting | null } {
  const profile = source ? withoutAbstractLength(source) : source
  const draft = profile?.draft
  const keys = new Set<DraftKey>()
  if (!profile || !draft) return { profile, draftKeys: keys, draftWriting: null }
  const merged: DoctrineProfileHint = { ...profile }
  const scope = ['wordMin', 'wordMax', 'pageMin', 'pageMax', 'charMin', 'charMax'] as const
  const signedScope = scope.some((key) => profile[key] != null)
  for (const key of DRAFT_NUMBERS) {
    if (draft[key] == null || merged[key] != null) continue
    if (signedScope && (scope as readonly string[]).includes(key)) continue
    merged[key] = draft[key]
    keys.add(key)
  }
  if (draft.citation && !merged.citation) { merged.citation = draft.citation; keys.add('citation') }
  if (draft.sections?.length && !merged.sections?.length) { merged.sections = draft.sections; keys.add('sections') }
  let draftWriting: ProfileWriting | null = null
  if (draft.writing) {
    const signed = (profile.writing ?? {}) as Record<string, unknown>
    const rest = Object.fromEntries(Object.entries(draft.writing).filter(([key]) => signed[key] == null)) as ProfileWriting
    if (Object.keys(rest).length) { draftWriting = rest; merged.writing = { ...rest, ...(profile.writing ?? {}) } }
  }
  return { profile: merged, draftKeys: keys, draftWriting }
}
