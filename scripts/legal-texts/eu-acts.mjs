#!/usr/bin/env node
// Snimka članaka akata EU iz kataloga pravnih akata (Opća uredba o zaštiti podataka, Povelja) za server Katedre.
//
// Isti postupak i isti razlog kao eu-treaties.mjs: pri radu se ništa ne dohvaća (EUR-Lex automatskom klijentu vraća WAF
// izazov, a registar politika izvora ne dopušta Cellar), nego se skripta pokreće ručno, dohvaća službeni XHTML iz Cellara
// Ureda za publikacije i zapisuje doslovan tekst članaka s podrijetlom u lib/server/legal-texts/eu-acts-hr.json. Uredba se
// uzima u pročišćenoj verziji jer izvorni SL L 119 ima dva hrvatska ispravka koji mijenjaju tekst članaka.
//
// Uporaba:
//   node scripts/legal-texts/eu-acts.mjs                                  # dohvat iz Cellara
//   node scripts/legal-texts/eu-acts.mjs --ouzp=a.xhtml --povelja=b.xhtml  # iz spremljenih datoteka
//   node scripts/legal-texts/eu-acts.mjs --check                          # samo usporedi s postojećom snimkom
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { cellarUrl, decode, eurlexUrl, fetchXhtml, LICENCE } from './eu-treaties.mjs'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'lib', 'server', 'legal-texts', 'eu-acts-hr.json')

/** `celex` je akt iz legal-source.ts, `textCelex` verzija čiji se tekst snima; `count` je broj članaka akta (kontrola). */
export const ACTS = [
  { celex: '32016R0679', textCelex: '02016R0679-20160504', key: 'OUZP', arg: 'ouzp', title: 'Uredba (EU) 2016/679 (Opća uredba o zaštiti podataka)', count: 99,
    version: 'pročišćena verzija od 4.5.2016. (Službeni list Europske unije L 119, 4.5.2016., s hrvatskim ispravcima)' },
  { celex: '12016P/TXT', textCelex: '12016P/TXT', key: 'Povelja', arg: 'povelja', title: 'Povelja Europske unije o temeljnim pravima', count: 54,
    version: 'Službeni list Europske unije C 202, 7.6.2016.' },
]

const ARTICLE = /<p\b[^>]*class="(?:title-article-norm|ti-art|oj-ti-art)"[^>]*>\s*Članak\s(\d+)\.\s*<\/p>/g
const SUBTITLE = /<p\b[^>]*class="(?:stitle-article-norm|sti-art|oj-sti-art)"[^>]*>([\s\S]*?)<\/p>/
/** Naslov glave ili odjeljka iza članka, objašnjenja i završni dio akta: tu tekst zadnjeg članka prestaje. */
const AFTER_ARTICLE = /<p\b[^>]*class="(?:separator|title-division-\d|ti-section-\d|oj-ti-section-\d|title-gr-seq-level-\d|final|signatory|note|doc-end)[^"]*"|<div\b[^>]*class="(?:final|eli-main-title)[^"]*"|<div\b[^>]*id="(?:cpt|fnp)_[^"]*"|<hr\b/

/** Čisti tekst: bez oznaka ispravka (►C1 ... ◄) i poziva na bilješke, koji nisu dio teksta akta. */
function plain(html) {
  return decode(html
    .replace(/<p\b[^>]*class="modref"[^>]*>[\s\S]*?<\/p>/g, ' ')
    .replace(/\(?\s*<a\b[^>]*href="#(?:ntr|E)[^"]*"[^>]*>[\s\S]*?<\/a>\s*\)?/g, ' ')
    .replace(/<\/?(?:span|a|i|b|em|strong|sup)\b[^>]*>/g, '')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[►▼][A-Z]\d+|◄/g, ' ')
    .replace(/[\s ]+/g, ' ').replace(/ ([,;.])/g, '$1').trim()
}

/** Svi članci akta redom; stavak počinje rednim brojem ("1.") na početku odlomka. */
export function parseAct(html, act) {
  // Pročišćena verzija nema oznaku datoteke Službenog lista u naslovu dokumenta.
  const manifestation = (html.match(/<title>([LC]_[^<]+?)(?:\.xml)?<\/title>/) ?? [])[1] ?? null
  const heads = [...html.matchAll(ARTICLE)]
  const articles = heads.map((head, index) => {
    const number = Number(head[1])
    if (number !== index + 1) throw new Error(`${act.key}: očekivan članak ${index + 1}, a u dokumentu je ${number}`)
    let body = html.slice(head.index + head[0].length, heads[index + 1]?.index ?? html.length)
    const heading = plain((body.match(SUBTITLE) ?? [])[1] ?? '')
    body = body.replace(SUBTITLE, ' ')
    const end = body.search(AFTER_ARTICLE)
    if (end >= 0) body = body.slice(0, end)
    const marked = body
      .replace(/<span class="no-parag">\s*(\d+)\.\s*<\/span>/g, '\u0002$1\u0003')
      .replace(/(<p\b[^>]*class="(?:oj-)?normal"[^>]*>)\s*(\d+)\.[\s\u00a0]+/g, '$1\u0002$2\u0003')
    const [lead, ...rest] = marked.split('\u0002')
    const paragraphs = rest.map((part) => {
      const at = part.indexOf('\u0003')
      const n = Number(part.slice(0, at))
      return { n, text: `${n}. ${plain(part.slice(at + 1))}` }
    })
    const intro = plain(lead)
    if (intro) paragraphs.unshift({ n: null, text: intro })
    if (!paragraphs.length || paragraphs.some((p) => p.text.length < 10)) throw new Error(`${act.key}: prazan stavak u članku ${number}`)
    if (paragraphs.filter((p) => p.n !== null).some((p, i) => p.n !== i + 1)) throw new Error(`${act.key}: stavci članka ${number} nisu redom`)
    return { number, ...(heading ? { heading } : {}), paragraphs }
  })
  if (articles.length !== act.count) throw new Error(`${act.key}: ${articles.length} članaka umjesto ${act.count}`)
  return { manifestation, articles }
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))
  const obtainedAt = new Date().toISOString().slice(0, 10)
  const acts = []
  for (const act of ACTS) {
    const file = args[act.arg]
    const html = typeof file === 'string' ? readFileSync(file, 'utf8') : await fetchXhtml(act.textCelex)
    const { manifestation, articles } = parseAct(html, act)
    acts.push({
      celex: act.celex, key: act.key, title: act.title, language: 'hr', version: act.version, manifestation,
      sourceUrl: cellarUrl(act.textCelex), eurlexUrl: eurlexUrl(act.textCelex), obtainedAt,
      licence: LICENCE, attribution: `Izvor: EUR-Lex (Ured za publikacije EU), ${act.title}, CELEX ${act.textCelex}, preuzeto ${obtainedAt}.`,
      articles,
    })
  }
  const snapshot = { version: 1, note: 'Doslovni tekst članaka iz službenog XHTML-a (Cellar); generira scripts/legal-texts/eu-acts.mjs, ne uređuje se rukom.', acts }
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
