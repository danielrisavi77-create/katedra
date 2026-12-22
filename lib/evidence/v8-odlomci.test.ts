// Osmi val (out10): naslovnice, životopisi i popisi među odlomcima, slabi odlomci i građa za provjeru citata.
import { describe, expect, it } from 'vitest'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { citationEvidence } from './citation-evidence'
import { looksLikeFrontMatter, looksLikeListing, looksLikeStudyMethod, materialPassages } from './passages'
import { evidenceForSection } from './snapshot'
import type { EvidenceSourceRecord } from './types'

const record = (sourceId: string, texts: string[]): EvidenceSourceRecord => {
  let at = 0
  const passages = texts.map((text, index) => { const charStart = at; at += text.length + 2; return { id: `${sourceId}-${index}`, sourceId, pageLabel: '1', pageKind: 'physical' as const, passage: index + 1, text, charStart, charEnd: charStart + text.length } })
  return { sourceId, fileName: 'a.pdf', pageCount: 1, pageKind: 'physical', hints: {}, passages, textChars: at, ingestedAt: '2026-12-22T00:00:00.000Z' }
}
const BIO = 'Dr. Ramón Martí Solano is a lecturer in English linguistics at the University of Limoges, France. He read Spanish and English at the University of Seville.'
const DATES = 'Paper received: 25 February 2017 Paper received in revised form and accepted for publication: 19 April 2017 About the Author'

describe('odlomci o članku i autorima nisu građa', () => {
  it('repozitorij, izjave, datumi rukopisa, potpis i životopis na rubu izvora', () => {
    expect(looksLikeFrontMatter('HAL is a multi-disciplinary open access archive for the deposit and dissemination of scientific research documents.', 0.5)).toBe(true)
    expect(looksLikeFrontMatter('Funding: This project received external funding from the universities.', 0.8)).toBe(true)
    expect(looksLikeFrontMatter('Doc. dr. sc. Nina Gumzej * Prof. dr. sc. Dražen Dragičević ** VIDEONADZOR NA RADNOM MJESTU', 0.95)).toBe(true)
    expect(looksLikeFrontMatter(DATES, 0.92)).toBe(true)
    expect(looksLikeFrontMatter(BIO, 0.93)).toBe(true)
  })
  it('negativna kontrola: isti oblici usred rasprave i obične rečenice ostaju', () => {
    expect(looksLikeFrontMatter(BIO, 0.5)).toBe(false)
    expect(looksLikeFrontMatter('The act was accepted in 2016 and published in 2018 after a long debate.', 0.5)).toBe(false)
    expect(looksLikeFrontMatter('Funding of small enterprises depends on local banks and public programmes.', 0.5)).toBe(false)
    expect(looksLikeFrontMatter('correspondence: the applicant was seriously affected by the disciplinary proceedings.', 0.5)).toBe(false)
  })
  it('popisi: vodeći autori, čestote, sam natpis i bilješka s navodom', () => {
    expect(looksLikeListing('RQ2: What are the most contributed authors, organizations and countries in the literature?')).toBe(true)
    expect(looksLikeListing('Commerce (87); digital marketing (52); social networking (49); social media (40); tourism (3)')).toBe(true)
    expect(looksLikeListing('Figure 3. The most relevant sources (Biblioshiny).')).toBe(true)
    expect(looksLikeListing('Social Networking Sites to Research Applicants. Vanderbilt Journal of Entertainment and Technology Law, 10 (2), p. 474.')).toBe(true)
    // Negativna kontrola: rečenica s nekoliko brojeva uz primjere, tablica s podacima.
    expect(looksLikeListing('Nous avons remarqué plusieurs formes graphiques dans le corpus, par exemple héliport (2), qui garde un accent, et élevon (3), qui suit la même règle dans la presse française contemporaine (12), ainsi que chris-craft (4), dont la forme varie.')).toBe(false)
    expect(looksLikeListing(`Tablica 3. Sastav mjere aktivizma: potpisivanje peticije 63, namjerno kupovanje ili bojkotiranje proizvoda 27, sudjelovanje u prosvjedu 21, volontiranje u udruzi 18, pisanje političarima 9 posto ispitanih mladih u uzorku.`)).toBe(false)
  })
  it('u zapisu ispada samo životopis na kraju', () => {
    const body = Array.from({ length: 12 }, (_, i) => `The press uses English words in many sections of the paper, and the written forms vary from one title to another; this holds for the group called ${String.fromCharCode(97 + i).repeat(4)} as well.`)
    const out = materialPassages(record('s', [...body, BIO])).map((item) => item.text)
    expect(out).toEqual(body)
  })
})

describe('izbor odlomaka', () => {
  const METHOD = 'Anketni upitnik o nadzoru radnika ispunilo je 50 poduzeća na uzorku od 200 poduzeća iz svih županija, a odgovori su prikupljeni elektroničkom poštom tijekom dva mjeseca.'
  const FINDING = 'Nadzor radnika mora biti nužan i razmjeran cilju koji poslodavac navodi, a radnik mora unaprijed znati da se nadzor provodi, tko pregledava snimke i koliko se dugo čuvaju.'
  it('Uvod i Zaključak ne dobivaju opis tuđeg uzorka, a metodologija ga dobiva', () => {
    const pick = (withoutStudyMethod: boolean) => evidenceForSection({ records: [record('a', [METHOD, FINDING])], sourceIds: ['a'], focus: { title: 'Nadzor radnika' }, withoutStudyMethod }).map((item) => item.text)
    expect(looksLikeStudyMethod(METHOD)).toBe(true)
    expect(looksLikeStudyMethod(FINDING)).toBe(false)
    expect(pick(true)).toEqual([FINDING])
    expect(pick(false)).toEqual(expect.arrayContaining([METHOD, FINDING]))
  })
})

describe('provjera citata dobiva odlomak s primjerom iz ranijeg poglavlja', () => {
  const sources: ManuscriptSourceV1[] = [
    { id: 'n', title: 'Les anglicismes', authors: 'Nikolovski, Zoran', year: '2024', verified: true },
    { id: 'd', title: 'Drugi rad', authors: 'Dersi, Ana', year: '2020', verified: true },
  ]
  const snap = (sourceId: string, passage: number, text: string): EvidenceSnapshot => ({ sourceId, pageLabel: '7', pageKind: 'physical', passage, text })
  const own = [snap('n', 1, 'Les anglicismes lexicaux dans les transports et leur adaptation.')]
  const other = [snap('n', 4, 'Formes accentuées: héliport, élevon.'), snap('d', 2, 'Un autre article économique.')]
  const TEXT = 'Anglicizmi u prometu imaju različite oblike. Primjer héliport navodi Nikolovski (2024) za prometno nazivlje.'

  it('odlomak s primjerom ide prvi, a necitirani izvor ne ulazi', () => {
    expect(citationEvidence(TEXT, own, other, sources).map((item) => item.passage)).toEqual([4, 1])
  })
  it('negativna kontrola: bez odlomaka drugih poglavlja primjera nema, a tekst bez citata zadržava odlomke poglavlja', () => {
    expect(citationEvidence(TEXT, own, [], sources)).toEqual(own)
    expect(citationEvidence('Rečenica bez citata.', own, other, sources)).toEqual(own)
  })
})
