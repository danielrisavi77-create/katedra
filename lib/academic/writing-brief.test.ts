import { describe, expect, it } from 'vitest'

import { createManuscript } from '../manuscript/model'
import type { ManuscriptV1 } from '../manuscript/types'
import { buildWritingBrief, findThesisStatement } from './writing-brief'

function doc(text: string) {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}

const withData = (m: ManuscriptV1): ManuscriptV1 => ({ ...m, sources: [{ id: 'd1', title: 'Anketa', type: 'dataset' }] } as unknown as ManuscriptV1)

function brief(manuscript: ManuscriptV1, title: string, extra: Partial<Parameters<typeof buildWritingBrief>[0]> = {}) {
  const section = manuscript.sections.find((s) => s.title === title)!
  return buildWritingBrief({ manuscript, sectionId: section.id, ...extra })
}

describe('buildWritingBrief', () => {
  it('stays compact and carries the fixed parts', () => {
    const m = createManuscript({ projectId: 'p', workType: 'd' })
    const text = brief(m, 'Metodologija')
    // Granica ulaza je od 2026-12-12 60.000 znakova, pa brief nosi punu doktrinu kohezije (writing-doctrine.ts);
    // ostaje ispod oko 9 % granice (upute engina 3: ritam, ograde po dijelu i fusnote su dodali oko 200 znakova) (prije 3.500 uz granicu od 20.000, tj. oko 17 %).
    expect(text.length).toBeLessThan(5_800)
    expect(text).toContain('Odjeljci metodologije')
    expect(text).toContain('RAZINA: Diplomski studij.')
    expect(text).toContain('tematska rečenica')
    expect(text).toContain('[TREBA IZVOR]')
    expect(text).toContain('[PROVJERI STR.]')
    expect(text).toContain('NAKON TEKSTA (RUČNO PROVJERI): popis oznaka')
    expect(text).toContain('DOKTRINA PISANJA')
  })

  it('analysis without attached data: nacrt umjesto vlastitog izračuna, s podacima izvorni protokol (owner decision, RP11)', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const without = brief(m, 'Analiza i rasprava', { discipline: 'ekonomija' })
    expect(without).toContain('Analiza bez vlastitih podataka')
    expect(without).not.toContain('Izvor: autorov izračun prema')
    expect(without).not.toContain('s brojkom')
    expect(brief(m, 'Analiza i rasprava', { discipline: 'drustvene' })).toContain('Analiza bez vlastitih podataka')
    // Negativna kontrola: priloženi skup podataka vraća protokol s vlastitim izračunom.
    const data = withData(m)
    expect(brief(data, 'Analiza i rasprava', { discipline: 'ekonomija' })).toContain('Analiza s vlastitim izračunom')
    expect(brief(data, 'Analiza i rasprava', { discipline: 'ekonomija' })).toContain('nazivnik i učestalost')
    expect(brief(data, 'Analiza i rasprava', { discipline: 'tehnika' })).toContain('Proturječan redak izdvoji')
    expect(brief(data, 'Analiza i rasprava', { discipline: 'ekonomija' })).not.toContain('Analiza bez vlastitih podataka')
    // Uvod i literatura ne ovise o podacima.
    expect(brief(m, 'Uvod', { discipline: 'ekonomija' })).toContain('Šest elemenata')
  })

  it('nov tekst traži citat uz svaku tvrdnju; dorada, zaključak i sažetak ne nose to pravilo', () => {
    const m = createManuscript({ projectId: 'p', workType: 'd' })
    m.sections[1] = { ...m.sections[1], title: 'Teorijski okvir' }
    m.sections.push({ ...m.sections[1], id: 'sazetak', title: 'Sažetak', kind: 'chapter' })
    const rule = 'POTPORA TVRDNJI'
    expect(brief(m, 'Teorijski okvir', { drafting: true })).toContain(rule)
    expect(brief(m, 'Uvod', { drafting: true })).toContain(rule)
    // Negativne kontrole.
    expect(brief(m, 'Teorijski okvir')).not.toContain(rule)
    expect(brief(m, 'Teorijski okvir', { drafting: true, mode: 'review' })).not.toContain(rule)
    expect(brief(m, 'Zaključak', { drafting: true })).not.toContain(rule)
    expect(brief(m, 'Sažetak', { drafting: true })).not.toContain(rule)
  })

  it('quotes the full research question even when an ordinal year precedes a lowercase word', () => {
    const rq = 'Istraživačko pitanje rada glasi: u kojoj su mjeri i u kojim oblicima (usmjerenost na narod, antielitizam, isključivanje drugih) objave odabranih političkih aktera na društvenim mrežama u službenoj kampanji za parlamentarne izbore 2024. sadržavale populističke elemente te razlikuju li se po tome etablirane stranke i stranke izazivači?'
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.sections[0].content = doc(`Kampanja je bila kratka. ${rq} Cilj rada je dvojak. Prvo, rad opisuje oblike.`)
    const found = findThesisStatement(m)
    expect(found).toBe(`${rq} Cilj rada je dvojak.`)
    // Negativna kontrola: stari regex dijeljenja reže pitanje na rednoj točki iza godine.
    const legacy = `${rq} Cilj rada je dvojak.`.split(/(?<=[.!?])\s+/).filter((sentence) => /istraživačk\w+ pitanj\w*|cilj\w* rada/i.test(sentence)).join(' ')
    expect(legacy).toContain('izbore 2024. Cilj rada je dvojak.')
    expect(legacy).not.toContain('izazivači?')
  })

  it('keeps the first statement whole and drops the second when both would be too long', () => {
    const long = `Istraživačko pitanje glasi: ${'zašto akteri biraju populistički okvir u kampanji '.repeat(10).trim()}?`
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.sections[0].content = doc(`${long} Cilj rada je ${'pokazati obrazac i njegove granice '.repeat(10).trim()}.`)
    expect(findThesisStatement(m)).toBe(long)
  })

  it('does not invent a thesis and quotes it only when the intro states one', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    expect(brief(m, 'Teorijski okvir')).toContain('nisu zapisani. Ne izmišljaj')
    m.sections[0].content = doc('Kontekst je širok. Teza rada je da je oporavak vrijednosni, a ne volumni. Rad ima tri poglavlja.')
    const text = brief(m, 'Teorijski okvir')
    expect(text).toContain('Teza rada je da je oporavak vrijednosni')
    expect(text).not.toContain('Rad ima tri poglavlja')
    expect(findThesisStatement(m)).toContain('Teza rada')
  })

  it('states the role with neighbours and the target length', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const s = m.sections.find((x) => x.title === 'Analiza i rasprava')!
    s.targetWords = 900
    const text = buildWritingBrief({ manuscript: m, sectionId: s.id })
    expect(text).toContain('dio 3/5 "Analiza i rasprava" (analiza)')
    expect(text).toContain('prethodi mu "Teorijski okvir"')
    expect(text).toContain('slijedi "Zaključak"')
    expect(text).toContain('oko 900 riječi')
  })

  it.each([
    ['Uvod', 'Šest elemenata'],
    ['Zaključak', 'istim riječima'],
    ['Analiza i rasprava', 'vezani uz teorijske pojmove'],
  ])('uses the %s protocol', (title, needle) => {
    const m = withData(createManuscript({ projectId: 'p', workType: 'z' }))
    expect(brief(m, title)).toContain(needle)
  })

  it('uses the discussion protocol with four moves', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.sections[2].title = 'Rasprava'
    expect(brief(withData(m), 'Rasprava')).toContain('Četiri poteza')
    expect(brief(m, 'Rasprava')).not.toContain('Četiri poteza')
  })

  it('resolves citation: profile, then manuscript, then discipline default', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    expect(brief(m, 'Uvod', { profile: { citation: 'vancouver' } })).toContain('Vancouver numerički')
    m.meta.citationStyle = 'ieee'
    expect(brief(m, 'Uvod', { profile: { citation: 'vancouver' } })).toContain('Vancouver numerički')
    expect(brief(m, 'Uvod', { profile: { label: 'bez stila' } })).toContain('IEEE numerički')
    m.meta.citationStyle = undefined
    const fallback = brief(m, 'Uvod', { discipline: 'tehnika' })
    expect(fallback).toContain('nije zadan profilom ni rukopisom')
    expect(fallback).toContain('IEEE numerički')
    expect(brief(m, 'Uvod', { profile: { citation: 'custom' } })).toContain('ne pogađaj')
  })

  it('applies medicine IMRaD overrides', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.meta.institution = 'Medicinski fakultet'
    m.sections[1].title = 'Ispitanici i metode'
    m.sections[2].title = 'Rezultati'
    expect(brief(m, 'Ispitanici i metode')).toContain('etičko povjerenstvo')
    const results = brief(withData(m), 'Rezultati')
    expect(results).toContain('bez tumačenja')
    expect(results).toContain('Vancouver')
  })

  it('applies law footnote rules', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const text = brief(m, 'Analiza i rasprava', { discipline: 'pravo' })
    expect(text).toContain('struka: Pravo')
    expect(text).toContain('NN broj')
    expect(text).toContain('pravni fusnotni stil')
  })

  it('review mode drops the writing rules', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    const text = brief(m, 'Uvod', { mode: 'review' })
    expect(text).toContain('BRIEF RECENZIJE')
    expect(text).not.toContain('NAKON TEKSTA')
    expect(text).not.toContain('DOKTRINA PISANJA')
    expect(text).toContain('RECENZIJA:')
  })

  it('omits citation dialect for the abstract and rejects unknown sections', () => {
    const m = createManuscript({ projectId: 'p', workType: 'z' })
    m.sections[0].title = 'Sažetak'
    expect(brief(m, 'Sažetak')).not.toContain('Citatni dijalekt')
    expect(() => buildWritingBrief({ manuscript: m, sectionId: 'nema' })).toThrow()
  })
})

it('veže datirane primarne tekstove uz analizu politologije, bez povećanja upute drugim studijima', () => {
  const m = createManuscript({ projectId: 'p', workType: 'd' })
  const at = (program: string) => brief({ ...m, title: 'Teorija države', meta: { ...m.meta, program, unitId: 'fpzg' } }, 'Analiza i rasprava', { drafting: true })
  expect(at('Politologija')).toContain('datirane odlomke')
  expect(at('Novinarstvo')).not.toContain('datirane odlomke')
})

it('bira dokaz prema predmetu politologije i kad postoji samo oznaka profila', () => {
  const m = createManuscript({ projectId: 'p', workType: 'd' })
  const at = (title: string) => brief({ ...m, title, meta: { profileId: 'fpzg-politologija-diplomski' } }, 'Analiza i rasprava', { drafting: true })
  expect(at('Hladni rat na filmu')).toContain('recepciji')
  expect(at('Političko znanje studenata')).toContain('samoprocjenu od testa')
  expect(at('Ideologija Nove desnice')).toContain('posredni citat')
})
