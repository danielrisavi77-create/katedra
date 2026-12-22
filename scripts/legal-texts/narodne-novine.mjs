#!/usr/bin/env node
// Snimka članaka hrvatskih propisa iz Narodnih novina (kataloški akti RH) za server Katedre.
//
// Snimka, ne dohvat pri radu: osnovni tekst i do petnaest novela po aktu uz jedan zahtjev u sekundi trajali bi predugo za
// zahtjev korisnika, a rad ne smije ovisiti o dostupnosti nn.hr. Cijena je svježina, pa snimka nosi datum provjere
// (checkedAt, vidi ga i pisac u oznaci odlomka), a `--novele` u jednoj minuti javlja je li izašla nova novela.
//
// Narodne novine objavljuju izvorni tekst i svaku novelu zasebno. Skripta zato NE sastavlja pročišćeni tekst:
//   - članak koji nijedna novela ne dira nosi tekst i broj NN osnovnog teksta;
//   - članak koji je novela zamijenila u cijelosti ("Članak N. mijenja se i glasi") ili dodala nosi doslovan tekst te novele i njezin broj;
//   - članak kojem je novela mijenjala dio nosi zadnji cjeloviti tekst, popis izmjena (doslovne upute novele) i status "mijenjan";
//   - ukinut (brisan) članak nema teksta, samo broj NN kojim je brisan.
// Izmjena koja još nije na snazi ne primjenjuje se, nego se navodi. Sve što se ne da pouzdano pročitati ruši skriptu ili daje "mijenjan".
//
// Uporaba:
//   node scripts/legal-texts/narodne-novine.mjs                 # dohvat i zapis snimke (oko dvije minute)
//   node scripts/legal-texts/narodne-novine.mjs --check         # usporedi službeni tekst s postojećom snimkom
//   node scripts/legal-texts/narodne-novine.mjs --novele        # samo popis novela: izlaz 1 kad snimci nedostaje nova novela
//   --cache=<mapa>                                              # čitaj i spremaj preuzete stranice u mapu
// Osvježavanje: pokreni --novele mjesečno i prije puštanja; za novu novelu dodaj redak u ACTS i broj u NATIONAL_ACTS
// (lib/academic/legal-source.ts), pa pokreni skriptu bez zastavice.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'lib', 'server', 'legal-texts', 'nn-acts-hr.json')
export const NN_ORIGIN = 'https://narodne-novine.nn.hr'
/** Uvjeti dopuštaju tri upita u sekundi; Katedra šalje najviše jedan. */
export const NN_INTERVAL_MS = 1050
export const NN_USER_AGENT = 'Katedra/1.0 (academic source discovery)'

/**
 * Akti i sve što im je mijenjalo tekst nakon osnovnog teksta. `base` je izvorni zakon ili zadnji pročišćeni tekst koji je
 * objavio Odbor Hrvatskoga sabora. Popis novela potvrđen je 2026-12-22 na narodne-novine.nn.hr na dva načina: pretragom naslova i
 * popisom brojeva koji navodi sama zadnja novela (oba provjerava skripta).
 * `kind`: novela (zadano); usud (odluka Ustavnog suda, vrijedi samo izreka); ispravak (`corrects`: članci ispravljene
 * novele); uzgredno (drugi zakon koji u jednoj odredbi dira akt); none (na popisu je, ali ne mijenja tekst).
 * `skip`: članci novele koji mijenjaju drugi zakon ili prijelazne odredbe ranije novele. `entry`: kasnija novela pomaknula je dan
 * stupanja na snagu (NN 80/22, čl. 49., pomaknut novelama NN 36/24 i 72/25). `outside`: članak koji pročišćeni tekst ima samo u
 * prijelaznim odredbama, pa mu osnovni tekst nije pročitan.
 */
