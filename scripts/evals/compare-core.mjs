// Usporedba dvaju izvješća (osnovica prema kandidatu). Čista funkcija, bez I/O.
// Vrata za promjenu modela ili prompta: kandidat ne smije pasti ispod osnovice za više od praga.

export const DEFAULT_THRESHOLDS = Object.freeze({
  /** Najveći dopušteni pad prosjeka po dimenziji (0 do 1). */
  dimension: 0.05,
  /** Najveći dopušteni pad ukupnog prosjeka. */
  overall: 0.03,
  /** Najveći dopušteni pad jedne dimenzije u jednom slučaju. */
  perCase: 0.15,
})

const EPS = 1e-9

/**
 * @param {any} base izvješće osnovice (summary.dimensions, summary.overall, summary.invariantFailures, cases[])
 * @param {any} candidate izvješće kandidata
 * @param {{dimension?: number, overall?: number, perCase?: number}} [thresholds]
 */
export function compareReports(base, candidate, thresholds = {}) {
  const given = Object.fromEntries(Object.entries(thresholds).filter(([, value]) => typeof value === 'number' && Number.isFinite(value)))
  const limit = { ...DEFAULT_THRESHOLDS, ...given }
  const regressions = []
  const improvements = []
  const rows = []

  const baseDims = base?.summary?.dimensions ?? {}
  const candDims = candidate?.summary?.dimensions ?? {}
  for (const dimension of Object.keys(baseDims)) {
    const before = baseDims[dimension]
    const after = candDims[dimension]
    if (typeof before !== 'number') continue
    if (typeof after !== 'number') {
      regressions.push({ scope: 'dimension', dimension, message: `${dimension}: kandidat nema mjerenje (osnovica ${before.toFixed(3)}).` })
      rows.push({ dimension, before, after: null, delta: null })
      continue
    }
    const delta = after - before
    rows.push({ dimension, before, after, delta })
    if (delta < -limit.dimension - EPS) regressions.push({ scope: 'dimension', dimension, message: `${dimension}: ${before.toFixed(3)} -> ${after.toFixed(3)} (pad ${(-delta).toFixed(3)} > prag ${limit.dimension}).` })
    else if (delta > limit.dimension + EPS) improvements.push({ scope: 'dimension', dimension, message: `${dimension}: ${before.toFixed(3)} -> ${after.toFixed(3)}.` })
  }

  const overallBefore = base?.summary?.overall
  const overallAfter = candidate?.summary?.overall
  if (typeof overallBefore === 'number' && typeof overallAfter === 'number') {
    const delta = overallAfter - overallBefore
    if (delta < -limit.overall - EPS) regressions.push({ scope: 'overall', message: `ukupno: ${overallBefore.toFixed(3)} -> ${overallAfter.toFixed(3)} (pad ${(-delta).toFixed(3)} > prag ${limit.overall}).` })
  } else if (typeof overallBefore === 'number') {
    regressions.push({ scope: 'overall', message: 'ukupno: kandidat nema mjerenje.' })
  }

  const invBefore = base?.summary?.invariantFailures ?? 0
  const invAfter = candidate?.summary?.invariantFailures ?? 0
  if (invAfter > invBefore) regressions.push({ scope: 'invariants', message: `invarijante prompta: ${invBefore} -> ${invAfter} neuspjeha.` })

  const candCases = new Map((candidate?.cases ?? []).map((item) => [item.id, item]))
  for (const baseCase of base?.cases ?? []) {
    const other = candCases.get(baseCase.id)
    if (!other) {
      regressions.push({ scope: 'case', caseId: baseCase.id, message: `slučaj ${baseCase.id} nedostaje u kandidatu.` })
      continue
    }
    const before = baseCase.rubric?.scores ?? {}
    const after = other.rubric?.scores ?? {}
    for (const dimension of Object.keys(before)) {
      if (typeof before[dimension] !== 'number') continue
      if (typeof after[dimension] !== 'number') {
        regressions.push({ scope: 'case', caseId: baseCase.id, dimension, message: `${baseCase.id}/${dimension}: kandidat nema mjerenje.` })
      } else if (before[dimension] - after[dimension] > limit.perCase + EPS) {
        regressions.push({ scope: 'case', caseId: baseCase.id, dimension, message: `${baseCase.id}/${dimension}: ${before[dimension].toFixed(3)} -> ${after[dimension].toFixed(3)} (pad > ${limit.perCase}).` })
      }
    }
  }

  return { ok: regressions.length === 0, thresholds: limit, regressions, improvements, rows }
}

export function formatComparison(result, labels = {}) {
  const lines = [`# Usporedba: ${labels.base ?? 'osnovica'} -> ${labels.candidate ?? 'kandidat'}`, '', `Ishod: ${result.ok ? 'PROLAZ' : 'REGRESIJA'}`, '', '| dimenzija | osnovica | kandidat | razlika |', '|---|---|---|---|']
  for (const row of result.rows) lines.push(`| ${row.dimension} | ${row.before.toFixed(3)} | ${row.after === null ? '-' : row.after.toFixed(3)} | ${row.delta === null ? '-' : (row.delta >= 0 ? '+' : '') + row.delta.toFixed(3)} |`)
  if (result.regressions.length) lines.push('', 'Regresije:', ...result.regressions.map((item) => `- ${item.message}`))
  if (result.improvements.length) lines.push('', 'Poboljšanja:', ...result.improvements.map((item) => `- ${item.message}`))
  return lines.join('\n') + '\n'
}
