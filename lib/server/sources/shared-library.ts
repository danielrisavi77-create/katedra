// Poslužitelj, isključivo javni radovi. Nikada ne zapisujemo upit, korisnika, URL ili rukopis.
import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { baseCandidate, isHttpUrl, splitName } from './normalize'
import { contentTerms } from './queries'
import type { SourceCandidate } from './types'

type Env = Record<string, string | undefined>
type Paper = { doi: string; pmc: string; title: string; authors: string; journal: string; year: number; lang: string; license: string; url: string; updated: number; body: string }
const DOI = /^10\.\d{4,9}\/[-._;()/:a-z0-9+]{1,220}$/i
const licenses = ['licenses/by','licenses/by-sa'].flatMap(kind=>['1.0','2.0','2.5','3.0','4.0'].map(v=>kind+'/'+v)).concat('publicdomain/zero/1.0')
const valid = "updated > unixepoch()-2592000 AND license IN ("+licenses.map(l=>"'https://creativecommons.org/"+l+"/'").join(',')+")"

function libraryPath(env: Env) {
  return env.PUBLIC_LIBRARY_DB ?? (env.NODE_ENV === 'development' ? resolve(process.cwd(), '../shared/public-library/index.sqlite') : '')
}

function withLibrary<T>(env: Env, write: boolean, fallback: T, run: (db: DatabaseSync) => T): T {
  const path = libraryPath(env)
  if (!path || !existsSync(path)) return fallback
  let db: DatabaseSync | undefined
  try {
    const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    db = new sqlite.DatabaseSync(path, { readOnly: !write })
    db.exec('PRAGMA busy_timeout=250')
    return run(db)
  } catch {
    // Prekid rada knjižnice ne smije srušiti prijavu, pretragu ili naplatu.
    console.warn('Javna knjižnica nije dostupna.')
    return fallback
  } finally { db?.close() }
}

export function enqueueDois(values: readonly (string | null | undefined)[], env: Env = process.env) {
  const ids = [...new Set(values.map(v => v?.trim().toLowerCase()).filter((v): v is string => !!v && DOI.test(v)))]
  if (!ids.length) return 0
  return withLibrary(env, true, 0, db => {
    const insert = db.prepare(`INSERT OR IGNORE INTO queue(doi) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM papers WHERE doi=? AND ${valid})`)
    db.exec('BEGIN IMMEDIATE')
    let added = 0
    for (const id of ids) added += Number(insert.run(id, id).changes)
    db.exec('COMMIT')
    return added
  })
}

// Izdvajamo samo javne identifikatore, bez web upita i parametara poveznice.
function publicId(address: string) {
  try {
    const u = new URL(address)
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    if (u.hostname==='hrcak.srce.hr' && /^\/(?:clanak\/)?[0-9]+$/.test(u.pathname)) return 'hrcak:'+u.pathname.slice(1)
    if (u.hostname==='pmc.ncbi.nlm.nih.gov' && /^\/articles\/PMC[0-9]+\/?$/.test(u.pathname)) return u.pathname.split('/')[2]
    if (u.hostname==='arxiv.org' && /^\/abs\/\d{4}\.\d{4,5}(?:v\d+)?$/.test(u.pathname)) return 'arxiv:'+u.pathname.slice(5)
    if (u.hostname==='openalex.org' && /^\/W[0-9]+$/.test(u.pathname)) return 'openalex:'+u.pathname.slice(1)
    if (['doi.org','dx.doi.org'].includes(u.hostname)) {
      const doi=decodeURIComponent(u.pathname.slice(1))
      if (DOI.test(doi)) return 'doi:'+doi
    }
  } catch { return null }
  return null
}

function saveIds(urls: string[], env: Env) {
  const keys=[...new Set(urls.map(publicId).filter((s):s is string=>!!s))]
  const added=enqueueDois(keys.filter(s=>s.startsWith('doi:')).map(s=>s.slice(4)),env)
  const other=keys.filter(s=>!s.startsWith('doi:'))
  if (!other.length) return added
  return added+withLibrary(env,true,0,db=>{
    const add=db.prepare('INSERT OR IGNORE INTO public_ids(key) VALUES (?)')
    db.exec('BEGIN IMMEDIATE')
    let count=0
    for(const id of other)count+=Number(add.run(id).changes)
    db.exec('COMMIT')
    return count
  })
}

