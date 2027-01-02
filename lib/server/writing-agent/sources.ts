// Literatura koju je pisac sam našao: podaci, ne redak teksta. Zapis u popisu slaže Katedra po stilu rada (reference-format), pa je
// oblik isti za svako djelo, a svaki citat u tekstu može se računski povezati s djelom.
import { createHash } from 'node:crypto'

import { normalizeAuthorList } from '../../academic/author-names'
import { citationUsage } from '../../manuscript/citation-check'
import { citationKeyTag, numericFamily } from '../../manuscript/citation-keys'
import { referenceText } from '../../manuscript/reference-format'
import { WHOLE_PAPER_LIMITS } from '../../manuscript/whole-paper'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { withoutChapterNumber } from '../sources/normalize'
import type { PaperSpec } from '../writing-engine/paper-spec'

const TYPES = ['article', 'book', 'chapter', 'conference', 'report', 'thesis', 'legal', 'dataset', 'other'] as const
const MAX_SOURCES = WHOLE_PAPER_LIMITS.sources
const MAX_CHARS = 1000
/** Po ovoj napomeni zapis literature piše oznaku urednika (reference-format). */
const EDITORS_NOTE = 'navedene osobe su urednici'

const field = (description: string) => ({ type: 'string', description })

export const SUBMIT_SOURCES_TOOL = {
  name: 'predaj_izvore',
  description: 'Upisuje djela u literaturu rada, jedno ili više odjednom. Popis literature Katedra slaže sama iz ovih podataka, po stilu rada. Upiši samo podatke koje si vidio; nepoznat podatak izostavi. Za ispravak upisanog djela navedi njegov broj i sve podatke, a za brisanje broj i ukloni: true. Vraća kako će djelo stajati u popisu i, kad stil to traži, ključ kojim se citira.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object',
    properties: {
      izvori: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            broj: { type: 'integer', description: 'Broj već upisanog djela koje se mijenja ili briše.' },
            ukloni: { type: 'boolean' },
            vrsta: { type: 'string', enum: [...TYPES], description: 'Mrežni članak, vijest ili stranica je other; propis i sudska odluka legal; službeno izvješće report.' },
            autori: field('"Prezime, Ime; Prezime, Ime" ili puni naziv tijela, bez kratice i zagrada. Autor je osoba potpisana na djelu, pa i novinar na vijesti; kad nitko nije potpisan, ustanova ili portal koji ga je objavio. Samo propis nema autora.'),
            urednici: { type: 'boolean', description: 'Navedene osobe su urednici knjige.' },
            godina: field('Godina objave.'),
            naslov: field('Cijeli naslov točno kako stoji na djelu, zajedno s podnaslovom.'),
            objavljeno: field('Časopis, naslov knjige za poglavlje, nakladnik za knjigu, portal ili ustanova, a za propis glasilo s brojem ("Narodne novine 93/14").'),
            urednici_knjige: field('Za poglavlje: urednici knjige u kojoj stoji, "Prezime, Ime; Prezime, Ime".'),
            nakladnik: field('Za poglavlje: nakladnik knjige u kojoj stoji.'),
            mjesto: field('Mjesto izdavanja knjige, i one u kojoj poglavlje stoji.'),
            svezak: field('Svezak časopisa.'),
            broj_casopisa: field('Broj časopisa.'),
            stranice: field('Stranice članka ili poglavlja, npr. "15-32".'),
            adresa: field('DOI ili mrežna adresa.'),
            citano: field('Adresa na kojoj si djelo stvarno pročitao alatom procitaj_izvor, ako nije ista kao adresa.'),
          },
          required: ['naslov'],
          additionalProperties: false,
        },
      },
    },
    required: ['izvori'],
    additionalProperties: false,
  },
} as const

type Citation = PaperSpec['citation']

/** Mjesto djela u popisu je njegov broj; obrisano djelo ostavlja prazno mjesto da se brojevi ostalih ne pomaknu. */
export type SourceSlots = Array<ManuscriptSourceV1 | null>

export const listedSources = (slots: SourceSlots): ManuscriptSourceV1[] => slots.filter((source) => source !== null)

function sourceId(title: string, authors: string, address: string): string {
  let host = 'tisak'
  try { host = new URL(address).hostname.toLowerCase().replace(/^www\./, '') } catch { /* djelo bez mrežne adrese */ }
  return `web:${host}:${createHash('sha256').update(`${title}|${authors}|${address}`).digest('hex').slice(0, 12)}`
}

