#!/usr/bin/env node
// Regenerira zahtjeve datoteke-nacina za jedan slucaj u SCRATCH kopiji i ispisuje tablicu stanja (bez poziva modela, bez mreze).
// Izvorna izlazna mapa (--out) se nikad ne pise: iz nje se kopiraju samo izvori/<id>*.json i odgovori/<id>/*.txt, a zahtjevi se
// grade ispocetka pravim kodom writing-enginea (scripts/evals/obranjeni.mjs --provider=datoteke). Postojeci odgovori se koriste kakvi jesu.
//   node scripts/quality/regenerate-test-rad.mjs --out=<izlazna mapa test-rada> [--case=fpzg-populizam-2024] [--cases=<mapa slucajeva>]
//        [--scratch=<prazna mapa>] [--puni-tekst=0] [--json]
// Izlaz: 0 u redu, 2 neispravna uporaba ili neuspjela regeneracija (npr. scratch unutar izvorne mape).
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** Je li `inner` isti put kao `outer` ili unutar njega. */
export function isInside(inner, outer) {
  const rel = relative(resolve(outer), resolve(inner))
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..')
}

/** Scratch ne smije biti izvorna mapa, unutar nje ni njezin roditelj (tada bi kopiranje pisalo preko izvornika). */
export function assertScratchSafe(scratch, original) {
  if (isInside(scratch, original) || isInside(original, scratch)) throw new Error(`scratch (${scratch}) se preklapa s izvornom izlaznom mapom (${original}); izvornik se nikad ne pise.`)
}

/** Otisak mape (relativni put, velicina, mtime) za dokaz da izvornik nije diran. */
export function fingerprint(dir) {
  const out = []
  const walk = (d) => {
    if (!existsSync(d)) return
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else out.push(`${relative(dir, p)}:${st.size}:${st.mtimeMs}`)
    }
  }
  walk(dir)
  return out
}

/** Prvo istrazivacko pitanje (do upitnika) iz teksta uvoda; null kad ga nema. */
export function researchQuestionFrom(text) {
  const m = /pitanj[^?]{0,600}\?/iu.exec(String(text ?? ''))
  if (!m) return null
  const q = /(?:glasi|je)\s*:\s*([^?]+\?)/iu.exec(m[0])
  return norm(q ? q[1] : m[0])
}

/** Brief je pun kad sadrzi kraj pitanja zajedno s upitnikom (skraceni brief staje na prvoj tocki iza godine). */
export function briefHasFullQuestion(brief, expected) {
  if (!expected) return null
  const tail = norm(expected).replace(/\?$/, '').slice(-40)
  return norm(brief).includes(`${tail}?`)
}

export function hasOutline(brief) {
  const m = /OUTLINE:\s*\n([^\n]*)/u.exec(brief)
  return Boolean(m && m[1].trim() && !/outline izostavljen/i.test(m[1]))
}

export function hasPlan(brief, planChapter) {
  if (/PLAN POGLAVLJA|PLAN RADA|PLAN:/u.test(brief)) return true
  const snippet = norm(planChapter?.content).slice(0, 40)
  return snippet.length >= 20 && norm(brief).includes(snippet)
}

export function hasFacultyLayer(brief, overlay) {
  if (!overlay) return false
  const probes = [overlay.houseStyle?.[0], overlay.writingRules?.[0], overlay.label].filter(Boolean).map((s) => norm(s).slice(0, 40))
  return probes.some((p) => p.length >= 12 && norm(brief).includes(p))
}

/** Izvori u promptu bez sažetka i odlomaka: redak je označen "samo metapodaci" ili iza njega nema uvučenog retka građe. */
export function metadataOnlyLines(brief) {
  const lines = brief.split('\n')
  let n = 0
  lines.forEach((line, i) => {
    if (!/^\[I\d+\]/u.test(line)) return
    if (/samo metapodaci/iu.test(line) || !/^\s+\S/u.test(lines[i + 1] ?? '')) n += 1
  })
  return n
}