export function enqueueWeb(hits: readonly {url: string}[], env: Env = process.env) {
  return saveIds(hits.map(h=>h.url),env)
}

export function enqueueRegistry(rows: readonly SourceCandidate[], env: Env = process.env) {
  const verified=rows.filter(r=>r.provider.some(p=>['crossref','openalex','europepmc','pubmed','doaj','core','semanticscholar','hrcak'].includes(p)))
  return enqueueDois(verified.map(r=>r.doi),env) + saveIds(verified.flatMap(r=>!r.doi && r.url?[r.url]:[]),env)
}

export function localPaper(doi: string, env: Env = process.env): Paper | null {
  if (!DOI.test(doi)) return null
  return withLibrary<Paper | null>(env, false, null, db =>
    db.prepare(`SELECT * FROM papers WHERE doi=? AND ${valid}`).get(doi.toLowerCase()) as Paper | undefined ?? null)
}

export function localCandidates(topic: string, now: Date, env: Env = process.env): SourceCandidate[] {
  const words = [...new Set(topic.toLowerCase().match(/[\p{L}\d]{4,40}/gu) ?? [])].slice(0,8)
  if (!words.length && !DOI.test(topic.trim())) return []
  return withLibrary<SourceCandidate[]>(env, false, [], db => {
    const rows = DOI.test(topic.trim()) ? [] : db.prepare(`SELECT doi,title,authors,journal,year,lang,url,pmc FROM papers WHERE id IN
      (SELECT rowid FROM words WHERE words MATCH ? ORDER BY rank LIMIT 12) AND ${valid}`).all('title : ('+words.map(w => '"'+w+'"').join(' OR ')+')')
    // Bliski naslovi samo za izravan upit po DOI-ju. Ne dodaj ih kao dokaze.
    const doi=topic.trim().toLowerCase()
    if(DOI.test(doi)){
      const exact=db.prepare(`SELECT * FROM papers WHERE doi=? AND ${valid}`).get(doi)
      rows.length=0
      if(exact){
        rows.push(exact)
        if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='related'").get()){
          rows.push(...db.prepare(`SELECT p.* FROM papers p JOIN related r ON r.other=p.doi
            WHERE r.doi=? AND r.similarity>=0.65 AND ${valid} ORDER BY r.similarity DESC LIMIT 3`).all(doi))
        }
      }
    }
    return rows.map(row => paperCandidate(row as Paper, now))
  })
}

function paperCandidate(p: Paper, now: Date): SourceCandidate {
  return baseCandidate('europepmc', p.pmc, now, {
    title: p.title, doi: p.doi, type: 'article', year: p.year,
    authors: p.authors.split('; ').map(splitName), language: p.lang,
    venue: p.journal, url: p.url, openAccess: true,
  })
}

type BodyMatches = { engine: 'OpenSearch' | 'SQLite' | 'Neon'; candidates: SourceCandidate[] }

async function bodyHits(terms: string[], timeoutMs: number): Promise<string[]> {
  try {
    // Samo pojmovi teme i lokalna adresa. Odgovor ne treba sadržavati tekst ni metapodatke.
    const response = await fetch('http://127.0.0.1:19200/library-full/_search', {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        size: 24, _source: false, track_total_hits: false,
        query: { bool: {
          filter: [{ term: { collection: 'PMC' } }],
          must: [{ match: { body: { query: terms.join(' '), operator: 'and' } } }],
        } },
      }),
    })
    if (!response.ok) return []
    const result = await response.json()
    if (result.timed_out || result._shards?.failed || !Array.isArray(result.hits?.hits)) return []
    return result.hits.hits.slice(0, 24)
      .map((hit: { _id?: unknown }) => hit?._id)
      .filter((id: unknown) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))
  } catch {
    return []
  }
}

function libraryUrl(value: unknown): string | null {
  const url = typeof value === 'string' ? value.trim() : ''
  if (!isHttpUrl(url)) return null
  const parsed = URL.parse(url)
  return parsed && !parsed.username && !parsed.password ? url : null
}

