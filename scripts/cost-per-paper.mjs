#!/usr/bin/env node
// Deterministicka procjena troska po radu (seminarski, zavrsni, diplomski): po ulozi sa zadanim
// modelom i usporedba "sve na jednom modelu". Pretpostavke: lib/server/ai/cost-estimate.ts.
//   node scripts/cost-per-paper.mjs [--at=YYYY-MM-DD] [--json]
import { createJiti } from 'jiti'

const args = process.argv.slice(2)
const atArg = args.find((arg) => arg.startsWith('--at='))?.slice(5)
const at = atArg ? new Date(`${atArg}T12:00:00Z`) : new Date()
if (Number.isNaN(at.getTime())) {
  console.error('Neispravan --at datum (YYYY-MM-DD).')
  process.exit(2)
}

const jiti = createJiti(import.meta.url)
const { estimateAllPapers, PAPER_TYPES, TOKENS_PER_WORD } = await jiti.import('../lib/server/ai/cost-estimate.ts')
const estimates = estimateAllPapers(at)

if (args.includes('--json')) {
  console.log(JSON.stringify(estimates, null, 2))
  process.exit(0)
}

const money = (value) => `$${value.toFixed(3)}`
const pad = (value, width) => String(value).padEnd(width)
const lpad = (value, width) => String(value).padStart(width)

console.log(`Procjena troška po radu (cijene na dan ${estimates[0].at}, ${TOKENS_PER_WORD} tokena/riječ, bez cache popusta)\n`)
console.log(`${pad('Vrsta rada', 16)}${pad('Uloga', 14)}${pad('Model', 20)}${lpad('Ulaz tok.', 11)}${lpad('Izlaz tok.', 12)}${lpad('USD', 10)}`)
for (const estimate of estimates) {
  const words = PAPER_TYPES[estimate.type].bodyWords.toLocaleString('hr-HR')
  for (const [index, row] of estimate.byRole.entries()) {
    const label = index === 0 ? `${estimate.label}` : index === 1 ? `(${words} rij.)` : ''
    console.log(`${pad(label, 16)}${pad(row.role, 14)}${pad(row.model, 20)}${lpad(row.inputTokens, 11)}${lpad(row.outputTokens, 12)}${lpad(money(row.usd), 10)}`)
  }
  console.log(`${pad('', 16)}${pad('UKUPNO', 34)}${lpad('', 23)}${lpad(money(estimate.routedUsd), 10)}`)
  console.log(`${pad('', 16)}jedinice: danas ${estimate.legacyUnits}, novo ${estimate.routedUnits}; USD po 1M jedinica ${estimate.usdPerMillionUnits.toFixed(2)} (kalibracija 3.00)\n`)
}

const models = estimates[0].allOnModel.map((row) => row.model)
console.log('Usporedba: cijeli rad na jednom modelu (USD)')
console.log(`${pad('Model', 20)}${estimates.map((estimate) => lpad(estimate.label, 16)).join('')}`)
for (const model of models) {
  console.log(`${pad(model, 20)}${estimates.map((estimate) => lpad(money(estimate.allOnModel.find((row) => row.model === model).usd), 16)).join('')}`)
}
