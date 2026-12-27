import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { enqueueRegistry, enqueueWeb, localPaper, localCandidates, fullTextCandidates } from './shared-library'
import { baseCandidate } from './normalize'
import { discoverSources } from './discover'
import { testClient } from './testing'
import { resolvePaperSpec } from '../writing-engine/paper-spec'
import { ingestOpenFullText } from './fulltext'

describe('Zajednička knjižnica',()=>{
 it('čuva samo DOI, provjerava porijeklo i koristi javni tekst bez mreže',async()=>{
   const dir=mkdtempSync(join(tmpdir(),'katedra-db-'))
   const env={PUBLIC_LIBRARY_DB:join(dir,'test.sqlite')}
   const db=new DatabaseSync(env.PUBLIC_LIBRARY_DB)
   try{
    db.exec(`CREATE TABLE public_ids(key TEXT PRIMARY KEY); CREATE TABLE queue(doi TEXT PRIMARY KEY);
    CREATE TABLE papers(id INTEGER PRIMARY KEY,doi TEXT,pmc TEXT,title TEXT,authors TEXT,year INTEGER,journal TEXT,lang TEXT,license TEXT,url TEXT,body TEXT,updated INTEGER);
    CREATE VIRTUAL TABLE words USING fts5(title,body);`)
    const doi='10.1212/abc-234'
    const title='Clinical outcomes and changes in urban populations across Europe'
    const candidate=baseCandidate('crossref','x',new Date(),{doi,title})
    expect(enqueueRegistry([{...candidate,provider:['web']}],env)).toBe(0)
    const spec=resolvePaperSpec({discipline:'drustvene',workType:'d',topic:title})
    await discoverSources({spec,topic:title,env,http:testClient([]),connectors:{
      openalex:{id:'openalex',label:'OpenAlex',async search(){return {candidates:[candidate]}}},
      crossref:{id:'crossref',label:'Crossref',async search(){return {candidates:[candidate]}}},
    }})
    expect(enqueueRegistry([candidate,candidate],env)).toBe(0)
    expect(enqueueWeb([{url:'https://doi.org/10.1212/ABC-234?query=private'},{url:'https://example.net/private'}],env)).toBe(0)
    expect(enqueueWeb([{url:'https://hrcak.srce.hr/42?token=private'},{url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC123/'}],env)).toBe(2)
    expect(db.prepare('SELECT * FROM public_ids').all()).toEqual([{key:'hrcak:42'},{key:'PMC123'}])
    expect(db.prepare('SELECT * FROM queue').all()).toEqual([{doi}])
    const body=Array.from({length:65},(_,i)=>'Participants in region '+i+' were surveyed over three years to assess changes in health and economic conditions.').join('\n\n')
    db.prepare(`INSERT INTO papers VALUES(1,?,'PMC123',?,'John Smith',2020,'Research','en','https://creativecommons.org/licenses/by/4.0/','https://pmc.ncbi.nlm.nih.gov/articles/PMC123/',?,unixepoch())`).run(doi,title,body)
    db.prepare('INSERT INTO words(rowid,title,body) VALUES(1,?,?)').run(title,body)
    expect(localCandidates('urban clinical',new Date(),env)[0].doi).toBe(doi)
    const r=await ingestOpenFullText({doi,title,oaPdfUrl:null},{env,trustCandidateUrl:false})
    expect(r).toMatchObject({ok:true,location:{via:'library'},pagination:'dropped'})
    db.exec('UPDATE papers SET updated=0')
    expect(localPaper(doi,env)).toBeNull()
   }finally{db.close();rmSync(dir,{recursive:true,force:true})}
 })

 it('pretražuje tijelo lokalno i provjerava pogodak prije prikaza pod Možda', async () => {
   const dir = mkdtempSync(join(tmpdir(), 'katedra-fulltext-'))
   const env = { PUBLIC_LIBRARY_DB: join(dir, 'test.sqlite'), NODE_ENV: 'development' }
   const db = new DatabaseSync(env.PUBLIC_LIBRARY_DB)
   const doi = '10.1212/confirmed'
   const topic = 'univariate analysis'
   const title = 'Clinical outcomes in Europe'
   const hash = 'a'.repeat(64)
   const fetch = vi.fn(async () => Response.json({
     hits: { hits: [{ _id: 'b'.repeat(64) }, { _id: hash, _source: { title: 'Untrusted' } }, { _id: hash }] },
   }))
   vi.stubGlobal('fetch', fetch)
   try {
     db.exec(`CREATE TABLE queue(doi TEXT PRIMARY KEY);
       CREATE TABLE papers(id INTEGER PRIMARY KEY,hash TEXT UNIQUE,doi TEXT,pmc TEXT,title TEXT,authors TEXT,year INTEGER,journal TEXT,lang TEXT,license TEXT,url TEXT,body TEXT,updated INTEGER);
       CREATE VIRTUAL TABLE words USING fts5(title,body);`)
     db.prepare(`INSERT INTO papers VALUES(1,?,?,'PMC123',?,'John Smith',2024,'Research','en',
       'https://creativecommons.org/licenses/by/4.0/','https://pmc.ncbi.nlm.nih.gov/articles/PMC123/',?,unixepoch())`).run(hash,doi,title,topic)
     db.exec('INSERT INTO words(rowid,title,body) SELECT id,title,body FROM papers')
     expect(localCandidates(topic,new Date(),env)).toEqual([])
     const result = await fullTextCandidates(topic,new Date(),env)
     expect(result.engine).toBe('OpenSearch')
     expect(result.candidates).toMatchObject([{ doi,title,abstract:null }])
     expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:19200/library-full/_search',expect.objectContaining({
       redirect:'error', body:expect.stringContaining('"collection":"PMC"'),
     }))
     const spec = resolvePaperSpec({discipline:'drustvene',workType:'d',topic})
     const discovery = await discoverSources({spec,topic,env,http:testClient([]),filters:{languages:null,yearFrom:null},connectors:{
       openalex:{id:'openalex',label:'OpenAlex',async search(){return {candidates:[]}}},
       crossref:{id:'crossref',label:'Crossref',async search(){return {candidates:[]}}},
     }})
     expect(discovery.maybe.some(c=>c.doi===doi)).toBe(true)
     expect(discovery.candidates.some(c=>c.doi===doi)).toBe(false)
     expect(discovery.coverage.some(c=>c.database.includes('OpenSearch')&&c.hits===1)).toBe(true)
     fetch.mockRejectedValueOnce(new Error('offline'))
     expect(await fullTextCandidates(topic,new Date(),env)).toMatchObject({ engine:'SQLite', candidates:[{doi}] })
     expect((await fullTextCandidates('other words',new Date(),env)).candidates).toEqual([])
     db.exec("UPDATE papers SET license='https://creativecommons.org/licenses/by-nc/4.0/'")
     expect((await fullTextCandidates(topic,new Date(),env)).candidates).toEqual([])
     db.exec("UPDATE papers SET license='https://creativecommons.org/licenses/by/4.0/',updated=0")
     expect((await fullTextCandidates(topic,new Date(),env)).candidates).toEqual([])
     db.exec('DELETE FROM papers')
     expect((await fullTextCandidates(topic,new Date(),env)).candidates).toEqual([])
     fetch.mockClear()
     await fullTextCandidates(topic,new Date(),{...env,PUBLIC_LIBRARY_OPENSEARCH:'0'})
     await fullTextCandidates(topic,new Date(),{NODE_ENV:'production'})
     await fullTextCandidates(doi,new Date(),env)
     expect(fetch).not.toHaveBeenCalled()
   } finally {
     vi.unstubAllGlobals()
     db.close()
     rmSync(dir,{recursive:true,force:true})
   }
 })
})

it('remote search only sends the topic and preserves Croatian provenance',async()=>{
 const remote=vi.fn().mockResolvedValue(Response.json([{source:'Hrčak',hash:'a'.repeat(64),title:'Primjer',doi:'10.21861/hgg.2022.84.01.01',lang:'hr',url:'https://hrcak.srce.hr/280384',authors:'A, B'}]))
 vi.stubGlobal('fetch',remote)
 try {
   const result=await fullTextCandidates('vode',new Date(),{LIBRARY_READ_TOKEN:'test', LIBRARY_SEARCH_URL:'https://library.example.org/v1/search'})
   expect(result.engine).toBe('Neon')
   expect(result.candidates[0]?.provider).toContain('hrcak')
   expect(JSON.parse(remote.mock.calls[0][1].body)).toEqual({q:'vode'})
 } finally {vi.unstubAllGlobals()}
})
