import { createHash } from 'node:crypto'
import type { ObranjeniSource } from './checks'
import type { DocumentSnapshot } from './document-identity'
import { catalogIdentity } from './catalog-identity'
import rules from './edition-rules.json'

const norm = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const invert = (s: string) => s.split(', ').reverse().join(' ')
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Read dates from the instrument or the actual edition. A subject date alone is insufficient. */
export function scholarlyEdition(source: ObranjeniSource, doc: DocumentSnapshot[string]): boolean {
  const url = new URL(doc.url)
  const authors = source.authors || ''
  const author = norm(authors)
  const original = source.title || ''
  const title = norm(original)
  const year = String(source.year).replace(/[a-z]$/, '')
  if (url.protocol !== 'https:' || !title || !/^\d{4}$/.test(year) || !doc.textSha256) return false
  if (url.hostname === 'urn.nsk.hr' && doc.kind === 'PDF') {
    // Match the repository cover, including the permanent identifier. Do not use the download date.
    const cover = doc.text.split('\f',1)[0].replace(/\s+/gu,' ').trim()
    const heading = /^(.{3,600}?) Master's thesis \/ Diplomski rad(?: \(sveučilišni\))? (\d{4}) Degree Grantor /iu.exec(cover)
    const urn = /Permanent link \/ Trajna poveznica: (https:\/\/urn\.nsk\.hr\/urn:nbn:hr:\d+:\d+)(?: |$)/.exec(cover)
    if (!heading || !urn || urn[1] !== doc.url || heading[2] !== year) return false
    const inside = norm(doc.text.split('\f').slice(1,4).join(' ').slice(0,6000))
    if (!inside.replaceAll(' ','').includes(title.replaceAll(' ','')) ||
        !author.split(' ').every(part => (' '+inside+' ').includes(' '+part+' '))) return false
    const name = norm(heading[1]).slice(title.length + 1)
    if (!norm(heading[1]).startsWith(title+' ') || !name || !heading[1].includes(',')) return false
    const byline = heading[1].split(',').at(-1)?.trim() || ''
    return !!byline && name.endsWith(' '+norm(byline)) &&
      (name === author || norm(byline)+' '+name.slice(0,-norm(byline).length-1) === author)
  }
  if (url.hostname === 'archive.org') {
    const by = doc.metadata.author
    if (typeof by !== 'string' || !by || !authors.includes(', ') || norm(invert(authors)) !== norm(by)) return false
    const raw = doc.text.replace(/\s+/gu, ' ').trim()
    const start = raw.indexOf(original+' Vorbemerkung')
    if (start >= 0 && /Umgestaltung und Erweiterung von Artikeln/i.test(raw.slice(start,start+450))) return false
    const toc = norm(raw.slice(-32000))
    if (new RegExp('(?:^| )'+title+' [a-z]+ '+year+' [0-9]{1,4} ').test(toc) &&
        norm(raw.slice(0,-32000)).includes(title+' ')) return true
    return start >= 0 && new RegExp('[0-9]{1,2}\\. [A-Za-z]+ '+year+' '+esc(by)+'\\b').test(raw.slice(start,start+1600))
  }
  if (url.hostname === 'mwg-digital.badw.de') {
    const raw = doc.text.replace(/\s+/gu, ' ')
    if (!raw.includes('Die digitale Max Weber-Gesamtausgabe')) return false
    const lecture = /2\. Text (.{5,80}?) (\d{4}) in: MWG I\/\d+, hg\. von/.exec(raw)
    if (author === 'weber max' && lecture && year === lecture[2]) {
      const name = norm(lecture[1])
      if (url.pathname.endsWith('/stichwortmanuskript/')) {
        return title === 'stichwortmanuskript zu '+name && raw.includes('[1. Stichwortmanuskript zu „'+lecture[1]+'“] N1')
      }
      if (title === name && url.pathname === '/'+name.replaceAll(' ','-')+'/') {
        return new RegExp('\\[\\d+\\] \\[B \\d+\\] '+esc(lecture[1])+' ').test(raw)
      }
    }
    const cat = doc.metadata.catalog as {text?: string; textSha256?: string; url?: string} | undefined
    if (!cat || typeof cat.text !== 'string' || createHash('sha256').update(cat.text).digest('hex') !== cat.textSha256) return false
    const volume = /MWG I\/(\d+(?:-\d+)?): (.{5,160}?), hg\. von (.{4,160}?) \((\d{4})\)/.exec(cat.text)
    if (!volume || volume[4] !== year || cat.url !== 'https://mwg-digital.badw.de/band-i-'+volume[1]+'/') return false
    const credit = 'MWG I/'+volume[1]+', hg. von '+volume[3]
    if (!raw.includes(credit)) return false
    if (author === 'weber max') {
      return (title === norm(volume[2]) && norm(raw).includes(title+' '+norm(credit))) ||
        (raw.includes('['+original+'.]in: '+credit) && (' '+norm(cat.text)+' ').includes(' '+title+' editorischer bericht s '))
    }
    return !!lecture && raw.includes(lecture[0].split(' in: ')[0]+' in: '+credit) &&
      volume[3].split(' in Zusammenarbeit')[0] === authors.split(' i ').map(invert).join(' und ') &&
      title === 'editorischer bericht zu '+norm(lecture[1]) && url.pathname.endsWith('/editorischer-bericht/') &&
      /\[\d+\] Editorischer Bericht Zur Entstehung/.test(raw)
  }
  for (const rule of rules) {
    if (url.hostname !== rule.host || author !== rule.author) continue
    const text = ' '+norm(doc.text)+' '
    const m = new RegExp(rule.pattern).exec(text)
    const heading = new RegExp(rule.heading || '(.*)').exec(norm(doc.title || ''))
    if (!m || !heading) continue
    const expand = (s: string) => s.replace(/\$(\d)/g, (_, i) => m[Number(i)]).replaceAll('{heading}',heading[1])
    if (expand(rule.title) === title && expand(rule.year) === year &&
      (!rule.path || url.pathname === expand(rule.path)) &&
      rule.requires.every(term => text.includes(' '+expand(term)+' '))) return true
  }
  return catalogIdentity(source,doc)
}
