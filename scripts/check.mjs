#!/usr/bin/env node
// Katedra check runner: one command for local, Claude, Codex and CI.
//   node scripts/check.mjs            fast: only what the branch diff touches
//   node scripts/check.mjs --full     every merge gate (audit, tsc, strict, lint, test, build)
//   flags: --only=tsc,lint  --skip=build  --dry  --base=<ref>  --serial
// Prints one line per gate; full output goes to .check-logs/<gate>.log and
// only the tail of a failing gate is printed (keeps agent context small).
import { spawn, execSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { freemem } from 'node:os'

const args = process.argv.slice(2)
const flag = name => args.includes('--' + name)
const opt = name => args.find(a => a.startsWith('--' + name + '='))?.split('=')[1]
const FULL = flag('full')
const CI = !!process.env.CI
const LOGS = '.check-logs'
const GB = 1024 ** 3
const free = () => freemem() / GB
const sh = cmd => execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

if (!CI && !flag('dry') && free() < 2) {
  console.log('STOP slobodni RAM ' + free().toFixed(1) + ' GB < 2 GB; zatvori procese pa ponovi.')
  process.exit(2)
}

const CODE = /\.(m?[jt]sx?|cjs)$/
const CONFIG = /^(package(-lock)?\.json|vitest\.config\.ts|tsconfig[^/]*\.json|next\.config\.mjs|eslint\.config\.mjs)$/

function changedFiles() {
  const base = opt('base') || (() => { try { return sh('git merge-base origin/master HEAD') } catch { return 'HEAD' } })()
  const list = [
    sh('git diff --name-only ' + base),
    sh('git ls-files --others --exclude-standard'),
  ].join('\n').split('\n').map(s => s.trim()).filter(Boolean)
  return [...new Set(list)]
}

const strictFiles = JSON.parse(readFileSync('tsconfig.strict.json', 'utf8')).include
const npx = 'npx --no-install '
const gates = []
const add = (name, cmd, heavy = false) => gates.push({ name, cmd, heavy })

if (FULL) {
  add('audit', 'npm audit --omit=dev --audit-level=high')
  add('tsc', npx + 'tsc --noEmit', true)
  add('strict', npx + 'tsc --project tsconfig.strict.json --noEmit')
  add('lint', npx + 'eslint --cache --cache-location node_modules/.cache/eslint/', true)
  add('test', npx + 'vitest run' + (CI ? '' : ' --maxWorkers=2'), true)
  add('build', 'npm run build', true)
} else {
  const files = changedFiles()
  const touched = files.filter(f => CODE.test(f))      // incl. deleted: still triggers tsc/tests
  const code = touched.filter(f => existsSync(f))      // only existing files go to eslint/vitest
  const config = files.some(f => CONFIG.test(f)) || touched.length > code.length
  console.log('fast: ' + files.length + ' promijenjenih datoteka, ' + code.length + ' kod' + (config ? ', config promijenjen' : ''))
  if (touched.length || config) add('tsc', npx + 'tsc --noEmit', true)
  if (config || strictFiles.some(f => files.includes(f))) add('strict', npx + 'tsc --project tsconfig.strict.json --noEmit')
  if (code.length) add('lint', npx + 'eslint --cache --cache-location node_modules/.cache/eslint/ ' + code.map(q).join(' '))
  if (config) add('test', npx + 'vitest run --maxWorkers=2', true)
  else if (code.length) add('test', npx + 'vitest related --run --passWithNoTests --maxWorkers=2 ' + code.map(q).join(' '), true)
  if (files.some(f => f.startsWith('.github/workflows/'))) add('workflow-test', npx + 'vitest run --maxWorkers=2 scripts/academic-suite-browser-e2e-workflow.test.js')
  if (!gates.length) { console.log('OK nista za provjeriti (samo docs/ostalo)'); process.exit(0) }
}

function q(s) { return '"' + s.replace(/"/g, '\\"') + '"' }

const only = opt('only')?.split(',')
const skip = opt('skip')?.split(',') || []
const plan = gates.filter(g => (!only || only.includes(g.name)) && !skip.includes(g.name))

if (flag('dry')) { for (const g of plan) console.log('plan ' + g.name + ': ' + g.cmd); process.exit(0) }
mkdirSync(LOGS, { recursive: true })

function run(g) {
  return new Promise(resolve => {
    const t = Date.now()
    const log = createWriteStream(LOGS + '/' + g.name + '.log')
    const p = spawn(g.cmd, { shell: true, env: { ...process.env, FORCE_COLOR: '0' } })
    let tail = ''
    const keep = d => { log.write(d); tail = (tail + d).slice(-6000) }
    p.stdout.on('data', keep); p.stderr.on('data', keep)
    p.on('close', code => {
      log.end()
      const s = Math.round((Date.now() - t) / 1000)
      if (code === 0) console.log('OK   ' + g.name.padEnd(14) + s + 's')
      else {
        console.log('FAIL ' + g.name.padEnd(14) + s + 's  -> ' + LOGS + '/' + g.name + '.log')
        console.log(tail.split('\n').filter(l => l.trim()).slice(-30).map(l => '  | ' + l).join('\n'))
      }
      resolve(code === 0)
    })
  })
}

// Light gates run alongside one heavy gate; heavy gates run one at a time locally
// (16 GB laptop). In CI, or with --parallel and >=6 GB free, everything runs at once.
const t0 = Date.now()
let ok = true
const allParallel = !flag('serial') && (CI || (flag('parallel') && free() >= 6))
if (allParallel) ok = (await Promise.all(plan.map(run))).every(Boolean)
else {
  const light = plan.filter(g => !g.heavy)
  const heavy = plan.filter(g => g.heavy)
  const lightDone = flag('serial') ? Promise.resolve(true) : Promise.all(light.map(run)).then(r => r.every(Boolean))
  if (flag('serial')) for (const g of light) ok = (await run(g)) && ok
  for (const g of heavy) {
    if (!CI && free() < 2) { console.log('STOP RAM < 2 GB prije ' + g.name); ok = false; break }
    ok = (await run(g)) && ok
    if (!ok && !flag('keep-going')) break
  }
  ok = (await lightDone) && ok
}
console.log((ok ? 'PASS' : 'FAIL') + ' ukupno ' + Math.round((Date.now() - t0) / 1000) + 's')
process.exit(ok ? 0 : 1)