export const ACTS = [
  { key: 'Ustav', name: 'Ustav', title: 'Ustav Republike Hrvatske', base: '2010_07_85_2422', consolidated: true, count: 152,
    search: '"Ustava Republike Hrvatske"', novel: /^(?:Promjen\S* Ustava|Ispravak Ustava|Ustavni zakon o (?:izmjen|dopun)\S*(?: i (?:izmjen|dopun)\S*)? Ustava|Ustav Republike)/,
    changes: [{ id: '2014_01_5_93', kind: 'usud', articles: [62] }] },
  { key: 'ZR', name: 'Zakona o radu', title: 'Zakon o radu', base: '2014_07_93_1872', count: 235, search: '"Zakona o radu"',
    changes: [{ id: '2017_12_127_2877' }, { id: '2019_10_98_1940' }, { id: '2022_12_151_2343' }, { id: '2023_06_64_1077', kind: 'usud' }] },
  { key: 'ZPOUZP', name: 'Zakona o provedbi Opće uredbe', title: 'Zakon o provedbi Opće uredbe o zaštiti podataka', base: '2018_05_42_805', count: 57, search: '"provedbi Opće uredbe"', changes: [] },
  { key: 'ZKP', name: 'Zakona o kaznenom postupku', title: 'Zakon o kaznenom postupku', base: '2011_10_121_2386', consolidated: true, search: '"Zakona o kaznenom postupku"',
    changes: [{ id: '2012_08_91_2096', kind: 'usud' }, { id: '2012_12_143_3031' }, { id: '2013_05_56_1142' }, { id: '2013_12_145_3090' }, { id: '2014_12_152_2859', skip: [11] }, { id: '2017_07_70_1661' },
      { id: '2019_12_126_2530' }, { id: '2020_11_130_2484', kind: 'none' }, { id: '2022_07_80_1169', entry: ['1. listopada 2024.', '1. srpnja 2027.'] }, { id: '2024_03_36_569', skip: [29] }, { id: '2025_04_72_935', skip: [20] }, { id: '2026_02_13_114' }] },
  { key: 'KZ', name: 'Kaznenog zakona', title: 'Kazneni zakon', base: '2011_11_125_2498', count: 387, search: '"Kaznenog zakona"',
    changes: [{ id: '2012_12_144_3076' }, { id: '2015_05_56_1095' }, { id: '2015_06_61_1188', kind: 'ispravak', of: '2015_05_56_1095', corrects: [53, 54] }, { id: '2017_10_101_2322' }, { id: '2018_12_118_2355' },
      { id: '2019_12_126_2529' }, { id: '2021_07_84_1562' }, { id: '2022_10_114_1714' }, { id: '2023_10_114_1618' }, { id: '2024_03_36_570' }, { id: '2025_11_136_2018' }] },
  { key: 'ZPP', name: 'Zakona o parničnom postupku', title: 'Zakon o parničnom postupku', base: '2011_12_148_2993', consolidated: true, search: '"Zakona o parničnom postupku"',
    changes: [{ id: '2013_02_25_405', skip: [100] }, { id: '2014_07_89_1807', kind: 'usud' }, { id: '2019_07_70_1447' }, { id: '2021_08_89_1641', kind: 'none' }, { id: '2022_07_80_1170' }, { id: '2022_10_114_1713' },
      { id: '2023_12_155_2366' }, { id: '2025_12_146_2168' }] },
  { key: 'ZOO', name: 'Zakona o obveznim odnosima', title: 'Zakon o obveznim odnosima', base: '2005_03_35_707', count: 1165, search: '"Zakona o obveznim odnosima"',
    changes: [{ id: '2008_04_41_1382' }, { id: '2011_11_125_2501', kind: 'uzgredno' }, { id: '2015_07_78_1495', skip: [4, 5] }, { id: '2018_03_29_586' }, { id: '2021_11_126_2134' }, { id: '2022_10_114_1711' }, { id: '2022_12_156_2517' },
      { id: '2023_12_155_2365' }, { id: '2026_06_69_833' }] },
  { key: 'ZUP', name: 'Zakona o općem upravnom postupku', title: 'Zakon o općem upravnom postupku', base: '2009_04_47_1065', count: 171, search: '"Zakona o općem upravnom postupku"', changes: [{ id: '2021_10_110_1930' }] },
  { key: 'ZUS', name: 'Zakona o upravnim sporovima', title: 'Zakon o upravnim sporovima', base: '2024_03_36_564', count: 172, search: '"Zakona o upravnim sporovima"', changes: [] },
  { key: 'ZTD', name: 'Zakona o trgovačkim društvima', title: 'Zakon o trgovačkim društvima', base: '2011_12_152_3144', consolidated: true, search: '"Zakona o trgovačkim društvima"',
    outside: ['646a'],
    changes: [{ id: '2011_11_125_2498', kind: 'uzgredno' }, { id: '2012_10_111_2392' }, { id: '2013_06_68_1348' }, { id: '2015_10_110_2127' }, { id: '2019_04_40_816', skip: [92] }, { id: '2022_03_34_398' }, { id: '2022_10_114_1712' }, { id: '2023_02_18_305', skip: [18, 19] },
      { id: '2023_11_130_1794', skip: [117, 118] }, { id: '2024_11_136_2248' }, { id: '2026_12_142_1784' }] },
]

const LICENCE = 'Službeni tekst propisa (čl. 18 ZAPSP-a); pristup skriptama po uvjetima https://narodne-novine.nn.hr/data_access_hr.aspx (najviše tri upita u sekundi)'

/** "2014_07_93_1872" u { nn: '93/14', path, eli }. */
export function nnRef(id) {
  const [year, , issue, act] = id.split('_')
  return { nn: `${issue}/${year.slice(2)}`, url: `${NN_ORIGIN}/clanci/sluzbeni/${id}.html`, eli: `${NN_ORIGIN}/eli/sluzbeni/${year}/${issue}/${act}` }
}

export function searchUrl(query) {
  return `${NN_ORIGIN}/search.aspx?${new URLSearchParams({ upit: query, naslovi: 'da', sortiraj: '4', kategorija: '1', rpp: '200', qtype: '3', pretraga: 'da' })}`
}

// ---------- tekst stranice ----------

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", raquo: '»', laquo: '«', ndash: '–', mdash: '—', scaron: 'š', Scaron: 'Š', shy: '', hellip: '…', rsquo: '’', lsquo: '‘', bdquo: '„', ldquo: '“', rdquo: '”', deg: '°', sect: '§', euro: '€', middot: '·' }
function decode(text) {
  return text.replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name] ?? whole)
}

/** Napomene priređivača u pročišćenim tekstovima ("Odredbom članka 1. ... izmijenjen stavak 2.") nisu tekst propisa. */
const EDITOR_CLASS = /t-8-7-sa-uvlakom|clanak-kurziv/i
const HEADING_CLASS = /kurz-s|sred|fett|x-1-u-zagradi|sredina/i

/** Odlomci stranice redom: { text, heading } (heading: razred ili poravnanje naslova). */
export function pageBlocks(html) {
  const clean = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
  const out = []
  for (const match of clean.matchAll(/<(p|h[1-6])\b([^>]*)>([\s\S]*?)(?=<\/\1>|<(?:p|h[1-6]|table|\/div)\b)/gi)) {
    const cls = (match[2].match(/class="([^"]*)"/i) ?? [])[1] ?? ''
    if (EDITOR_CLASS.test(cls)) continue
    const text = decode(match[3].replace(/<br\s*\/?>/gi, ' ').replace(/<\/?(?:span|b|i|u|em|strong|big|small|font|a|sup|sub)\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' '))
      .replace(/[\u00ad\ufeff]/g, '').replace(/\s+/g, ' ').trim()
    if (text === 'Opći uvjeti korištenja' && out.length > 20) break // podnožje stranice
    const last = out[out.length - 1]
    if (last && /^»?Članak$/.test(last.text) && /^\d{1,4}\s?\.?/.test(text) && text.length < 9) last.text += ` ${text}` // naslov prelomljen u dva odlomka
    else if (text) out.push({ text, heading: HEADING_CLASS.test(cls) || /align="center"|pcenter/i.test(match[2]) })
  }
  return out
}

