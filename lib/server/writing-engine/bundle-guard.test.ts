// Gard granice: doktrina pisanja (kako rad nastaje) ne smije u preglednički paket.
// Statički graf uvoza od svake 'use client' datoteke (app/** i lib/**) ne smije dosegnuti
// lib/agents/doctrine, lib/academic/writing-brief, lib/server/writing-engine ni lib/evidence/select
// (EVIDENCE_RULES, pravila citiranja iz odlomaka, ide u upute modelu). Uvozi samo tipa
// računaju se jednako: preseljeni tipovi žive u neutralnim datotekama (lib/academic/profile-hint.ts).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

// lib/server/ai/: registar modela, router i adapteri providera (samo server).
// lib/server/sources/connectors/hrcak: čita lokalni indeks Hrčka s diska (samo server).
// lib/server/legal-texts/: snimka službenog teksta ugovora (75 KB) ulazi samo u upute modelu na serveru.
// lib/server/sources/source-link: potpis podrijetla poveznice (isti izvor ključa).
// lib/server/sources/verdict-token: potpis presude probira (node:crypto, ključ izveden iz tajne servera).
const BANNED = ['lib/agents/doctrine', 'lib/academic/writing-brief', 'lib/server/writing-engine/', 'lib/evidence/select', 'lib/server/ai/', 'lib/server/legal-texts/', 'lib/server/sources/connectors/hrcak', 'lib/server/sources/verdict-token', 'lib/server/sources/source-link']
const CODE_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs']
const CLIENT_DIRECTIVE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/
const SPECIFIER = /(?:^|[^\w.$])(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]|(?:import|require)\s*\(\s*(?:['"]([^'"]+)['"]|`([^`$]+)`)\s*\)/g

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[]
  try { entries = readdirSync(dir) } catch { return out }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (CODE_EXT.includes(path.extname(name)) && !/\.test\.[jt]sx?$/.test(name)) out.push(full)
  }
  return out
}

export function clientEntries(root: string): string[] {
  return ['app', 'lib', 'components'].flatMap((dir) => walk(path.join(root, dir))).filter((file) => CLIENT_DIRECTIVE.test(readFileSync(file, 'utf8')))
}

function resolveImport(root: string, from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(from), specifier) : null
  if (!base) return null
  const candidates = [base, ...CODE_EXT.map((ext) => base + ext), ...CODE_EXT.map((ext) => path.join(base, `index${ext}`))]
  for (const candidate of candidates) {
    try { if (statSync(candidate).isFile() && CODE_EXT.includes(path.extname(candidate))) return candidate } catch { /* nema */ }
  }
  return null
}

function isBanned(root: string, file: string): boolean {
  const rel = path.relative(root, file).split(path.sep).join('/').replace(/\.(?:tsx?|jsx?|mjs)$/, '')
  return BANNED.some((banned) => (banned.endsWith('/') ? `${rel}/`.startsWith(banned) || rel.startsWith(banned) : rel === banned))
}

/** Lanci uvoza od klijentske datoteke do zabranjenog modula (prazno = čisto). */
export function forbiddenClientImports(root: string, entries = clientEntries(root)): string[] {
  const violations: string[] = []
  for (const entry of entries) {
    const parent = new Map<string, string | null>([[entry, null]])
    const queue = [entry]
    while (queue.length) {
      const file = queue.shift() as string
      if (isBanned(root, file)) {
        const chain: string[] = []
        for (let at: string | null = file; at; at = parent.get(at) ?? null) chain.unshift(path.relative(root, at))
        violations.push(chain.join(' -> '))
        continue
      }
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(SPECIFIER)) {
        const next = resolveImport(root, file, match[1] ?? match[2] ?? match[3])
        if (next && !parent.has(next)) { parent.set(next, file); queue.push(next) }
      }
    }
  }
  return [...new Set(violations)]
}

describe('client bundle guard: writing doctrine stays on the server', () => {
  it('finds the client entries it is supposed to guard', () => {
    const entries = clientEntries(process.cwd()).map((file) => path.relative(process.cwd(), file).split(path.sep).join('/'))
    expect(entries).toContain('app/pisi/components/live-writing/use-chat-live-writing.ts')
    expect(entries).toContain('app/pisi/components/workspace-client.tsx')
  })

  it('no client component reaches doctrine, writing-brief, the writing engine or the evidence prompt rules', () => {
    expect(forbiddenClientImports(process.cwd())).toEqual([])
  })

  it('negative control: a client chain through relative, alias and type-only imports is caught, a server file is not', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bundle-guard-'))
    try {
      const write = (rel: string, body: string) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), body) }
      write('lib/agents/doctrine.ts', 'export const DOCTRINE = 1\n')
      write('lib/academic/writing-brief.ts', 'export type Brief = string\n')
      write('lib/server/writing-engine/index.ts', 'export const engine = 1\n')
      write('lib/evidence/select.ts', "export const EVIDENCE_RULES = 'DOKAZI'\n")
      write('app/d/evidence.tsx', "'use client'\nimport { EVIDENCE_RULES } from '@/lib/evidence/select'\nexport const w = EVIDENCE_RULES\n")
      write('app/e/template.tsx', "'use client'\nexport const t = () => import(`../../lib/agents/doctrine`)\n")
      write('lib/helper.ts', "import { DOCTRINE } from '@/lib/agents/doctrine'\nexport const x = DOCTRINE\n")
      write('app/a/page.tsx', "'use client'\nimport { x } from '../../lib/helper'\nexport default x\n")
      write('app/b/view.tsx', "// komentar\n\"use client\"\nimport type { Brief } from '@/lib/academic/writing-brief'\nexport const y: Brief = ''\n")
      write('app/c/lazy.tsx', "'use client'\nexport const z = () => import('../../lib/server/writing-engine')\n")
      write('lib/server/writing-engine/empirical/coding-prompt.ts', "export const CODER_INSTRUCTIONS = 'UPUTE'\n")
      write('app/f/empirical.tsx', "'use client'\nimport { CODER_INSTRUCTIONS } from '@/lib/server/writing-engine/empirical/coding-prompt'\nexport const u = CODER_INSTRUCTIONS\n")
      write('app/api/route.ts', "import { DOCTRINE } from '@/lib/agents/doctrine'\nexport const r = DOCTRINE\n")
      const violations = forbiddenClientImports(root)
      expect(violations).toEqual(expect.arrayContaining([
        expect.stringContaining('app/a/page.tsx -> lib/helper.ts -> lib/agents/doctrine.ts'),
        expect.stringContaining('app/b/view.tsx -> lib/academic/writing-brief.ts'),
        expect.stringContaining('app/c/lazy.tsx -> lib/server/writing-engine/index.ts'),
        expect.stringContaining('app/d/evidence.tsx -> lib/evidence/select.ts'),
        expect.stringContaining('app/e/template.tsx -> lib/agents/doctrine.ts'),
        expect.stringContaining('app/f/empirical.tsx -> lib/server/writing-engine/empirical/coding-prompt.ts'),
      ]))
      expect(violations.some((violation) => violation.includes('app/api/route.ts'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
