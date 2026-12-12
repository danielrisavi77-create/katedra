import { analyzeQuotes, findHardSpans, mergeSpans, overlaps, type QuoteAnalysis, type Span } from './protect'
import { asideDashHits, RULES, SAFE_RULE_IDS, type RuleDef } from './rules'
import type { FindingSeverity, LanguageFinding, LintOptions, LintReport } from './types'

const SEVERITY_ORDER: Record<FindingSeverity, number> = { greska: 0, upozorenje: 1, stil: 2 }

interface Analysis { hard: Span[]; quotes: QuoteAnalysis }

function analyze(text: string): Analysis {
  const hard = findHardSpans(text)
  return { hard, quotes: analyzeQuotes(text, hard) }
}

function activeRules(options: LintOptions): RuleDef[] {
  const disabled = new Set(options.profile?.disabledRules ?? [])
  return RULES.filter((r) => !disabled.has(r.id) && !(options.dialect === 'tolerant' && r.lexical))
}

function blocked(rule: RuleDef, start: number, end: number, a: Analysis): boolean {
  if (rule.quoteRule) return rule.hardGuard === true && overlaps(a.hard, start, end)
  return overlaps(a.hard, start, end) || overlaps(a.quotes.soft, start, end)
}

function compareFindings(a: LanguageFinding, b: LanguageFinding): number {
  return a.start - b.start || a.end - b.end || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0)
}

/**
 * Deterministički lektor: hrvatski je zadan, bez modela. Nalazi su poredani po poziciji.
 * Citati, URL-ovi, DOI-ji, kod, popis literature, engleski dijelovi i citirani tekst (navodnici) se ne diraju.
 */
export function lintCroatian(text: string, options: LintOptions = {}): LanguageFinding[] {
  if (!text) return []
  const a = analyze(text)
  const out: LanguageFinding[] = []
  const seen = new Set<string>()
  for (const rule of activeRules(options)) {
    for (const hit of rule.run(text, { quotes: a.quotes, options, isProtected: (s, e) => blocked(rule, s, e, a) })) {
      if (hit.end < hit.start || hit.start < 0 || hit.end > text.length) continue
      if (blocked(rule, hit.start, hit.end, a)) continue
      const quote = text.slice(hit.start, hit.end)
      let fix = hit.fix ?? null
      if (fix !== null && (!rule.safe || fix === quote || (rule.validate && !rule.validate(quote, fix)))) fix = null
      const key = `${rule.id}:${hit.start}:${hit.end}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ ruleId: rule.id, severity: rule.severity, level: rule.level ?? 'SIGNAL', start: hit.start, end: hit.end, quote, message: hit.message ?? rule.message, fix })
    }
  }
  return out.sort(compareFindings)
}

/**
 * Primjenjuje samo nalaze pravila označenih sigurnima. Nalaz se prije primjene provjerava prema tekstu
 * (citat mora odgovarati, područje ne smije biti zaštićeno), pa zastarjeli ili preinačeni nalazi nemaju učinka.
 */
export function applySafeFixes(text: string, findings: readonly LanguageFinding[], options: LintOptions = {}): string {
  if (!findings.length) return text
  const a = analyze(text)
  const byId = new Map(RULES.map((r) => [r.id, r]))
  const usable: LanguageFinding[] = []
  for (const f of findings) {
    const rule = byId.get(f.ruleId)
    if (!rule || !SAFE_RULE_IDS.has(f.ruleId) || f.fix === null || f.fix === undefined) continue
    if (options.profile?.disabledRules?.includes(f.ruleId)) continue
    if (f.start < 0 || f.end > text.length || f.end < f.start || text.slice(f.start, f.end) !== f.quote) continue
    if (blocked(rule, f.start, f.end, a)) continue
    if (rule.validate && !rule.validate(f.quote, f.fix)) continue
    usable.push(f)
  }
  usable.sort((x, y) => x.start - y.start || x.end - y.end)
  const applied: LanguageFinding[] = []
  let lastEnd = -1
  for (const f of usable) {
    if (f.start < lastEnd) continue
    applied.push(f)
    lastEnd = f.end
  }
  let result = ''
  let cursor = 0
  for (const f of applied) {
    result += text.slice(cursor, f.start) + (f.fix as string)
    cursor = f.end
  }
  return result + text.slice(cursor)
}

/** Lint pa sigurni popravci do stabilnog stanja (najviše 4 kruga); drugi poziv na rezultatu je no-op. */
export function fixCroatian(text: string, options: LintOptions = {}): { text: string; rounds: number } {
  let current = text
  for (let round = 0; round < 4; round++) {
    const next = applySafeFixes(current, lintCroatian(current, options), options)
    if (next === current) return { text: current, rounds: round }
    current = next
  }
  return { text: current, rounds: 4 }
}

/** Umetnute crtice u tekstu izvan zaštićenih područja (isto brojilo kao pravilo `crtica-umetnuta`). */
export function countAsideDashes(text: string): number {
  if (!text) return 0
  const a = analyze(text)
  const rule = RULES.find((r) => r.id === 'crtica-umetnuta')
  return asideDashHits(text, rule ? (s, e) => blocked(rule, s, e, a) : undefined).length
}

export function lintReport(text: string, options: LintOptions = {}): LintReport {
  const findings = lintCroatian(text, options)
  const bySeverity: Record<FindingSeverity, number> = { greska: 0, upozorenje: 0, stil: 0 }
  const byRule: Record<string, number> = {}
  let safeFixable = 0
  for (const f of findings) {
    bySeverity[f.severity]++
    byRule[f.ruleId] = (byRule[f.ruleId] ?? 0) + 1
    if (f.fix !== null && SAFE_RULE_IDS.has(f.ruleId)) safeFixable++
  }
  const words = (text.match(/[A-Za-zÀ-ɏ\d]+/g) ?? []).length
  return { total: findings.length, words, bySeverity, byRule, safeFixable, asideDashes: countAsideDashes(text) }
}

export { SAFE_RULE_IDS, RULE_IDS } from './rules'
export { mergeSpans }
