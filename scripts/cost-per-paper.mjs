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
const { CONSERVATIVE_TOKENS_PER_WORD, conservativeAssumptions, CONTEXT_CAP_TOKENS, estimateAllPapers, LEGACY_20K_ASSUMPTIONS, PAPER_TYPES, paperCalls, passCoverage, SOURCE_SCREEN_CANDIDATES, sourceScreenUsd, SUBCHAPTER_WORDS, TOKENS_PER_WORD, WEB_SEARCH_TYPICAL, webSearchRunCost } = await jiti.import('../lib/server/ai/cost-estimate.ts')
const estimates = estimateAllPapers(at)

if (args.includes('--json')) {
  console.log(JSON.stringify(estimates, null, 2))
  process.exit(0)
}

const money = (value) => `$${value.toFixed(3)}`
const pad = (value, width) => String(value).padEnd(width)
const lpad = (value, width) => String(value).padStart(width)

console.log(`Procjena troška po radu (cijene na dan ${estimates[0].at}, ${TOKENS_PER_WORD} tokena/riječ, kontekst do ${CONTEXT_CAP_TOKENS} tokena po pozivu, nacrt po potpoglavlju od ~${SUBCHAPTER_WORDS} riječi, bez cache popusta)\n`)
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

const before = estimateAllPapers(at, LEGACY_20K_ASSUMPTIONS)
console.log('\nPrije i poslije granice ulaza od 60.000 znakova (isti model troška, zadani modeli)')
console.log(`${pad('Vrsta rada', 16)}${lpad('USD 20k', 10)}${lpad('USD 60k', 10)}${lpad('Jed. 20k', 11)}${lpad('Jed. 60k', 11)}`)
for (const [index, estimate] of estimates.entries()) {
  console.log(`${pad(estimate.label, 16)}${lpad(money(before[index].routedUsd), 10)}${lpad(money(estimate.routedUsd), 10)}${lpad(before[index].routedUnits, 11)}${lpad(estimate.routedUnits, 11)}`)
}

const conservative = conservativeAssumptions()
// Probir izvora modelom (korak izvora u autopilotu, uloga checks): dio troska "checks" gore, ovdje izdvojen.
const screen = sourceScreenUsd(at)
const screenCalls = paperCalls('diplomski').filter((call) => call.task.startsWith('source_'))
console.log(`\nProbir izvora modelom (po radu, isti za svaku vrstu rada; ${SOURCE_SCREEN_CANDIDATES} kandidata, model ${screen.model})`)
const money4 = (value) => `$${value.toFixed(4)}`
for (const call of screenCalls) console.log(`${pad(call.task, 34)}${lpad(call.inputTokens, 11)}${lpad(call.outputTokens, 12)}${lpad(money4(screen.byTask[call.task]), 10)}`)
console.log(`${pad('UKUPNO probir', 34)}${lpad('', 23)}${lpad(money4(screen.usd), 10)} (ponovni pokušaj koraka izvora plaća probir ponovno)`)

// Web pretraga modelom (source_web_search): tokeni i naknada 10 USD na 1000 pretraga; jedan prolaz po koraku izvora.
const webRun = webSearchRunCost(at)
console.log(`\nWeb pretraga modelom (po prolazu koraka izvora, model ${webRun.model})`)
console.log(`${pad('Očekivano', 34)}${lpad(`${WEB_SEARCH_TYPICAL.searches} pretrage, ${WEB_SEARCH_TYPICAL.inputTokens} ul. tok.`, 34)} tokeni ${money4(webRun.typical.tokensUsd)} + pretrage ${money4(webRun.typical.feeUsd)} = ${money4(webRun.typical.usd)} (${webRun.typical.units} jed.)`)
console.log(`${pad('Najgore (rezervacija)', 34)}${lpad(`5 pretraga, ${webRun.worst.inputTokens} ul. tok.`, 34)} ${money4(webRun.worst.usd)} (${webRun.worst.units} jed.)`)

const heavy = estimateAllPapers(at, conservative)
console.log(`\nKonzervativno: ${CONSERVATIVE_TOKENS_PER_WORD} tokena/riječ za sav hrvatski tekst (kontekst do ${conservative.contextCapTokens} tokena po pozivu), zadani modeli`)
console.log(`${pad('Vrsta rada', 16)}${lpad('USD', 10)}${lpad('Jedinice', 11)}`)
for (const estimate of heavy) console.log(`${pad(estimate.label, 16)}${lpad(money(estimate.routedUsd), 10)}${lpad(estimate.routedUnits, 11)}`)

for (const [title, coverage] of [['20.000 znakova (prije)', passCoverage(at, LEGACY_20K_ASSUMPTIONS)], ['60.000 znakova (sada)', passCoverage(at)]]) {
  console.log(`\nPokriće proračuna Passa uz granicu ${title}: naplaćene jedinice, zadani modeli; ${TOKENS_PER_WORD} i ${CONSERVATIVE_TOKENS_PER_WORD} tokena/riječ`)
  console.log(`${pad('Vrsta rada', 16)}${lpad('Proračun', 11)}${lpad('Jed./rad', 11)}${lpad('Radova', 9)}${lpad(`Jed./rad ${CONSERVATIVE_TOKENS_PER_WORD}`, 15)}${lpad('Radova', 9)}`)
  for (const row of coverage) {
    console.log(`${pad(PAPER_TYPES[row.type].label, 16)}${lpad(row.budgetUnits, 11)}${lpad(row.unitsPerPaper, 11)}${lpad(row.papers.toFixed(1), 9)}${lpad(row.unitsPerPaperConservative, 15)}${lpad(row.papersConservative.toFixed(1), 9)}`)
  }
}
