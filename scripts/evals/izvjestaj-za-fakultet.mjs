#!/usr/bin/env node
// Kratko hrvatsko izvješće za fakultet iz izlaza scripts/evals/obranjeni.mjs (<out>/<label>.json).
//   node scripts/evals/izvjestaj-za-fakultet.mjs --in=evals/obranjeni-out/obranjeni.json [--out=<bez nastavka>] [--format=md|html|oba]
//        [--fakultet="Naziv fakulteta"]
// Nema vlastitih brojeva: sve se izvodi iz ulaznog izvješća. Prazni ili nedovoljni podaci to kažu otvoreno.
// Izlaz: 0 u redu, 2 neispravna uporaba ili nečitljiv ulaz.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Ispod ovog broja izmjerenih radova izvješće ne iznosi zaključke, samo prikaz. */
export const MIN_RADOVA_ZA_ZAKLJUCAK = 5

const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1).replace('.', ',')} %` : null)
const num = (n) => String(n)
const dec = (n, d = 1) => Number(n).toFixed(d).replace('.', ',')

/** Skuplja sve brojeve iz izvješća obranjenih parova. Ne zaokružuje i ne procjenjuje ništa što ulaz ne nosi. */
export function summarize(report) {
  const cases = Array.isArray(report?.cases) ? report.cases : []
  const byStatus = {}
  for (const c of cases) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1
  const measured = cases.filter((c) => c.status === 'izmjereno' && c.pairwise?.ok)
  const invalidJudge = cases.filter((c) => c.status === 'izmjereno' && c.pairwise && !c.pairwise.ok).length

  const criteria = new Map()
  const tally = { win: 0, tie: 0, loss: 0 }
  let positionBiased = 0
  for (const c of measured) {
    tally.win += c.pairwise.tally?.win ?? 0
    tally.tie += c.pairwise.tally?.tie ?? 0
    tally.loss += c.pairwise.tally?.loss ?? 0
    positionBiased += c.pairwise.positionBiased ?? 0
    for (const row of c.pairwise.criteria ?? []) {
      const cur = criteria.get(row.criterion) ?? { criterion: row.criterion, win: 0, tie: 0, loss: 0 }
      if (row.final === 'katedra') cur.win += 1
      else if (row.final === 'original') cur.loss += 1
      else cur.tie += 1
      criteria.set(row.criterion, cur)
    }
  }

  const withHard = cases.filter((c) => c.hard)
  const counts = { sources: 0, verifiedSources: 0, sourcesWithLocator: 0, leakedSources: 0 }
  for (const c of withHard) for (const k of Object.keys(counts)) counts[k] += Number(c.hard.counts?.[k]) || 0
  const hardPassed = withHard.filter((c) => c.hard.ok).length

  const withSim = cases.filter((c) => c.similarity)
  const sim = {
    n: withSim.length,
    flagged: withSim.filter((c) => c.similarity.flagged).length,
    meanCoverage: withSim.length ? withSim.reduce((s, c) => s + (Number(c.similarity.coverage) || 0), 0) / withSim.length : null,
    maxCoverage: withSim.length ? Math.max(...withSim.map((c) => Number(c.similarity.coverage) || 0)) : null,
    maxLongestRun: withSim.length ? Math.max(...withSim.map((c) => Number(c.similarity.longestRun) || 0)) : null,
  }

  return {
    total: cases.length,
    byStatus,
    measured: measured.length,
    invalidJudge,
    tally,
    criteria: [...criteria.values()].sort((a, b) => a.criterion.localeCompare(b.criterion)),
    positionBiased,
    hard: { n: withHard.length, passed: hardPassed, counts },
    similarity: sim,
    judgeSameProvider: Boolean(report?.judgeSameProvider) || cases.some((c) => c.judgeIndependence === 'same-provider'),
    mode: typeof report?.mode === 'string' ? report.mode : null,
    generatedAt: typeof report?.generatedAt === 'string' ? report.generatedAt : null,
    judgeModels: [...new Set(cases.map((c) => c.judgeModel).filter(Boolean))],
  }
}

/** Struktura izvješća kao lista blokova; md i html se rade iz iste strukture pa ne mogu reći različito. */
export function buildReport(report, { fakultet = '' } = {}) {
  const s = summarize(report)
  const B = []
  B.push({ t: 'h1', text: `Katedra naspram obranjenih radova${fakultet ? `: ${fakultet}` : ''}` })
  const meta = [s.generatedAt ? `Izvješće izmjereno: ${s.generatedAt}.` : null, s.mode ? `Način mjerenja: ${s.mode}.` : null].filter(Boolean)
  if (meta.length) B.push({ t: 'p', text: meta.join(' ') })

  if (s.total === 0) {
    B.push({ t: 'p', text: 'Ulazno izvješće ne sadrži nijedan slučaj. Nema podataka za ovo izvješće i ne iznosi se nikakav zaključak.' })
    B.push(...caveats(s))
    return B
  }

  B.push({ t: 'h2', text: 'Što je uspoređeno' })
  const skipped = s.total - s.measured
  B.push({ t: 'p', text: `Usporedba je pokrenuta za ${num(s.total)} ${plural(s.total, 'slučaj', 'slučaja', 'slučajeva')}. Valjano je izmjereno ${num(s.measured)}. Ostalo (${num(skipped)}) nije ušlo u rezultate: ${statusBreakdown(s)}.` })
  if (s.invalidJudge) B.push({ t: 'p', text: `U ${num(s.invalidJudge)} ${plural(s.invalidJudge, 'slučaju', 'slučaja', 'slučajeva')} odgovor suca nije bio valjan pa taj slučaj nije ušao u pobjede i poraze.` })

  if (s.measured === 0) {
    B.push({ t: 'p', text: 'Nema nijednog valjano izmjerenog para, pa izvješće ne sadrži pobjede, neriješeno ni poraze. Razlog su stanja navedena gore (na primjer nedostaje izvornik ili ključ davatelja).' })
  } else {
    B.push({ t: 'h2', text: 'Pobjede, neriješeno i porazi po kriteriju' })
    if (s.measured < MIN_RADOVA_ZA_ZAKLJUCAK) B.push({ t: 'p', text: `Izmjereno je manje od ${MIN_RADOVA_ZA_ZAKLJUCAK} radova. Brojke ispod su prikaz, ne dokaz, i ne smiju se čitati kao općenita tvrdnja o kvaliteti.` })
    B.push({ t: 'table', head: ['Kriterij', 'Pobjede Katedre', 'Neriješeno', 'Porazi'], rows: s.criteria.map((c) => [c.criterion, num(c.win), num(c.tie), num(c.loss)]).concat([['Ukupno', num(s.tally.win), num(s.tally.tie), num(s.tally.loss)]]) })
    B.push({ t: 'p', text: '"Pobjeda" znači da je sudac u oba poretka (zamijenjeni položaji) odabrao Katedrin rad. Ako se dva prolaza ne slažu, kriterij je neriješen.' })
  }

  B.push({ t: 'h2', text: 'Provjera izvora' })
  const c = s.hard.counts
  if (s.hard.n === 0) B.push({ t: 'p', text: 'Nijedan slučaj nema zapis tvrdih provjera, pa podataka o izvorima nema.' })
  else {
    const rate = pct(c.verifiedSources, c.sources)
    B.push({ t: 'p', text: c.sources === 0 ? `Tvrde provjere pokrenute su za ${num(s.hard.n)} ${plural(s.hard.n, 'rad', 'rada', 'radova')}, ali nijedan rad nema popisane izvore.` : `U ${num(s.hard.n)} ${plural(s.hard.n, 'radu', 'rada', 'radova')} popisano je ${num(c.sources)} ${plural(c.sources, 'izvor', 'izvora', 'izvora')}; ${num(c.verifiedSources)} (${rate}) je označeno provjerenim, a ${num(c.sourcesWithLocator)} ima DOI ili poveznicu. To su oznake izvora, ne dokaz da citat odgovara tvrdnji ni da su navedene stranice točne.` })
    B.push({ t: 'p', text: `Tvrde provjere prošlo je ${num(s.hard.passed)} od ${num(s.hard.n)} radova. Izvora s popisa izuzeća (curenje obranjenog rada u Katedrin): ${num(c.leakedSources)}.` })
  }

  B.push({ t: 'h2', text: 'Sličnost s izvornicima' })
  if (s.similarity.n === 0) B.push({ t: 'p', text: 'Sličnost nije izmjerena ni za jedan slučaj (nedostaju izvornici), pa se o njoj ništa ne tvrdi.' })
  else B.push({ t: 'p', text: `Sličnost je izmjerena za ${num(s.similarity.n)} ${plural(s.similarity.n, 'rad', 'rada', 'radova')}. Prosječni udio podudarnog teksta: ${dec(s.similarity.meanCoverage * 100)} %, najveći: ${dec(s.similarity.maxCoverage * 100)} %, najdulji podudarni niz: ${num(s.similarity.maxLongestRun)}. Označeno kao preslično: ${num(s.similarity.flagged)}.` })

  B.push(...caveats(s))
  return B
}

function caveats(s) {
  const L = [
    'Obranjen rad znači da je rad barem prošao obranu. To ne znači da je izvrstan, pa pobjeda nad njim nije pobjeda nad dobrim radom.',
    'Izvornici su mogli biti u podacima na kojima su modeli učeni (kontaminacija). Zato se pazi da Katedra ne dobije izvornik ni njegove izvore, ali se ne može isključiti da model poznaje takav tekst.',
    'Sudac je model, a ne ljudski ocjenjivač. Slijepa ocjena mentora, kad postoji, mjerodavnija je od ovog izvješća.',
    'Uzorak je ograničen na radove koje je bilo moguće dobiti i ne predstavlja sve radove fakulteta.',
    'Izvješće ne ocjenjuje formu dokumenta. Tehničku provjeru forme radi Lekta.',
  ]
  if (s.judgeSameProvider) L.unshift('UPOZORENJE: sudac je istog davatelja kao pisac (nije bio dostupan ključ drugog davatelja). Neovisnost suda je slabija, a rezultat sklon pristranosti vlastitom modelu.')
  if (s.positionBiased > 0) L.push(`U ${num(s.positionBiased)} ${plural(s.positionBiased, 'kriteriju', 'kriterija', 'kriterija')} sudac je mijenjao odluku ovisno o poretku radova; takvi su kriteriji vođeni kao neriješeni.`)
  return [{ t: 'h2', text: 'Ograde' }, { t: 'ul', items: L }]
}

function statusBreakdown(s) {
  const labels = { preskoceno: 'preskočeno', ceka: 'čeka odgovore', zaustavljeno: 'zaustavljeno', predlozak: 'predložak, ne mjeri se', izmjereno: 'izmjereno, ali sa suđenjem bez valjanog odgovora' }
  const parts = Object.entries(s.byStatus).map(([k, v]) => {
    const rest = k === 'izmjereno' ? v - s.measured : v
    return rest > 0 ? `${labels[k] ?? k}: ${rest}` : null
  }).filter(Boolean)
  return parts.length ? parts.join(', ') : 'nema'
}

function plural(n, one, few, many) {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

export function renderMarkdown(blocks) {
  const out = []
  for (const b of blocks) {
    if (b.t === 'h1') out.push(`# ${b.text}`, '')
    else if (b.t === 'h2') out.push(`## ${b.text}`, '')
    else if (b.t === 'p') out.push(b.text, '')
    else if (b.t === 'ul') out.push(...b.items.map((i) => `- ${i}`), '')
    else if (b.t === 'table') out.push(`| ${b.head.join(' | ')} |`, `|${b.head.map(() => '---').join('|')}|`, ...b.rows.map((r) => `| ${r.join(' | ')} |`), '')
  }
  return out.join('\n')
}

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function renderHtml(blocks) {
  const body = blocks.map((b) => {
    if (b.t === 'h1') return `<h1>${esc(b.text)}</h1>`
    if (b.t === 'h2') return `<h2>${esc(b.text)}</h2>`
    if (b.t === 'p') return `<p>${esc(b.text)}</p>`
    if (b.t === 'ul') return `<ul>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
    if (b.t === 'table') return `<table><thead><tr>${b.head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table>`
    return ''
  }).join('\n')
  const title = blocks.find((b) => b.t === 'h1')?.text ?? 'Izvješće'
  return `<!doctype html>
<html lang="hr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { --bg: #f3eee3; --ink: #1c2433; --muted: #45413a; --line: rgba(28, 36, 51, .18); --accent: #9a3b1e; }
body { margin: 0; background: var(--bg); color: var(--ink); font-family: Literata, Georgia, 'Times New Roman', serif; line-height: 1.6; }
main { max-width: 46rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
h1, h2 { font-weight: 600; line-height: 1.25; }
h2 { margin-top: 2.25rem; border-top: 1px solid var(--line); padding-top: 1rem; font-size: 1.2rem; }
p, li { color: var(--ink); }
li { margin-bottom: .4rem; }
table { border-collapse: collapse; width: 100%; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; font-size: .95rem; }
th, td { text-align: left; padding: .5rem .6rem; border-bottom: 1px solid var(--line); }
thead th { color: var(--muted); font-weight: 600; }
a { color: var(--accent); }
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`
}

function parseArgs(argv) {
  const get = (name, fallback) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
  return { input: get('in', 'evals/obranjeni-out/obranjeni.json'), out: get('out'), format: get('format', 'oba'), fakultet: get('fakultet', '') }
}

export function main(argv) {
  const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
  const o = parseArgs(argv)
  if (!['md', 'html', 'oba'].includes(o.format)) { console.error('--format mora biti md, html ili oba.'); return 2 }
  const inPath = resolve(ROOT, o.input)
  if (!existsSync(inPath)) { console.error(`Nema ulaznog izvješća: ${inPath}. Pokreni scripts/evals/obranjeni.mjs.`); return 2 }
  let report
  try { report = JSON.parse(readFileSync(inPath, 'utf8')) } catch (error) { console.error(`Ulaz nije valjan JSON: ${error.message}`); return 2 }
  const blocks = buildReport(report, { fakultet: o.fakultet })
  const base = resolve(ROOT, o.out ?? inPath.replace(/\.json$/, '-izvjestaj-za-fakultet'))
  mkdirSync(dirname(base), { recursive: true })
  if (o.format !== 'html') { writeFileSync(`${base}.md`, renderMarkdown(blocks)); console.error(`Zapisano: ${base}.md`) }
  if (o.format !== 'md') { writeFileSync(`${base}.html`, renderHtml(blocks)); console.error(`Zapisano: ${base}.html`) }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2))