export function styleSummary(report) {
  const ids = {}
  for (const f of report.findings) ids[f.id] = (ids[f.id] ?? 0) + 1
  const top = Object.entries(ids).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => `${id}${n > 1 ? `x${n}` : ''}`)
  return { hard: report.counts.HARD, signal: report.counts.SIGNAL, top }
}

/** Poglavlje plana za korak `poglavlje-NN`: po naslovu iz briefa (dio N/M "Naslov"), inace po redu bez literature i sazetka. */
export function planChapterFor(step, brief, plan) {
  if (!plan) return null
  const byTitle = /dio \d+\/\d+ "([^"]+)"/u.exec(brief)?.[1]
  const hit = byTitle ? plan.chapters.find((c) => norm(c.title) === norm(byTitle)) : null
  if (hit) return hit
  const n = Number(/poglavlje-(\d+)/.exec(step)?.[1])
  const drafted = plan.chapters.filter((c) => !['literatura', 'sazetak', 'summary'].includes(c.role))
  return Number.isFinite(n) ? drafted[n - 1] ?? null : null
}

async function loadLib() {
  const dir = mkdtempSync(join(tmpdir(), 'katedra-regen-'))
  const outfile = join(dir, 'lib.mjs')
  const entry = [
    `export { parsePlan, pipelineSourceFromCandidate, resolveFacultyOverlay, applyExclusion, exclusionOf, validateObranjeniCase } from './lib/quality/obranjeni/index.ts'`,
    `export { checkStyle } from './lib/quality/style/index.ts'`,
    `export { chapterEvidence } from './lib/server/writing-engine/evidence-coverage.ts'`,
  ].join('\n')
  await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile, logLevel: 'silent', tsconfig: join(ROOT, 'tsconfig.json') })
  return import(pathToFileURL(outfile).href)
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

/** Stanje slucaja iz regeneriranih zahtjeva i postojecih odgovora; sve ostalo je ciste funkcije gore. */
export function analyse({ lib, testCase, scratch }) {
  const id = testCase.id
  const reqDir = join(scratch, 'zahtjevi', id)
  const ansDir = join(scratch, 'odgovori', id)
  const answer = (name) => (existsSync(join(ansDir, `${name}.txt`)) ? readFileSync(join(ansDir, `${name}.txt`), 'utf8') : null)
  const planText = answer('plan')
  const parsed = planText ? lib.parsePlan(planText, { workType: testCase.workType }) : null
  const plan = parsed?.ok ? parsed.plan : null
  const overlay = lib.resolveFacultyOverlay({ unitId: testCase.unitId ?? testCase.profileUnitId ?? '' })
  const candidates = existsSync(join(scratch, 'izvori', `${id}.json`)) ? readJson(join(scratch, 'izvori', `${id}.json`)) : []
  const kept = lib.applyExclusion(candidates, lib.exclusionOf(testCase)).kept
  const sources = kept.map((c) => {
    const s = lib.pipelineSourceFromCandidate(c)
    return { id: s.id, title: s.title, authors: s.authors, year: s.year, urlOrDoi: s.doi ?? s.url, venue: s.venue, type: s.type, abstract: s.abstract, origin: s.origin, verified: s.verified }
  })
  const evidenceOf = (chapter) => lib.chapterEvidence({ title: chapter.title, content: chapter.content, pages: chapter.pages, sources: chapter.sources }, sources, [])
  const levels = sources.map((s) => lib.chapterEvidence({ title: 'x', sources: [s.id] }, sources, []).planned[0]?.level)
  const intro = answer('poglavlje-01')
  const expectedRq = researchQuestionFrom(intro) ?? norm(plan?.question) ?? norm(testCase.researchQuestion)

  const steps = existsSync(reqDir) ? readdirSync(reqDir).filter((f) => /^poglavlje-\d+\.json$/.test(f)).sort().map((f) => f.replace(/\.json$/, '')) : []
  const rows = steps.map((step) => {
    const request = readJson(join(reqDir, `${step}.json`))
    const brief = request.messages.map((m) => m.content).join('\n')
    const chapter = planChapterFor(step, brief, plan)
    const isIntro = /dio 1\/\d+/.test(brief) || /^uvod/i.test(chapter?.title ?? '')
    const text = answer(step)
    return {
      step, title: chapter?.title ?? '?',
      fullQuestion: isIntro ? 'n/p' : briefHasFullQuestion(brief, expectedRq),
      outline: hasOutline(brief), plan: hasPlan(brief, chapter), faculty: hasFacultyLayer(brief, overlay),
      metadataLines: metadataOnlyLines(brief),
      verdict: chapter ? evidenceOf(chapter).verdict : null,
      style: text ? styleSummary(lib.checkStyle(text)) : null,
    }
  })
  return {
    caseId: id, expectedQuestion: expectedRq, planOk: Boolean(plan), sources: sources.length,
    metadataOnlySources: levels.filter((l) => l === 'metapodaci').length,
    rows,
    coverage: plan ? plan.chapters.filter((c) => c.role !== 'literatura').map((c) => { const e = evidenceOf(c); return { title: c.title, verdict: e.verdict, recommendedWords: e.recommendedWords, toRead: e.toRead.length } }) : [],
  }
}

