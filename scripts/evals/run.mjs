#!/usr/bin/env node
// Mjerenje kvalitete pisanja. Bez zastavica nema poziva modela: za svaki slučaj iz evals/cases gradi
// prompte serverskog stroja i provjerava njihove invarijante. Uz --manuscripts <mapa|datoteka> pokreće
// determinističku rubriku nad rukopisima (<id slučaja>.json) i piše izvješće (JSON + markdown).
//   node scripts/evals/run.mjs [--cases=evals/cases] [--manuscripts=<put>] [--out=evals/reports] [--label=ime] [--only=id1,id2]
//   node scripts/evals/run.mjs --live --client=<modul>   (zaštićeno; v. TODO niže)
// Izlaz: 0 sve u redu, 1 neuspjela invarijanta, 2 neispravna uporaba, 3 nije implementirano.
import { build } from 'esbuild'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const args = process.argv.slice(2)
const opt = (name, fallback) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const flag = (name) => args.includes(`--${name}`)

if (flag('live')) {
  // TODO(kvaliteta): živi prolaz. Treba injektirani klijent (--client=<modul s default funkcijom
  // ({ messages, caseId, task }) => Promise<string>>) koji poziva davatelja kroz isti server-side put kao /api/chat,
  // lanac plan -> poglavlja -> sažetak, sklapanje rukopisa u evals/manuscripts/<id>.json pa rubrika. Do tada je zaštićeno.
  if (process.env.KATEDRA_EVALS_LIVE !== '1') {
    console.error('Živi prolaz je isključen: postavi KATEDRA_EVALS_LIVE=1 (troši novac na modelu i traži odobrenje vlasnika).')
    process.exit(2)
  }
  if (!opt('client')) {
    console.error('Živi prolaz traži --client=<modul> s injektiranim klijentom; ključevi se ne čitaju iz ovog skripta.')
    process.exit(2)
  }
  console.error('Živi prolaz još nije implementiran (v. TODO u scripts/evals/run.mjs).')
  process.exit(3)
}

async function loadEngine() {
  const dir = mkdtempSync(join(tmpdir(), 'katedra-evals-'))
  const outfile = join(dir, 'engine.mjs')
  const entry = [
    `export { buildTaskMessages } from './lib/server/writing-engine/index.ts'`,
    `export { parseWritingTaskRequest } from './lib/server/writing-engine/request.ts'`,
    `export { resolvePaperSpec } from './lib/server/writing-engine/paper-spec/index.ts'`,
    `export { resolveFacultyOverlay } from './lib/server/writing-engine/faculties/index.ts'`,
    `export { TASK_INPUT_CAP } from './lib/server/writing-engine/budget.ts'`,
    `export { DEFAULT_LEVEL } from './lib/agents/doctrine.ts'`,
    `export { runRubric } from './lib/quality/rubric.ts'`,
  ].join('\n')
  await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile, logLevel: 'silent', tsconfig: join(ROOT, 'tsconfig.json') })
  return import(pathToFileURL(outfile).href)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function loadCases(dir, only) {
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort()
  const cases = files.map((name) => ({ ...readJson(join(dir, name)), file: name }))
  return only ? cases.filter((item) => only.includes(item.id)) : cases
}

function manuscriptFor(path, id) {
  if (!path) return null
  const file = statSync(path).isDirectory() ? join(path, `${id}.json`) : path
  if (!existsSync(file)) return null
  if (!statSync(path).isDirectory() && basename(file, '.json') !== id) return null
  return readJson(file)
}

const KIND_BY_ROLE = { zakljucak: 'conclusion', literatura: 'references', sazetak: 'frontmatter', summary: 'frontmatter' }

function snapshotFor(testCase, spec) {
  const sections = spec.sections.filter((section) => section.wordTarget > 0).map((section, index) => ({
    id: `s${index + 1}`, title: section.title, kind: KIND_BY_ROLE[section.role] ?? 'chapter', text: '',
  }))
  return {
    title: testCase.title,
    workType: testCase.workType,
    sections,
    sources: testCase.sources.map((source) => ({ id: source.id, title: source.title, authors: source.authors, year: source.year, verified: Boolean(source.verified) })),
    meta: { citationStyle: testCase.citationStyle, unitId: testCase.unitId, ...(testCase.research ? { researchKind: testCase.research } : {}) },
  }
}

function check(list, name, ok, detail = '') {
  list.push({ name, ok: Boolean(ok), detail: ok ? '' : detail })
}

