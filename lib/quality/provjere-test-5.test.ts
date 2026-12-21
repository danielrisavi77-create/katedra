// Lažni nalazi iz petog testa engina (2026-12-20). Svaki popravak ima i negativnu kontrolu: pravi prekršaj i dalje okida.
import { describe, expect, it } from 'vitest'
import { lintCroatian } from '../language'
import { checkNumbers } from './numbers'
import { runRubric, type QualityManuscript, type QualitySpec } from './rubric'
import { checkStyle } from './style'

const rijeci = (n: number, w = 'riječ') => Array.from({ length: n }, () => w).join(' ')

describe('opseg dijelova: sažeci', () => {
  const part = (title: string, role: string) => ({ title, role, required: true, wordTarget: 200, wordMin: 150, wordMax: 250 })
  const spec: QualitySpec = { sections: [part('Sažetak', 'sazetak'), part('Summary', 'summary'), part('Sažetak na jeziku studija (francuski)', 'sazetak_strani')] }
  const nalazi = (sections: Array<[string, string, string]>) => {
    const manuscript = { title: 'Rad', sources: [], sections: sections.map(([title, role, text], i) => ({ id: `s${i}`, title, role, text })) }
    return runRubric(manuscript as unknown as QualityManuscript, { spec }).findings.filter((f) => f.dimension === 'sectionWords').map((f) => f.message)
  }
  const hr: [string, string, string] = ['Sažetak', 'sazetak', rijeci(200)]
  const en: [string, string, string] = ['Abstract and keywords', 'summary', rijeci(200, 'word')]

  it('"Résumé" je obvezni sažetak na francuskom', () => {
    expect(nalazi([hr, en, ['Résumé', 'sazetak', rijeci(200, 'mot')]])).toEqual([])
  })
  it('bez francuskog sažetka, ili s njemačkim umjesto njega, dio nedostaje', () => {
    const missing = 'Obvezni dio "Sažetak na jeziku studija (francuski)" nedostaje u rukopisu.'
    expect(nalazi([hr, en])).toContain(missing)
    expect(nalazi([hr, en, ['Zusammenfassung', 'sazetak', rijeci(200, 'Wort')]])).toContain(missing)
  })
  it('redak ključnih riječi ne ulazi u opseg', () => {
    const uz = (n: number, redak: string): string => `${rijeci(n)}\n\n${redak} ${rijeci(30, 'pojam')}`
    expect(nalazi([['Sažetak', 'sazetak', uz(240, 'Ključne riječi:')], ['Summary', 'summary', uz(240, '**Keywords:**')], ['Résumé', 'sazetak', uz(240, 'Mots-clés :')]])).toEqual([])
  })
  it('predug tekst sažetka i dalje se javlja', () => {
    expect(nalazi([hr, ['Summary', 'summary', `${rijeci(290, 'word')}\n\nKeywords: a, b`], ['Résumé', 'sazetak', rijeci(200, 'mot')]])).toEqual(['"Summary" ima 290 riječi, spec traži 150 do 250.'])
  })
})

describe('lektor: s ispred s, z, š, ž', () => {
  const okida = (text: string) => lintCroatian(text).some((f) => f.ruleId === 's-umjesto-sa')
  it('"s Saugerinim" je pogreška, "sa Saugerinim" nije', () => {
    expect(okida('To je u skladu s Saugerinim nalazom.')).toBe(true)
    expect(okida('To je u skladu sa Saugerinim nalazom.')).toBe(false)
  })
})