const yn = (v) => (v === null ? '-' : v === 'n/p' ? 'n/p' : v ? 'da' : 'NE')

export function renderTable(result, notes = []) {
  const L = [`# Regeneracija zahtjeva: ${result.caseId}`, '']
  for (const n of notes) L.push(n)
  if (notes.length) L.push('')
  L.push(`Plan odgovora: ${result.planOk ? 'čitljiv' : 'NEMA (plan.txt nedostaje ili nije čitljiv)'}. Izvora nakon izuzeća: ${result.sources}, od toga samo s metapodacima: ${result.metadataOnlySources}.`, '')
  L.push('| Korak | Poglavlje | Puno RQ u briefu | Outline | Plan | Sloj fakulteta | Izvora u promptu samo s metapodacima | Pokrivenost | Stil postojećeg odgovora (HARD/SIGNAL) |', '|---|---|---|---|---|---|---|---|---|')
  for (const r of result.rows) {
    L.push(`| ${r.step} | ${r.title} | ${yn(r.fullQuestion)} | ${yn(r.outline)} | ${yn(r.plan)} | ${yn(r.faculty)} | ${r.metadataLines} | ${r.verdict ?? '-'} | ${r.style ? `${r.style.hard}/${r.style.signal}${r.style.top.length ? ` (${r.style.top.join(', ')})` : ''}` : 'nema odgovora'} |`)
  }
  if (!result.rows.length) L.push('| - | nema zahtjeva za poglavlja (plan ili izvori čekaju) | - | - | - | - | - | - | - |')
  L.push('', 'Presuda pokrivenosti po poglavlju plana (bez punog teksta):', '')
  L.push('| Poglavlje plana | Presuda | Preporučeni opseg | Izvora za pročitati |', '|---|---|---|---|')
  for (const c of result.coverage) L.push(`| ${c.title} | ${c.verdict} | ${c.recommendedWords ?? '-'} | ${c.toRead} |`)
  if (!result.coverage.length) L.push('| - | nema plana | - | - |')
  L.push('', 'Očekivano istraživačko pitanje (iz uvoda, inače plana, inače slučaja): ' + (result.expectedQuestion || '(nepoznato)'))
  return L.join('\n') + '\n'
}

