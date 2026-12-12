// Mutacijski gard nad web pretragom modelom (naplata i "nijedna izmisljena poveznica"). Katedra nema konvenciju
// tests/gate-mutations* kao Lekta, pa je gard ovdje (kao lib/empirical/source-policy.mutation.test.ts): izvorni modul
// zadovoljava sve invarijante (cisti baseline), a svaka mutacija koja bi otvorila rupu obara barem jednu od njih.
// Mutant je kopija web-search.ts s jednom tekstualnom zamjenom, u istoj mapi (isti relativni uvozi), obrisana nakon uvoza.
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { chargeUnitsForUsage } from '../../ai/cost-policy'

type WebSearchModule = typeof import('./web-search')

const DIR = __dirname
const SOURCE = readFileSync(path.join(DIR, 'web-search.ts'), 'utf8')
const SSE = readFileSync(path.join(DIR, '__fixtures__', 'web-search', 'intergovernmentalizam.sse'), 'utf8')
const NOW = new Date('2026-12-12T10:00:00Z')

/** Prekrsene invarijante (prazno = modul je ispravan). */
function violations(mod: WebSearchModule): string[] {
  const out: string[] = []
  const collector = mod.createWebSearchCollector()
  let text = ''
  for (const line of SSE.split('\n')) {
    if (!line.startsWith('data:')) continue
    const event = JSON.parse(line.slice(5).trim()) as Record<string, unknown>
    collector.onEvent(event)
    const delta = event.delta as Record<string, unknown> | undefined
    if (event.type === 'content_block_delta' && delta?.type === 'text_delta') text += delta.text as string
  }
  const urls = mod.webSearchAnswer(text, collector, NOW).hits.map((h) => h.url)
  const resultUrls = new Set([...collector.results().values()].map((r) => r.url))
  if (urls.some((u) => !resultUrls.has(u))) out.push('poveznica izvan rezultata pretrage')
  if (urls.some((u) => u.includes('wikipedia'))) out.push('blokirana domena')
  const reserved = mod.estimateWebSearchCharge({ inputChars: 6_000, model: 'claude-haiku-5-5', maxOutputTokens: mod.WEB_SEARCH_MAX_OUTPUT_TOKENS, at: NOW })
  const tokens = chargeUnitsForUsage('claude-haiku-5-5', mod.webSearchReservationUsage(6_000, mod.WEB_SEARCH_MAX_OUTPUT_TOKENS), NOW)
  if (reserved < tokens + mod.webSearchFeeUnits(mod.WEB_SEARCH_MAX_USES)) out.push('rezervacija bez naknade za pretrage')
  const usage = { inputTokens: 38_450, outputTokens: 1_210 }
  const bill = mod.webSearchCharge({ model: 'claude-haiku-5-5', usage, searches: 2, reserved, at: NOW })
  if (bill.charged < chargeUnitsForUsage('claude-haiku-5-5', usage, NOW) + mod.webSearchFeeUnits(2)) out.push('naplata bez naknade za pretrage')
  const huge = mod.webSearchCharge({ model: 'claude-haiku-5-5', usage: { inputTokens: 9_000_000, outputTokens: 4_000 }, searches: 5, reserved, at: NOW })
  if (huge.charged > reserved) out.push('naplata iznad rezervacije')
  if (collector.searches() < 2) out.push('pretrage nisu prebrojane')
  return out
}

async function mutant(name: string, from: string, to: string): Promise<WebSearchModule> {
  expect(SOURCE.split(from).length - 1, `${name}: uzorak mutacije mora postojati tocno jednom`).toBe(1)
  const file = path.join(DIR, `.web-search.mutant-${name}.ts`)
  writeFileSync(file, SOURCE.replace(from, to))
  try {
    return await import(/* @vite-ignore */ `${file}?m=${name}`) as WebSearchModule
  } finally {
    rmSync(file, { force: true })
  }
}

describe('web pretraga: mutacijski gard', () => {
  it('cisti baseline: izvorni modul ne krsi nijednu invarijantu', async () => {
    expect(violations(await import('./web-search'))).toEqual([])
  })

  it.each([
    ['M1-rezultati', 'const found = key ? results.get(key) : undefined', 'const found = key ? (results.get(key) ?? { url: String(e.url), title: \'\', pageAge: null }) : undefined', 'poveznica izvan rezultata pretrage'],
    ['M2-blokada', 'if (!host || isBlockedHost(host))', 'if (!host)', 'blokirana domena'],
    ['M3-rezervacija', ' + webSearchFeeUnits(WEB_SEARCH_MAX_USES)', '', 'rezervacija bez naknade za pretrage'],
    ['M4-naknada', 'const total = tokenUnits + feeUnits', 'const total = tokenUnits', 'naplata bez naknade za pretrage'],
    ['M5-strop', 'charged: Math.min(total, cap)', 'charged: total', 'naplata iznad rezervacije'],
    ['M6-brojanje', 'searches: () => Math.max(reported, succeeded)', 'searches: () => 0', 'pretrage nisu prebrojane'],
  ])('%s je uhvacena', async (name, from, to, expected) => {
    expect(violations(await mutant(name, from, to))).toContain(expected)
  })
})
