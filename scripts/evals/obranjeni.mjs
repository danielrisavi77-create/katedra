#!/usr/bin/env node
// Katedra naspram obranjenih radova. Slucajevi (evals/obranjeni/*.json) nose SAMO metapodatke; izvornik dolazi
// pri pokretanju iz lokalne mape izvan gita (--originals ili KATEDRA_OBRANJENI_DIR: <id>.pdf|txt|md|json).
//   node scripts/evals/obranjeni.mjs [--cases=evals/obranjeni] [--originals=<mapa>] [--manuscripts=<mapa>] [--abstracts=<JSON po id-u s poljima urn i abstract>] [--out=evals/obranjeni-out]
//        [--label=ime] [--only=id1,id2] [--client=<modul>] [--max-usd=N] [--dry] [--force] [--packet] [--seed=tekst]
//        [--pack=public/katedra-pack.json] [--statuses=verified,partial] [--priority=verified]
//        [--provider=datoteke [--available=anthropic] [--izvori=<mapa>] [--puni-tekst=N|0]]
// Izvori (kao produkcija nakon PR-ova 134, 137, 138): pojmovi (source_concepts) -> web-pretraga (source_web_search) -> registri potvrduju
// web pogotke i dopunjuju -> probir (source_screen) -> puni tekst samo za prihvacene. Web pretragu radi agent petlje svojim
// pretplatnickim alatom WebSearch (format odgovora je u uputi zahtjeva, lib/quality/obranjeni/websearch.ts), ne API alatom;
// presude probira nisu potpisane (benchmark ne cita nikakav kljuc), logika odluke je ista kao na serveru.
// --popravak-teksta: pusti i popravke koji mijenjaju tvrdnju (u aplikaciji iskljuceni, REPAIR_TEXT_CHANGES), samo za mjerenje.
// --puni-tekst: koliko izvora s DOI-jem dohvatiti kao otvoreni puni tekst (zadano 12, 0 iskljucuje); odlomci idu u upute
// za poglavlja istim putem kao u pregledniku (lib/evidence/snapshot.ts), a broj je u izvjescu (fullText). Pokreni iz korijena repoa.
// --puni-tekst-mreza=proxy: samo lokalno iza HTTPS proxyja (uz NODE_USE_ENV_PROXY=1): dohvat ide obicnim fetchom kroz proxy
// umjesto vlastite veze na javne adrese (safe-fetch.ts); provjera adrese (assertPublicUrl) i robots.txt ostaju. Produkcija ne koristi ovo.
// --provider=datoteke: bez API ključeva. Svaki korak modela zapisuje <out>/zahtjevi/<slučaj>/<korak>.json (uloga, model po routeru, system i
// user poruke iz pravog writing-enginea, granica izlaza) i staje; odgovor dolazi u <out>/odgovori/<slučaj>/<korak>.txt (+ <korak>.usage.json).
// Tijek je put preglednika (lib/quality/obranjeni/pipeline.ts, writeCheckedRounds; Word u <out>/rukopisi/<slučaj>.docx): plan, PLAN GATE (neuspio plan ide u plan-popravak s razlozima, najviše
// MAX_PLAN_REVISIONS iz studija), simulirano odobrenje (označeno u izvješću), poglavlja po potpoglavlju (poglavlje-NN[-pokusaj-K]-dio-M; blokirajući nalaz daje novi pokušaj, pa stajanje), provjere
// lib/agents/autopilot-checks, najviše jedan popravak (poglavlje-NN-popravak) koji verify-rewrite mora prihvatiti, provjera citata po
// dijelovima, popravak izvora (popravak-izvora-NN-K, bez ciljane pretrage), sazetak i summary, pa sud. Izvješće po poglavlju: isporučeno ili provjereno, HARD i SIGNAL, popravak, pokrivenost.
// Ponovno pokretanje nastavlja. Trošak je "procjena po cjeniku API-ja"; sudac istog davatelja označen je u izvješću.
// Zivi prolaz traga klijenta (--client) i kljuceve OBA davatelja (pisac i sudac, razliciti). Bez toga: "preskoceno: nema kljuca".
// Izlaz: 0 u redu (i preskoceno), 1 pala tvrda provjera ili sličnost iznad praga, 2 neispravna uporaba.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { compareBody, prepareOriginalPdf } from './obranjeni-pdf.mjs'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const args = process.argv.slice(2)
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const flag = (name) => args.includes(`--${name}`)
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined)