// Slova iza broja članka idu hrvatskom abecedom (ZPP ima čl. 507.ć, 507.lj, 507.ž).
const LETTERS = ['a', 'b', 'c', 'č', 'ć', 'd', 'dž', 'đ', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'lj', 'm', 'n', 'nj', 'o', 'p', 'q', 'r', 's', 'š', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'ž']
const LETTER = '(?:dž|lj|nj|[a-zčćđšž])'
const HEAD = new RegExp(`^Članak\\.?\\s+(\\d{1,4})\\s*\\.?\\s*(${LETTER})?\\s*\\.?\\s*$`, 'u')
const isNoise = (text) => /^(?:Odredbom člank|Člank(?:om|ovima) \d+\S* (?:st\S* \d+\S* )?ZID)/.test(text)
/** Naslov iznad članka: označen razredom, ili (stare stranice bez razreda) kratak redak bez završnog znaka i bez oznake točke. */
const NUMBERED_HEADING = /^(?:\d{1,2}\.|[IVXLC]+\.|[a-zčš]\))\s+[A-ZČĆŠĐŽ]/
const looksHeading = ({ text, heading }) => (/^[(\d–—-]|^[a-zčš]\)/.test(text) ? NUMBERED_HEADING.test(text) && !/[.;:,]$/.test(text) && text.length <= 160
  : heading ? !/[.;,:]$/.test(text) || /^[IVXLC]+\./.test(text) || text.length < 60
    : text.length <= 160 && /^[A-ZČĆŠĐŽ]/.test(text) && !/[.;:,)«]$/.test(text))

/** Odlomci tijela članka u stavke: "(1)" počinje novi stavak, ostalo se dodaje tekućem u novom retku. */
export function toParagraphs(texts) {
  const out = []
  for (const text of texts) {
    const n = /^\((\d{1,2})\)/.exec(text)
    if (n || !out.length) out.push({ n: n ? Number(n[1]) : null, text })
    else out[out.length - 1].text += `\n${text}`
  }
  return out
}

/** Članci osnovnog teksta redom; čitanje staje kad brojevi krenu natrag (prijelazne odredbe ranijih novela u pročišćenom tekstu). */
export function parseBase(blocks) {
  const articles = []
  let current = null
  let pending = []
  let last = 0
  for (const block of blocks) {
    const head = HEAD.exec(block.text)
    if (head) {
      const order = Number(head[1])
      if (current) { const cut = splitHeadings(current.blocks); current.blocks = cut.body; pending = cut.headings }
      // Slovni članci u izvorniku znaju stajati i ispred osnovnoga (550.a prije 550.), pa se uspoređuje samo broj.
      if (order < last || articles.some((a) => a.number === order && (a.letter ?? '') === (head[2] ?? ''))) { current = null; break }
      if (!last && order !== 1) continue
      last = order
      current = { number: Number(head[1]), ...(head[2] ? { letter: head[2] } : {}), headings: pending, blocks: [] }
      articles.push(current)
      pending = []
    } else if (/^Klasa:/i.test(block.text) && current) break
    else if (current) { if (!isNoise(block.text)) current.blocks.push(block) }
    else pending = looksHeading(block) ? [...pending, block.text] : []
  }
  return articles.map(({ headings, blocks: body, ...rest }) => ({
    ...rest, ...(headings.length ? { heading: headings[headings.length - 1] } : {}), paragraphs: toParagraphs(body.map((item) => item.text)),
  }))
}

function splitHeadings(blocks) {
  let at = blocks.length
  while (at > 0 && looksHeading(blocks[at - 1])) at -= 1
  // Članak bez teksta (brisan) ne smije svoj jedini redak predati kao naslov sljedećega.
  return { body: blocks.slice(0, at), headings: blocks.slice(at).map((item) => item.text) }
}

// ---------- čitanje novele ----------

/** Popis članaka iza "članak/članku/članci ...": "24. i 25.", "17.a, 17.b i 17.c", "5. do 8.". Rasponi se razlažu. */
const ITEM = new RegExp(`^(\\d{1,4})(?:\\.?(${LETTER})(?!\\p{L}))?\\.?`, 'u')
export function listArticles(text) {
  const out = []
  const start = /(?<!\p{L})[Čč]lan(?:ak[a-z]*|k[a-z]*|c[a-z]*)\s+(od )?(?=\d)/gu
  for (const match of text.matchAll(start)) {
    let rest = text.slice(match.index + match[0].length)
    let range = false
    for (;;) {
      const item = ITEM.exec(rest)
      if (!item) break
      const id = `${item[1]}${item[2] ?? ''}`
      const previous = out[out.length - 1]
      if (range && previous) {
        const [a, b] = [parseInt(previous, 10), Number(item[1])]
        if (a === b) for (let c = LETTERS.indexOf(previous.slice(String(a).length)) + 1; c < LETTERS.indexOf(item[2] ?? 'a'); c += 1) { if (/^[a-z]$/.test(LETTERS[c])) out.push(`${a}${LETTERS[c]}`) }
        else for (let n = a + 1; n < b; n += 1) out.push(String(n), `${n}*`)
      }
      out.push(id)
      rest = rest.slice(item[0].length)
      const separator = /^\s*(,|i|te|do|–|-)\s*(?=\d)/.exec(rest)
      if (!separator) break
      range = /do|–|-/.test(separator[1])
      rest = rest.slice(separator[0].length)
    }
  }
  return [...new Set(out)]
}