function invariantsFor(engine, testCase) {
  const out = []
  const overlay = engine.resolveFacultyOverlay({ unitId: testCase.unitId })
  const spec = engine.resolvePaperSpec({
    profile: null,
    discipline: testCase.discipline,
    workType: testCase.workType,
    topic: testCase.title,
    // Isti ulazi kao u engineu: izbor studenta i rad bez priloženih podataka; bez toga specifikacija i uputa mjere dva rada.
    research: testCase.research ?? null,
    hasData: false,
    level: engine.DEFAULT_LEVEL[testCase.workType],
    metaCitation: testCase.citationStyle || overlay?.citation,
    overlayStructure: overlay?.structure?.[testCase.workType],
    overlayWords: overlay?.wordRange?.[testCase.workType] ?? null,
    overlayMinSources: overlay?.minSources?.[testCase.workType] ?? null,
  })
  const expect = testCase.expect ?? {}
  if (expect.citationKey) check(out, 'spec: citatni dijalekt', spec.citation.key === expect.citationKey, `očekivano ${expect.citationKey}, dobiveno ${spec.citation.key}`)
  const roles = new Set(spec.sections.map((section) => section.role))
  for (const role of expect.requiredRoles ?? []) check(out, `spec: uloga ${role}`, roles.has(role), `nema dijela s ulogom ${role}`)
  if (expect.totalWords) check(out, 'spec: ukupni opseg u rasponu', spec.totalWords.target >= expect.totalWords.min && spec.totalWords.target <= expect.totalWords.max, `cilj ${spec.totalWords.target} izvan ${expect.totalWords.min} do ${expect.totalWords.max}`)

  if (expect.minSourcesAtLeast) check(out, 'spec: najmanji broj izvora', spec.minSources.total >= expect.minSourcesAtLeast, `${spec.minSources.total} < ${expect.minSourcesAtLeast}`)

  const snapshot = snapshotFor(testCase, spec)
  const build = (task) => {
    const parsed = engine.parseWritingTaskRequest({ projectId: `eval-${testCase.id}`, task, context: { manuscript: snapshot } })
    if (!parsed.ok) throw new Error(`zahtjev odbijen: ${parsed.error}`)
    const ctx = { ...parsed.value, profile: null, overlay }
    const first = engine.buildTaskMessages(parsed.value.task, ctx)
    const second = engine.buildTaskMessages(parsed.value.task, ctx)
    return { first, second }
  }
  const verify = (label, task, mustContain) => {
    let built
    try { built = build(task) } catch (error) {
      check(out, `${label}: prompt se gradi`, false, error.message)
      return null
    }
    const text = built.first.map((message) => message.content).join('\n')
    check(out, `${label}: prompt se gradi`, built.first.length >= 1 && text.length > 0)
    check(out, `${label}: determinističan`, JSON.stringify(built.first) === JSON.stringify(built.second), 'dva poziva daju različit prompt')
    check(out, `${label}: pod granicom ulaza`, text.length <= engine.TASK_INPUT_CAP, `${text.length} > ${engine.TASK_INPUT_CAP}`)
    check(out, `${label}: bez nerazriješenih vrijednosti`, !/\bundefined\b|\[object Object\]|\bNaN\b/.test(text), 'prompt sadrži undefined, NaN ili [object Object]')
    for (const [what, needle] of mustContain) check(out, `${label}: ${what}`, text.includes(needle), `nema "${needle}"`)
    return text
  }

  const planSections = spec.sections.filter((section) => section.wordTarget > 0)
  verify('plan', { kind: 'plan' }, [
    ['ukupni opseg iz specifikacije', `ukupno ${spec.totalWords.target} riječi`],
    ['citatni dijalekt', spec.citation.key],
    ['najmanji broj izvora', `NAJMANJE IZVORA: ${spec.minSources.total}`],
    ...planSections.map((section) => [`naslov "${section.title}"`, section.title]),
  ])
  const intro = snapshot.sections.find((section, index) => planSections[index]?.role === 'uvod')
  if (intro) {
    const introSpec = planSections.find((section) => section.role === 'uvod')
    verify('poglavlje uvod', { kind: 'chapter_draft', sectionId: intro.id }, [['opseg dijela iz specifikacije', `cilj oko ${introSpec.wordTarget} riječi`]])
  }
  return { spec, checks: out }
}

