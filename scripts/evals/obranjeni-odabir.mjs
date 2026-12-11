#!/usr/bin/env node
// Automatski odabir obranjenih radova iz hrvatskih repozitorija preko OAI-PMH (samo metapodaci; PDF se ne skida).
//   node scripts/evals/obranjeni-odabir.mjs [--base=https://dabar.srce.hr/oai] [--prefix=oai_dc] [--set=<setSpec>] [--from=YYYY-MM-DD]
//        [--per-cell=5] [--max-pages=50] [--delay-ms=1000] [--out=evals/obranjeni-out/odabrano] [--pack=public/katedra-pack.json]
//        [--statuses=verified,partial] [--priority=verified] [--fixtures=<mapa s *.xml>]
// Dabar: bazni URL https://dabar.srce.hr/oai (re3data.org, zapis r3d100013510). Skup (set) i prefiks nisu u dokumentaciji
// Srca: oai_dc je obvezan protokolom OAI-PMH 2.0; skupove pogledaj s ?verb=ListSets. ZIR (NSK) OAI-PMH nije potvrden: --base
// se ne pogada. Sandbox moze blokirati ove hostove; skripta radi i nad snimljenim XML-om (--fixtures).
// Izlaz: 0 u redu, 2 neispravna uporaba ili mrezna greska. Slucajevi nose needsReview: tema i pitanje se prepisuju rucno.
import { build } from 'esbuild'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const args = process.argv.slice(2)
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined)

async function loadLib() {
  const dir = mkdtempSync(join(tmpdir(), 'katedra-odabir-'))
  const outfile = join(dir, 'lib.mjs')
  await build({ entryPoints: [join(ROOT, 'lib/quality/obranjeni/index.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile, logLevel: 'silent', tsconfig: join(ROOT, 'tsconfig.json') })
  return import(pathToFileURL(outfile).href)
}

async function* pagesFromNetwork(lib) {
  const base = opt('base', 'https://dabar.srce.hr/oai')
  const maxPages = Number(opt('max-pages', '50'))
  const delay = Number(opt('delay-ms', '1000'))
  let token = null
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(base)
    url.searchParams.set('verb', 'ListRecords')
    if (token) url.searchParams.set('resumptionToken', token)
    else {
      url.searchParams.set('metadataPrefix', opt('prefix', 'oai_dc'))
      if (opt('set')) url.searchParams.set('set', opt('set'))
      if (opt('from')) url.searchParams.set('from', opt('from'))
    }
    const res = await fetch(url, { headers: { 'user-agent': 'katedra-evals/1.0 (interno mjerenje kvalitete)' } })
    if (!res.ok) throw new Error(`OAI-PMH ${res.status} za ${url.origin}${url.pathname}`)
    const parsed = lib.parseOaiPage(await res.text())
    if (parsed.error) throw new Error(`OAI-PMH greška: ${parsed.error}`)
    yield parsed
    if (!parsed.resumptionToken) return
    token = parsed.resumptionToken
    await new Promise((r) => setTimeout(r, delay))
  }
}

function* pagesFromFixtures(lib, dir) {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.xml')).sort()) yield lib.parseOaiPage(readFileSync(join(dir, f), 'utf8'))
}

async function main() {
  const lib = await loadLib()
  const pack = JSON.parse(readFileSync(resolve(ROOT, opt('pack', 'public/katedra-pack.json')), 'utf8'))
  const statuses = list(opt('statuses'))
  const priority = list(opt('priority')) ?? ['verified']
  const perCell = Number(opt('per-cell', '5'))
  const profiles = lib.matrixProfiles(pack.profiles, statuses)
  const fixtures = opt('fixtures')
  const records = []
  try {
    const source = fixtures ? pagesFromFixtures(lib, resolve(ROOT, fixtures)) : pagesFromNetwork(lib)
    for await (const page of source) records.push(...page.records)
  } catch (error) {
    console.error(`Dohvat nije uspio: ${error.message}. Pokreni skriptu na stroju s pristupom repozitoriju ili koristi --fixtures.`)
    process.exit(2)
  }
  const sel = lib.selectCases(records, pack.units, profiles, { perCell, repositoryName: fixtures ? 'fixture' : 'Dabar' })
  const out = resolve(ROOT, opt('out', 'evals/obranjeni-out/odabrano'))
  mkdirSync(out, { recursive: true })
  for (const c of sel.cases) writeFileSync(join(out, `${c.id}.json`), JSON.stringify(c, null, 2) + '\n')
  const coverage = lib.coverageFromCounts(profiles, sel.perProfile, { priority, target: perCell })
  const md = [
    '# Pokrivenost matrice obranjenim radovima', '',
    `Zapisa pročitano: ${records.length}. Slučajeva odabrano: ${sel.cases.length}. Nepreslikano: ${sel.unmapped}. Preskočeno: bez otvorenog pristupa ${sel.skipped.notOpenAccess}, bez poveznice ${sel.skipped.noPdfLink}, bez vrste rada ${sel.skipped.noType}, obrisano ${sel.skipped.deleted}.`,
    `Ćelija ukupno: ${coverage.cellsTotal}. S ${perCell} radova: ${coverage.cellsWithTarget}. Bez dovoljno obranjenih radova u repozitorijima: ${coverage.cellsMissingTheses}.`, '',
    '| Profil | Status profila | Pronađeno | Nedostaje | Stanje |', '|---|---|---|---|---|',
    ...coverage.cells.map((c) => `| ${c.profileId} | ${c.profileStatus} | ${c.found} | ${c.missing} | ${c.missing === 0 ? 'spremno za mjerenje' : 'nema podataka'} |`),
  ].join('\n') + '\n'
  writeFileSync(join(out, '_pokrivenost.md'), md)
  writeFileSync(join(out, '_pokrivenost.json'), JSON.stringify({ records: records.length, selected: sel.cases.length, unmapped: sel.unmapped, skipped: sel.skipped, coverage }, null, 1))
  console.error(`Odabrano ${sel.cases.length} slučajeva u ${out}; ćelija s ${perCell} radova: ${coverage.cellsWithTarget} od ${coverage.cellsTotal}.`)
}

main().catch((e) => { console.error(e); process.exit(2) })
