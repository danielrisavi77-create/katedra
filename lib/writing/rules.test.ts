import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { createManuscript } from '../manuscript/model'
import type { ManuscriptSourceV1, ManuscriptV1 } from '../manuscript/types'
import { chapterCheckContext, planFromAnswer, planSignals, previousChapterFor, repairRules } from './rules'

const NOW = '2026-12-31T00:00:00.000Z'
const source: ManuscriptSourceV1 = { id: 'a', title: 'Djelo', authors: 'Horvat, Ana', year: '2020', verified: true, abstract: 'Sažetak o temi rada i njezinim granicama.' }
const work = (): ManuscriptV1 => ({ ...createManuscript({ projectId: 'p', title: 'Tema rada', workType: 's', now: NOW }), sources: [source] })

describe('zajednička pravila pisanja', () => {
  it('plan pamti vrstu istraživanja i minimum izvora i kad je odgovor nečitljiv', () => {
    const plan = planFromAnswer('nije plan', { manuscript: work(), profile: null, research: { kind: 'teorijski', basis: 'naslov' }, minSources: 7 })
    expect(plan).toMatchObject({ origin: 'fallback', research: { kind: 'teorijski' }, minSources: 7 })
    expect(planFromAnswer('nije plan', { manuscript: work(), profile: null })).not.toHaveProperty('minSources')
  })

  it('minimum koji izvori ne mogu dosegnuti stoji odvojeno od nalaza koji traže promjenu plana', () => {
    const manuscript = work()
    const drafted = planFromAnswer('nije plan', { manuscript, profile: null, minSources: 7 })
    const plan = { ...drafted, chapters: drafted.chapters.map((chapter) => ({ ...chapter, sources: ['I1'] })) }
    const signals = planSignals(plan, { meta: manuscript.meta, sources: manuscript.sources, evidence: [], profile: null })
    expect(signals.unreachable.join(' ')).toContain('najmanje 7 citiranih izvora')
    expect(signals.consistency.join(' ')).not.toContain('najmanje 7 citiranih izvora')
  })

  it('provjera poglavlja dobiva fusnote i tekst samo ranijih poglavlja', () => {
    const manuscript = work()
    const [first, second, third] = manuscript.sections
    const context = chapterCheckContext({ manuscript, sectionId: second.id, drafts: { [first.id]: 'Prvo poglavlje.^[Horvat, 2020.]', [third.id]: 'Kasnije.^[Kasnija bilješka.]' }, profile: null })
    expect(context.priorFootnotes).toEqual(['Horvat, 2020.'])
    expect(context.priorText).toContain('Prvo poglavlje.')
    expect(context.priorText).not.toContain('Kasnije.')
    expect(context.sources).toBe(manuscript.sources)
  })

  it('uz sljedeće poglavlje ide samo kraj prethodnog', () => {
    expect(previousChapterFor('Uvod', `${'a'.repeat(2_000)}kraj`).text).toMatch(/^a{1396}kraj$/)
  })

  it('popravak izvora ne dobiva polja stila koja ne pozna', () => {
    const rules = repairRules(work(), { key: 'apa7', pages: true, footnotes: false, numeric: false, visak: 1 } as never)
    expect(Object.keys(rules.style).sort()).toEqual(['footnotes', 'key', 'numeric', 'pages'])
  })
})

describe('granice jezgre pisanja', () => {
  const root = process.cwd()
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

  it('jezgra ne uvozi sučelje ni serverski kod', () => {
    for (const file of readdirSync(path.join(root, 'lib/writing')).filter((name) => !name.includes('.test.'))) {
      expect(read(`lib/writing/${file}`), file).not.toMatch(/from '[^']*(\/app\/|\/server\/|react)[^']*'/)
    }
  })

  it('studio, autopilot na serveru i probe pravila uzimaju iz jezgre, ne slažu ih sami', () => {
    const paths = ['app/pisi/components/live-writing/use-chat-live-writing.ts', 'lib/agents/autopilot-run.ts', 'lib/quality/cijeli-rad.ts', 'lib/quality/obranjeni/pipeline.ts']
    for (const file of paths) {
      expect(read(file), file).toContain('chapterCheckContext(')
      expect(read(file), file).not.toMatch(/priorFootnotes\(|priorChapterText\(/)
    }
  })

  it('specifikaciju s brojkama sloja fakulteta slaže samo jedan graditelj', () => {
    const files = readdirSync(path.join(root, 'lib'), { recursive: true, encoding: 'utf8' }).map((name) => `lib/${name.split(path.sep).join('/')}`)
      .concat(readdirSync(path.join(root, 'scripts/evals')).map((name) => `scripts/evals/${name}`))
      .filter((name) => /\.(ts|mjs|js)$/.test(name) && !name.includes('.test.') && !name.includes('__fixtures__'))
    expect(files.filter((name) => /overlayWords:/.test(read(name)))).toEqual(['lib/server/writing-engine/index.ts'])
  })
})