async function loadLib() {
  // Uz node_modules, da se vanjski paketi (docx) razriješe iz repozitorija.
  const cache = join(ROOT, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'katedra-obranjeni-'))
  const outfile = join(dir, 'lib.mjs')
  // Word graditelj (paket docx) samo ovdje, ne u index.ts: ostale skripte index.ts pakiraju izvan repozitorija.
  const contents = "export * from './lib/quality/obranjeni/index.ts'; export { paperDocx } from './lib/quality/obranjeni/docx.ts'"
  await build({ stdin: { contents, resolveDir: ROOT, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile, logLevel: 'silent', tsconfig: join(ROOT, 'tsconfig.json') })
  const lib = await import(pathToFileURL(outfile).href)
  rmSync(dir, { recursive: true, force: true })
  return lib
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
// --crossref=<json> is a separate trusted registry snapshot keyed by lowercase API URL.
// Leave imported booleans untrusted even when the snapshot is absent.
const records = opt('crossref') ? readJson(resolve(ROOT, opt('crossref'))) : {}
const acts = opt('narodne-novine') ? readJson(resolve(ROOT, opt('narodne-novine'))) : {}
// --documents=<json> is a trusted local extraction keyed by manuscript URL or DOI URL.
// Never read evidence from a manuscript or fetch links supplied by its author.
const documents = opt('documents') ? readJson(resolve(ROOT, opt('documents'))) : {}
async function auditManuscript(lib, entry, manuscript) {
  entry.sourceAudit = await lib.auditSources(manuscript.sources, records, acts, documents)
  return { ...manuscript, sources: manuscript.sources.map((s, i) => ({ ...s, verified: entry.sourceAudit[i].verified })) }
}
const toManuscript = (text, title) => ({ title, sections: [{ title: 'Rad', text }], sources: [] })

const abstracts = opt('abstracts') ? readJson(resolve(ROOT, opt('abstracts'))) : null
function loadOriginal(dir, c) {
  const id = c.id
  if (!dir) return null
  const json = join(dir, `${id}.json`)
  if (existsSync(json)) return readJson(json)
  for (const ext of ['txt', 'md']) { const f = join(dir, `${id}.${ext}`); if (existsSync(f)) return toManuscript(readFileSync(f, 'utf8'), id) }
  const pdf = join(dir, `${id}.pdf`)
  if (existsSync(pdf)) {
    const r = spawnSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    if (r.status === 0 && r.stdout.trim()) {
      const prepared = prepareOriginalPdf(r.stdout, c)
      if (prepared.error) return prepared
      return { ...toManuscript(prepared.text, id), pdfRange: prepared.pdfRange }
    }
    return { error: 'PDF se ne moze pretvoriti (treba pdftotext) ili nema teksta; dostavi <id>.txt.' }
  }
  return null
}

const mdOf = (m) => `${m.title ? `# ${m.title}\n\n` : ''}${m.sections.map((s) => `## ${s.title}\n\n${s.text}`).join('\n\n')}\n`

async function main() {
  const lib = await loadLib()
  const casesDir = resolve(ROOT, opt('cases', 'evals/obranjeni'))
  const outDir = resolve(ROOT, opt('out', 'evals/obranjeni-out'))
  const originalsDir = opt('originals', process.env.KATEDRA_OBRANJENI_DIR) ? resolve(ROOT, opt('originals', process.env.KATEDRA_OBRANJENI_DIR)) : null
  const manuscriptsDir = opt('manuscripts') ? resolve(ROOT, opt('manuscripts')) : null
  const label = opt('label', 'obranjeni')
  const only = list(opt('only'))
  const maxUsdRaw = opt('max-usd')
  const maxUsd = maxUsdRaw === undefined ? null : Number(maxUsdRaw)
  if (maxUsdRaw !== undefined && !(Number.isFinite(maxUsd) && maxUsd > 0)) { console.error('--max-usd mora biti pozitivan broj.'); process.exit(2) }
  const pack = readJson(resolve(ROOT, opt('pack', 'public/katedra-pack.json')))
  const statuses = list(opt('statuses'))
  const priority = list(opt('priority')) ?? ['verified']

  if (!existsSync(casesDir)) { console.error(`Nema mape slučajeva: ${casesDir}`); process.exit(2) }
  const files = readdirSync(casesDir).filter((f) => f.endsWith('.json')).sort()
  const cases = []
  const entries = []
  for (const f of files) {
    const raw = readJson(join(casesDir, f))
    const v = lib.validateObranjeniCase(raw)
    const id = raw?.id ?? f.replace(/\.json$/, '')
    if (only && !only.includes(id)) continue
    if (raw?.template) { entries.push({ id, profileId: raw.profileId ?? '', status: 'predlozak', reason: 'TODO predložak, ne mjeri se' }); continue }
    if (!v.ok) { console.error(`Neispravan slučaj ${f}: ${v.errors.join(' ')}`); process.exit(2) }
    cases.push(v.value)
  }

  // Klijent i kljucevi
  let client = null
  let liveBlock = 'nema ključa'
  if (opt('client')) {
    client = (await import(pathToFileURL(resolve(ROOT, opt('client'))).href)).default
    if (client.writer.provider === client.judge.provider) { console.error('Sudac mora biti od drugog davatelja nego pisac (slijepa usporedba bez pristranosti vlastitog modela).'); process.exit(2) }
    const missing = [client.writer.provider, client.judge.provider].filter((p) => !process.env[lib.PROVIDER_KEY_ENV[p]]?.trim())
    liveBlock = missing.length ? 'nema ključa' : null
  }
  const live = Boolean(client) && liveBlock === null
  const fileMode = opt('provider') === 'datoteke'
  if (opt('provider') && !fileMode) { console.error('Nepoznat --provider (podržano: datoteke).'); process.exit(2) }
  if (fileMode && client) { console.error('--provider=datoteke i --client se isključuju.'); process.exit(2) }
  const available = list(opt('available')) ?? ['anthropic']
  const fileProvider = fileMode ? lib.createFileProvider({ outDir, constants: lib.extractRouteConstants(readFileSync(join(ROOT, 'app/api/chat/route.js'), 'utf8')), available }) : null
  // Granica promjena plana iz studija (MAX_PLAN_REVISIONS), ne vlastiti broj.
  const maxPlanRevisions = fileMode ? lib.extractPlanRevisionLimit(readFileSync(join(ROOT, 'app/pisi/components/live-writing/use-chat-live-writing.ts'), 'utf8')) : null
  const filePicks = fileMode ? { writer: lib.routerPick('writing', available).model, judge: lib.routerPick('final_review', available).model } : null

  // Procjena troska
  const wordsMid = (c) => Math.round((c.wordCount.min + c.wordCount.max) / 2)
  const models = client ? { writer: client.writer.model, judge: client.judge.model } : filePicks
  const estimateOf = (c) => models ? lib.estimateCaseCostUsd({ wordsTarget: wordsMid(c), writerModel: models.writer, judgeModel: models.judge }) : { usd: null, unknownModels: [] }
  if (models) {
    const total = cases.reduce((s, c) => s + (estimateOf(c).usd ?? 0), 0)
    const unknown = [...new Set(cases.flatMap((c) => estimateOf(c).unknownModels))]
    console.error(`Procjena troska${fileMode ? ' (po cjeniku API-ja)' : ''}: ${total.toFixed(2)} USD za ${cases.length} slučajeva${unknown.length ? ` (cijena nepoznata za: ${unknown.join(', ')})` : ''}.`)
    if (unknown.length && maxUsd !== null) { console.error('Uz --max-usd model mora imati cijenu u registru.'); process.exit(2) }
    if (flag('dry')) process.exit(0)
  } else if (flag('dry')) { console.error('Nema klijenta: nema procjene troska.'); process.exit(0) }

  const guard = new lib.BudgetGuard(maxUsd)
  mkdirSync(join(outDir, 'slucajevi'), { recursive: true })
  mkdirSync(join(outDir, 'rukopisi'), { recursive: true })
  const outcomes = new Map()
  const exclusionFailures = []
  let stopped = false

  for (const c of cases) {
    const caseFile = join(outDir, 'slucajevi', `${c.id}.json`)
    const offlineImport = manuscriptsDir && !live && !fileMode
    const cached = !offlineImport && existsSync(caseFile) && !flag('force') ? readJson(caseFile) : null
    if (cached?.entry?.status === 'izmjereno') { entries.push(cached.entry); push(outcomes, c.profileId, cached.outcome); continue }
    if (stopped) { entries.push({ id: c.id, profileId: c.profileId, status: 'zaustavljeno', reason: 'proračun iscrpljen; pokreni ponovno za nastavak' }); continue }

    const exclusion = lib.exclusionOf(c)
    const profile = pack.profiles.find((p) => p.id === c.profileId)
    // Profil ulazi u specifikaciju kao u produkciji: opseg fakulteta vrijedi ispred zadanog po struci.
    const spec = lib.caseSpec(c, profile, c.studentData ? lib.caseDataExtras(c.studentData) : {})
    const entry = { id: c.id, profileId: c.profileId, status: 'preskoceno' }
    const started = Date.now()
    let usd = 0

    if (fileMode) {
      const fe = await runFiles({ lib, c, spec, exclusion, entry, fileProvider, outDir, originalsDir, manuscriptsDir, profile, guard, estimate: estimateOf(c).usd, izvoriDir: opt('izvori') ? resolve(ROOT, opt('izvori')) : null, fullTextMax: Number(opt('puni-tekst', String(lib.BENCHMARK_FULLTEXT_MAX))), maxPlanRevisions, started })
      if (fe.stop) { stopped = true; entries.push(fe.entry); continue }
      if (fe.outcome) { push(outcomes, c.profileId, fe.outcome); writeFileSync(caseFile, JSON.stringify({ entry: fe.entry, outcome: fe.outcome }, null, 1)) }
      entries.push(fe.entry)
      continue
    }
    // 1. Katedrin rad: gotov (--manuscripts) ili zivo
    let katedra = manuscriptsDir && existsSync(join(manuscriptsDir, `${c.id}.json`)) ? readJson(join(manuscriptsDir, `${c.id}.json`)) : null
    if (existsSync(join(outDir, 'rukopisi', `${c.id}.json`)) && !katedra && !flag('force')) katedra = readJson(join(outDir, 'rukopisi', `${c.id}.json`))
    const est = estimateOf(c).usd
    if (!katedra && live) {
      if (!guard.canStart(est)) { stopped = true; entries.push({ ...entry, status: 'zaustavljeno', reason: 'proračun iscrpljen; pokreni ponovno za nastavak' }); continue }
      const discover = (o) => lib.discoverSources({ ...o, exclude: exclusion })
      const res = await client.writer.write({ case: c, spec, exclusion, discoverSources: discover })
      katedra = res.manuscript
      usd += priceOf(lib, client.writer.model, res.usage)
      writeFileSync(join(outDir, 'rukopisi', `${c.id}.json`), JSON.stringify(katedra, null, 1))
    }
    if (!katedra) { entry.reason = live ? 'nema Katedrina rada' : `preskočeno: ${client ? liveBlock : 'nema ključa'}`; entries.push(entry); continue }

    // 2. Tvrde provjere i procjena curenja
    const hard = lib.runHardChecks(await auditManuscript(lib, entry, katedra), c, spec, exclusion)
    entry.hard = hardEntry(hard)
    if (abstracts) entry.abstractComparison = lib.compareAbstract(katedra.sections, c.repository.urn, abstracts[c.id])
    if (hard.counts.leakedSources) exclusionFailures.push(c.id)

    // 3. Izvornik, slicnost, sudac
    const original = loadOriginal(originalsDir, c)
    if (!original || original.error) {
      entry.reason = original?.error ?? 'nema izvornika (dostavi <id>.pdf ili .txt u --originals)'
      entries.push(entry); continue
    }
    const sim = lib.compareToOriginal(katedra.sections.map((s) => s.text).join('\n'), original.sections.map((s) => s.text).join('\n'))
    entry.similarity = { body: compareBody(lib, katedra, original), pdfRange: original.pdfRange, coverage: sim.coverage, longestRun: sim.longestRun, flagged: sim.flagged, reasons: sim.reasons }
    let pairwise = null
    if (live) {
      if (!guard.canStart(est === null ? null : Math.max(0, (est ?? 0) - usd))) { stopped = true; entry.status = 'zaustavljeno'; entry.reason = 'proračun iscrpljen prije suđenja'; entries.push(entry); continue }
      const judgeFn = async (req) => { const r = await client.judge.judge(req); usd += priceOf(lib, client.judge.model, r.usage); return r.raw }
      pairwise = await lib.runPairwise(judgeFn, katedra, original)
    } else { entry.reason = `preskočeno: ${client ? liveBlock : 'nema ključa'} (sud nije pokrenut)` }
    if (pairwise) {
      entry.pairwise = { ok: pairwise.ok, tally: pairwise.tally, lostCriteria: pairwise.criteria.filter((x) => x.final === 'original').map((x) => x.criterion), tiedCriteria: pairwise.criteria.filter((x) => x.final === 'tie').map((x) => x.criterion), positionBiased: pairwise.positionBiased, errors: pairwise.errors, criteria: pairwise.criteria }
      entry.status = 'izmjereno'
    }
    guard.add(usd)
    entry.cost = { usd: live ? usd : null, seconds: (Date.now() - started) / 1000 }
    const outcome = { caseId: c.id, measured: entry.status === 'izmjereno', hardOk: hard.ok, similarityFlagged: sim.flagged, pairwiseOk: Boolean(pairwise?.ok), tally: pairwise?.tally ?? { win: 0, tie: 0, loss: 0 }, lostCriteria: entry.pairwise?.lostCriteria ?? [], tiedCriteria: entry.pairwise?.tiedCriteria ?? [] }
    push(outcomes, c.profileId, outcome)
    if (!offlineImport || !existsSync(caseFile)) writeFileSync(caseFile, JSON.stringify({ entry, outcome }, null, 1))
    entries.push(entry)
  }

  // Matrica nad profilima paketa (verificirani prvi)
  const matrix = lib.matrixReport(lib.matrixProfiles(pack.profiles, statuses), outcomes, { priority })
  const report = { version: 1, label, mode: fileMode ? 'datoteke (bez API ključeva)' : live ? 'živo' : manuscriptsDir ? 'uvezeni rukopisi bez poziva modela' : 'bez poziva modela', judgeSameProvider: entries.some((e) => e.judgeIndependence === 'same-provider'), generatedAt: new Date().toISOString(), budget: { maxUsd, spentUsd: guard.spent, estimateUsd: models ? cases.reduce((s, c) => s + (estimateOf(c).usd ?? 0), 0) : null }, cases: entries, matrix }
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, `${label}.json`), JSON.stringify(report, null, 1))
  writeFileSync(join(outDir, `${label}.md`), lib.renderMarkdown(report))

  if (flag('packet')) {
    const items = []
    for (const c of cases) {
      const k = join(outDir, 'rukopisi', `${c.id}.json`)
      const imported = manuscriptsDir && join(manuscriptsDir, `${c.id}.json`)
      const kat = imported && existsSync(imported) ? readJson(imported) : existsSync(k) && (!manuscriptsDir || live || fileMode) ? readJson(k) : null
      const orig = loadOriginal(originalsDir, c)
      if (kat && orig && !orig.error) items.push({ caseId: c.id, katedra: mdOf(kat), original: mdOf(orig) })
    }
    if (items.length) {
      const packet = lib.buildBlindPacket(items, opt('seed', label))
      const pdir = join(outDir, 'paket-za-mentore')
      mkdirSync(pdir, { recursive: true })
      for (const p of packet.pairs) { writeFileSync(join(pdir, `${p.pairId}-A.md`), p.A); writeFileSync(join(pdir, `${p.pairId}-B.md`), p.B) }
      writeFileSync(join(pdir, 'list-za-ocjenjivanje.md'), packet.gradingSheet)
      writeFileSync(join(pdir, 'list-za-ocjenjivanje.csv'), packet.gradingCsv)
      mkdirSync(join(outDir, 'paket-kljuc'), { recursive: true })
      writeFileSync(join(outDir, 'paket-kljuc', 'kljuc.json'), JSON.stringify(packet.key, null, 1))
      console.error(`Slijepi paket: ${packet.pairs.length} parova u ${pdir}; ključ zasebno u paket-kljuc/.`)
    } else console.error('Slijepi paket: nema parova (treba Katedrin rad i izvornik).')
  }

  console.error(lib.comparisonSummary(entries))
  console.error(`Slučajeva: ${entries.length}, bez suđenja (preskočeno): ${entries.filter((e) => e.status === 'preskoceno').length}, zaustavljeno: ${entries.filter((e) => e.status === 'zaustavljeno').length}. Izvješće: ${join(outDir, `${label}.md`)}`)
  const bad = entries.filter((e) => (e.hard && !e.hard.ok) || e.similarity?.flagged)
  if (bad.length) { console.error(`Pali: ${bad.map((e) => e.id).join(', ')}`); process.exitCode = 1 }
}

