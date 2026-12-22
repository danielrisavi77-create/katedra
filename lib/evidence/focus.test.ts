import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { focusMissing, orderForClaims, orderForFocus, properNames, rankForFocus } from './focus'
import { rankPassages } from './rank'
import { tokenize } from './text'
import type { EvidencePassage } from './types'

const passage = (id: string, text: string, sourceId = 's', page = '1', number = 1): EvidencePassage => ({ id, sourceId, pageLabel: page, pageKind: 'physical', passage: number, text, charStart: 0, charEnd: text.length })
const snap = (sourceId: string, text: string, number = 1): EvidenceSnapshot => ({ sourceId, pageLabel: String(number), pageKind: 'physical', passage: 1, text })

const BARBULESCU = 'In Barbulescu v. Romania the Grand Chamber set out the factors for the monitoring of messages.'
const GENERAL = 'Employee monitoring and data protection of employees at work: employee monitoring in general and data protection.'

describe('rangiranje prema potpoglavlju', () => {
  it('ime presude iz naslova nadjačava opće riječi teme, bez obzira na dijakritike', () => {
    const focus = { title: 'Predmet Bărbulescu protiv Rumunjske', text: 'Činjenice i mjerila za nadzor komunikacije.', context: 'nadzor zaposlenika employee monitoring data protection' }
    expect(rankForFocus(focus, [passage('a', GENERAL), passage('b', BARBULESCU, 's', '2')])[0].passage.id).toBe('b')
    // Negativna kontrola: dosadašnji upit (naslov poglavlja, tema i upiti, bez potpoglavlja) prvi stavlja opći odlomak.
    expect(rankPassages(tokenize('Analiza sudske prakse nadzor zaposlenika employee monitoring data protection'), [passage('a', GENERAL), passage('b', BARBULESCU, 's', '2')])[0].passage.id).toBe('a')
  })

  it('hrvatski plan nalazi strani izvor preko rječnika i srodnica', () => {
    const items = [passage('a', 'The weather in the region was mild.'), passage('b', 'A questionnaire was sent to the respondents.', 's', '2'), passage('c', 'Logistic regression was applied.', 's', '3')]
    expect(rankForFocus({ title: 'Upitnik i ispitanici' }, items).map((item) => item.passage.id)).toEqual(['b'])
    expect(rankForFocus({ title: 'Logistička regresija' }, items).map((item) => item.passage.id)).toEqual(['c'])
  })

  it('odlomak iza opisa presude na istoj stranici ide uz njega, na drugoj stranici ne', () => {
    const next = 'First, it must be determined whether the person was notified in advance.'
    const ids = (page: string) => rankForFocus({ title: 'Predmet Bărbulescu' }, [passage('a', BARBULESCU, 's', '1', 1), passage('b', next, 's', page, 2)]).map((item) => item.passage.id)
    expect(ids('1')).toEqual(['a', 'b'])
    expect(ids('2')).toEqual(['a'])
  })

  it('vlastita imena: usred rečenice i u paru na početku, ne prva riječ rečenice', () => {
    expect(properNames('Predmet Bărbulescu protiv Rumunjske')).toEqual(['Bărbulescu', 'Rumunjske'])
    expect(properNames('Antović i Mirković te drugi predmeti. Praćenje lokacije.')).toEqual(['Antović', 'Mirković'])
  })
})

describe('poredak na serveru', () => {
  const pool = [...Array.from({ length: 6 }, (_, i) => snap('drugi', `${GENERAL} ${i}`, i + 1)), ...Array.from({ length: 6 }, (_, i) => snap('planirani', `${BARBULESCU} ${i}`, i + 1))]

  it('planirani izvor nosi dio, a ostali ga dopunjuju', () => {
    const out = orderForFocus({ title: 'Predmet Bărbulescu', context: 'employee monitoring' }, pool, new Set(['planirani']), 5)
    expect(out[0].sourceId).toBe('planirani')
    expect(out.filter((item) => item.sourceId === 'planirani')).toHaveLength(6)
    // Općeniti odlomak drugog izvora ne ulazi radi broja; odlomak o istom predmetu ulazi, najviše dva po izvoru.
    expect(out.filter((item) => item.sourceId === 'drugi')).toHaveLength(0)
    const about = orderForFocus({ title: 'Predmet Bărbulescu', context: 'employee monitoring' }, [...pool, ...[7, 8, 9].map((n) => snap('drugi', `${BARBULESCU} Note ${n}`, n))], new Set(['planirani']), 5)
    expect(about.filter((item) => item.sourceId === 'drugi')).toHaveLength(2)
    // Bez planiranog izvora s odlomcima vrijedi ista granica za sve.
    const equal = orderForFocus({ title: 'Nadzor zaposlenika', context: 'employee monitoring' }, pool, new Set(['bez teksta']), 5)
    expect(equal.filter((item) => item.sourceId === 'drugi')).toHaveLength(5)
  })

  it('provjera citata: prvi je odlomak o tvrdnji koja izvor citira, i ništa ne ispada', () => {
    const items = [snap('a', GENERAL), snap('a', 'Hidden cameras were installed in the supermarket after thefts.', 2)]
    const text = 'Nadzor zaposlenika (employee monitoring, data protection) opće je pitanje.\n\nSkrivene kamere u supermarketu, hidden cameras, opisuje Komanovics.'
    expect(orderForClaims(text, items, new Map([['a', 'Komanovics']])).map((item) => item.pageLabel)).toEqual(['2', '1'])
    // Negativna kontrola: bez prezimena mjeri se cijeli tekst, pa je opći odlomak prvi.
    expect(orderForClaims(text, items, new Map()).map((item) => item.pageLabel)).toEqual(['1', '2'])
  })
})

describe('predmet potpoglavlja kojeg nema u građi', () => {
  it('javlja imena samo kad građa ne spominje nijedno', () => {
    expect(focusMissing('Predmet Bărbulescu protiv Rumunjske', [GENERAL])).toEqual(['Bărbulescu', 'Rumunjske'])
    expect(focusMissing('Predmet Bărbulescu protiv Rumunjske', [GENERAL, BARBULESCU])).toEqual([])
    expect(focusMissing('Mjerila i njihova primjena', [])).toEqual([])
  })
})
