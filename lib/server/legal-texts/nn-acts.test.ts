// Propisi RH iz Narodnih novina: članak koji je novela mijenjala ne smije izaći kao važeći tekst.
import { describe, expect, it } from 'vitest'

import { NATIONAL_ACTS } from '../../academic/legal-source'
import { evaluateSourceAccess, effectivePolicy } from '../../empirical/source-policy'
import { ACTS, NN_INTERVAL_MS, nnRef, searchUrl } from '../../../scripts/legal-texts/narodne-novine.mjs'
import { articleId, articleLabel, citedArticles, legalEvidence, legalMissingArticles, legalMissingNote, LEGAL_PASSAGE_CHARS, LEGAL_TEXTS, namedArticlesOf, nnLabel, type LegalTextAct } from './index'

const nn = LEGAL_TEXTS.filter((act) => act.baseNn)
const act = (key: string) => nn.find((item) => item.key === key) as LegalTextAct
const article = (key: string, number: number, letter?: string) => act(key).articles.find((a) => a.number === number && a.letter === letter)
const source = (title: string) => ({ id: 's', title, type: 'legal' as const })
const cited = (title: string, text: string) => legalEvidence({ sources: [source(title)], query: '', cited: text }).map((p) => p.text)

describe('snimka propisa iz Narodnih novina', () => {
  it('deset akata s podrijetlom, danom provjere i brojem NN uz svaki članak', () => {
    expect(nn.map((a) => a.key).sort()).toEqual(['KZ', 'Ustav', 'ZKP', 'ZOO', 'ZPOUZP', 'ZPP', 'ZR', 'ZTD', 'ZUP', 'ZUS'])
    for (const item of nn) {
      expect(item.sourceUrl).toMatch(/^https:\/\/narodne-novine\.nn\.hr\/eli\/sluzbeni\/\d{4}\/\d+\/\d+$/)
      expect(item.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      const numbers = new Set([item.baseNn, ...(item.novels ?? []).map((n) => n.nn)])
      for (const a of item.articles) {
        expect(numbers.has(a.nn), `${item.key} ${a.number}`).toBe(true)
        for (const change of a.changes ?? []) expect(numbers.has(change.nn)).toBe(true)
        // Članak bez teksta smije postojati samo kad je brisan, budući ili ima navedene izmjene.
        if (!a.paragraphs.length) expect(Boolean(a.repealed || a.future || a.changes?.length), `${item.key} ${a.number}${a.letter ?? ''}`).toBe(true)
      }
      expect(JSON.stringify(item.articles)).not.toMatch(/<[a-z]+[\s>]|Odredbom članka \d+\. stavka \d+\. Zakona o izmjenama/i)
    }
  })

  it('popis brojeva NN u popisu literature sadrži svaku novelu iz snimke', () => {
    for (const item of nn) {
      const journal = NATIONAL_ACTS.find((a) => a.key === item.key)?.journal ?? ''
      for (const novel of (item.novels ?? []).filter((n) => n.kind !== 'none')) expect(journal.split(/[ ,]+/), `${item.key} NN ${novel.nn}`).toContain(novel.nn)
    }
  })

  it('tekst je doslovan, a zamijenjen članak nosi broj novele', () => {
    expect(article('ZR', 29)).toMatchObject({ nn: '93/14', heading: 'Zaštita privatnosti radnika' })
    expect(article('ZR', 29)?.changes).toBeUndefined()
    expect(article('ZR', 12)?.nn).toBe('151/22')
    expect(article('ZR', 17, 'a')?.nn).toBe('151/22')
    expect(article('ZOO', 1045)?.paragraphs[0].text).toBe('(1) Tko drugome prouzroči štetu, dužan je naknaditi je ako ne dokaže da je šteta nastala bez njegove krivnje.')
  })
})

describe('članak mijenjan novelom ne izlazi kao važeći', () => {
  it('svaki odlomak mijenjanog članka nosi upozorenje ili je sama izmjena, u svim aktima', () => {
    for (const item of nn) {
      const title = NATIONAL_ACTS.find((a) => a.key === item.key)?.title ?? ''
      for (const a of item.articles.filter((x) => x.changes?.some((c) => !c.from) && !x.repealed && !x.future).slice(0, 25)) {
        const out = cited(title, `čl. ${articleLabel(articleId(a.number, a.letter))} ${item.key}`)
        expect(out.length, `${item.key} ${a.number}${a.letter ?? ''}`).toBeGreaterThan(0)
        for (const text of out) expect(text).toMatch(/^\[(?:NN \S+; MIJENJAN: NN .+ovo nije važeći tekst, provjeri pročišćeni tekst|izmjena iz NN )/)
      }
    }
  }, 30_000)

  it('Zakon o radu, čl. 192: osnovni tekst s upozorenjem, novela i odluka Ustavnog suda koja je novelu ukinula', () => {
    const out = cited('Zakon o radu', 'čl. 192. ZR')
    expect(out[0]).toContain('MIJENJAN: NN 151/22, 64/23')
    expect(out.some((text) => text.startsWith('[izmjena iz NN 151/22, čl. 54. novele]'))).toBe(true)
    expect(out.some((text) => text.startsWith('[izmjena iz NN 64/23]') && text.includes('ukidaju'))).toBe(true)
  })

  it('pisanje: mijenjan članak ide s oznakom i kad ga odabere tema', () => {
    const out = legalEvidence({ sources: [source('Zakon o radu')], focus: 'Predmet kolektivnog ugovora', query: 'kolektivno pregovaranje' })
    expect(out.find((p) => p.pageLabel === '192')?.text).toContain('MIJENJAN')
  })

  it('negativna kontrola: nemijenjan članak nema upozorenje, nego broj NN i dan provjere novela', () => {
    const out = cited('Zakon o radu', 'čl. 29. ZR')
    expect(out.length).toBeGreaterThan(0)
    for (const text of out) expect(text).toMatch(/^\[NN 93\/14; novele provjerene \d+\.\d+\.\d{4}\.\] /)
    // Mutacija: isti članak s jednom izmjenom mora dobiti upozorenje.
    const plain = article('ZR', 29)
    if (!plain) throw new Error('nema čl. 29')
    expect(nnLabel(act('ZR'), { ...plain, changes: [{ nn: '1/27', article: 1, text: 'U članku 29. ...' }] })).toContain('MIJENJAN: NN 1/27')
  })

  it('brisan članak javlja samo da ne vrijedi, a izmjena koja još nije na snazi nosi dan', () => {
    const repealed = act('ZTD').articles.find((a) => a.repealed && !a.letter)
    const out = cited('Zakon o trgovačkim društvima', `čl. ${repealed?.number}. ZTD`)
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('BRISAN')
    // Dan stupanja na snagu čl. 32. i 33. NN 80/22 pomaknule su NN 36/24 i 72/25.
    expect(cited('Zakon o kaznenom postupku', 'čl. 409.a ZKP')[0]).toContain('JOŠ NIJE NA SNAZI, vrijedi od 1.7.2027.')
  })

  it('odlomak s oznakom stane u izvadak upute kad je stavak podijeljen', () => {
    const long = act('ZR').articles.find((a) => a.number === 192)
    expect(long?.paragraphs.length).toBeGreaterThan(1)
    for (const text of cited('Zakon o radu', 'čl. 192. ZR')) expect(text.length).toBeLessThanOrEqual(LEGAL_PASSAGE_CHARS)
  })
})

describe('lokatori hrvatskih propisa', () => {
  it('članak sa slovom i četveroznamenkasti članak su zasebni članci', () => {
    expect(citedArticles('čl. 17.a ZR', 'ZR').map(articleLabel)).toEqual(['17.a'])
    expect(citedArticles('čl. 1045. i 1046. ZOO', 'ZOO')).toEqual([1045, 1046])
    expect(citedArticles('čl. 5 i 6 ZR', 'ZR')).toEqual([5, 6])
    // Negativna kontrola: godina nije članak.
    expect(citedArticles('čl. 2016 ZOO', 'ZOO')).toEqual([])
    expect(articleLabel(articleId(507, 'lj'))).toBe('507.lj')
  })

  it('članak pripada aktu koji ga imenuje, a članak novele ne pripada zakonu koji mijenja', () => {
    expect(namedArticlesOf('Zakon o radu, čl. 29.', 'ZR')).toEqual([29])
    expect(namedArticlesOf('čl. 25. Zakona o provedbi Opće uredbe', 'ZPOUZP')).toEqual([25])
    expect(namedArticlesOf('čl. 25. Zakona o provedbi Opće uredbe', 'ZR')).toEqual([])
    expect(namedArticlesOf('Zakon o izmjenama i dopunama Zakona o radu, čl. 3.', 'ZR')).toEqual([])
    expect(namedArticlesOf('čl. 236. Kaznenog zakona', 'KZ')).toEqual([236])
  })

  it('članak kojeg u zakonu nema javlja se kao da nije u građi', () => {
    const missing = legalMissingArticles([source('Zakon o radu')], 'čl. 29. ZR i čl. 17.x ZR')
    expect(legalMissingNote(missing)).toContain('ZR čl. 17.x')
  })
})

describe('skripta dohvaća samo ono što registar dopušta', () => {
  it('svaka adresa je u registru, a razmak nije kraći od propisanog', () => {
    const env = { KATEDRA_EMPIRICAL_MODULE: 'true' }
    for (const item of ACTS) {
      for (const id of [item.base, ...item.changes.map((c: { id: string }) => c.id)]) expect(evaluateSourceAccess(nnRef(id).url, { mode: 'html', env })).toMatchObject({ allowed: true, sourcePolicyId: 'narodne-novine' })
      expect(evaluateSourceAccess(searchUrl(item.search), { mode: 'html', env }).allowed).toBe(true)
    }
    expect(NN_INTERVAL_MS).toBeGreaterThanOrEqual(effectivePolicy('narodne-novine')?.access.minIntervalMs ?? Infinity)
    expect(evaluateSourceAccess('https://narodne-novine.nn.hr/clanci/oglasi/638576.html', { mode: 'html', env })).toMatchObject({ allowed: false, reason: 'path_not_allowed' })
  })
})