// Jedan nečitljiv zapis ne smije sakriti ostale rezultate knjižnice.
function libraryHit(row: unknown, now: Date): SourceCandidate | null {
  if (!row || typeof row !== 'object') return null
  const { source, hash, doi, title, url, authors, lang } = row as Record<string, unknown>
  if (typeof source !== 'string' || !source.trim() || typeof hash !== 'string' || !hash.trim()
    || typeof title !== 'string' || !title.trim() || (authors != null && typeof authors !== 'string')
    || (lang != null && typeof lang !== 'string') || (url != null && typeof url !== 'string')
    || (doi != null && typeof doi !== 'string')) return null
  const provider = source.startsWith('Dabar/') ? 'dabar' : source.startsWith('Hrčak') ? 'hrcak' : 'library'
  const identifier = typeof doi === 'string' ? doi.trim().toLowerCase() : ''
  return baseCandidate(provider, hash, now, {
    title, doi: DOI.test(identifier) ? identifier : null, type:'article', openAccess:true,
    url: libraryUrl(url), language: typeof lang === 'string' ? lang.trim() || null : null,
    authors: typeof authors === 'string' ? authors.split(' · ')[0].split('; ').map(splitName) : [],
  })
}

/** Provjera prava i aktualnosti uvijek ide kroz lokalnu knjižnicu, čak i za pogotke indeksa. */
export async function fullTextCandidates(topic: string, now: Date, env: Env = process.env, deadline = Infinity): Promise<BodyMatches> {
  const empty: BodyMatches = { engine: 'SQLite', candidates: [] }
  const path = libraryPath(env)
  if ((!path || !existsSync(path)) && env.LIBRARY_READ_TOKEN?.trim()) {
    const timeout = Math.min(8000, Math.floor(deadline - Date.now()))
    if (timeout <= 0 || topic.trim().length < 3 || DOI.test(topic.trim())) return empty
    try {
      if (!env.LIBRARY_SEARCH_URL) return empty
      const endpoint = new URL(env.LIBRARY_SEARCH_URL)
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.pathname !== '/v1/search' || endpoint.search || endpoint.hash) return empty
      const response = await fetch(endpoint, {
        method:'POST', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(timeout),
        headers:{Authorization:'Bearer '+env.LIBRARY_READ_TOKEN,'Content-Type':'application/json'},
        body:JSON.stringify({q:topic.trim().slice(0,240)})
      })
      if (!response.ok) return empty
      const rows: unknown = await response.json()
      if (!Array.isArray(rows)) return empty
      const candidates = new Map<string, SourceCandidate>()
      for (const row of rows) {
        const candidate = libraryHit(row, now)
        if (!candidate) continue
        const existing = candidates.get(candidate.id)
        if (!existing) candidates.set(candidate.id, candidate)
        else if (candidate.doi) {
          // Redoslijed zapisa za isti DOI ne smije sakriti podatke prije probira.
          if (!existing.authors.length) existing.authors = candidate.authors
          existing.language ??= candidate.language
          existing.url ??= candidate.url
          existing.provider = [...new Set([...existing.provider, ...candidate.provider])]
        }
      }
      return { engine:'Neon', candidates:[...candidates.values()] }
    } catch { return empty }
  }
  if (!path || !existsSync(path) || DOI.test(topic.trim())) return empty
  const terms = contentTerms(topic).flatMap(t => t.match(/[\p{L}\p{N}]+/gu) ?? []).filter(t => t.length <= 40).slice(0, 8)
  if (!terms.length) return empty
  const enabled = (env.PUBLIC_LIBRARY_OPENSEARCH ?? (env.NODE_ENV === 'development' ? '1' : '0')) === '1'
  const timeout = Math.min(1500, Math.floor(deadline - Date.now()))
  const hashes = enabled && timeout > 0 ? await bodyHits(terms, timeout) : []
  return withLibrary<BodyMatches>(env, false, empty, db => {
    const query = 'body : (' + terms.map(t => '"' + t + '"').join(' AND ') + ')'
    const fields = 'doi,pmc,p.title,authors,year,journal,lang,url'
    if (hashes.length) {
      // Ne vjerujemo naslovu ili DOI-ju iz indeksa. Lokalno provjeri i hash i riječi u tijelu.
      const verify = db.prepare(`SELECT ${fields} FROM papers p JOIN words ON words.rowid=p.id
        WHERE hash=? AND ${valid} AND words MATCH ?`)
      const candidates: SourceCandidate[] = []
      for (const hash of new Set(hashes)) {
        const row = verify.get(hash, query)
        if (row) candidates.push(paperCandidate(row as Paper, now))
        if (candidates.length === 12) break
      }
      if (candidates.length) return { engine: 'OpenSearch', candidates }
    }
    const rows = db.prepare(`SELECT ${fields} FROM papers p JOIN words ON words.rowid=p.id
      WHERE ${valid} AND words MATCH ? ORDER BY rank LIMIT 12`).all(query)
    return { engine: 'SQLite', candidates: rows.map(row => paperCandidate(row as Paper, now)) }
  })
}

