import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { documentIdentity } from './document-identity'

function snapshot(url: string, text: string, title = '') {
  return { [url]: { url, text, title, checkedAt: '2026-01-01T00:00:00Z', kind: 'PDF',
    sha256: 'a'.repeat(64), textSha256: createHash('sha256').update(text).digest('hex'), metadata: {} } }
}

it('matches a repository cover against its persistent URL and defence year', () => {
  const url = 'https://urn.nsk.hr/urn:nbn:hr:114:123'
  const text = "Razvoj općina Marić, Ana Master's thesis / Diplomski rad (sveučilišni) 2022 Degree Grantor / Ustanova Permanent link / Trajna poveznica: "+url+' Download date 2026\fAna Marić\nRAZVOJ OPĆINA\nDiplomski rad'
  const source = { title: 'Razvoj općina', authors: 'Ana Marić', year: '2022', urlOrDoi: url }
  const doc = snapshot(url,text)
  for (const bad of [text.split('\f')[0], text.replace('Ana Marić','Eva Horvat'), text.replace('RAZVOJ OPĆINA','DRUGA TEMA')]) {
    expect(documentIdentity(source,snapshot(url,bad))?.status).not.toBe('verified')
  }
  expect(documentIdentity(source,doc)?.status).toBe('verified')
  for (const change of [{year:'2026'}, {authors:'Eva Marić'}, {title:'Općine'}]) {
    expect(documentIdentity({...source,...change},doc)?.status).not.toBe('verified')
  }
  expect(documentIdentity({...source,urlOrDoi:url+'1'},snapshot(url+'1',text))?.status).not.toBe('verified')
})

it('rejects entry into force as the adoption year and avoids non-authoritative hosts', () => {
  const url = 'https://www.ohchr.org/en/instruments-mechanisms/instruments/test'
  const title = 'Convention on Public Participation'
  const text = 'Welcome to the United Nations '+title+' ADOPTED 12 May 1971 BY General Assembly resolution 21 Entry into force 1978.'
  const source = { title, authors: 'Ujedinjeni narodi', year: '1971', urlOrDoi: url }
  const doc = snapshot(url,text,title+' | OHCHR')
  expect(documentIdentity(source,doc)?.status).toBe('verified')
  expect(documentIdentity({...source,year:'1978'},doc)?.status).not.toBe('verified')
  const other = 'https://www.ohchr.org.example.org/file'
  expect(documentIdentity({...source,urlOrDoi:other},snapshot(other,text,title+' | OHCHR'))?.status).not.toBe('verified')
})

it('does not fall back to generic metadata when a valid cover wraps a different thesis', () => {
  const url = 'https://urn.nsk.hr/urn:nbn:hr:114:123'
  const text = "Razvoj općina\n\nMarić, Ana\n\nMaster's thesis / Diplomski rad (sveučilišni)\n2022\nDegree Grantor / Ustanova\nPermanent link / Trajna poveznica: "+url+'\fAna Horvat\nNOVI GRADOVI'
  expect(documentIdentity({title:'Razvoj općina',authors:'Marić, Ana',year:'2022',urlOrDoi:url},
    snapshot(url,text))?.status).toBe('needs_review')
})