/** Navodi »...« (i ugniježđeni) u rezervirana mjesta, da se uputa novele čita odvojeno od novog teksta. */
function mask(text) {
  const quotes = []
  let masked = ''
  let depth = 0
  let buffer = ''
  for (const ch of text) {
    if (ch === '»') { if (depth > 0) buffer += ch; depth += 1; continue }
    if (ch === '«' && depth > 0) {
      depth -= 1
      if (depth === 0) { quotes.push(buffer.trim()); masked += `⟦${quotes.length - 1}⟧`; buffer = '' } else buffer += ch
      continue
    }
    if (depth > 0) buffer += ch
    else masked += ch
  }
  if (depth > 0) { quotes.push(buffer.trim()); masked += `⟦${quotes.length - 1}⟧` }
  return { masked, quotes, open: depth !== 0 }
}

/** Vlastiti članci novele (1, 2, 3 ...), i kad novi tekst u navodnicima ima svoje naslove članaka. */
export function novelArticles(blocks) {
  const out = []
  let current = null
  let depth = 0
  for (const [index, { text }] of blocks.entries()) {
    const head = /^Član(?:ak|ka)\.?\s+(\d{1,4})\s*\.?$/.exec(text)
    // Nezatvoren navodnik u izvorniku: očekivani broj iza kojeg slijedi uputa novele i dalje je vlastiti članak novele.
    const instruction = /^(?:U |Iza |Ispred |Naslov|Naziv|Glava|Član(?:ak|ci) \d|Dosadašnj)/u.test(blocks[index + 1]?.text ?? '') && AMENDS.test(blocks[index + 1].text)
    if (head && Number(head[1]) === out.length + 1 && (depth <= 0 || instruction)) { current = { number: out.length + 1, lines: [] }; out.push(current); depth = 0; continue }
    if (!current) continue
    if (/^Klasa:/i.test(text) && depth <= 0) break
    if (head && Number(head[1]) === out.length + 2 && depth <= 0) throw new Error(`novela preskače članak ${out.length + 1}`)
    current.lines.push(/^»/.test(text) && /^»Članak/.test(current.lines[current.lines.length - 1] ?? '') ? text.slice(1) : text) // dvostruko otvoren navodnik
    for (const ch of current.lines[current.lines.length - 1]) { if (ch === '»') depth += 1; else if (ch === '«') depth -= 1 }
  }
  for (const article of out) {
    // Izvornik ponegdje ispušta riječ "Članak" ("191.a") ili navodnike oko novog članka (NN 126/19, čl. 24).
    article.lines = article.lines.map((line) => (new RegExp(`^\\d{1,4}\\.${LETTER}$`, 'u').test(line) ? `Članak ${line}` : line))
    const at = article.lines.findIndex((line, i) => HEAD.test(line) && /koji glasi:$/.test(article.lines[i - 1] ?? ''))
    const rest = at > 0 ? article.lines.slice(at).join(' ') : '»'
    if (!rest.includes('»')) { article.lines[at] = `»${article.lines[at]}`; if (!rest.includes('«')) article.lines[article.lines.length - 1] += '«' }
  }
  return out
}

const ONE = String.raw`\d{1,4}\.?(?:${LETTER}(?!\p{L}))?\.?`
const LIST = String.raw`(?:od )?${ONE}(?:\s*(?:,|i|te|do)\s*${ONE})*`
const HEADING_ONLY = new RegExp(String.raw`^(?:u |U )?[Nn]aslov iznad članka (${LIST}) mijenja se i glasi:?\s*⟦(\d+)⟧\s*[.,]?$`, 'u')
const REPLACE = new RegExp(String.raw`^(?:[Nn]aslov iznad članka i )?[Čč]lana?(?:k|ci) (${LIST}) mijenja(?:ju)? se i glas[ei]:?\s*⟦(\d+)⟧\s*[.,]?$`, 'u')
const REPEAL = new RegExp(String.raw`(?:^|\s)[Čč]lana?(?:k|ci) (${LIST}) briš[eu] se\.?$`, 'u')
const INSERT = /(?:^|\s)(?:dodaj[eu] se|dodaju se).*⟦(\d+)⟧\s*[.,]?$/u
const AMENDS = /mijenja(?:ju)? (?:se|i glas)|zamjenjuj|briš[eu](?!\p{L})|stavlja(?:ju)? se|dodaj[eu]|dopunjuj|postaj[eu]|prestaj\w* važiti (?:člana?k|članci|odredb)|ukida(?:ju)? se/u

/** Novi tekst iz navodnika: članci po naslovima "Članak N.x"; bez naslova jedan članak `single`. */
function quotedArticles(quote, single) {
  const blocks = quote.split('\n').map((text) => ({ text: text.trim(), heading: false })).filter((item) => item.text)
  const starts = blocks.map((block, i) => (HEAD.test(block.text) ? i : -1)).filter((i) => i >= 0)
  if (!starts.length) return single ? [{ id: single, paragraphs: toParagraphs(blocks.map((b) => b.text)) }] : []
  let headings = blocks.slice(0, starts[0]).map((b) => b.text)
  return starts.map((from, i) => {
    const head = HEAD.exec(blocks[from].text)
    const cut = splitHeadings(blocks.slice(from + 1, starts[i + 1] ?? blocks.length))
    const isLast = i === starts.length - 1
    const body = isLast ? blocks.slice(from + 1) : cut.body
    const article = { id: `${head[1]}${head[2] ?? ''}`, ...(headings.length ? { heading: headings[headings.length - 1] } : {}), paragraphs: toParagraphs(body.map((b) => b.text)) }
    headings = cut.headings
    return article
  })
}

/**
 * Radnje novele nad člancima akta, redom: replace, insert, repeal, heading ili amend (dio članka, doslovna uputa).
 * Prijelazne odredbe bez glagola izmjene ne daju ništa. Uputa s glagolom izmjene bez ijednog članka ide u `unresolved`.
 */
