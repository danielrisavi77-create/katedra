import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { manuscriptSnapshot } from '../manuscript/ai-task-client'
import { parsePlan, targetPages } from '../manuscript/autopilot'
import { createManuscript } from '../manuscript/model'
import { specForManuscript } from '../server/writing-engine'
import { resolvePaperSpec } from '../server/writing-engine/paper-spec'
import { parseWritingTaskRequest } from '../server/writing-engine/request'
import type { DoctrineProfileHint } from './profile-hint'
import { loadProfileHint, resetProfileHintCache } from './profile-hint-client'
import { explainLength, normalizeRequestedLength, profileLength, requestedWords } from './requested-length'

const PACK = (JSON.parse(readFileSync(path.join(process.cwd(), 'public', 'katedra-pack.json'), 'utf8')) as { profiles: Array<DoctrineProfileHint & { id: string }> }).profiles
const pack = (id: string) => PACK.find((item) => item.id === id) as DoctrineProfileHint

describe('traženi opseg: unos', () => {
  it('stranice se pretvaraju u riječi; jedan broj je približan cilj, jedna granica izvodi drugu', () => {
    expect(requestedWords({ min: 40, max: 60, unit: 'stranice' })).toMatchObject({ min: 12000, max: 18000 })
    expect(requestedWords({ min: 30, max: 30, unit: 'stranice' })).toMatchObject({ min: 8100, max: 9900 })
    expect(requestedWords({ min: 8000, unit: 'rijeci' })).toMatchObject({ min: 8000, max: 10000 })
    expect(requestedWords({ max: 8000, unit: 'rijeci' })).toMatchObject({ min: 6000, max: 8000 })
  })

  it('negativna kontrola: nevaljan unos ne postoji', () => {
    for (const bad of [null, {}, { unit: 'stranice' }, { min: 50, max: 40, unit: 'stranice' }, { min: -1, unit: 'rijeci' }, { min: 1.5, unit: 'rijeci' }, { min: 10, unit: 'kartice' }, { min: 100000, unit: 'stranice' }]) {
      expect(normalizeRequestedLength(bad)).toBeUndefined()
    }
  })
})

describe('traženi opseg: prednost i sukob', () => {
  const profile = { pageMin: 20, pageMax: 30 } as DoctrineProfileHint
  const spec = (requested: unknown, hint: DoctrineProfileHint | null = profile) => resolvePaperSpec({ profile: hint, discipline: 'drustvene', workType: 'd', requestedWords: requestedWords(requested) })

  it('unutar pravila profila sužava cilj bez sukoba', () => {
    const result = spec({ min: 25, max: 30, unit: 'stranice' })
    expect(result.totalWords).toMatchObject({ min: 7500, max: 9000, target: 8250 })
    expect(result.totalWords.conflict).toBeUndefined()
  })

  it('djelomično izvan pravila reže na pravilo, potpuno izvan ostavlja pravilo; oboje navodi sukob', () => {
    const partial = spec({ min: 25, max: 40, unit: 'stranice' })
    expect(partial.totalWords).toMatchObject({ min: 7500, max: 9000 })
    expect(partial.totalWords.conflict).toContain('vrijedi pravilo profila')
    const outside = spec({ min: 50, max: 60, unit: 'stranice' })
    expect(outside.totalWords).toMatchObject({ min: 6000, max: 9000 })
    expect(outside.totalWords.basis).toContain('vrijedi pravilo profila')
    expect(explainLength({ min: 50, max: 60, unit: 'stranice' }, profile).conflict).toContain('izvan pravila profila')
  })

  it('samo donja granica profila: veći zahtjev je dopušten', () => {
    expect(spec({ min: 40, max: 50, unit: 'stranice' }, { pageMin: 30 }).totalWords).toMatchObject({ min: 12000, max: 15000, target: 13500 })
  })

  it('jedan broj na samoj granici pravila nije sukob', () => {
    expect(spec({ min: 30, max: 30, unit: 'stranice' }).totalWords).toMatchObject({ min: 8100, max: 9000 })
    expect(spec({ min: 30, max: 30, unit: 'stranice' }).totalWords.conflict).toBeUndefined()
  })

  it('mentorov zahtjev vrijedi ispred opsega sloja fakulteta (iz obranjenog rada, nije pravilo)', () => {
    const input = { discipline: 'drustvene' as const, workType: 'd' as const, overlayWords: { min: 10000, max: 15000 } }
    expect(resolvePaperSpec({ ...input, requestedWords: requestedWords({ min: 16000, max: 18000, unit: 'rijeci' }) }).totalWords).toMatchObject({ min: 16000, max: 18000 })
    // Negativna kontrola: bez zahtjeva ostaje sloj.
    expect(resolvePaperSpec(input).totalWords).toMatchObject({ min: 10000, max: 15000 })
  })

  it('sučelje i specifikacija jednako čitaju pravilo profila za svaki profil paketa', () => {
    const requested = requestedWords({ min: 90000, max: 100000, unit: 'rijeci' })
    for (const hint of PACK) {
      const rule = profileLength(hint)
      const result = resolvePaperSpec({ profile: hint, discipline: 'drustvene', workType: 'd', requestedWords: requested })
      const hard = Boolean(rule && rule.approx === undefined && rule.rule.max !== undefined)
      expect([hint.id, Boolean(result.totalWords.conflict)]).toEqual([hint.id, hard])
    }
  })
})

