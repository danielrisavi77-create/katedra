// Registar bez pogodaka (nalaz testa engina 2026-12-20: Hrcak je za svih 8 upita javio "ok" s 0 pogodaka).
import { describe, expect, it } from 'vitest'
import { discoverSources } from './discover'
import { createHrcakConnector } from './connectors/hrcak'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import type { SourceConnector } from './types'

const NOW = new Date('2026-12-11T10:00:00Z')
const TOPIC = 'Euroskepticizam u Hrvatskoj nakon pristupanja Europskoj uniji'
const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic: TOPIC })
const empty = (id: 'openalex' | 'crossref'): SourceConnector => ({ id, label: id, async search() { return { candidates: [] } } })
const run = (hrcak: SourceConnector) => discoverSources({ spec, topic: TOPIC, now: NOW, env: {}, connectors: { openalex: empty('openalex'), crossref: empty('crossref'), hrcak } })

describe('Hrcak bez indeksa i registar s 0 pogodaka', () => {
  it('Hrcak bez lokalnog indeksa je rucna pretraga s poveznicom, ne "ok" s 0 pogodaka', async () => {
    const res = await run(createHrcakConnector(() => null))
    const rows = res.coverage.filter((r) => r.connector === 'hrcak')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.status === 'manual' && r.manualLink?.includes('hrcak.srce.hr'))).toBe(true)
    expect(res.warnings.join(' ')).not.toContain('Hrčak: svih') // nije "prazan registar" nego nedostupan indeks
  })

  it('indeks postoji, ali svi upiti vracaju 0: upozorenje imenuje registar', async () => {
    const res = await run(createHrcakConnector(() => ({ harvestedAt: '2026-01-01T00:00:00Z', prepared: [] })))
    const rows = res.coverage.filter((r) => r.connector === 'hrcak')
    expect(rows.every((r) => r.status === 'ok' && r.hits === 0)).toBe(true)
    expect(res.warnings.join(' ')).toMatch(/Hrčak[^.]*svih \d+ upita vratilo je 0 pogodaka/)
  })

  it('negativna kontrola: registar s barem jednim pogotkom nema upozorenje o praznom registru', async () => {
    const hit = { candidates: [{ id: 'x:1', title: 'Euroskepticizam u Hrvatskoj', authors: [{ family: 'A', given: 'B' }], year: 2022, venue: null, type: 'article' as const, doi: '10.1/x', url: null, oaPdfUrl: null, abstract: null, language: 'hr', citedBy: 0, provider: ['openalex' as const], peerReviewed: true, retrievedAt: NOW.toISOString() }] }
    let n = 0
    const some: SourceConnector = { id: 'openalex', label: 'openalex', async search() { n += 1; return n === 1 ? hit : { candidates: [] } } }
    const res = await discoverSources({ spec, topic: TOPIC, now: NOW, env: {}, connectors: { openalex: some, crossref: empty('crossref'), hrcak: createHrcakConnector(() => null) } })
    expect(res.warnings.join(' ')).not.toMatch(/OpenAlex[^.]*svih \d+ upita/)
  })
})