describe('brojke: isti pojam iz različitih izvora nije sukob', () => {
  const ids = (text: string) => checkNumbers(`# Rad\n\n${text}`).findings.map((f) => f.id)

  it('dva uzorka iz dva izvora', () => {
    const text = 'Marić i Horvat (2024: 33) proveli su istraživanje na uzorku od 135 ispitanika. Prema radu Perić (2023), u kojem je sudjelovalo 200 ispitanika, stav je neutralan.'
    expect(ids(text)).not.toContain('inventar-uzorak-nesuglasan')
  })
  it('dva uzorka istog izvora, ili vlastita bez citata, jesu nesuglasje', () => {
    expect(ids('Marić (2024) proveo je istraživanje na uzorku od 135 ispitanika. Ukupno je, navodi Marić (2024), sudjelovalo 200 ispitanika.')).toContain('inventar-uzorak-nesuglasan')
    expect(ids('Istraživanje je provedeno na uzorku od 135 ispitanika. U anketi je sudjelovalo 200 ispitanika.')).toContain('inventar-uzorak-nesuglasan')
  })
  it('postoci uz prezime citiranog autora nisu mjera', () => {
    const text = 'Digitalni kanali čine 30 % ulaganja (Bogić, 2019). Bogić (2021) za oglašavanje navodi 58 %. Stopa iznosi 95 % (Bogić, 2022).'
    expect(ids(text)).not.toContain('inventar-sukob-vrijednosti')
  })
  it('"u Hrvatskoj 2024." nije citat pa sukob vlastitih vrijednosti ostaje', () => {
    const text = 'Izlaznost birača u Hrvatskoj 2024. iznosila je 45 %. Izlaznost birača bila je 62 %. Izlaznost birača 70 % bila je cilj.'
    expect(ids(text)).toContain('inventar-sukob-vrijednosti')
  })
})

describe('stil: dijelovi i duljina', () => {
  const nalazi = (text: string) => checkStyle(text).findings
  const ids = (text: string) => nalazi(text).map((f) => f.id)
  const proza = (n: number) => Array.from({ length: n }, (_, i) => `Skupina ${i} opisuje vlastiti postupak rada i bilježi ishode mjerenja u zadanom razdoblju promatranja.`).join(' ')
  const uvod = `# Uvod\n\n${proza(10)}`

  it('Summary, strani sažetak i Literatura ne mjere se hrvatskim stilom', () => {
    for (const title of ['Summary', 'Résumé', 'Literatura']) {
      expect(nalazi(`${uvod}\n\n# ${title}\n\n${proza(30)}`).filter((f) => f.chapter === title)).toEqual([])
    }
    expect(nalazi(`${uvod}\n\n# Rasprava\n\n${proza(30)}`).some((f) => f.chapter === 'Rasprava' && f.id === 'kohezija-niska')).toBe(true)
  })
  it('kratak dio nema nalaz kohezije, dulji bez veznika ima', () => {
    const chapter = (title: string, n: number) => nalazi(`${uvod}\n\n# ${title}\n\n${proza(n)}`).filter((f) => f.chapter === title).map((f) => f.id)
    expect(chapter('Sažetak', 12)).not.toContain('kohezija-niska')
    expect(chapter('Sažetak', 12)).not.toContain('veznici-malo-razlicitih')
    expect(chapter('Rasprava', 40)).toContain('kohezija-niska')
  })
  it('ograde u dijelu o ograničenjima ne ulaze u gustoću', () => {
    const ograde = Array.from({ length: 12 }, (_, i) => `Nalaz ${i} ne dokazuje učinak izvan promatrane skupine ispitanika.`).join(' ')
    expect(ids(`# Metodologija\n\n${proza(10)}\n\n## Ograničenja metode\n\n${ograde}`)).not.toContain('ograde-gustoca')
    expect(ids(`# Metodologija\n\n${proza(10)}\n\n## Postupak\n\n${ograde}`)).toContain('ograde-gustoca')
  })
  it('nabrajanje u proceduralnom dijelu nije kalup, u raspravi jest', () => {
    const nabrajanje = ['Prvo, prikupljaju se tekstovi iz odabranih listova.', 'Drugo, izdvajaju se jedinice prema kodnoj knjizi.', 'Treće, uspoređuju se učestalosti po razdobljima.'].join('\n\n')
    expect(ids(`# Metodologija\n\n${nabrajanje}`)).not.toContain('kostur-odlomka')
    expect(ids(`# Analiza\n\n## Postupak kodiranja\n\n${nabrajanje}`)).not.toContain('kostur-odlomka')
    expect(ids(`# Rasprava\n\n${nabrajanje}`)).toContain('kostur-odlomka')
  })
})