export function novelOperations(blocks, { skip = [], name = '' } = {}) {
  const operations = []
  const unresolved = []
  const articles = novelArticles(blocks)
  const own = name.replace(/^Zakona /, 'Zakonu ').replace(/^Kaznenog zakona/, 'Kaznenom zakonu')
  for (const article of articles) {
    if (skip.includes(article.number)) continue
    const foreign = /^U (Zakonu o[^(]*?) \(»/u.exec(article.lines[0] ?? '')
    if (own && foreign && !foreign[1].startsWith(own)) unresolved.push({ article: article.number, text: `odredba o drugom zakonu: ${foreign[1]}` })
    const { masked, quotes, open } = mask(article.lines.join('\n'))
    const statements = masked.replace(/:\s*\n\s*⟦/g, ': ⟦').replace(/glas([ei])\s*\n\s*⟦/g, 'glas$1: ⟦').split('\n').map((line) => line.trim()).filter(Boolean)
      .map((line) => line.replace(/^U (?:Zakonu|Kaznenom zakonu|Ustavu)[^(]*\([^)]*\)\s*,?\s*/u, ''))
    const restore = (text) => text.replace(/⟦(\d+)⟧/g, (_m, i) => `»${quotes[Number(i)]}«`)
    let inherited = []
    for (const statement of statements) {
      const push = (type, ids, extra = {}) => { for (const id of ids) operations.push({ type, id, article: article.number, ...extra }) }
      if (/^(?:u |U )?(?:[Nn]a(?:ziv|slov) (?:glav|odsjek|Odsjek|odjelj|poglavlj|dijela|\p{L}+ dijela)|(?:U |Iza )?[Pp]rilo[gz])/u.test(statement) && !/člana?k/u.test(statement)) continue // nazivi odjeljaka i prilozi nisu tekst članka
      let m
      if ((m = HEADING_ONLY.exec(statement))) { push('heading', listArticles(`članak ${m[1]}`), { heading: quotes[Number(m[2])] }); inherited = listArticles(`članak ${m[1]}`); continue }
      if (!open && (m = REPLACE.exec(statement))) {
        const ids = listArticles(`članak ${m[1]}`)
        const found = quotedArticles(quotes[Number(m[2])], ids.length === 1 ? ids[0] : null)
        if (found.length === ids.length && found.every((item) => ids.includes(item.id))) { for (const item of found) operations.push({ type: 'replace', article: article.number, ...item }); inherited = ids; continue }
      }
      if ((m = REPEAL.exec(statement)) && !/člank[ua] |stav(?:ak|c)|točk|riječ/u.test(statement.replace(/naslov\w* iznad člank\w*(?: [\d., a-z]+?)? i /giu, ''))) { push('repeal', listArticles(`članak ${m[1]}`)); continue }
      if ((m = INSERT.exec(statement)) && /član(?:ak|ci) (?:od )?\d|člancima|članak koji/u.test(statement)) {
        const named = /članak (\d{1,4}\.?\p{L}{0,2})\.? koji glas/u.exec(statement)
        const found = quotedArticles(quotes[Number(m[1])], named ? listArticles(`članak ${named[1]}`)[0] : null)
        if (found.length) { for (const item of found) operations.push({ type: 'insert', article: article.number, ...item }); if (open) push('amend', found.map((item) => item.id), { text: 'Navodnici u izvorniku nisu zatvoreni: granicu teksta članka provjeri u Narodnim novinama.' }); continue }
      }
      const ids = listArticles(statement)
      if (!AMENDS.test(open ? restore(statement) : statement)) { if (ids.length) inherited = ids; continue }
      const all = /cijelom (?:tekstu )?(?:ov\w+ )?(?:Zakon|zakon)/u.test(statement)
      if (all) { operations.push({ type: 'global', article: article.number, words: [...statement.matchAll(/⟦(\d+)⟧/g)].map((q) => quotes[Number(q[1])]), text: restore(statement) }); continue }
      const targets = ids.length ? ids : inherited
      if (ids.length) inherited = ids
      if (targets.length) push('amend', targets, { text: restore(statement) })
      else unresolved.push({ article: article.number, text: restore(statement).slice(0, 300) })
    }
  }
  return { operations, unresolved, count: articles.length, entry: articles.map((a) => ({ number: a.number, text: a.lines.join(' ') })).filter((a) => /stupa(?:ju)? na snagu/u.test(a.text)) }
}

const MONTHS = ['siječnja', 'veljače', 'ožujka', 'travnja', 'svibnja', 'lipnja', 'srpnja', 'kolovoza', 'rujna', 'listopada', 'studenoga', 'prosinca']
const iso = (d, m, y) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

/**
 * Članci novele koji na dan `today` još nisu na snazi: { all, articles: Map(broj, dan) }. Zadano osmi dan od objave; izričit
 * budući datum vrijedi za članke novele navedene uz njega, a kad ih nema, za cijelu novelu.
 */
export function pendingArticles(entry, published, today) {
  const articles = new Map()
  let all = null
  const text = entry.map((item) => item.text).join(' ')
  const eighth = new Date(`${published}T00:00:00Z`)
  eighth.setUTCDate(eighth.getUTCDate() + 8)
  if (/osmoga? dana/u.test(text) && eighth.toISOString().slice(0, 10) > today) all = eighth.toISOString().slice(0, 10)
  let from = 0
  for (const match of text.matchAll(/(\d{1,2})\. (\p{L}+) (\d{4})\./gu)) {
    const month = MONTHS.indexOf(match[2]) + 1
    const before = text.slice(from, match.index)
    from = match.index + match[0].length
    if (!month || !/stupa(?:ju)? na snagu\s*$/u.test(before)) continue
    const day = iso(match[1], month, match[3])
    if (day <= today) continue
    const ids = listArticles(before.replace(/^.*(?:osim|osmoga dana)/u, '')).filter((id) => /^\d+$/.test(id))
    if (ids.length) ids.forEach((id) => articles.set(Number(id), day))
    else all = day
  }
  return { all, articles }
}

/** Izreka odluke Ustavnog suda: rečenice od "ODLUKU" do "Obrazloženje" koje ukidaju odredbe. */
function rulingLines(blocks) {
  const from = blocks.findIndex((b) => /^ODLUKU?$/.test(b.text.replace(/\s/g, '')))
  const to = blocks.findIndex((b, i) => i > from && /^Obrazloženje/i.test(b.text.replace(/\s/g, '')))
  if (from < 0 || to < 0) throw new Error('odluka Ustavnog suda bez izreke')
  return blocks.slice(from + 1, to).map((b) => b.text)
}

const published = (blocks) => {
  const line = blocks.map((b) => b.text).find((text) => /^NN \d+\/\d{4} \(\d/.test(text)) ?? ''
  const m = /\((\d{1,2})\.(\d{1,2})\.(\d{4})\.\)/.exec(line)
  if (!m) throw new Error('stranica bez datuma izdanja')
  return iso(m[1], m[2], m[3])
}

const idOf = (article) => `${article.number}${article.letter ?? ''}`
const letterOf = (id) => /\p{L}+$/u.exec(id)?.[0]
const orderOf = (id) => parseInt(id, 10) + (LETTERS.indexOf(letterOf(id)) + 1) / 100
const words = (text) => text.toLowerCase().match(/\p{L}+/gu) ?? []

/** Sadrži li članak izraz u bilo kojem padežu (korijen od pet slova po riječi). */
function containsPhrase(article, phrase) {
  const stems = words(phrase).map((w) => w.slice(0, Math.min(5, Math.max(3, w.length - 2))))
  const text = words(article.paragraphs.map((p) => p.text).join(' '))
  return stems.length > 0 && text.some((_w, i) => stems.every((stem, k) => text[i + k]?.startsWith(stem)))
}

/** Stanje članaka nakon svih izmjena; `pages` je id -> blokovi. */
export function buildAct(act, pages, today) {
  const base = nnRef(act.base)
  const state = new Map()
  const baseArticles = parseBase(pages[act.base])
  for (const article of baseArticles) state.set(idOf(article), { ...article, nn: base.nn, changes: [] })
  const plain = baseArticles.filter((article) => !article.letter).map((article) => article.number)
  const gaps = Array.from({ length: Math.max(...plain) }, (_v, i) => i + 1).filter((n) => !plain.includes(n))
  if (act.count && (plain.length !== act.count || gaps.length)) throw new Error(`${act.key}: ${plain.length} članaka umjesto ${act.count}, nedostaju ${gaps.join(', ')}`)
  // Pročišćeni tekst smije preskočiti brisane članke; brojevi se bilježe da provjera ne tvrdi da članak postoji.
  for (const [id, article] of state) if (!article.paragraphs.length || article.paragraphs.every((p) => /^(?:\(?[Bb]risan|Članak \d+\S* brisan|prest)/.test(p.text))) state.set(id, { number: article.number, ...(article.letter ? { letter: article.letter } : {}), nn: base.nn, repealed: base.nn, paragraphs: [], changes: [] })

  for (const id of act.outside ?? []) state.set(id, { number: parseInt(id, 10), letter: letterOf(id), nn: base.nn, paragraphs: [], changes: [] })

  const novels = []
  const errors = []
  const amend = (id, change) => {
    const target = state.get(id)
    if (!target) { errors.push(`${act.key} NN ${change.nn} čl. ${change.article}: članak ${id} nije u tekstu`); return }
    target.changes.push(change)
  }
  for (const change of act.changes) {
    const ref = nnRef(change.id)
    const blocks = pages[change.id]
    const day = published(blocks)
    novels.push({ nn: ref.nn, url: ref.eli, published: day, ...(change.kind ? { kind: change.kind } : {}) })
    if (change.kind === 'none') continue
    if (change.kind === 'usud') {
      const lines = rulingLines(blocks).filter((line) => change.articles || /ukida|^– članak/u.test(line))
      const ids = change.articles ? change.articles.map(String) : [...new Set(lines.flatMap((line) => listArticles(mask(line).masked.replace(/\([^)]*\)/g, ''))))].filter((id) => state.has(id))
      if (!ids.length) throw new Error(`${act.key} NN ${ref.nn}: izreka bez članaka`)
      for (const id of ids) {
        const own = lines.filter((line) => listArticles(line).includes(id) && (change.articles ? /amandman|glasi/u.test(line) : true)).join('\n')
        const text = change.articles ? lines.slice(lines.findIndex((line) => /^»\.\.\. članak/.test(line))).slice(0, 3).join('\n') : own
        amend(id, { nn: ref.nn, article: null, text: `Odluka Ustavnog suda: ${text}` })
      }
      continue
    }
    if (change.kind === 'uzgredno') {
      const ends = /prestaje važiti članak \d+\. Zakona|^\d+\. odredb\S+ član/u
      const lines = blocks.map((b) => b.text).filter((text) => text.includes(act.name) && ends.test(text))
      if (!lines.length) throw new Error(`${act.key} NN ${ref.nn}: nema odredbe o aktu`)
      for (const line of lines) for (const id of listArticles(line.split(act.name)[0])) {
        state.set(id, { number: parseInt(id, 10), nn: state.get(id).nn, repealed: ref.nn, paragraphs: [], changes: [] })
      }
      continue
    }
    if (change.kind === 'ispravak') {
      const source = novelOperations(pages[change.of]).operations.filter((op) => change.corrects.includes(op.article))
      const text = blocks.map((b) => b.text).filter((line) => /treba(?:ju)? stajati/u.test(line)).join('\n')
      if (!source.length || !text) throw new Error(`${act.key} NN ${ref.nn}: ispravak bez članaka`)
      for (const id of new Set(source.map((op) => op.id))) amend(id, { nn: ref.nn, article: null, text: `Ispravak novele NN ${nnRef(change.of).nn}: ${text}` })
      continue
    }
    const { operations, unresolved, count, entry } = novelOperations(blocks, { skip: change.skip, name: act.name })
    if (!count || !entry.length) throw new Error(`${act.key} NN ${ref.nn}: novela nije pročitana do kraja (${count} članaka)`)
    for (const item of unresolved) errors.push(`${act.key} NN ${ref.nn} čl. ${item.article}: nejasna uputa: ${item.text}`)
    if (change.entry && !entry.some((item) => item.text.includes(change.entry[0]))) throw new Error(`${act.key} NN ${ref.nn}: nema dana ${change.entry[0]}`)
    const pending = pendingArticles(change.entry ? entry.map((item) => ({ ...item, text: item.text.replace(...change.entry) })) : entry, day, today)
    for (const op of operations) {
      const from = pending.articles.get(op.article) ?? pending.all
      const { number, letter } = { number: parseInt(op.id ?? '0', 10), letter: letterOf(op.id ?? '') }
      const identity = { number, ...(letter ? { letter } : {}) }
      if (op.type === 'heading') { const target = state.get(op.id); if (target && !from) target.heading = op.heading; continue }
      if (op.type === 'global') {
        // Izmjena izraza u cijelom zakonu: mijenjani su svi članci u kojima se izraz pojavljuje.
        for (const [id, article] of state) if (!article.repealed && op.words.some((phrase) => containsPhrase(article, phrase))) amend(id, { nn: ref.nn, article: op.article, text: op.text, ...(from ? { from } : {}) })
        continue
      }
      if (op.id.endsWith('*')) { // članci sa slovom unutar raspona ("5. do 8." obuhvaća i 6.a)
        const n = parseInt(op.id, 10)
        for (const [id, article] of state) if (article.number === n && article.letter) { if (op.type === 'repeal' && !from) state.set(id, { number: n, letter: article.letter, nn: article.nn, repealed: ref.nn, paragraphs: [], changes: [] }); else amend(id, { nn: ref.nn, article: op.article, text: op.text ?? 'Članak se briše.', ...(from ? { from } : {}) }) }
        continue
      }
      if (from) {
        const text = op.text ?? (op.type === 'repeal' ? 'Članak se briše.' : `Članak ${op.id}. ${op.type === 'insert' ? 'dodaje se' : 'mijenja se'} i glasi:\n${op.paragraphs.map((p) => p.text).join('\n')}`)
        if (!state.has(op.id)) state.set(op.id, { ...identity, nn: ref.nn, future: from, paragraphs: [], changes: [] })
        state.get(op.id).changes.push({ nn: ref.nn, article: op.article, text, from })
        continue
      }
      if (op.type === 'repeal') {
        if (!state.has(op.id)) { errors.push(`${act.key} NN ${ref.nn} čl. ${op.article}: briše nepostojeći članak ${op.id}`); continue }
        state.set(op.id, { ...identity, nn: state.get(op.id).nn, repealed: ref.nn, paragraphs: [], changes: [] })
      } else if (op.type === 'replace' || op.type === 'insert') {
        const previous = state.get(op.id)
        if (op.type === 'replace' && !previous) errors.push(`${act.key} NN ${ref.nn} čl. ${op.article}: zamjenjuje nepostojeći članak ${op.id}`)
        if (!op.paragraphs.length) { errors.push(`${act.key} NN ${ref.nn}: prazan tekst članka ${op.id}`); continue }
        const heading = op.heading ?? previous?.heading
        // Buduća izmjena (from) ranije novele i dalje čeka; prošle izmjene su sadržane u novom cjelovitom tekstu.
        state.set(op.id, { ...identity, ...(heading ? { heading } : {}), nn: ref.nn, paragraphs: op.paragraphs, changes: previous?.changes.filter((c) => c.from) ?? [] })
      } else amend(op.id, { nn: ref.nn, article: op.article, text: op.text })
    }
  }
  const articles = [...state.entries()].sort(([a], [b]) => orderOf(a) - orderOf(b)).map(([, a]) => {
    const { changes, ...rest } = a
    return { ...rest, ...(changes.length ? { changes } : {}) }
  })
  return { articles, novels, errors, published: published(pages[act.base]) }
}

// ---------- popis novela na službenoj stranici ----------

export function searchTitles(html) {
  const out = new Map()
  for (const match of html.matchAll(/<a[^>]*href="\/?clanci\/sluzbeni\/(\d{4}_\d{2}_\d+[a-z]?_\d+)\.html"[^>]*>([\s\S]*?)<\/a>/g)) {
    const title = decode(match[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
    if (title && !out.has(match[1])) out.set(match[1], title)
  }
  return out
}

/** Novele i pročišćeni tekstovi akta iza osnovnog teksta koje nabraja službena pretraga, a nisu u ACTS. */
export function missingNovels(act, titles) {
  const known = new Set([act.base, ...act.changes.map((c) => c.id)])
  const stamp = (id) => { const [y, m, issue] = id.split('_'); return Number(y) * 1e6 + Number(m) * 1e4 + Number(issue) }
  const about = act.name.replace(/\s+/g, ' ')
  const pattern = act.novel ?? /^(?:Zakon|Uredba) o (?:izmjen|dopun)|^Ispravak/
  return [...titles].filter(([id, title]) => !known.has(id) && stamp(id) > stamp(act.base) && pattern.test(title)
    && (act.novel ? true : new RegExp(`^(?:(?:Zakon|Uredba) o (?:izmjen|dopun)\\S*(?: i (?:izmjen|dopun)\\S*)?|Ispravak(?: Zakona o (?:izmjen|dopun)\\S*(?: i (?:izmjen|dopun)\\S*)?)?) ${about}`, 'u').test(title))).map(([id, title]) => ({ id, title }))
}

/** Brojevi NN koje zadnja novela navodi iza osnovnog teksta, a kojih nema u ACTS (službeni lanac izmjena). */
export function chainGaps(act, blocks) {
  const line = blocks.map((b) => b.text).find((text) => /^U (?:Zakonu|Kaznenom zakonu)[^(]*\(»Narodne novine«/u.test(text)) ?? ''
  const cited = [...(/\(([^)]*)\)/.exec(line)?.[1] ?? '').matchAll(/(\d+)\/(\d{2})\./g)].map((m) => `${m[1]}/${m[2]}`)
  const from = cited.indexOf(nnRef(act.base).nn)
  if (from < 0) return ['osnovni tekst nije u popisu zadnje novele']
  const known = new Set(act.changes.map((c) => nnRef(c.id).nn))
  return cited.slice(from + 1).filter((nn) => !known.has(nn))
}

// ---------- mreža ----------

let lastRequest = 0
let disallowed = null
async function politeFetch(url) {
  const wait = lastRequest + NN_INTERVAL_MS - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastRequest = Date.now()
  const response = await fetch(url, { redirect: 'error', headers: { 'user-agent': NN_USER_AGENT, accept: 'text/html, text/plain' }, signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response.text()
}

/** Zabranjena pravila za sve klijente ("*" i "$" po uobičajenom tumačenju). */
export function robotsRules(text) {
  return text.split(/\r?\n/).map((line) => /^Disallow:\s*(\S+)/i.exec(line)?.[1]).filter(Boolean)
    .map((rule) => new RegExp(`^${rule.replace(/\$$/, '').split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}${rule.endsWith('$') ? '$' : ''}`))
}

async function getPage(url, cacheName, cache) {
  const file = cache && cacheName ? join(cache, `${cacheName}.html`) : null
  if (file && existsSync(file)) return readFileSync(file, 'utf8')
  disallowed ??= robotsRules(await politeFetch(`${NN_ORIGIN}/robots.txt`))
  const { pathname, search } = new URL(url)
  if (disallowed.some((rule) => rule.test(pathname + search))) throw new Error(`robots.txt brani ${pathname}`)
  const html = await politeFetch(url)
  if (file) { mkdirSync(cache, { recursive: true }); writeFileSync(file, html) }
  return html
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))
  const cache = typeof args.cache === 'string' ? args.cache : null
  const today = typeof args.today === 'string' ? args.today : new Date().toISOString().slice(0, 10)
  const problems = []
  for (const act of ACTS) {
    const titles = searchTitles(await getPage(searchUrl(act.search), null, null))
    if (!titles.has(act.base) && !titles.size) throw new Error(`${act.key}: pretraga nije vratila rezultate`)
    for (const item of missingNovels(act, titles)) problems.push(`${act.key}: nova izmjena izvan snimke: ${item.id} ${item.title}`)
  }
  if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
  if (args.novele) { console.log('Popis novela odgovara službenoj stranici.'); return }

  const acts = []
  for (const act of ACTS) {
    const pages = {}
    for (const id of [act.base, ...act.changes.map((c) => c.id)]) pages[id] = pageBlocks(await getPage(nnRef(id).url, id, cache))
    const novels = act.changes.filter((c) => !c.kind)
    if (novels.length) for (const nn of chainGaps(act, pages[novels[novels.length - 1].id])) problems.push(`${act.key}: zadnja novela navodi NN ${nn}, kojeg nema u ACTS`)
    const built = buildAct(act, pages, today)
    problems.push(...built.errors)
    const base = nnRef(act.base)
    acts.push({
      key: act.key, title: act.title, language: 'hr', checkedAt: today, obtainedAt: today,
      version: `${act.consolidated ? 'pročišćeni tekst' : 'osnovni tekst'} NN ${base.nn}${built.novels.length ? `, izmjene NN ${built.novels.filter((n) => n.kind !== 'none').map((n) => n.nn).join(', ')}` : ', bez izmjena'}`,
      sourceUrl: base.eli, baseNn: base.nn, novels: built.novels, licence: LICENCE,
      attribution: `Izvor: Narodne novine, ${act.title}, NN ${base.nn}, preuzeto ${today}.`, articles: built.articles,
    })
    const count = (test) => built.articles.filter(test).length
    console.log(`${act.key}: ${built.articles.length} članaka; ${count((a) => !a.changes && !a.repealed)} s važećim tekstom (${count((a) => !a.changes && !a.repealed && a.nn !== base.nn)} iz novela), ${count((a) => a.changes)} mijenjano, ${count((a) => a.repealed)} brisano`)
  }
  if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
  const snapshot = { version: 1, note: 'Doslovni tekst članaka iz Narodnih novina; generira scripts/legal-texts/narodne-novine.mjs, ne uređuje se rukom. Nije službeni pročišćeni tekst.', acts }
  if (args.check) {
    const strip = (value) => JSON.stringify(value.acts.map(({ checkedAt: _c, obtainedAt: _o, attribution: _a, ...rest }) => rest))
    if (strip(JSON.parse(readFileSync(OUT, 'utf8'))) !== strip(snapshot)) { console.error('Snimka se razlikuje od službenog teksta.'); process.exit(1) }
    console.log('Snimka odgovara službenom tekstu.')
    return
  }
  // Jedan članak po retku: razlika osvježavanja je čitljiva, a datoteka ostaje mala.
  const body = acts.map(({ articles, ...head }) => `${JSON.stringify(head).slice(0, -1)},"articles":[\n${articles.map((a) => JSON.stringify(a)).join(',\n')}\n]}`).join(',\n')
  writeFileSync(OUT, `{"version":${snapshot.version},"note":${JSON.stringify(snapshot.note)},"acts":[\n${body}\n]}\n`)
  console.log(`Zapisano ${OUT}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1) })
}
