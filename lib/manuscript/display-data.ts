// Podaci grafikona i dijagrama u svojstvima Word dokumenta (docProps/custom.xml). U Wordu je prikaz slika; kad student
// dokument ponovno uveze u Katedru, iz ovih svojstava slika se vraća u oblik koji se može uređivati. Vrijednost je isti
// tekstualni oblik kao u rukopisu, izrezan na dijelove jer Word tekstualno svojstvo ograničava na 255 znakova.
import { chartData, parseChartText } from './charts'
import { diagramData, parseDiagramText } from './diagrams'
import type { TiptapNode } from './types'

const PREFIX = 'Katedra prikaz'
const CHUNK = 240
/** Razdjelnik redaka: svojstvo je jedan redak, a znak se u podacima ne pojavljuje jer ćelije sažimaju praznine. */
const BREAK = '¶'
const MAX_XML = 2_000_000

export function displayDataProperties(items: ReadonlyArray<{ key: string; text: string }>): Array<{ name: string; value: string }> {
  return items.flatMap(({ key, text }) => {
    const line = text.replaceAll(BREAK, ' ').split('\n').join(BREAK)
    // Rez po kodnim točkama, da se znak izvan osnovne ravnine ne prepolovi.
    const chars = Array.from(line)
    return Array.from({ length: Math.ceil(chars.length / CHUNK) }, (_, index) => ({
      name: `${PREFIX}: ${key}: ${String(index + 1).padStart(3, '0')}`,
      value: chars.slice(index * CHUNK, (index + 1) * CHUNK).join(''),
    }))
  })
}

/** Prikazi iz custom.xml po oznaci ("Grafikon 1"); oštećen ili tuđ zapis se preskače. */
export function parseDisplayProperties(xml: string): Map<string, TiptapNode> {
  const parts = new Map<string, Array<{ order: string; value: string }>>()
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  for (const property of Array.from(document.getElementsByTagName('property'))) {
    const match = /^Katedra prikaz: ((?:Grafikon|Dijagram) \d+): (\d{3})$/.exec(property.getAttribute('name') ?? '')
    if (match) parts.set(match[1], [...(parts.get(match[1]) ?? []), { order: match[2], value: property.textContent ?? '' }])
  }
  const out = new Map<string, TiptapNode>()
  for (const [key, chunks] of parts) {
    const text = chunks.sort((a, b) => a.order.localeCompare(b.order)).map((chunk) => chunk.value).join('').split(BREAK).join('\n')
    const node = parseChartText(text) ?? parseDiagramText(text)
    if (node) out.set(key, node)
  }
  return out
}

/** Jedna datoteka iz zip arhive bez dodatne biblioteke; null kad je nema ili se ne može pročitati. */
async function zipEntry(bytes: Uint8Array, name: string): Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1
  if (end < 0) return null
  let at = view.getUint32(end + 16, true)
  for (let index = 0; index < view.getUint16(end + 10, true); index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) return null
    const nameLength = view.getUint16(at + 28, true)
    if (new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)) === name) {
      const local = view.getUint32(at + 42, true)
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const data = bytes.slice(from, from + view.getUint32(at + 20, true))
      const method = view.getUint16(at + 10, true)
      if (view.getUint32(at + 24, true) > MAX_XML || (method !== 0 && method !== 8)) return null
      if (method === 0) return new TextDecoder().decode(data)
      // Čita se dio po dio: veličina iz zaglavlja je tvrdnja datoteke, a granica mora vrijediti za stvarni sadržaj.
      const reader = new Response(data).body!.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      const decoder = new TextDecoder()
      let size = 0
      let text = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return text + decoder.decode()
        size += value.length
        if (size > MAX_XML) { await reader.cancel(); return null }
        text += decoder.decode(value, { stream: true })
      }
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return null
}

/** Podaci prikaza iz .docx-a. Svaki kvar znači prazno: uvoz teksta tada radi kao i za bilo koji drugi dokument. */
export async function readDisplayData(bytes: Uint8Array): Promise<Map<string, TiptapNode>> {
  try {
    const xml = await zipEntry(bytes, 'docProps/custom.xml')
    return xml ? parseDisplayProperties(xml) : new Map()
  } catch {
    return new Map()
  }
}

const inlineText = (node: TiptapNode | undefined): string => (node?.type === 'paragraph' ? (node.content || []).map((child) => child.text || '').join('').trim() : '')

/**
 * Odlomak natpisa ("Dijagram 1. Tijek istraživanja") i redak izvora iza njega postaju prikaz iz podataka. Natpis i izvor
 * uzimaju se iz dokumenta, jer ih je student mogao doraditi u Wordu.
 */
export function attachDisplayData(blocks: TiptapNode[], displays: ReadonlyMap<string, TiptapNode>): { blocks: TiptapNode[]; restored: number } {
  if (!displays.size) return { blocks, restored: 0 }
  const out: TiptapNode[] = []
  let restored = 0
  for (let index = 0; index < blocks.length; index += 1) {
    const match = /^(Grafikon|Dijagram|Chart|Diagram) (\d+)\.\s*(.*)$/.exec(inlineText(blocks[index]))
    // Ključ u svojstvima je hrvatski i u radu na engleskom.
    const node = match ? displays.get(`${match[1] === 'Chart' ? 'Grafikon' : match[1] === 'Diagram' ? 'Dijagram' : match[1]} ${match[2]}`) : undefined
    const source = /^(?:Izvor|Source):\s*(.*)$/.exec(inlineText(blocks[index + 1]))
    if (!match || !node || !source) { out.push(blocks[index]); continue }
    const next: TiptapNode = { ...node, attrs: { ...node.attrs, caption: match[3], source: source[1] } }
    if (!chartData(next) && !diagramData(next)) { out.push(blocks[index]); continue }
    out.push(next)
    restored += 1
    index += 1
  }
  return { blocks: out, restored }
}