async function caseFullText({ lib, c, kept, outDir, max }) {
  const empty = { records: [], report: { attempted: 0, withPassages: 0, passages: 0, failures: {}, sources: [] } }
  if (!max) return empty
  const cachePath = join(outDir, 'izvori', `${c.id}.puni-tekst.json`)
  const ids = kept.map((k) => k.id).join('|')
  if (existsSync(cachePath) && !flag('force')) {
    const cached = readJson(cachePath)
    if (cached.ids === ids && cached.max === max) return { records: cached.records, report: cached.report }
  }
  const viaProxy = opt('puni-tekst-mreza') === 'proxy'
  const ingest = viaProxy ? (candidate, o) => lib.ingestOpenFullText(candidate, { ...o, http: lib.createHttpClient({ env: process.env }) }) : undefined
  const got = await lib.fetchCaseFullText({ candidates: kept, max, ingest })
  mkdirSync(join(outDir, 'izvori'), { recursive: true })
  writeFileSync(cachePath, JSON.stringify({ ids, max, report: got.report, records: got.records }))
  console.error(`Puni tekst (${c.id}): ${got.report.withPassages} od ${got.report.attempted} izvora s odlomcima, ${got.report.passages} odlomaka.`)
  return got
}

/** Tvrde provjere za izvješće: pali, brojevi, SIGNAL nalazi, pojas rubrike i preskočeno (preskočeno nije prošlo). */
function hardEntry(hard) {
  return { ok: hard.ok, failed: hard.checks.filter((k) => !k.ok).map((k) => `${k.name} (${k.detail})`), counts: hard.counts, signals: hard.signals, band: `${hard.band.pojas}${hard.band.drzi.length ? ` (drži: ${hard.band.drzi.join(', ')})` : ''}: ${hard.band.razlog}`, skipped: hard.skipped, coverage: hard.coverage }
}