function toSource(raw: Record<string, unknown>, at: string, id?: string): ManuscriptSourceV1 | null {
  const text = (key: string): string => {
    const value = raw[key]
    return (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS)
  }
  const chapter = raw.vrsta === 'chapter'
  const title = chapter ? withoutChapterNumber(text('naslov')) : text('naslov')
  if (!title) return null
  const authors = normalizeAuthorList(text('autori')) ?? ''
  // Razmak u adresi prekida poveznicu u popisu literature.
  const address = /^https?:\/\//i.test(text('adresa')) ? text('adresa').replace(/ /g, '%20') : text('adresa')
  // Mrežna stranica koju je objavio sam autor (ustanova, portal) ne ponavlja njegovo ime kao mjesto objave.
  const venue = raw.vrsta === 'other' && text('objavljeno').toLowerCase() === text('autori').toLowerCase() ? '' : text('objavljeno')
  const optional = Object.entries({ authors, year: text('godina'), urlOrDoi: address, venue, place: text('mjesto'), ...(chapter ? { bookEditors: normalizeAuthorList(text('urednici_knjige')) ?? '', publisher: text('nakladnik') } : {}), volume: text('svezak'), issue: text('broj_casopisa'), pages: text('stranice') })
    .filter(([, value]) => value)
  return {
    id: id ?? sourceId(title, authors, address),
    title,
    ...Object.fromEntries(optional),
    type: TYPES.find((type) => type === raw.vrsta) ?? 'other',
    ...(raw.urednici === true ? { notes: EDITORS_NOTE } : {}),
    retrievedAt: at,
    origin: 'registry',
    verified: false,
  }
}

/** Redak popisa kako ga vidi pisac: broj za ispravke, ključ kad se citira ključem, pa zapis. */
export function sourceLine(source: ManuscriptSourceV1, number: number, citation: Citation): string {
  return `${number}. ${numericFamily(citation.key) ? `${citationKeyTag(source)} ` : ''}${referenceText(source, { style: citation.key })}`
}

export const sourceLines = (slots: SourceSlots, citation: Citation): string =>
  slots.flatMap((source, index) => (source ? [sourceLine(source, index + 1, citation)] : [])).join('\n')

export type SourcesOutcome = { ok: true; value: SourceSlots; /** Adresa pročitane kopije po oznaci djela. */ copies: Record<string, string>; message: string } | { ok: false; message: string }

export function submitSources(slots: SourceSlots, input: unknown, options: { at: string; citation: Citation }): SourcesOutcome {
  const rows = (input && typeof input === 'object' ? input as { izvori?: unknown } : {}).izvori
  if (!Array.isArray(rows) || !rows.length) return { ok: false, message: 'Ništa nije upisano: polje izvori mora biti popis djela.' }
  const value = [...slots]
  const copies: Record<string, string> = {}
  const lines: string[] = []
  let failed = 0
  const reject = (reason: string) => { failed += 1; lines.push(`Nije upisano: ${reason}`) }
  for (const row of rows as unknown[]) {
    const raw = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>
    const known = raw.broj === undefined ? undefined : value[Number(raw.broj) - 1]
    if (raw.broj !== undefined && !known) { reject(`djela pod brojem ${String(raw.broj)} nema.`); continue }
    if (raw.ukloni === true) {
      if (!known) { reject('za brisanje navedi broj djela.'); continue }
      value[Number(raw.broj) - 1] = null
      lines.push(`Uklonjeno: ${String(raw.broj)}.`)
      continue
    }
    const source = toSource(raw, options.at, known?.id)
    if (!source) { reject('nedostaje naslov.'); continue }
    // Isto djelo poslano drugi put bez broja ne smije u popis dvaput.
    const at = known ? Number(raw.broj) - 1 : value.findIndex((item) => item?.id === source.id)
    if (at < 0 && value.length >= MAX_SOURCES) { reject('popis je pun.'); continue }
    const index = at < 0 ? value.length : at
    value[index] = source
    if (typeof raw.citano === 'string' && /^https?:\/\//i.test(raw.citano)) copies[source.id] = raw.citano.trim().slice(0, 2_000)
    lines.push(sourceLine(source, index + 1, options.citation))
  }
  return failed === rows.length ? { ok: false, message: lines.join('\n') } : { ok: true, value, copies, message: lines.join('\n') }
}

/** Citati u tekstu za koje u literaturi nema djela. */
export const citationsWithoutSource = (text: string, slots: SourceSlots): string[] => citationUsage(text, listedSources(slots)).unmatched