describe('traženi opseg: put do specifikacije', () => {
  const base = createManuscript({ projectId: 'p1', title: 'Nadzor zaposlenika', workType: 'd' })
  const asked = { ...base, meta: { requestedLength: { min: 40, max: 60, unit: 'stranice' as const } } }
  const law = pack('pravo-integrirani-diplomski')

  it('klijentski snimak, poslužiteljski parser i specifikacija nose isti opseg (pravo: 9000 postaje 15000)', () => {
    const parsed = parseWritingTaskRequest({ projectId: 'p1', task: { kind: 'plan' }, context: { manuscript: manuscriptSnapshot(asked) } })
    if (parsed.ok === false) throw new Error(parsed.error)
    expect(specForManuscript({ manuscript: parsed.value.manuscript, profile: law }).totalWords).toMatchObject({ min: 12000, max: 18000, target: 15000 })
    // Negativna kontrola: bez polja ostaje preporuka profila.
    expect(specForManuscript({ manuscript: base, profile: law }).totalWords.target).toBe(9000)
  })

  it('klijentski plan bez stranica modela puni se iz traženog opsega', () => {
    expect(targetPages('d', law, asked.meta.requestedLength)).toBe(50)
    const raw = JSON.stringify({ thesis: 't', question: 'q', chapters: [{ title: 'Uvod' }, { title: 'Razrada' }, { title: 'Zaključak' }] })
    const total = (requestedLength?: typeof asked.meta.requestedLength) => {
      const result = parsePlan(raw, { workType: 'd', profile: law, requestedLength })
      if (result.ok === false) throw new Error(result.reason)
      return result.plan.chapters.filter((chapter) => chapter.role !== 'literatura').reduce((sum, chapter) => sum + chapter.pages, 0)
    }
    expect(total(asked.meta.requestedLength)).toBeLessThan(52)
    expect(total(undefined)).toBeGreaterThan(55)
  })
})

describe('traženi opseg: preglednik vidi preporuku profila', () => {
  it('loadProfileHint prenosi facts, pa objašnjenje navodi preporuku s točkom za tisućice u sukobu', async () => {
    const text = readFileSync(path.join(process.cwd(), 'public', 'katedra-pack.json'), 'utf8')
    vi.stubGlobal('fetch', async () => new Response(text, { status: 200 }))
    resetProfileHintCache()
    const hint = await loadProfileHint('pravo-integrirani-diplomski')
    vi.unstubAllGlobals()
    resetProfileHintCache()
    expect(explainLength(undefined, hint).source).toContain('oko 30 stranica')
    expect(explainLength({ min: 1000, max: 2000, unit: 'rijeci' }, pack('pravo-socijalne-djelatnosti-specijalisticki')).conflict).toContain('20.000')
  })
})
