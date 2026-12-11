#!/usr/bin/env node
// Vrata za promjenu modela ili prompta: usporedi dva izvješća i padni (izlaz 1) na regresiju.
//   node scripts/evals/compare.mjs <osnovica.json> <kandidat.json> [--threshold=0.05] [--overall=0.03] [--per-case=0.15] [--json]
// Izlaz: 0 prolaz, 1 regresija, 2 neispravna uporaba ili izvješća.
import { readFileSync } from 'node:fs'
import { compareReports, formatComparison } from './compare-core.mjs'

const args = process.argv.slice(2)
const files = args.filter((arg) => !arg.startsWith('--'))
const opt = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1]
if (files.length !== 2) {
  console.error('Uporaba: node scripts/evals/compare.mjs <osnovica.json> <kandidat.json> [--threshold=0.05] [--overall=0.03] [--per-case=0.15] [--json]')
  process.exit(2)
}
const num = (name) => {
  const raw = opt(name)
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > 1) { console.error(`Neispravan prag --${name}=${raw}`); process.exit(2) }
  return value
}
let base, candidate
try {
  base = JSON.parse(readFileSync(files[0], 'utf8'))
  candidate = JSON.parse(readFileSync(files[1], 'utf8'))
} catch (error) {
  console.error(`Izvješće se ne može pročitati: ${error.message}`)
  process.exit(2)
}
for (const [name, report] of [['osnovica', base], ['kandidat', candidate]]) {
  if (!report?.summary?.dimensions) { console.error(`Izvješće (${name}) nema summary.dimensions; pokreni run.mjs s --manuscripts.`); process.exit(2) }
}
const result = compareReports(base, candidate, { dimension: num('threshold'), overall: num('overall'), perCase: num('per-case') })
if (args.includes('--json')) console.log(JSON.stringify(result, null, 2))
else process.stdout.write(formatComparison(result, { base: base.label, candidate: candidate.label }))
process.exit(result.ok ? 0 : 1)
