// Alati kojima pisac predaje rad i kojima ga provjera ispravlja. Rad ide dio po dio jer korak na serveru traje najviše nekoliko
// minuta, a cijeli diplomski u jednom odgovoru dulje. Provjera šalje samo ispravke, pa ne može usput ispustiti ni prepisati ostatak.

export interface PaperPart { naslov: string; tekst: string }
export interface PaperChange { prije: string; poslije: string; zasto: string }

export const SUBMIT_PART_TOOL = {
  name: 'predaj_dio',
  description: 'Predaje jedan dovršen dio rada (poglavlje, literaturu, sažetak) u Markdownu, zajedno s njegovim naslovom. Dijelovi se slažu redom predaje. Ponovna predaja pod istim naslovom zamjenjuje raniji tekst tog dijela. Vraća broj riječi dijela i cijelog rada.',
  // Dugačak tekst stiže kako nastaje; neispravan JSON petlja vraća modelu kao grešku.
  eager_input_streaming: true,
  input_schema: { type: 'object', properties: { naslov: { type: 'string', description: 'Naslov dijela, npr. "2. Teorijski okvir".' }, tekst: { type: 'string', description: 'Cijeli tekst dijela u Markdownu, počinje naslovom.' } }, required: ['naslov', 'tekst'], additionalProperties: false },
} as const

export const FIX_TOOL = {
  name: 'ispravi',
  description: 'Mijenja jedno mjesto u radu. Polje prije mora biti doslovno prepisano iz rada i pojaviti se točno jednom; uzmi onoliko teksta koliko treba da mjesto bude jednoznačno. Nov redak u literaturi dodaj tako da u poslije ponoviš susjedni redak.',
  eager_input_streaming: true,
  input_schema: { type: 'object', properties: { prije: { type: 'string' }, poslije: { type: 'string' }, zasto: { type: 'string', description: 'Kratak razlog, npr. "izvor na str. 14 navodi 2019., ne 2018."' } }, required: ['prije', 'poslije', 'zasto'], additionalProperties: false },
} as const

export const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length
export const joinParts = (parts: readonly PaperPart[]): string => parts.map((part) => part.tekst.trim()).join('\n\n')

const strings = <K extends string>(input: unknown, keys: readonly K[]): Record<K, string> | null => {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  return keys.every((key) => typeof raw[key] === 'string') ? Object.fromEntries(keys.map((key) => [key, raw[key]])) as Record<K, string> : null
}
type Outcome<T> = { ok: true; value: T; message: string } | { ok: false; message: string }

export function submitPart(parts: readonly PaperPart[], input: unknown): Outcome<PaperPart[]> {
  const part = strings(input, ['naslov', 'tekst'])
  if (!part || !part.naslov.trim() || !part.tekst.trim()) return { ok: false, message: 'Dio nije zaprimljen: potrebna su polja naslov i tekst.' }
  const key = (title: string) => title.trim().toLowerCase()
  const at = parts.findIndex((item) => key(item.naslov) === key(part.naslov))
  const value = at < 0 ? [...parts, part] : parts.map((item, index) => (index === at ? part : item))
  return { ok: true, value, message: `Zaprimljeno: ${countWords(part.tekst)} riječi; rad zasad ima ${countWords(joinParts(value))} riječi.` }
}

export function applyFix(paper: string, input: unknown): Outcome<{ paper: string; change: PaperChange }> {
  const change = strings(input, ['prije', 'poslije', 'zasto'])
  if (!change || !change.prije.trim()) return { ok: false, message: 'Ispravak nije proveden: potrebna su polja prije, poslije i zasto.' }
  const at = paper.indexOf(change.prije)
  if (at < 0) return { ok: false, message: 'Ispravak nije proveden: tekst iz polja prije ne stoji doslovno u radu.' }
  if (paper.indexOf(change.prije, at + 1) >= 0) return { ok: false, message: 'Ispravak nije proveden: tekst iz polja prije pojavljuje se više puta. Uzmi dulji odlomak.' }
  return { ok: true, value: { paper: paper.slice(0, at) + change.poslije + paper.slice(at + change.prije.length), change }, message: 'Ispravljeno.' }
}
