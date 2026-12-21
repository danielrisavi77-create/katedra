#!/usr/bin/env node
// Snimka članaka osnivačkih ugovora EU (hrvatski, pročišćena verzija SL C 202, 7.6.2016.) za server Katedre.
//
// Zašto snimka, a ne dohvat pri radu: EUR-Lex automatskom klijentu vraća WAF izazov (HTTP 202 bez tijela), a
// registar politika izvora (lib/empirical/source-policy.ts, redak `eurlex`) Katedri ne dopušta Cellar pri radu.
// Ova skripta se pokreće ručno (razvoj), jednom po verziji ugovora: dohvaća službeni XHTML iz Cellara Ureda za
// publikacije (REST, bez prijave) ili ga čita iz datoteke, i zapisuje doslovan tekst odabranih članaka s
// podrijetlom u lib/server/legal-texts/eu-treaties-hr-2016.json. Tekst se nikad ne piše rukom ni po sjećanju.
//
// Uporaba:
//   node scripts/legal-texts/eu-treaties.mjs                       # dohvat iz Cellara
//   node scripts/legal-texts/eu-treaties.mjs --teu=a.xhtml --tfeu=b.xhtml   # iz spremljenih datoteka
//   node scripts/legal-texts/eu-treaties.mjs --check               # samo usporedi s postojećom snimkom
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'lib', 'server', 'legal-texts', 'eu-treaties-hr-2016.json')

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

/** Članci po aktu: glave koje primary.ts predlaže (UEU glava III i V, UFEU peti dio: vanjsko djelovanje). */
export const ACTS = [
  { celex: '12016M/TXT', key: 'UEU', title: 'Ugovor o Europskoj uniji (pročišćena verzija)', heading: 'UGOVOR O EUROPSKOJ UNIJI (PROČIŠĆENA VERZIJA)', articles: [...range(13, 19), ...range(21, 46)] },
  { celex: '12016E/TXT', key: 'UFEU', title: 'Ugovor o funkcioniranju Europske unije (pročišćena verzija)', heading: 'UGOVOR O FUNKCIONIRANJU EUROPSKE UNIJE (PROČIŠĆENA VERZIJA)', articles: range(205, 222) },
]

export const LICENCE = 'Odluka Komisije 2011/833/EU o ponovnoj uporabi dokumenata Komisije: ponovna uporaba dopuštena uz navođenje izvora, bez iskrivljavanja izvornog smisla. Vjerodostojan je samo tekst objavljen u Službenom listu Europske unije.'

export const cellarUrl = (celex) => `https://publications.europa.eu/resource/celex/${encodeURIComponent(celex)}`
export const eurlexUrl = (celex) => `https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:${celex}`

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export function decode(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

/** Unutarnji HTML elementa <div id="..."> s ugniježđenim divovima (brojač otvaranja i zatvaranja). */
function divInner(html, id, from = 0) {
  const open = html.indexOf(`<div id="${id}">`, from)
  if (open < 0) return null
  const start = open + `<div id="${id}">`.length
  const tag = /<div\b[^>]*>|<\/div>/g
  tag.lastIndex = start
  let depth = 1
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    depth += m[0].startsWith('</') ? -1 : 1
    if (depth === 0) return html.slice(start, m.index)
  }
  return null
}

