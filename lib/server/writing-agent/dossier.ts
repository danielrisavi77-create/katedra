import { cleanDoi } from '../sources/normalize'
import { citedClaims, type CitedClaim } from '../../manuscript/citation-check'
import { authorLine, type SourceCandidate } from '../sources/types'
import type { PaperSpec } from '../writing-engine/paper-spec'
import { documentStart, findPassages, renderPassage, type SourceReader } from './read-source'
import type { PassagePicker } from './passages'
import { sourceLine, type SourceSlots } from './sources'

/**
 * Građa za provjeru rada: uz svako djelo zapis iz registra, početak dokumenta i, uz svaku tvrdnju
 * koja ga citira, mjesta iz samog dokumenta. Skupi model zato ne otvara svaki izvor iznova, nego
 * uspoređuje ono što vidi i otvara samo ono što ovdje nije potvrđeno.
 */

export interface DossierInput {
  text: string
  sources: SourceSlots
  /** Adresa kopije koju je pisac stvarno čitao, po oznaci djela. */
  copies: Record<string, string>
  citation: PaperSpec['citation']
  read: SourceReader
  pick?: PassagePicker
  signal?: AbortSignal
  budgetMs?: number
}

const DOSSIER_BUDGET_MS = 100_000
const PARALLEL = 10
const START_CHARS = 600
const PASSAGES_PER_CLAIM = 2
const CLAIMS_PER_CALL = 15
/** Gornja granica cijele građe: diplomski s četrdesetak djela stane cijeli, a ostatak provjera otvara sama (skuplje). */
const DOSSIER_MAX_CHARS = 260_000

const registryLine = (record: SourceCandidate): string => [
  record.authors.map(({ family, given }) => [family, given].filter(Boolean).join(', ')).join('; '),
  record.title, record.year, record.venue,
  record.bookEditors?.length ? `urednici knjige: ${authorLine(record.bookEditors)}` : '', record.publisher ? `nakladnik: ${record.publisher}` : '', record.place ? `mjesto: ${record.place}` : '',
  record.volume ? `sv. ${record.volume}` : '', record.issue ? `br. ${record.issue}` : '', record.pages ? `str. ${record.pages}` : '',
].filter(Boolean).join(' | ')

function addressOf(source: NonNullable<SourceSlots[number]>, copies: Record<string, string>): string | null {
  const copy = copies[source.id]
  if (copy) return copy
  const address = source.urlOrDoi ?? ''
  if (/^https?:\/\//i.test(address)) return address
  const doi = cleanDoi(address)
  return doi ? `https://doi.org/${doi}` : null
}

async function entry(source: NonNullable<SourceSlots[number]>, claims: CitedClaim[], input: DossierInput, signal: AbortSignal): Promise<string[]> {
  const url = addressOf(source, input.copies)
  const document = url && input.read.open ? await input.read.open(url).catch(() => null) : null
  const list = (found?: string[]) => claims.map((claim, index) => `- ${claim.sentence}${found ? `\n${found[index]}` : ''}`)
  if (!document) return [`DOKUMENT SE NIJE OTVORIO${url ? ` (${url})` : ': nema mrežne adrese'}. Provjeri ga sam.`, ...(claims.length ? ['TVRDNJE BEZ PROVJERE:', ...list()] : [])]
  const parts = [`DOKUMENT (${document.url}), početak:\n${document.byline ? `${document.byline}\n` : ''}${documentStart(document, START_CHARS)}`]
  if (!claims.length) return parts
  const batches = Array.from({ length: Math.ceil(claims.length / CLAIMS_PER_CALL) }, (_, index) => claims.slice(index * CLAIMS_PER_CALL, (index + 1) * CLAIMS_PER_CALL))
  // Redom: drugi poziv nad istim dokumentom čita ga iz predmemorije.
  const found: string[] = []
  const shown = new Map<string, number>()
  const web = document.kind === 'web'
  for (const batch of batches) {
    signal.throwIfAborted()
    const passages = await findPassages(document, batch.map((claim) => claim.claimText || claim.sentence), input.pick, document.pages, signal)
    found.push(...passages.map((hits) => (hits.length ? hits.slice(0, PASSAGES_PER_CLAIM).map((hit) => {
      const place = renderPassage(hit, web).replace(/\n/g, ' ')
      // Isto mjesto za više tvrdnji ispisuje se jednom, a dalje se navodi brojem.
      const earlier = shown.get(place)
      if (earlier) return `  > isto mjesto kao (${earlier})`
      shown.set(place, shown.size + 1)
      return `  > (${shown.size}) ${place}`
    }).join('\n') : '  > MJESTO NIJE NAĐENO')))
  }
  return [...parts, 'TVRDNJE I MJESTA U DOKUMENTU:', ...list(found)]
}

export async function buildDossier(input: DossierInput): Promise<string> {
  const listed = input.sources.flatMap((source, slot) => (source ? [{ source, slot }] : []))
  if (!input.read.open || !listed.length) return ''
  const claims = citedClaims(input.text, listed.map(({ source }) => source))
  const limit = AbortSignal.timeout(input.budgetMs ?? DOSSIER_BUDGET_MS)
  const signal = input.signal ? AbortSignal.any([input.signal, limit]) : limit
  const stopped = new Promise<null>((resolve) => { if (signal.aborted) resolve(null); else signal.addEventListener('abort', () => resolve(null), { once: true }) })

  const doiOf = (source: NonNullable<SourceSlots[number]>) => cleanDoi(source.urlOrDoi ?? '')
  const dois = [...new Set(listed.flatMap(({ source }) => doiOf(source) ?? []))]
  const lookup = Promise.race([dois.length && input.read.records ? input.read.records(dois).catch(() => null) : Promise.resolve(null), stopped])

  const bodies: (string[] | null)[] = listed.map(() => null)
  let cursor = 0
  const worker = async () => {
    while (cursor < listed.length && !signal.aborted) {
      const at = cursor++
      bodies[at] = await Promise.race([entry(listed[at].source, claims.filter((claim) => claim.sources.includes(at)), input, signal).catch(() => null), stopped])
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, listed.length) }, worker))
  const records = new Map<string, SourceCandidate>()
  for (const record of await lookup ?? []) { const doi = cleanDoi(record.doi); if (doi) records.set(doi, record) }

  let size = 0
  return listed.map(({ source, slot }, at) => {
    const doi = doiOf(source)
    const record = doi ? records.get(doi) : undefined
    const head = [`### ${sourceLine(source, slot + 1, input.citation)}`, ...(record ? [`REGISTAR: ${registryLine(record)}`] : [])]
    const text = [...head, ...(bodies[at] ?? ['NIJE PROVJERENO. Otvori ga sam.'])].join('\n')
    size += text.length
    return size > DOSSIER_MAX_CHARS ? [...head, 'NIJE PROVJERENO. Otvori ga sam.'].join('\n') : text
  }).join('\n\n')
}
