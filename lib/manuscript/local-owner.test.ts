// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { activeProjectId, canView, claimProject, enterLocalWork, figureIds, isTextElsewhere, localProjectsOf, markRemoved, markTextElsewhere, ownerOf, removedProjects, startAsGuest, stashActive, sweepStorage, viewerFromCookie } from './local-owner'

const open = (projectId: string, topic = projectId) => { localStorage.setItem('rp_manifest', JSON.stringify({ projectId, topic })); localStorage.setItem(`katedra_manuscript_ready:${projectId}`, '1') }
const active = () => activeProjectId(localStorage)
beforeEach(() => localStorage.clear())

describe('vlasništvo lokalnog rada', () => {
  it('tuđi rad se ne preuzima, a rad gosta postaje rad prvog prijavljenog', () => {
    expect(claimProject(localStorage, 'rad-ane', 'ana')).toBe(true)
    expect(claimProject(localStorage, 'rad-ane', 'iva')).toBe(false)
    expect(ownerOf(localStorage, 'rad-ane')).toBe('ana')
    expect([canView(localStorage, 'rad-ane', 'ana'), canView(localStorage, 'rad-ane', 'iva'), canView(localStorage, 'rad-ane', null)]).toEqual([true, false, false])
  })

  it('nakon odjave je rad zaključan, i kad je zatražen poveznicom; zapis se pritom ne dira', () => {
    open('rad-ane'); claimProject(localStorage, 'rad-ane', 'ana')
    const before = JSON.stringify(localStorage)
    expect(enterLocalWork(localStorage, null, null)).toEqual({ status: 'locked' })
    expect(enterLocalWork(localStorage, null, 'rad-ane')).toEqual({ status: 'locked' })
    // Izmišljena poveznica ne zaobilazi zaključavanje: početak bi inače ponudio vlasnikovu temu.
    expect(enterLocalWork(localStorage, null, 'nepostojeci')).toEqual({ status: 'locked' })
    expect(JSON.stringify(localStorage)).toBe(before)
  })

  it('drugi račun dobiva prazan početak, a prvi se vraća u svoj rad', () => {
    open('rad-ane'); claimProject(localStorage, 'rad-ane', 'ana')
    expect(enterLocalWork(localStorage, 'iva', 'rad-ane')).toEqual({ status: 'open', foreignRequest: true })
    expect(active()).toBeNull()
    open('rad-ive'); claimProject(localStorage, 'rad-ive', 'iva')
    expect(enterLocalWork(localStorage, 'ana', null)).toEqual({ status: 'open', foreignRequest: false })
    expect(JSON.parse(localStorage.getItem('rp_manifest')!)).toEqual({ projectId: 'rad-ane', topic: 'rad-ane' })
    enterLocalWork(localStorage, 'iva', null)
    expect(active()).toBe('rad-ive')
  })

  it('rad gosta ostaje otvoren kad se prijavi, i kad račun na uređaju već ima rad', () => {
    open('rad-ane'); claimProject(localStorage, 'rad-ane', 'ana')
    startAsGuest(localStorage)
    expect(active()).toBeNull()
    open('rad-gosta')
    expect(enterLocalWork(localStorage, null, null).status).toBe('open')
    enterLocalWork(localStorage, 'ana', null)
    expect(active()).toBe('rad-gosta')
  })

  it('odjava drugog računa ne sprema tuđi otvoreni rad pod svoj ključ', () => {
    open('rad-ive'); claimProject(localStorage, 'rad-ive', 'iva')
    stashActive(localStorage, 'ana')
    enterLocalWork(localStorage, 'ana', null)
    expect(active()).toBeNull()
    enterLocalWork(localStorage, 'iva', null)
    expect(active()).toBe('rad-ive')
  })

  it('tuđi rad pod ključem računa se ne vraća', () => {
    claimProject(localStorage, 'rad-ive', 'iva')
    localStorage.setItem('katedra_local_active_v1:ana', JSON.stringify({ rp_manifest: JSON.stringify({ projectId: 'rad-ive' }) }))
    enterLocalWork(localStorage, 'ana', null)
    expect(active()).toBeNull()
  })

  it('u punoj pohrani odjava čuva pokazivač na rad, a kad ni on ne stane, ništa ne nestaje i tuđi rad se ne otvara', () => {
    open('rad-ane', 'Tema '.repeat(50)); claimProject(localStorage, 'rad-ane', 'ana')
    const limited = (max: number) => ({
      getItem: (key: string) => localStorage.getItem(key), removeItem: (key: string) => localStorage.removeItem(key),
      setItem: (key: string, value: string) => { if (key.startsWith('katedra_local_active_v1:') && value.length > max) throw new DOMException('full', 'QuotaExceededError'); localStorage.setItem(key, value) },
    })
    const before = localStorage.getItem('rp_manifest')
    stashActive(limited(0), 'ana')
    expect(localStorage.getItem('rp_manifest')).toBe(before)
    expect(enterLocalWork(limited(0), 'iva', null)).toEqual({ status: 'locked' })

    stashActive(limited(100), 'ana')
    expect(active()).toBeNull()
    enterLocalWork(localStorage, 'ana', null)
    expect(active()).toBe('rad-ane')
  })

  it('rad koji vlasnik ponovno otvori više nije na popisu za uklanjanje; tuđe otvaranje ga ne skida', () => {
    claimProject(localStorage, 'rad-ane', 'ana'); markRemoved(localStorage, ['rad-ane', 'rad-dva'])
    claimProject(localStorage, 'rad-ane', 'iva')
    expect(removedProjects(localStorage)).toEqual(['rad-ane', 'rad-dva'])
    claimProject(localStorage, 'rad-ane', 'ana')
    expect(removedProjects(localStorage)).toEqual(['rad-dva'])
  })

  it('prazan početak gosta ne zaklanja zadnji rad računa', () => {
    open('rad-ane'); claimProject(localStorage, 'rad-ane', 'ana')
    startAsGuest(localStorage)
    localStorage.setItem('rp_manifest', JSON.stringify({ projectId: 'tek-otvoren' }))
    enterLocalWork(localStorage, 'ana', null)
    expect(active()).toBe('rad-ane')
  })

  it('popis radova: samo vlastiti i otvoreni rad gosta', () => {
    open('rad-gosta'); claimProject(localStorage, 'rad-ane', 'ana')
    const all = ['rad-ane', 'rad-gosta', 'nepoznat'].map((projectId) => ({ projectId }))
    expect(localProjectsOf(localStorage, 'ana', all).map((item) => item.projectId)).toEqual(['rad-ane', 'rad-gosta'])
    expect(localProjectsOf(localStorage, 'iva', all).map((item) => item.projectId)).toEqual(['rad-gosta'])
    expect(localProjectsOf(localStorage, null, all).map((item) => item.projectId)).toEqual(['rad-gosta'])
  })
})