/** Čisti tekst bloka: bez poziva na bilješke, točke iz tablica u istom retku kao tekst točke. */
function blockText(html) {
  const cleaned = html
    .replace(/<a\b[^>]*href="#ntr[^"]*"[^>]*>[\s\S]*?<\/a>/g, ' ')
    .replace(/<\/p>\s*<\/td>\s*<td\b[^>]*>/g, ' ')
    .replace(/<\/(p|tr|table)>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decode(cleaned).split('\n').map((line) => line.replace(/[\s ]+/g, ' ').trim()).filter(Boolean).join(' ')
}

/** Članci jednog ugovora iz službenog XHTML-a; samo glavni tekst ugovora (prije protokola). */
export function parseTreaty(html, act) {
  const headingAt = html.indexOf(act.heading)
  if (headingAt < 0) throw new Error(`${act.key}: nema naslova "${act.heading}" u dokumentu`)
  const manifestation = (html.match(/<title>([^<]+)<\/title>/) ?? [])[1]?.replace(/\.xml$/, '') ?? null
  const articles = act.articles.map((number) => {
    const id = String(number).padStart(3, '0')
    const inner = divInner(html, id, headingAt)
    if (inner === null) throw new Error(`${act.key}: nema članka ${number}`)
    const title = blockText((inner.match(/<p[^>]*class="ti-art"[^>]*>([\s\S]*?)<\/p>/) ?? [])[1] ?? '')
    if (title !== `Članak ${number}.`) throw new Error(`${act.key}: div ${id} nije članak ${number} (${title})`)
    const former = blockText((inner.match(/<p[^>]*class="sti-art"[^>]*>([\s\S]*?)<\/p>/) ?? [])[1] ?? '') || null
    const paragraphs = []
    for (let n = 1; n < 100; n += 1) {
      const part = divInner(inner, `${id}.${String(n).padStart(3, '0')}`)
      if (part === null) break
      paragraphs.push({ n, text: blockText(part) })
    }
    if (!paragraphs.length) {
      const body = inner.replace(/<p[^>]*class="(ti-art|sti-art)"[^>]*>[\s\S]*?<\/p>/g, '')
      paragraphs.push({ n: null, text: blockText(body) })
    }
    if (paragraphs.some((p) => p.text.length < 10)) throw new Error(`${act.key}: prazan stavak u članku ${number}`)
    return { number, ...(former ? { former } : {}), paragraphs }
  })
  return { manifestation, articles }
}

export async function fetchXhtml(celex) {
  const response = await fetch(cellarUrl(celex), { headers: { Accept: 'application/xhtml+xml', 'Accept-Language': 'hrv' } })
  if (!response.ok) throw new Error(`Cellar ${celex}: HTTP ${response.status}`)
  return response.text()
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))
  const obtainedAt = new Date().toISOString().slice(0, 10)
  const acts = []
  for (const act of ACTS) {
    const file = act.key === 'UEU' ? args.teu : args.tfeu
    const html = typeof file === 'string' ? readFileSync(file, 'utf8') : await fetchXhtml(act.celex)
    const { manifestation, articles } = parseTreaty(html, act)
    acts.push({
      celex: act.celex, key: act.key, title: act.title, language: 'hr',
      version: 'pročišćena verzija, Službeni list Europske unije C 202, 7.6.2016.',
      manifestation, sourceUrl: cellarUrl(act.celex), eurlexUrl: eurlexUrl(act.celex), obtainedAt,
      licence: LICENCE, attribution: `Izvor: EUR-Lex (Ured za publikacije EU), ${act.title}, CELEX ${act.celex}, preuzeto ${obtainedAt}.`,
      articles,
    })
  }
  const snapshot = { version: 1, note: 'Doslovni tekst članaka iz službenog XHTML-a (Cellar); generira scripts/legal-texts/eu-treaties.mjs, ne uređuje se rukom.', acts }
  if (args.check) {
    const current = JSON.parse(readFileSync(OUT, 'utf8'))
    const strip = (value) => JSON.stringify(value.acts.map(({ obtainedAt: _o, attribution: _a, ...rest }) => rest))
    if (strip(current) !== strip(snapshot)) { console.error('Snimka se razlikuje od službenog teksta.'); process.exit(1) }
    console.log('Snimka odgovara službenom tekstu.')
    return
  }
  writeFileSync(OUT, `${JSON.stringify(snapshot, null, 1)}\n`)
  console.log(`Zapisano ${OUT}: ${acts.map((a) => `${a.key} ${a.articles.length} članaka`).join(', ')}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1) })
}
