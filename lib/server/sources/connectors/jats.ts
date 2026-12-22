// Tekst rada iz JATS XML-a (Europe PMC `fullTextXML`, samo otvoreni podskup): naslov, autori, DOI, sažetak i tijelo.
// Popis literature, tablice, slike, izdvojene formule i dodani dokumenti (recenzije, `sub-article`) ne ulaze: nisu tekst rada koji se citira.
import { decodeText } from '../landing'

const element = (xml: string, name: string): string | null => new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(xml)?.[1] ?? null
const without = (xml: string, names: readonly string[]): string => names.reduce((out, name) => out.replace(new RegExp(`<${name}\\b[^>]*/>|<${name}\\b[^>]*>[\\s\\S]*?</${name}>`, 'gi'), ' '), xml)
const inline = (xml: string): string => decodeText(xml.replace(/<[^>]+>/g, ''))

/** Odlomci bloka: svaki `p`, `title` i stavka popisa je zaseban odlomak. */
function paragraphs(xml: string): string[] {
  return without(xml.replace(/<sup\b[^>]*>\s*(?:<xref\b[^>]*>[^<]*<\/xref>[\s,\u2013-]*)+<\/sup>/gi, ''), ['table-wrap', 'fig', 'disp-formula', 'tex-math', 'fn', 'supplementary-material'])
    // Broj odjeljka stoji uz naslov ("1. Introduction"), ne kao zaseban odlomak.
    .replace(/<label\b[^>]*>((?:(?!<\/label>)[\s\S])*)<\/label>\s*<title\b[^>]*>/gi, '<title>$1 ')
    .replace(/<\/label>/gi, ' ')
    .replace(/<\/?(?:p|title|sec|list|list-item|disp-quote|abstract|boxed-text)\b[^>]*>/gi, '\u0000')
    .split('\u0000').map(inline).filter(Boolean)
}

export interface JatsText { /** Odlomci odvojeni praznim retkom (ulaz za ingestText). */ text: string; bodyChars: number }

/** null kad XML nije JATS članak ili nema tijela (samo metapodaci i sažetak nisu puni tekst). */
export function jatsText(raw: string): JatsText | null {
  const xml = without(raw.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' '), ['sub-article', 'response'])
  if (!/<article\b/i.test(xml)) return null
  const body = paragraphs(element(xml, 'body') ?? '')
  if (!body.length) return null
  const front = element(xml, 'front') ?? ''
  const title = inline(without(element(element(front, 'title-group') ?? '', 'article-title') ?? '', ['fn', 'xref']))
  const contributors = element(front, 'contrib-group') ?? ''
  const authors = [...contributors.matchAll(/<name\b[^>]*>([\s\S]*?)<\/name>/gi)].map((m) => [element(m[1], 'given-names'), element(m[1], 'surname')].map((part) => inline(part ?? '')).filter(Boolean).join(' ')).filter(Boolean)
  const doi = inline(/<article-id\b[^>]*pub-id-type="doi"[^>]*>([\s\S]*?)<\/article-id>/i.exec(front)?.[1] ?? '')
  const head = [title, authors.join(', '), doi ? `DOI: ${doi}` : '', ...paragraphs(element(front, 'abstract') ?? '')].filter(Boolean)
  return { text: [...head, ...body].join('\n\n'), bodyChars: body.reduce((sum, p) => sum + p.length, 0) }
}