describe('uklanjanje zapisa', () => {
  it('briše svaki ključ projekta, i onaj koji ovaj kod ne poznaje; tuđi i opći ostaju, a vlasnik se pamti', () => {
    open('projekt-ane-1'); claimProject(localStorage, 'projekt-ane-1', 'ana')
    markTextElsewhere(localStorage, 'projekt-ane-1')
    localStorage.setItem('neki_novi_zapis_v9:projekt-ane-1:izvoz', 'x')
    localStorage.setItem('katedra_mentor_tasks:projekt-ive-1', 'x')
    localStorage.setItem('katedra-theme', 'dark')
    sweepStorage(localStorage, ['projekt-ane-1'])
    expect(Object.keys(localStorage).sort()).toEqual(['katedra-theme', 'katedra_local_owner_v1', 'katedra_mentor_tasks:projekt-ive-1'])
    expect(ownerOf(localStorage, 'projekt-ane-1')).toBe('ana')
    expect(isTextElsewhere(localStorage, 'projekt-ane-1')).toBe(false)
  })
})

describe('slike rada', () => {
  it('oštećen rad s praznim poglavljem ne zaustavlja uklanjanje', () => {
    const image = { content: { type: 'doc', content: [{ type: 'image', attrs: { imageId: 'slika-1' } }] } }
    expect(figureIds([{ sections: [null, image] } as unknown as Parameters<typeof figureIds>[0][number]])).toEqual(['slika-1'])
  })
})

describe('gledatelj iz kolačića', () => {
  const encode = (value: unknown) => `base64-${btoa(unescape(encodeURIComponent(JSON.stringify(value)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
  it('čita račun i iz podijeljenog kolačića, bez obzira na redoslijed', () => {
    const value = encode({ user: { id: 'ana', email: 'čšž@primjer.hr' } })
    expect(viewerFromCookie(`a=1; sb-ref-auth-token=${value}`)).toBe('ana')
    expect(viewerFromCookie(`sb-ref-auth-token.1=${value.slice(20)}; sb-ref-auth-token.0=${value.slice(0, 20)}`)).toBe('ana')
    expect(viewerFromCookie(`sb-ref-auth-token=${encode({ access_token: `x.${btoa(JSON.stringify({ sub: 'ana' }))}.y` })}`)).toBe('ana')
  })
  it('bez prijave, s neispravnim zapisom ili samo s PKCE kolačićem nema gledatelja', () => {
    for (const cookie of ['', 'sb-ref-auth-token=smece', `sb-ref-auth-token-code-verifier=${encode({ user: { id: 'ana' } })}`]) expect(viewerFromCookie(cookie)).toBeNull()
  })
})