async function main() {
  const casesDir = resolve(ROOT, opt('cases', 'evals/cases'))
  const outDir = resolve(ROOT, opt('out', 'evals/reports'))
  const label = opt('label', 'offline')
  const only = opt('only')?.split(',').filter(Boolean)
  const manuscripts = opt('manuscripts') ? resolve(ROOT, opt('manuscripts')) : null
  const engine = await loadEngine()
  const cases = loadCases(casesDir, only)
  if (!cases.length) { console.error('Nema slučajeva.'); process.exit(2) }

  const report = { version: 1, label, mode: 'offline', generatedAt: new Date().toISOString(), cases: [], summary: {} }
  for (const testCase of cases) {
    const { spec, checks } = invariantsFor(engine, testCase)
    const entry = {
      id: testCase.id,
      spec: { citation: spec.citation.key, totalWords: spec.totalWords.target, sections: spec.sections.filter((s) => s.wordTarget > 0).map((s) => ({ title: s.title, role: s.role, words: s.wordTarget })), minSources: spec.minSources.total },
      invariants: checks,
    }
    const manuscript = manuscripts ? manuscriptFor(manuscripts, testCase.id) : null
    if (manuscript) {
      if (!manuscript.researchQuestion && testCase.researchQuestion) manuscript.researchQuestion = testCase.researchQuestion
      entry.rubric = engine.runRubric(manuscript, { spec })
    }
    report.cases.push(entry)
  }

  const dimensions = {}
  const sums = {}
  let overallSum = 0
  let measured = 0
  for (const entry of report.cases) {
    if (!entry.rubric) continue
    measured += 1
    overallSum += entry.rubric.overall
    for (const [dimension, score] of Object.entries(entry.rubric.scores)) {
      if (typeof score !== 'number') continue
      sums[dimension] ??= []
      sums[dimension].push(score)
    }
  }
  for (const [dimension, list] of Object.entries(sums)) dimensions[dimension] = Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 1000) / 1000
  const invariantFailures = report.cases.reduce((sum, entry) => sum + entry.invariants.filter((item) => !item.ok).length, 0)
  report.summary = {
    cases: report.cases.length,
    measuredCases: measured,
    invariantChecks: report.cases.reduce((sum, entry) => sum + entry.invariants.length, 0),
    invariantFailures,
    dimensions,
    overall: measured ? Math.round((overallSum / measured) * 1000) / 1000 : null,
  }
  if (manuscripts && !measured) { console.error('Rukopisi nisu pronađeni ni za jedan slučaj; rubrika nije mjerena.'); process.exitCode = 2 }

  mkdirSync(outDir, { recursive: true })
  const stem = `${label.replace(/[^\w.-]+/g, '_')}`
  writeFileSync(join(outDir, `${stem}.json`), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(outDir, `${stem}.md`), toMarkdown(report))
  console.log(`slučajeva ${report.summary.cases}, invarijante ${report.summary.invariantChecks - invariantFailures}/${report.summary.invariantChecks}, rubrika nad ${measured}; izvješće ${join(outDir, stem)}.{json,md}`)
  if (invariantFailures) {
    for (const entry of report.cases) for (const item of entry.invariants) if (!item.ok) console.error(`NEUSPJEH ${entry.id}: ${item.name} (${item.detail})`)
    process.exitCode = 1
  }
}

function toMarkdown(report) {
  const lines = [`# Izvješće kvalitete: ${report.label}`, '', `Način: ${report.mode}. Slučajeva: ${report.summary.cases}. Invarijante prompta: ${report.summary.invariantChecks - report.summary.invariantFailures}/${report.summary.invariantChecks}.`, '']
  if (report.summary.overall !== null) {
    lines.push(`Ukupna ocjena rubrike: ${report.summary.overall} (nad ${report.summary.measuredCases} rukopisa).`, '', '| dimenzija | prosjek |', '|---|---|')
    for (const [dimension, value] of Object.entries(report.summary.dimensions)) lines.push(`| ${dimension} | ${value} |`)
    lines.push('')
  } else lines.push('Rubrika nije mjerena (nema rukopisa). Informativno: ne ocjenjuje formu dokumenta, to radi samo Lekta.', '')
  for (const entry of report.cases) {
    lines.push(`## ${entry.id}`, '', `Spec: ${entry.spec.citation}, ${entry.spec.totalWords} riječi, najmanje ${entry.spec.minSources} izvora.`)
    const failed = entry.invariants.filter((item) => !item.ok)
    lines.push(failed.length ? `Neuspjele invarijante: ${failed.map((item) => `${item.name} (${item.detail})`).join('; ')}` : `Invarijante: sve ${entry.invariants.length} u redu.`)
    if (entry.rubric) {
      lines.push('', `Rubrika: ${entry.rubric.overall}`)
      for (const finding of entry.rubric.findings) lines.push(`- [${finding.severity}] ${finding.dimension}: ${finding.message}${finding.evidence ? ` (${finding.evidence})` : ''}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

main().catch((error) => { console.error(error); process.exit(2) })