// Lokalna zbirka hrvatskih članaka, odvojena od književnih i enciklopedijskih izvora.
const croatianScope = "(w.repo='Hrčak - Portal hrvatskih znanstvenih i stručnih časopisa' OR w.repo LIKE 'Dabar/%') AND w.license IN ("+
  licenses.map(l=>"'https://creativecommons.org/"+l+"/'").join(',')+")"
type Work = {repo:string; filename:string; hash:string; title:string; authors:string; url:string; lang:string; license:string; body:string; received:number|null; pdf_url:string|null}
function workSql(db: DatabaseSync, full: boolean) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='works'").get()) return ''
  const receipts = db.prepare("SELECT 1 FROM sqlite_master WHERE name='desktop_receipts'").get()
  return 'SELECT w.repo,w.filename,w.hash,w.title,w.authors,w.url,w.lang,w.license,'+
    (full?'w.body,':'')+(receipts?'r.received,r.pdf_url':'null received,null pdf_url')+
    ' FROM works w '+(receipts?'LEFT JOIN desktop_receipts r ON r.hash=w.hash ':'')
}
function articleDoi(w: Work) {
  const value = (w.url.startsWith('https://doi.org/') ? w.url.slice(16) : w.filename).toLowerCase()
  return DOI.test(value) ? value : null
}
export function localCroatian(topic:string, now:Date, env:Env=process.env):SourceCandidate[] {
  return withLibrary<SourceCandidate[]>(env,false,[],db=>{
    const sql=workSql(db,false)
    if (!sql) return []
    const doi=topic.trim().toLowerCase()
    const terms=contentTerms(topic).flatMap(t=>t.match(/[\p{L}\p{N}]+/gu)??[]).filter(t=>t.length<=40).slice(0,8)
    if (!DOI.test(doi) && !terms.length) return []
    const rows=(DOI.test(doi) ?
      db.prepare(sql+' WHERE '+croatianScope+' AND (lower(w.filename)=? OR lower(w.url)=?) LIMIT 1').all(doi,'https://doi.org/'+doi):
      db.prepare(sql+' JOIN work_fts ON work_fts.rowid=w.id WHERE '+croatianScope+' AND work_fts MATCH ? ORDER BY rank LIMIT 12')
        .all('{title body} : ('+terms.map(t=>'"'+t+'"').join(' AND ')+')')) as unknown as Work[]
    return rows.map(w=>baseCandidate(w.repo.startsWith('Dabar/')?'dabar':'hrcak',w.hash,now,{
      title:w.title,doi:articleDoi(w),type:'article',url:w.url,oaPdfUrl:w.pdf_url,openAccess:true,
      authors:w.authors.split(' · ')[0].split('; ').map(splitName),language:w.lang,
    }))
  })
}

export function desktopText(doi:string|null, pdf:string|null|undefined, env:Env=process.env) {
  if (!doi && !pdf) return null
  return withLibrary<(Work & {doi:string|null;updated:number})|null>(env,false,null,db=>{
    const sql=workSql(db,true)
    if (!sql || !db.prepare("SELECT 1 FROM sqlite_master WHERE name='desktop_receipts'").get())return null
    const w=db.prepare(sql+' WHERE '+croatianScope+' AND r.received IS NOT NULL AND '+
      (doi?'lower(w.filename)=?':'r.pdf_url=?')+' LIMIT 1').get(doi?doi.toLowerCase():pdf!) as Work|undefined
    return w?.received ? {...w,doi:articleDoi(w),updated:w.received}:null
  })
}
