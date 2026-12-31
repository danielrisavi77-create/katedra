import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ingestText } from '../../evidence/ingest'
import { evidenceForSection, recordForSource } from '../../evidence/snapshot'
import { sourceSnapshots } from '../../manuscript/ai-task-client'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { proveRecord } from '../sources/material-proof'
import { withReadLink } from '../sources/source-link'
import { candidateToManuscriptSource, type SourceCandidate } from '../sources/types'
import { materialProblem } from './material-preflight'
import { buildTaskMessages, parseWritingTaskRequest, WritingTaskInputError } from './index'

const title = 'Sudjelovanje građana u donošenju proračuna'
const paragraph = 'Stanovnici su mogli sudjelovati u pripremi gradskog proračuna na sastancima u mjesnim odborima. Sudionici su izdvojili javni prijevoz kao najveću prepreku dolasku na javna savjetovanja.'
const task = { kind: 'chapter_draft', sectionId: 's1' } as const

function discover(doi = '10.1234/abc', abstract: string | null = paragraph) {
  const candidate: SourceCandidate = {
    id:'doi:' + doi, doi, title, abstract, type:'article', authors:[{ family:'Novak', given:'Ana' }],
    year:2020, url:null, oaPdfUrl:null, venue:'Politike', firstPage:'12', language:'hr',
    citedBy:null, provider:['crossref'], peerReviewed:true, retrievedAt:'2026-01-01',
  }
  return candidateToManuscriptSource(withReadLink(candidate, new Set(), {userId:'u', projectId:'p'}))
}

function input(sources: ManuscriptSourceV1[], evidence: EvidenceSnapshot[] = []) {
  const payload = {
    projectId:'p', task, context:{
      manuscript:{ title, sections:[{id:'s1',kind:'chapter',title:'Analiza',text:''}], workType:'d',
        sources:sourceSnapshots(sources),meta:{unitId:'other'} },
      evidence, fullTextIds:sources.map(s => s.id), projectUnitId:'other',
    },
  }
  const parsed = parseWritingTaskRequest(JSON.parse(JSON.stringify(payload)))
  if (parsed.ok === false) throw new Error(parsed.error)
  return { ...parsed.value, profile:null, overlay:null, projectUnitId:'fpzg' }
}

function passages(source: ManuscriptSourceV1) {
  const record = proveRecord(ingestText('file','paper.txt',paragraph), {doi:'10.1234/abc'})
  return evidenceForSection({
    records:[recordForSource(JSON.parse(JSON.stringify(record)),source.id)],
    sourceIds:[source.id], focus:{ title:'Sudjelovanje' },
  })
}

describe('FPZG writing material admission', () => {
  beforeEach(() => vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','material-receipt-test'))
  afterEach(() => vi.unstubAllEnvs())

  it('accepts an issued abstract but not a display flag, substituted metadata or a changed abstract', () => {
    const source = discover()
    const ctx = input([{ ...source,verified:true }])
    expect(ctx.manuscript.sources[0].verified).toBe(false)
    const prompt = buildTaskMessages(task,ctx)[0].content
    expect(prompt).toContain('Stanovnici su mogli')
    expect(prompt).toContain('Sažetak služi samo')
    expect(prompt).not.toContain('prva str. 12')
    expect(prompt).not.toContain('metapodaci provjereni); puni tekst pročitan')
    for (const change of [{sourceProof:undefined},{authors:'Dora Horvat'},{year:'2021'}, {title:'Druga studija'},
      {urlOrDoi:'https://doi.org/10.1234/different'},{abstract:paragraph+' Izmišljeno.'},{firstPage:'44'}]) {
      expect(() => buildTaskMessages(task,input([{...source,...change,verified:true}]))).toThrow(WritingTaskInputError)
    }
  })

  it('binds exact text, page, order, document identity and part through client storage and request parsing', () => {
    const source = discover('10.1234/abc',null)
    const evidence = passages(source)
    expect(evidence[0]?.passageProof).toHaveLength(43)
    expect(buildTaskMessages(task,input([source],evidence))[0].content).toContain('Stanovnici su mogli')
    for (const change of [{text:paragraph+' Izmišljeno.'}, {passageProof:undefined}, {pageLabel:'56'},
      {passage:100}, {part:'metoda' as const}, {points:'2'}, {sourceId:'unknown'}]) {
      expect(() => buildTaskMessages(task,input([source],[{...evidence[0],...change}]))).toThrow(WritingTaskInputError)
    }
    const other=discover('10.1234/other',null)
    expect(() => buildTaskMessages(task,input([other],[{ ...evidence[0],sourceId:other.id }]))).toThrow(WritingTaskInputError)
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','')
    expect(() => buildTaskMessages(task,input([source],evidence))).toThrow(WritingTaskInputError)
  })

  it('requires every planned source even if the first is readable', () => {
    const ctx = input([discover(),discover('10.1234/other',null)])
    expect(materialProblem(task,ctx,['I1'],[])).toBeNull()
    expect(materialProblem(task,ctx,['I1','I2'],[])).toContain('[I2]')
    expect(materialProblem(task,ctx,['I3'],[])).toContain('nema na popisu')
  })

  it('rejects empty or metadata-only factual writing and duplicate keys but retains planning and original work', () => {
    const source = discover('10.1234/abc',null)
    for (const sources of [[],[source],[discover(),discover()]]) {
      expect(() => buildTaskMessages(task,input(sources))).toThrow(WritingTaskInputError)
    }
    expect(buildTaskMessages({kind:'plan'},input([]))).toHaveLength(1)
    expect(buildTaskMessages(task,{...input([]),materials:[{name:'Bilješke',text:paragraph}]})).toHaveLength(1)
  })
})