export function prepareScratch({ out, scratch, id, casesDir }) {
  assertScratchSafe(scratch, out)
  mkdirSync(join(scratch, 'izvori'), { recursive: true })
  mkdirSync(join(scratch, 'cases'), { recursive: true })
  const srcDir = join(out, 'izvori')
  if (existsSync(srcDir)) for (const f of readdirSync(srcDir)) if (f === `${id}.json` || f === `${id}.pokrivenost.json`) cpSync(join(srcDir, f), join(scratch, 'izvori', f))
  const ansSrc = join(out, 'odgovori', id)
  if (existsSync(ansSrc)) {
    mkdirSync(join(scratch, 'odgovori', id), { recursive: true })
    for (const f of readdirSync(ansSrc)) if (/\.(txt|usage\.json)$/.test(f) && !/\.(zastarjelo|staro)$/.test(f)) cpSync(join(ansSrc, f), join(scratch, 'odgovori', id, f))
  }
  // Provjera dosljednosti plana (npr. neraspoređeni izvori) smije tražiti promjenu koju stariji test-rad nije imao. Tada
  // vrijedi postojeći plan: bez toga bi tok stao na "plan-popravak", a zahtjevi za poglavlja ne bi nastali. Samo u scratchu.
  const answers = join(scratch, 'odgovori', id)
  if (existsSync(join(answers, 'plan.txt')) && !existsSync(join(answers, 'plan-popravak.txt'))) cpSync(join(answers, 'plan.txt'), join(answers, 'plan-popravak.txt'))
  cpSync(join(casesDir, `${id}.json`), join(scratch, 'cases', `${id}.json`))
}

async function main() {
  const args = process.argv.slice(2)
  const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
  const out = opt('out') ? resolve(opt('out')) : null
  const id = opt('case', 'fpzg-populizam-2024')
  if (!out || !existsSync(out)) { console.error('Treba --out=<izlazna mapa test-rada> (postojeća).'); process.exit(2) }
  const casesDir = resolve(opt('cases', join(out, '..', 'cases')))
  if (!existsSync(join(casesDir, `${id}.json`))) { console.error(`Nema slučaja ${join(casesDir, `${id}.json`)} (--cases=).`); process.exit(2) }
  const scratch = resolve(opt('scratch', mkdtempSync(join(tmpdir(), 'katedra-regen-scratch-'))))
  const before = fingerprint(out)
  try { prepareScratch({ out, scratch, id, casesDir }) } catch (e) { console.error(e.message); process.exit(2) }

  const run = spawnSync(process.execPath, [join(ROOT, 'scripts/evals/obranjeni.mjs'), '--provider=datoteke', `--cases=${join(scratch, 'cases')}`, `--only=${id}`, `--out=${scratch}`, `--puni-tekst=${opt('puni-tekst', '0')}`, '--label=regen'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env } })
  if (run.status === 2 || run.status === null) { console.error(run.stderr || 'obranjeni.mjs nije uspio'); process.exit(2) }

  const lib = await loadLib()
  const raw = readJson(join(scratch, 'cases', `${id}.json`))
  const validation = lib.validateObranjeniCase(raw)
  if (!validation.ok) { console.error(`Neispravan slučaj: ${validation.errors.join(' ')}`); process.exit(2) }
  const pack = readJson(join(ROOT, 'public/katedra-pack.json'))
  const profile = pack.profiles.find((p) => p.id === validation.value.profileId)
  const result = analyse({ lib, testCase: { ...validation.value, unitId: profile?.unitId ?? '' }, scratch })

  const after = fingerprint(out)
  if (JSON.stringify(before) !== JSON.stringify(after)) { console.error('GREŠKA: izvorna izlazna mapa je promijenjena tijekom regeneracije.'); process.exit(2) }
  const notes = [`Scratch: ${scratch} (izvornik ${out} nije diran). Puni tekst: ${opt('puni-tekst', '0') === '0' ? 'isključen, pokrivenost bez odlomaka' : `do ${opt('puni-tekst')} izvora iz predmemorije`}. Bez poziva modela.`]
  if (args.includes('--json')) writeFileSync(join(scratch, 'regen-tablica.json'), JSON.stringify(result, null, 1))
  process.stdout.write(renderTable(result, notes))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e); process.exit(2) })
