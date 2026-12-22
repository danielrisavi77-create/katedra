// Deseti val: oznaka građe ista u svim koracima, cijeli članak propisa, sinteza bez mjerenja odlomaka, građa potpoglavlja.
import { describe, expect, it } from 'vitest'
import { chapterEvidence } from '../../academic/evidence-coverage'
import { METADATA_ONLY, PASSAGES_NOT_SHOWN } from '../../manuscript/source-provenance'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { legalEvidence } from '../legal-texts'
import { partMaterialNote } from './autopilot-prompts'
import { buildCitedSourceBlock, buildSourceBlock, SEPARATE_OPINION_TAG } from './source-context'

const bare: ManuscriptSourceV1 = { id: 'doi:10.1/a', title: 'Repositioning for pressure injury prevention', authors: 'Gillespie, Brigid', year: '2020', verified: true, origin: 'registry', type: 'article' }

describe('oznaka građe', () => {
  it('pročitan izvor bez odlomaka uz korak nije "samo metapodaci", ni u pisanju ni u provjeri citata', () => {
    for (const fullTextIds of [new Set([bare.id]), undefined]) {
      const tag = fullTextIds ? PASSAGES_NOT_SHOWN : METADATA_ONLY
      expect(buildSourceBlock({ sources: [bare], budget: 5000, fullTextIds })).toContain(tag)
      expect(buildCitedSourceBlock({ sources: [bare], cited: [0], budget: 5000, fullTextIds })).toContain(tag)
    }
  })
  it('izdvojeno mišljenje nosi oznaku umjesto broja točke', () => {
    const ruling: ManuscriptSourceV1 = { id: 'web:p', title: 'Bărbulescu protiv Rumunjske, br. 61496/08', authors: '', year: '2017', verified: false, origin: 'registry', type: 'legal' }
    const block = (part?: 'izdvojeno') => buildSourceBlock({ sources: [ruling], budget: 5000, passages: [{ sourceId: ruling.id, pageLabel: null, pageKind: 'none', passage: 1, ...(part ? { part } : {}), text: 'We respectfully disagree with the majority.' }] })
    expect(block('izdvojeno')).toContain(SEPARATE_OPINION_TAG)
    expect(block()).not.toContain(SEPARATE_OPINION_TAG)
  })
})

describe('propisi za pisanje', () => {
  const act = (id: string, title: string): ManuscriptSourceV1 => ({ id, title, authors: '', year: '2014', verified: true, origin: 'registry', type: 'legal' })
  const labour = act('legal:ZR', 'Zakon o radu')
  const gdpr = { ...act('legal:OUZP', 'Uredba (EU) 2016/679 Europskog parlamenta i Vijeća od 27. travnja 2016. o zaštiti pojedinaca (Opća uredba o zaštiti podataka)'), urlOrDoi: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:32016R0679' }
  it('članak iz teme dijela stiže cijeli: ZR čl. 29 st. 1 do 3 i GDPR čl. 6 st. 1 t. (f)', () => {
    const out = legalEvidence({ sources: [labour, gdpr], focus: 'Zaštita privatnosti radnika i pravna osnova: legitimni interes', query: 'Nadzor radnika' })
    const text = (label: string, id: string) => out.filter((item) => item.pageLabel === label && item.sourceId === id).map((item) => item.text).join(' ')
    for (const paragraph of ['(1) ', '(2) ', '(3) ']) expect(text('29', labour.id)).toContain(paragraph)
    expect(text('6', gdpr.id)).toMatch(/\(f\)/)
  })
  it('praksa Agencije ne povlači članke o ustroju tijela, a dio o ovlastima ih dobiva', () => {
    const labels = (focus: string) => legalEvidence({ sources: [gdpr], focus, query: 'Nadzor radnika' }).map((item) => item.pageLabel)
    expect(labels('Domaća sudska praksa i praksa AZOP-a o nadzoru radnika')).not.toEqual(expect.arrayContaining(['51']))
    expect(labels('Ovlasti AZOP-a i nadzornog tijela')).toEqual(expect.arrayContaining(['58']))
  })
})

describe('pokrivenost sinteze', () => {
  const source: ManuscriptSourceV1 = { ...bare, abstract: 'Kratak sažetak o okretanju bolesnika i učestalosti ozljeda.' }
  it('uvod i zaključak se ne mjere duljinom sažetka, a razrada se mjeri', () => {
    const of = (role: string, sources = [source]) => chapterEvidence({ title: 'Dio', words: 950, sources: ['I1'], role }, sources)
    expect(of('zakljucak').verdict).toBe('dovoljno')
    expect(of('uvod').verdict).toBe('dovoljno')
    expect(of('analiza')).toMatchObject({ verdict: 'smanjen_opseg' })
    expect(of('analiza').recommendedWords).toBeLessThan(100)
    // Bez ikakve građe i sinteza čeka autora.
    expect(of('zakljucak', [bare]).verdict).toBe('treba_autora')
  })
})

describe('građa potpoglavlja', () => {
  it('uputa kaže da puni tekst ne postoji; bez planiranih izvora nema napomene', () => {
    expect(partMaterialNote(['I9', 'I10'], ['I4'])).toMatch(/nijedan planirani izvor nema odlomak punog teksta \(I9, I10: samo sažetak; I4: ni sažetak ni puni tekst\)/)
    expect(partMaterialNote([], [])).toBe('')
  })
})
