// Alati kojima pisac predaje rad i kojima ga provjera ispravlja. Rad ide dio po dio jer korak na serveru traje najviše nekoliko
// minuta, a cijeli diplomski u jednom odgovoru dulje. Provjera šalje samo ispravke, pa ne može usput ispustiti ni prepisati ostatak.
// Dijelovi su poglavlja iz plana koji je student odobrio: svaki tekst ima svoje mjesto u rukopisu.

export interface WriterSection {
  /** Id poglavlja u rukopisu. */
  id: string
  title: string
  /** Broj poglavlja za podnaslove ("2.1."); null za sažetak i druge dijelove bez broja. */
  number: string | null
  words?: number
  content?: string
  subchapters?: ReadonlyArray<{ title: string; words?: number; content?: string }>
}
export interface PaperPart { id: string; tekst: string }
export interface PaperChange { prije: string; poslije: string; zasto: string }

export const SUBMIT_PART_TOOL = {
  name: 'predaj_dio',
  description: 'Predaje tekst jednog dijela rada, bez njegova naslova. Naslov dijela mora biti jedan od naslova iz zadatka. Dugo poglavlje predaj u više poziva: prvi bez polja nastavak, svaki sljedeći uz nastavak: true. Ponovna predaja bez polja nastavak zamjenjuje cijeli raniji tekst dijela. Za pojedino mjesto u predanom tekstu služi alat ispravi. Vraća broj riječi dijela i cijelog rada.',
  // Dugačak tekst stiže kako nastaje; neispravan JSON petlja vraća modelu kao grešku.
  eager_input_streaming: true,
  input_schema: { type: 'object', properties: { naslov: { type: 'string', description: 'Naslov dijela iz zadatka.' }, tekst: { type: 'string' }, nastavak: { type: 'boolean', description: 'Tekst se dodaje iza već predanog teksta istog dijela.' } }, required: ['naslov', 'tekst'], additionalProperties: false },
} as const

export const FIX_TOOL = {
  name: 'ispravi',
  description: 'Mijenja jedno mjesto u tekstu rada. Polje prije mora biti doslovno prepisano iz jednog dijela rada i pojaviti se točno jednom; uzmi onoliko teksta koliko treba da mjesto bude jednoznačno. Literatura se ne mijenja ovim alatom nego alatom predaj_izvore.',
  eager_input_streaming: true,
  input_schema: { type: 'object', properties: { prije: { type: 'string' }, poslije: { type: 'string' }, zasto: { type: 'string', description: 'Kratak razlog, npr. "izvor na str. 14 navodi 2019., ne 2018."' } }, required: ['prije', 'poslije', 'zasto'], additionalProperties: false },
} as const

export const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length
export const countPartWords = (parts: readonly PaperPart[]): number => parts.reduce((sum, part) => sum + countWords(part.tekst), 0)

/** Rad redom poglavlja iz plana, s naslovima. */
export const paperText = (parts: readonly PaperPart[], sections: readonly WriterSection[]): string =>
  sections.flatMap((section) => { const part = parts.find((item) => item.id === section.id); return part ? [`# ${section.title}\n\n${part.tekst}`] : [] }).join('\n\n')

const strings = <K extends string>(input: unknown, keys: readonly K[]): Record<K, string> | null => {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  return keys.every((key) => typeof raw[key] === 'string') ? Object.fromEntries(keys.map((key) => [key, raw[key]])) as Record<K, string> : null
}
type Outcome<T> = { ok: true; value: T; message: string } | { ok: false; message: string }

const titleKey = (title: string): string => title.replace(/^#+\s*/, '').replace(/^\d+(?:\.\d+)*\.?\s+/, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('hr')

/** Naslov dijela piše dokument; pisac ga zna ponoviti na početku teksta. */
function withoutTitle(text: string, section: WriterSection): string {
  const [first, ...rest] = text.replace(/\r\n?/g, '\n').trim().split('\n')
  return titleKey(first.replace(/\*\*/g, '')) === titleKey(section.title) ? rest.join('\n').trim() : [first, ...rest].join('\n')
}

/**
 * Tekst u obliku koji rukopis čita (plainTextDocument): podnaslov "2.1. Naslov" u vlastitom odlomku, bez Markdown
 * oznaka. Podnaslov bez broja dobiva sljedeći slobodan broj, jer bi inače u dokumentu ostao običan odlomak.
 */
function sectionText(text: string, section: WriterSection): string {
  let last = 0
  const lines = text.split('\n').flatMap((line) => {
    const title = line.replace(/\*\*/g, '').trim()
    const marked = /^(#{1,6})\s+(.*)$/.exec(title)
    const heading = marked ? marked[2].trim() : title
    const numbered = /^(\d+)\.(\d+)\.?\s+\p{Lu}/u.exec(heading)
    if (numbered && numbered[1] === section.number) last = Number(numbered[2])
    if (!marked) return [line.replace(/\*\*/g, '')]
    if (/^\d/.test(heading) || marked[1].length > 2 || !section.number) return ['', heading, '']
    last += 1
    return ['', `${section.number}.${last}. ${heading}`, '']
  })
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function submitPart(parts: readonly PaperPart[], input: unknown, sections: readonly WriterSection[], target?: number): Outcome<PaperPart[]> {
  const part = strings(input, ['naslov', 'tekst'])
  if (!part) return { ok: false, message: 'Dio nije zaprimljen: potrebna su polja naslov i tekst.' }
  const section = sections.find((item) => titleKey(item.title) === titleKey(part.naslov))
  if (!section) return { ok: false, message: `Dio nije zaprimljen: naslov mora biti jedan od: ${sections.map((item) => item.title).join('; ')}.` }
  const earlier = (input as { nastavak?: unknown }).nastavak === true ? parts.find((item) => item.id === section.id)?.tekst : undefined
  const added = withoutTitle(part.tekst, section)
  const tekst = added && sectionText(earlier ? `${earlier}\n\n${added}` : added, section)
  if (!tekst) return { ok: false, message: 'Dio nije zaprimljen: tekst je prazan.' }
  const value = [...parts.filter((item) => item.id !== section.id), { id: section.id, tekst }]
  return { ok: true, value, message: `Zaprimljeno: dio ima ${countWords(tekst)} riječi${section.words ? ` (orijentir ${section.words})` : ''}; rad zasad ima ${countPartWords(value)}${target ? ` od oko ${target}` : ''} riječi.` }
}

export function applyFix(parts: readonly PaperPart[], input: unknown): Outcome<{ parts: PaperPart[]; change: PaperChange }> {
  const change = strings(input, ['prije', 'poslije', 'zasto'])
  if (!change || !change.prije.trim()) return { ok: false, message: 'Ispravak nije proveden: potrebna su polja prije, poslije i zasto.' }
  const places = parts.flatMap((part) => {
    const at = part.tekst.indexOf(change.prije)
    return at < 0 ? [] : [{ id: part.id, at, again: part.tekst.indexOf(change.prije, at + 1) >= 0 }]
  })
  if (!places.length) return { ok: false, message: 'Ispravak nije proveden: tekst iz polja prije ne stoji doslovno ni u jednom dijelu rada.' }
  if (places.length > 1 || places[0].again) return { ok: false, message: 'Ispravak nije proveden: tekst iz polja prije pojavljuje se više puta. Uzmi dulji odlomak.' }
  const [{ id, at }] = places
  return { ok: true, value: { parts: parts.map((part) => (part.id === id ? { ...part, tekst: part.tekst.slice(0, at) + change.poslije + part.tekst.slice(at + change.prije.length) } : part)), change }, message: 'Ispravljeno.' }
}
