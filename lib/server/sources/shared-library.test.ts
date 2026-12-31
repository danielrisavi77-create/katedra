import { createHrcakConnector } from './connectors/hrcak'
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
    await discoverSources({spec,topic:title,env,http:testClient([]),connectors: { hrcak: createHrcakConnector(() => null),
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
     const discovery = await discoverSources({spec,topic,env,http:testClient([]),filters:{languages:null,yearFrom:null},connectors: { hrcak: createHrcakConnector(() => null),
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

describe('Puni tekst nakon spajanja s registrom', () => {
  const title = 'Razvoj ruralnih prostora'
  const topic = 'zaštita voda'
  const doi = '10.1212/rural'
  const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic })

  async function search(env: Record<string, string>, registryDoi: string | null, year = 2025) {
    const article = baseCandidate('crossref', '42', new Date(), {
      title, doi: registryDoi, type: 'article', year, authors: [{ family: 'Horvat', given: 'Ana' }],
    })
    return discoverSources({
      spec, topic, env, http: testClient([]), filters: { yearFrom: 2020 },
      connectors: { hrcak: createHrcakConnector(() => null),
        openalex: { id: 'openalex', label: 'OpenAlex', async search() { return { candidates: [] } } },
        crossref: { id: 'crossref', label: 'Crossref', async search() { return { candidates: [article] } } },
      },
    })
  }

  it.each(['registar', 'knjižnica'])('Neon i registar daju jedan pogodak kad DOI ima samo %s', async (withDoi) => {
    const hit = {
      source: 'Hrčak', title, hash: 'a'.repeat(64), authors: 'Horvat, Ana',
      doi: withDoi === 'knjižnica' ? doi : null, url: 'https://hrcak.srce.hr/42',
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([hit])))
    try {
      const result = await search({ LIBRARY_READ_TOKEN: 'test', LIBRARY_SEARCH_URL: 'https://library.example.org/v1/search' }, withDoi === 'registar' ? doi : null)
      expect(result.maybe).toMatchObject([{ doi, year: 2025, provider: ['crossref', 'hrcak'], relevanceReason: expect.stringContaining('u punom tekstu') }])
      expect(result.candidates).toHaveLength(0)
      expect(result.coverage.find(r => r.connector === 'library')).toMatchObject({ hits: 1, passedFilters: 1 })
    } finally { vi.unstubAllGlobals() }
  })

  it('lokalni Dabar bez DOI-ja zadržava dokaz iz punog teksta i nakon spajanja', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katedra-dabar-'))
    const env = { PUBLIC_LIBRARY_DB: join(dir, 'test.sqlite') }
    const db = new DatabaseSync(env.PUBLIC_LIBRARY_DB)
    try {
      db.exec(`CREATE TABLE queue(doi TEXT PRIMARY KEY);
        CREATE TABLE papers(id INTEGER PRIMARY KEY,doi TEXT,pmc TEXT,title TEXT,authors TEXT,year INTEGER,journal TEXT,lang TEXT,url TEXT,license TEXT,updated INTEGER);
        CREATE VIRTUAL TABLE words USING fts5(title,body);
        CREATE TABLE works(id INTEGER PRIMARY KEY,repo TEXT,filename TEXT,hash TEXT,title TEXT,authors TEXT,url TEXT,lang TEXT,license TEXT);
        CREATE VIRTUAL TABLE work_fts USING fts5(title,body);`)
      db.prepare(`INSERT INTO works VALUES(1,'Dabar/primjer','rad.pdf','abc',?,'Horvat, Ana','https://dabar.srce.hr/42','hr',
        'https://creativecommons.org/licenses/by/4.0/')`).run(title)
      db.prepare('INSERT INTO work_fts(rowid,title,body) VALUES(1,?,?)').run(title, topic)
      const result = await search(env, doi)
      expect(result.maybe).toMatchObject([{ doi, year: 2025, provider: ['crossref', 'dabar'], relevanceReason: expect.stringContaining('u punom tekstu') }])
      expect(result.candidates).toHaveLength(0)
      const old = await search(env, doi, 1990)
      expect(old.maybe).toHaveLength(0)
      expect(old.candidates).toHaveLength(0)
      db.exec("UPDATE works SET title='Planiranje gradova'; UPDATE work_fts SET title='Planiranje gradova'")
      const separate = await search(env, doi)
      expect(separate.maybe).toMatchObject([{ doi: null, year: null, provider: ['dabar'], relevanceReason: expect.stringContaining('Godina nije poznata') }])
      expect(separate.candidates).toHaveLength(0)
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('Udaljena knjižnica', () => {
  const env = { LIBRARY_READ_TOKEN:'test', LIBRARY_SEARCH_URL:'https://library.example.org/v1/search' }
  const row = { source:'Hrčak', hash:'a'.repeat(64), title:'Zaštita voda', doi:'10.1212/ABC', lang:'hr', url:'https://hrcak.srce.hr/42', authors:'Horvat, Ana; Kovač, Ivo' }
  it('ne šalje upit bez tokena, nakon roka ili za sam DOI', async () => {
    const remote = vi.fn()
    vi.stubGlobal('fetch', remote)
    try {
      await fullTextCandidates('vode', new Date(), {...env, LIBRARY_READ_TOKEN:'  '})
      await fullTextCandidates('vode', new Date(), env, Date.now()-1)
      await fullTextCandidates(row.doi, new Date(), env)
      expect(remote).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('izdvaja nevaljane zapise i spaja isti DOI neovisno o veličini slova', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([
      null, {...row, title:42}, {...row, authors:12}, row,
      {...row, doi:'10.1212/abc', hash:'b'.repeat(64)},
      {...row, source:'Dabar/primjer', hash:'c'.repeat(64), doi:null, authors:null}
    ])))
    try {
      const result = await fullTextCandidates('vode', new Date(), env)
      expect(result.candidates).toMatchObject([
        {doi:'10.1212/abc', authors:[{family:'Horvat'}, {family:'Kovač'}], provider:['hrcak']},
        {doi:null, authors:[], provider:['dabar']},
      ])
    } finally { vi.unstubAllGlobals() }
  })

  it.each(['Hrčak', 'Dabar'])('čuva autora za isti DOI kad prvi stigne %s', async first => {
    const topic = 'zaštita voda'
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic })
    const hrcak = { ...row, title: 'Razvoj ruralnih prostora', authors: null }
    const dabar = {
      ...hrcak, source: 'Dabar/primjer', hash: 'b'.repeat(64), doi: row.doi.toLowerCase(),
      url: 'https://dabar.srce.hr/42', authors: 'Horvat, Ana',
    }
    const other = { ...hrcak, doi: '10.1212/other', title: 'Planiranje gradova', hash: 'c'.repeat(64) }
    const hits = first === 'Hrčak' ? [hrcak, dabar, other] : [dabar, hrcak, other]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(hits)))
    try {
      const result = await discoverSources({
        spec, topic, env, http: testClient([]),
        connectors: { hrcak: createHrcakConnector(() => null),
          openalex: { id: 'openalex', label: 'OpenAlex', async search() { return { candidates: [] } } },
          crossref: { id: 'crossref', label: 'Crossref', async search() { return { candidates: [] } } },
        },
      })
      expect(result.maybe).toMatchObject([{
        doi: '10.1212/abc', authors: [{ family: 'Horvat', given: 'Ana' }],
        provider: expect.arrayContaining(['hrcak', 'dabar']),
      }])
      expect(result.coverage.find(r => r.connector === 'library')).toMatchObject({ hits: 2, passedFilters: 1 })
      expect(result.candidates).toHaveLength(0)
    } finally { vi.unstubAllGlobals() }
  })

  it.each(['Hrčak', 'Dabar'])('filtrira po poznatom jeziku istog DOI-ja kad prvi stigne %s', async first => {
    const topic = 'zaštita voda'
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic })
    const hrcak = { ...row, title: 'Razvoj ruralnih prostora', lang: null }
    const dabar = { ...hrcak, source: 'Dabar/primjer', hash: 'b'.repeat(64), doi: row.doi.toLowerCase(), lang: 'de' }
    const unknown = { ...hrcak, hash: 'c'.repeat(64), doi: '10.1212/other', title: 'Planiranje gradova' }
    const hits = first === 'Hrčak' ? [hrcak, dabar, unknown] : [dabar, hrcak, unknown]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(hits)))
    try {
      const result = await discoverSources({
        spec, topic, env, http: testClient([]), filters: { languages: ['hr'] },
        connectors: { hrcak: createHrcakConnector(() => null),
          openalex: { id: 'openalex', label: 'OpenAlex', async search() { return { candidates: [] } } },
          crossref: { id: 'crossref', label: 'Crossref', async search() { return { candidates: [] } } },
        },
      })
      expect(result.maybe).toMatchObject([{ doi: unknown.doi, language: null }])
      expect(result.candidates).toHaveLength(0)
      expect(result.coverage.find(r => r.connector === 'library')).toMatchObject({ hits: 2, passedFilters: 1 })
    } finally { vi.unstubAllGlobals() }
  })

  it('uzima prvi poznati jezik za isti DOI i ne prenosi ga na druge zapise', async () => {
    const hits = [
      { ...row, lang: '  ' }, { ...row, lang: 'hr' }, { ...row, lang: 'de' },
      { ...row, doi: null, hash: 'd'.repeat(64), lang: '' },
    ]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(hits)))
    try {
      const { candidates } = await fullTextCandidates(row.title, new Date(), env)
      expect(candidates).toMatchObject([{ doi: '10.1212/abc', language: 'hr' }, { doi: null, language: null }])
    } finally { vi.unstubAllGlobals() }
  })

  it.each(['Hrčak', 'Dabar'])('čuva poveznicu za isti DOI kad prvi stigne %s', async first => {
    const hrcak = { ...row, url: null }
    const dabar = { ...row, source: 'Dabar/primjer', hash: 'b'.repeat(64), doi: row.doi.toLowerCase(), url: 'https://dabar.srce.hr/42' }
    const other = { ...hrcak, doi: '10.1212/other', hash: 'c'.repeat(64) }
    const hits = first === 'Hrčak' ? [hrcak, dabar, other] : [dabar, hrcak, other]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(hits)))
    try {
      const { candidates } = await fullTextCandidates(row.title, new Date(), env)
      expect(candidates).toMatchObject([
        { doi: dabar.doi, url: dabar.url, provider: expect.arrayContaining(['hrcak', 'dabar']) },
        { doi: other.doi, url: null },
      ])
    } finally { vi.unstubAllGlobals() }
  })

  it('uzima prvu upotrebljivu poveznicu i preskače neispravne adrese i one s korisničkim imenom', async () => {
    const hits = [
      { ...row, url: '  ' }, { ...row, url: 'https://' }, { ...row, url: 'ftp://example.org/a' },
      { ...row, url: 'https://user@example.org/a' }, row, { ...row, url: 'https://example.org/other' },
      { ...row, doi: null, hash: 'd'.repeat(64), url: 'javascript:void(0)' },
    ]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(hits)))
    try {
      const { candidates } = await fullTextCandidates(row.title, new Date(), env)
      expect(candidates).toMatchObject([{ doi: '10.1212/abc', url: row.url }, { doi: null, url: null }])
    } finally { vi.unstubAllGlobals() }
  })

  it('pogotke samo u punom tekstu bez DOI-ja nudi za probir i poštuje pravila isključivanja', async () => {
    const topic = 'zaštita voda'
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd', topic })
    const hrcak = { ...row, doi: null, title: 'Razvoj ruralnih prostora' }
    const dabar = { ...hrcak, source: 'Dabar/primjer', hash: 'b'.repeat(64), title: 'Planiranje gradova', url: 'https://dabar.srce.hr/42' }
    const excluded = { ...hrcak, hash: 'c'.repeat(64), title: 'Upravljanje prostorom', authors: null, url: 'https://hrcak.srce.hr/43' }
    const foreign = { ...hrcak, hash: 'd'.repeat(64), title: 'Stadtplanung', lang: 'de', url: 'https://hrcak.srce.hr/44' }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json([hrcak, dabar, excluded, foreign])))
    try {
      const discovery = await discoverSources({
        spec, topic, env, http: testClient([]),
        // Zapis bez autora propuštamo kroz početni filtar kako bi ga isključilo pravilo probira.
        filters: { requireAuthor: false },
        connectors: { hrcak: createHrcakConnector(() => null),
          openalex: { id: 'openalex', label: 'OpenAlex', async search() { return { candidates: [] } } },
          crossref: { id: 'crossref', label: 'Crossref', async search() { return { candidates: [] } } },
        },
      })
      expect(discovery.coverage.find(c => c.connector === 'library')).toMatchObject({ hits: 4, passedFilters: 2 })
      expect(discovery.maybe.map(c => c.title).sort()).toEqual([dabar.title, hrcak.title])
      for (const candidate of discovery.maybe) {
        expect(candidate).toMatchObject({ doi: null, year: null, relevanceLevel: 'maybe' })
        expect(candidate.relevanceReason).toContain('u punom tekstu')
        expect(candidate.relevanceReason).toContain('Godina nije poznata')
      }
      expect(discovery.webDropped).toBeUndefined()
      expect(discovery.candidates).toHaveLength(0)
    } finally { vi.unstubAllGlobals() }
  })

  it('istek roka knjižnice ne odbacuje rezultate registra', async () => {
    const topic = 'zaštita voda'
    const spec = resolvePaperSpec({discipline:'drustvene',workType:'d',topic})
    const remote = vi.fn().mockRejectedValue(new DOMException('timeout', 'TimeoutError'))
    vi.stubGlobal('fetch',remote)
    try {
      const article = baseCandidate('crossref','42',new Date(),{doi:'10.1212/abc',title:row.title,type:'article',year:2024})
      const discovery = await discoverSources({spec,topic,env,http:testClient([]),filters:{languages:null,yearFrom:null},connectors: { hrcak: createHrcakConnector(() => null),
        openalex:{id:'openalex',label:'OpenAlex',async search(){return {candidates:[]}}},
        crossref:{id:'crossref',label:'Crossref',async search(){return {candidates:[article]}}},
      }})
      expect(remote).toHaveBeenCalledWith(new URL(env.LIBRARY_SEARCH_URL), expect.objectContaining({signal:expect.any(AbortSignal)}))
      expect(discovery.coverage.some(c=>c.hits>0 && /crossref/i.test(c.database))).toBe(true)
    } finally { vi.unstubAllGlobals() }
  })
})