function push(map, key, value) { const l = map.get(key) ?? []; l.push(value); map.set(key, l) }
function priceOf(lib, model, usage) {
  const spec = lib.getModelSpec(model)
  return spec && usage ? lib.costUsd(spec, usage) : 0
}

async function runFiles({ lib, c, spec, exclusion, entry, fileProvider, outDir, originalsDir, manuscriptsDir, profile, guard, estimate, izvoriDir, fullTextMax, maxPlanRevisions, started }) {
  const pending = (reason, steps) => ({ entry: { ...entry, status: 'ceka', reason, pending: steps } })
  const fresh = !existsSync(join(outDir, 'zahtjevi', c.id))
  if (fresh && !guard.canStart(estimate)) return { stop: true, entry: { ...entry, status: 'zaustavljeno', reason: 'proračun iscrpljen; pokreni ponovno za nastavak' } }

  // Rukopis: gotov (--manuscripts) ili korak po korak kroz datoteke
  let katedra = manuscriptsDir && existsSync(join(manuscriptsDir, `${c.id}.json`)) ? readJson(join(manuscriptsDir, `${c.id}.json`)) : null
  let steps = []
  let extras = {}
  if (!katedra) {
    const srcCache = join(outDir, 'izvori', `${c.id}.json`)
    const cached = existsSync(srcCache) ? readJson(srcCache) : null
    const supplied = izvoriDir && existsSync(join(izvoriDir, `${c.id}.json`)) ? readJson(join(izvoriDir, `${c.id}.json`)) : null
    // Isti put kao u produkciji: korak modela "upiti" (checks) pa registri. Bez odgovora ili s premalo izvora slucaj staje (ceka).
    // Skup kandidata (mreza gotova) se cuva, da zahtjev za ocjenu modelom ("probir") bude isti pri nastavku.
    const poolPath = join(outDir, 'izvori', `${c.id}.bazen.json`)
    const cachedPool = existsSync(poolPath) ? readJson(poolPath) : null
    const found = await lib.runDiscoveryStep({ provider: fileProvider, testCase: c, spec, exclusion, supplied, cached, cachedPool })
    if (found.pool && !cachedPool) { mkdirSync(join(outDir, 'izvori'), { recursive: true }); writeFileSync(poolPath, JSON.stringify(found.pool, null, 1)) }
    if (found.status === 'ceka') return pending(found.reason, found.pending)
    const candidates = found.candidates
    if (found.origin === 'registri') {
      mkdirSync(join(outDir, 'izvori'), { recursive: true })
      writeFileSync(srcCache, JSON.stringify(candidates, null, 1))
      writeFileSync(join(outDir, 'izvori', `${c.id}.pokrivenost.json`), JSON.stringify({ queries: found.result.queries, coverage: found.result.coverage, warnings: found.result.warnings, modelStep: found.modelStep, webStep: found.webStep, webReport: found.webReport, screenStep: found.screenStep, concepts: found.result.concepts, maybe: found.result.maybe, quotas: found.result.quotas, webDropped: found.result.webDropped ?? [] }, null, 1))
    }
    // Drugi sloj zaštite: i dostavljeni izvori prolaze popis izuzeća.
    const kept = lib.applyExclusion(candidates, exclusion).kept
    const sources = kept.map((s) => lib.pipelineSourceFromCandidate(s))
    // Upiti u uputi za plan: graditelj + odgovor modela (isti kao u otkrivanju).
    const stored = existsSync(join(outDir, 'izvori', `${c.id}.pokrivenost.json`)) ? readJson(join(outDir, 'izvori', `${c.id}.pokrivenost.json`)) : null
    // Otvoreni puni tekst odabranih izvora (predmemorija po slucaju); odlomci idu u upute poglavlja kao u produkciji.
    const fullText = await caseFullText({ lib, c, kept, outDir, max: Number.isFinite(fullTextMax) && fullTextMax >= 0 ? fullTextMax : lib.BENCHMARK_FULLTEXT_MAX })
    entry.fullText = fullText.report
    const queries = found.result?.queries ?? stored?.queries ?? []
    const paper = await lib.runKatedraPaper(fileProvider, { id: c.id, title: c.title, topic: c.topic, researchQuestion: c.researchQuestion, workType: c.workType, unitId: profile?.unitId ?? '', profileId: c.profileId, institution: c.faculty, program: c.programme, citationStyle: c.citationStyle, wordCount: c.wordCount, studentData: c.studentData, profileHint: profile ? lib.packProfileHintOf(profile) : null }, sources, { records: fullText.records, queries }, { maxPlanRevisions, repairTextChanges: flag('popravak-teksta') })
    entry.fullText = { ...fullText.report, passagesPerChapter: paper.evidencePassages }
    // Tijek kao u produkciji: PLAN GATE, (simulirano) odobrenje, poglavlja s provjerama i popravkom.
    entry.plan = paper.plan
    entry.chapters = paper.chapters.map(lib.chapterEntry)
    steps = paper.steps
    const pojmoviStep = found.modelStep ?? stored?.modelStep ?? null
    const webStep = found.webStep ?? stored?.webStep ?? null
    const probirStep = found.screenStep ?? stored?.screenStep ?? null
    if (probirStep) steps.unshift(probirStep)
    if (webStep) steps.unshift(webStep)
    if (pojmoviStep) steps.unshift(pojmoviStep)
    // Izvjesce: kako su izvori otkriveni (web pretraga pretplatnickim alatom je oznacena, probir bez potpisa).
    const webReport = found.webReport ?? stored?.webReport ?? null
    if (webReport || pojmoviStep) entry.sources = { concepts: pojmoviStep?.model ?? null, web: webReport, screening: lib.SCREENING_MODE_LABEL, accepted: candidates.length, quotas: lib.measureQuotas(kept, spec), webDropped: found.result?.webDropped ?? stored?.webDropped ?? [] }
    if (paper.status === 'ceka') return pending(`čeka odgovore: ${paper.pending.join(', ')}`, paper.pending)
    if (paper.status === 'plan-odbijen') {
      const last = paper.plan.rounds[paper.plan.rounds.length - 1]
      return { entry: { ...entry, status: 'plan-odbijen', reason: `plan ne prolazi PLAN GATE ni nakon ${paper.plan.revisions} promjena (granica studija ${paper.plan.maxRevisions}); pisanje ne počinje`, hard: { ok: false, failed: [`PLAN GATE (${last?.reasons.join('; ') ?? 'nema plana'})`], counts: {} } } }
    }
    // Word nastaje iz istog rukopisa i kad je studio stao (ono što bi student tada imao).
    if (paper.accepted) {
      mkdirSync(join(outDir, 'rukopisi'), { recursive: true })
      writeFileSync(join(outDir, 'rukopisi', `${c.id}.docx`), await lib.paperDocx(paper.accepted))
    }
    if (paper.status === 'stalo') {
      const reason = `pisanje stalo kod "${paper.stopped.chapter}": ${paper.stopped.reason}`
      return { entry: { ...entry, status: 'stalo', reason, hard: { ok: false, failed: [reason], counts: {} } } }
    }
    katedra = paper.manuscript
    extras = { plan: paper.approvedPlan, passages: paper.passages, chapterPassages: paper.chapterPassages, citationStyle: paper.citationStyle, chapters: paper.chapters, citationChecks: paper.citationChecks }
    entry.planOrigin = paper.planOrigin
    mkdirSync(join(outDir, 'rukopisi'), { recursive: true })
    writeFileSync(join(outDir, 'rukopisi', `${c.id}.json`), JSON.stringify(katedra, null, 1))
  }

  // Plan i odlomci iz pisanja: pokrivenost po poglavlju mjeri se istom građom koju su poglavlja dobila.
  const hard = lib.runHardChecks(await auditManuscript(lib, entry, katedra), c, spec, exclusion, extras)
  entry.hard = hardEntry(hard)
  if (abstracts) entry.abstractComparison = lib.compareAbstract(katedra.sections, c.repository.urn, abstracts[c.id])
  const original = loadOriginal(originalsDir, c)
  if (!original || original.error) return { entry: { ...entry, status: 'preskoceno', reason: original?.error ?? 'nema izvornika (dostavi <id>.pdf ili .txt u --originals)' } }
  const sim = lib.compareToOriginal(katedra.sections.map((s) => s.text).join('\n'), original.sections.map((s) => s.text).join('\n'))
  entry.similarity = { body: compareBody(lib, katedra, original), pdfRange: original.pdfRange, coverage: sim.coverage, longestRun: sim.longestRun, flagged: sim.flagged, reasons: sim.reasons }

  // Sudac: dva prolaza (zamijenjeni položaji), uloga final_review po routeru
  const criteria = lib.JUDGE_CRITERIA
  const instruction = lib.buildPairwiseInstruction(criteria)
  const asks = [['sud-1', katedra, original], ['sud-2', original, katedra]].map(([step, a, b]) => fileProvider.call({ caseId: c.id, step, role: 'final_review', messages: lib.buildPairwisePrompt({ instruction, a, b }) }))
  const waiting = asks.map((r, i) => (r.status === 'ceka' ? `sud-${i + 1}` : null)).filter(Boolean)
  if (waiting.length) return pending(`čeka odgovore: ${waiting.join(', ')}`, waiting)
  const pairwise = lib.pairwiseFromRaw(asks[0].answer.text, asks[1].answer.text, katedra, original, criteria)
  for (const r of asks) steps.push({ step: r.answer.pick.role, role: 'final_review', model: r.answer.pick.model, usd: lib.listPriceUsd(r.answer.pick.model, r.answer.usage), usageEstimated: r.answer.usageEstimated, independence: r.answer.pick.independence })
  entry.judgeModel = asks[0].answer.pick.model
  entry.judgeIndependence = asks[0].answer.pick.independence
  entry.pairwise = { ok: pairwise.ok, tally: pairwise.tally, lostCriteria: pairwise.criteria.filter((x) => x.final === 'original').map((x) => x.criterion), tiedCriteria: pairwise.criteria.filter((x) => x.final === 'tie').map((x) => x.criterion), positionBiased: pairwise.positionBiased, errors: pairwise.errors, criteria: pairwise.criteria }
  entry.status = 'izmjereno'
  entry.models = [...new Set(steps.map((s) => `${s.role}:${s.model}`))]
  const usd = steps.reduce((n, s) => n + (s.usd ?? 0), 0)
  guard.add(usd)
  entry.cost = { usd, basis: lib.COST_BASIS_FILES, estimatedTokens: steps.some((s) => s.usageEstimated), seconds: null }
  const outcome = { caseId: c.id, measured: true, hardOk: hard.ok, similarityFlagged: sim.flagged, pairwiseOk: pairwise.ok, tally: pairwise.tally, lostCriteria: entry.pairwise.lostCriteria, tiedCriteria: entry.pairwise.tiedCriteria }
  return { entry, outcome }
}

main().catch((e) => { console.error(e); process.exit(2) })
