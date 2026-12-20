import { describe, expect, it } from 'vitest'

import { countWords, RUBRIC_DIMENSIONS, runRubric, type QualityManuscript, type QualitySpec } from './rubric'

const INTRO_GOOD = 'Ovaj rad bavi se povjerenjem građana u institucije Europske unije. Problem je što dosadašnja istraživanja rijetko uspoređuju države istim mjerilom. Istraživačko pitanje glasi: koliko se povjerenje u institucije razlikuje među državama članicama? Cilj rada je opisati te razlike. U radu se tvrdi da je povjerenje u institucije EU-a povezano s povjerenjem u nacionalne institucije. Metoda je usporedna analiza, a izvori su (Primjer, 2019) i (Uzorak, 2021). Rad je strukturiran u tri poglavlja.'
const CONCLUSION_GOOD = 'Povjerenje u institucije se među državama članicama razlikuje prema povjerenju u nacionalne institucije. Time je odgovoreno na pitanje o razlikama među državama.'

const SOURCES = [
  { authors: 'Primjer, Ana', year: '2019', title: 'A' },
  { authors: 'Uzorak, Ivan', year: '2021', title: 'B' },
]

function manuscript(overrides: Partial<QualityManuscript> = {}): QualityManuscript {
  return {
    researchQuestion: 'Koliko se povjerenje u institucije razlikuje među državama članicama?',
    sections: [
      { title: '1. Uvod', text: INTRO_GOOD },
      { title: '2. Analiza', text: 'Države s višim povjerenjem u nacionalne institucije imaju više povjerenje i u europske (Primjer, 2019). Ekonomija objašnjava manji dio razlike (Uzorak, 2021).' },
      { title: '3. Zaključak', text: CONCLUSION_GOOD },
    ],
    sources: SOURCES,
    ...overrides,
  }
}

const score = (m: QualityManuscript, dimension: (typeof RUBRIC_DIMENSIONS)[number], spec?: QualitySpec) => runRubric(m, { spec }).scores[dimension]
const withSection = (m: QualityManuscript, index: number, text: string): QualityManuscript => ({ ...m, sections: m.sections.map((s, i) => (i === index ? { ...s, text } : s)) })

describe('rubric: determinizam i oblik', () => {
  it('daje identičan rezultat za isti ulaz i sve ocjene u rasponu 0 do 1', () => {
    const a = runRubric(manuscript())
    const b = runRubric(manuscript())
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    for (const dimension of RUBRIC_DIMENSIONS) {
      const value = a.scores[dimension]
      if (value !== null) expect(value >= 0 && value <= 1).toBe(true)
    }
    expect(a.scores.sectionWords).toBeNull()
  })
})

describe('rubric: teza', () => {
  it('prepoznaje tezu u uvodu', () => expect(score(manuscript(), 'thesis')).toBe(1))
  it('ne nalazi tezu kad je uvod opisan bez tvrdnje', () => {
    const m = withSection(manuscript(), 0, 'Ovaj rad govori o institucijama. Pogledat ćemo mnogo stvari o njima.')
    expect(score(m, 'thesis')).toBe(0)
    expect(runRubric(m).findings.some((f) => f.dimension === 'thesis' && f.severity === 'fail')).toBe(true)
  })
})

describe('rubric: elementi uvoda', () => {
  it('daje puni rezultat kad su prisutna sva četiri elementa i većina ostalih', () => expect(score(manuscript(), 'introElements')).toBeGreaterThanOrEqual(5 / 6))
  it('daje nizak rezultat za uvod bez ijednog elementa', () => {
    const m = withSection(manuscript(), 0, 'Povjerenje je važno. Ljudi su različiti.')
    expect(score(m, 'introElements')).toBeLessThan(0.35)
  })
})

describe('rubric: elementi uvoda, rječnik iz benchmarka (runda 3)', () => {
  const INTRO_R3 = 'Zbog toga se postavlja pitanje o ulozi država članica. Cilj je pokazati da se uloga ne iscrpljuje pregovaranjem. Korpus čine ugovorne odredbe i recenzirana literatura. Teorijski okvir stoga suočava pristupe, analiza ih primjenjuje, a zaključak iz njih izvodi odgovor.'
  const chapters = [{ title: '2. Teorijski okvir', text: 'Tekst.' }, { title: '3. Analiza', text: 'Tekst.' }, { title: '4. Zaključak', text: 'Tekst.' }]
  const build = (intro: string): QualityManuscript => ({ researchQuestion: 'Pitanje?', sections: [{ title: '1. Uvod', text: intro }, ...chapters], sources: [] })
  it('cilj ("Cilj je pokazati"), korpus i struktura imenovanjem poglavlja se prepoznaju', () => {
    const findings = runRubric(build(INTRO_R3)).findings.filter((f) => f.dimension === 'introElements')
    expect(findings.map((f) => f.message).join(' ')).not.toMatch(/cilj rada|metoda i izvori|struktura rada/)
    expect(findings.every((f) => f.severity !== 'fail')).toBe(true)
  })
  it('negativna kontrola: uvod bez cilja, građe i strukture i dalje pada', () => {
    const result = runRubric(build('Zbog toga se postavlja pitanje o ulozi država članica. Povjerenje je važno.'))
    const finding = result.findings.find((f) => f.dimension === 'introElements')
    expect(finding?.severity).toBe('fail')
    expect(finding?.message).toMatch(/cilj rada/)
    expect(finding?.message).toMatch(/struktura rada/)
  })
  it('negativna kontrola: struktura traži barem dva kasnija poglavlja, jedno spomenuto ne vrijedi', () => {
    const result = runRubric(build('Zbog toga se postavlja pitanje. Analiza je zanimljiva.'))
    expect(result.findings.find((f) => f.dimension === 'introElements')?.message).toMatch(/struktura rada/)
  })
})

describe('rubric: zaključak odgovara na pitanje', () => {
  it('visok kad zaključak preuzima pojmove pitanja', () => expect(score(manuscript(), 'conclusionAnswers')).toBe(1))
  it('nizak kad zaključak govori o nečem drugom', () => {
    const m = withSection(manuscript(), 2, 'Vrijeme je lijepo, a nogomet popularan. Kuhanje juhe traži strpljenje.')
    expect(score(m, 'conclusionAnswers')).toBeLessThan(0.3)
  })
})

describe('rubric: oznake', () => {
  it('bez oznaka je 1, a gusto označen tekst pada', () => {
    expect(score(manuscript(), 'markers')).toBe(1)
    const dense = withSection(manuscript(), 1, 'Tvrdnja [TREBA IZVOR] druga [PROVJERI STR.] treća [TREBA IZVOR] četvrta [PROVJERI ČL.] peta [TREBA IZVOR].')
    const result = runRubric(dense)
    expect(result.stats.markers).toBe(5)
    expect(result.scores.markers).toBeLessThan(0.5)
  })
})

describe('rubric: gustoća citata', () => {
  it('visoka uz dovoljno citata', () => expect(score(manuscript(), 'citationDensity')).toBe(1))
  it('nula bez ijednog citata', () => {
    const m = manuscript({ sections: manuscript().sections.map((s) => ({ ...s, text: s.text.replace(/\([^)]*\d{4}\)/g, '') })) })
    expect(score(m, 'citationDensity')).toBe(0)
  })
  it('prepoznaje numeričke i fusnotne oznake', () => {
    const m = manuscript({ sections: [{ title: 'Uvod', text: 'Prvo [1], drugo [2, 3] i treće [4-5]. Fusnota[^1] i druga[^2].' }] })
    expect(runRubric(m).stats.citations).toBe(3 + 2)
  })
})

describe('rubric: citirano prema popisu', () => {
  it('čist kad se citati i popis podudaraju', () => expect(score(manuscript(), 'sourceConsistency')).toBe(1))
  it('hvata siroče u oba smjera', () => {
    const m = manuscript({ sections: [{ title: 'Analiza', text: 'Tvrdnja (Nepoznat, 2015). Druga tvrdnja (Primjer, 2019).' }] })
    const result = runRubric(m)
    expect(result.scores.sourceConsistency).toBeLessThan(1)
    const messages = result.findings.filter((f) => f.dimension === 'sourceConsistency').map((f) => f.message).join(' ')
    expect(messages).toContain('bez izvora u popisu')
    expect(messages).toContain('nije citirano')
  })
  it('citat s tri autora "A, B i C, godina" vezuje se uz prvog autora (benchmark runda 3)', () => {
    const sources = [{ authors: 'Bickerton, Christopher J.; Hodson, Dermot; Puetter, Uwe', year: '2014', title: 'T' }]
    const m = manuscript({ sections: [{ title: 'Analiza', text: 'Tvrdnja (Bickerton, Hodson i Puetter, 2014: 703). Druga (Bickerton, Hodson i Puetter, 2014: [PROVJERI STR.]).' }], sources })
    expect(score(m, 'sourceConsistency')).toBe(1)
    // negativna kontrola: isti zapis s drugim prvim autorom je siroče
    const orphan = manuscript({ sections: [{ title: 'Analiza', text: 'Tvrdnja (Nepoznat, Hodson i Puetter, 2014: 703).' }], sources })
    expect(runRubric(orphan).findings.some((f) => f.dimension === 'sourceConsistency' && /bez izvora/.test(f.message))).toBe(true)
  })
  it('pravni izvor bez autora citira se kraticom koju tekst uvodi ("u nastavku: UEU")', () => {
    const sources = [{ year: '2016', title: 'Ugovor o Europskoj uniji (pročišćena verzija)' }]
    const declared = manuscript({ sections: [{ title: 'Uvod', text: 'Korpus čini Ugovor o Europskoj uniji (SL C 202; u nastavku: UEU). Odredba (UEU, 2016: čl. 24) vrijedi.' }], sources })
    expect(score(declared, 'sourceConsistency')).toBe(1)
    // Kratica poznatog akta s popisa prepoznaje se i bez uvođenja (legal-source, test engina 2026-12-20); drugi akt je siroče.
    const undeclared = manuscript({ sections: [{ title: 'Uvod', text: 'Odredba (UEU, 2016: čl. 24) vrijedi.' }], sources })
    expect(score(undeclared, 'sourceConsistency')).toBe(1)
    const otherAct = manuscript({ sections: [{ title: 'Uvod', text: 'Odredba (UFEU, 2016: čl. 24) vrijedi.' }], sources })
    expect(score(otherAct, 'sourceConsistency')).toBeLessThan(1)
    // negativna kontrola: kratica uz pogrešnu godinu nije izvor
    const wrongYear = manuscript({ sections: [{ title: 'Uvod', text: 'Ugovor (u nastavku: UEU). Odredba (UEU, 2009: čl. 24).' }], sources })
    expect(score(wrongYear, 'sourceConsistency')).toBeLessThan(1)
  })
  it('numerički citat izvan popisa je siroče', () => {
    const m = manuscript({ sections: [{ title: 'Uvod', text: 'Tvrdnja [1] i tvrdnja [7].' }] })
    expect(score(m, 'sourceConsistency')).toBeLessThan(1)
  })
  it('nula kad nema ni popisa ni citata', () => {
    expect(score({ sections: [{ title: 'Uvod', text: 'Tekst.' }], sources: [] }, 'sourceConsistency')).toBe(0)
  })
})

describe('rubric: opseg prema specifikaciji', () => {
  const spec: QualitySpec = {
    sections: [
      { title: 'Uvod', role: 'uvod', required: true, wordTarget: 100, wordMin: 80, wordMax: 120 },
      { title: 'Analiza', role: 'analiza', required: true, wordTarget: 30, wordMin: 20, wordMax: 40 },
      { title: 'Zaključak', role: 'zakljucak', required: true, wordTarget: 30, wordMin: 20, wordMax: 40 },
    ],
  }
  const words = (n: number) => Array.from({ length: n }, (_, i) => `riječ${i}`).join(' ') + '.'
  const ms = (intro: number, analysis: number): QualityManuscript => ({ sections: [{ title: '1. Uvod', text: words(intro) }, { title: '2. Analiza', text: words(analysis) }, { title: '3. Zaključak', text: words(30) }], sources: [] })
  it('puni rezultat unutar raspona', () => expect(score(ms(100, 30), 'sectionWords', spec)).toBe(1))
  it('pad izvan raspona', () => expect(score(ms(30, 30), 'sectionWords', spec)).toBeLessThan(1))
  it('nedostajući obvezni dio je neuspjeh', () => {
    const result = runRubric({ sections: [{ title: 'Uvod', text: words(100) }], sources: [] }, { spec })
    expect(result.scores.sectionWords).toBeLessThan(0.5)
    expect(result.findings.some((f) => f.message.includes('nedostaje'))).toBe(true)
  })
  it('dio tijela se uspoređuje po ulozi: "Analiza i rasprava" uloge analiza pokriva obvezni dio "Analiza"', () => {
    const manuscript: QualityManuscript = { sections: [{ title: '1. Uvod', text: words(100) }, { title: '2. Analiza i rasprava', role: 'analiza', text: words(30) }, { title: '3. Zaključak', text: words(30) }], sources: [] }
    const result = runRubric(manuscript, { spec })
    expect(result.findings.some((f) => f.message.includes('nedostaje'))).toBe(false)
    expect(result.scores.sectionWords).toBe(1)
  })
  it('negativna kontrola: ista uloga bez para u specifikaciji i dalje javlja nedostajući obvezni dio', () => {
    const manuscript: QualityManuscript = { sections: [{ title: '1. Uvod', text: words(100) }, { title: '2. Analiza i rasprava', role: 'rezultati', text: words(30) }, { title: '3. Zaključak', text: words(30) }], sources: [] }
    expect(runRubric(manuscript, { spec }).findings.some((f) => f.message.includes('Obvezni dio "Analiza" nedostaje'))).toBe(true)
  })
  it('bez specifikacije je null', () => expect(score(ms(100, 30), 'sectionWords')).toBeNull())
})

describe('rubric: ponavljanje', () => {
  const para = 'Institucionalno povjerenje građana oblikuje dugoročnu političku stabilnost europskih demokracija'
  it('nema kazne za različita poglavlja', () => expect(score(manuscript(), 'repetition')).toBe(1))
  it('kažnjava isti izraz u više poglavlja', () => {
    const m: QualityManuscript = { sections: [{ title: 'Prvo', text: para + '.' }, { title: 'Drugo', text: para + ' ponovno.' }, { title: 'Treće', text: para + ' i opet.' }], sources: [] }
    expect(score(m, 'repetition')).toBeLessThan(0.5)
  })
})

describe('rubric: varijanca rečenica', () => {
  const same = Array.from({ length: 12 }, () => 'Ovo je rečenica od točno osam riječi.').join(' ')
  const varied = 'Kratko. Ova je rečenica nešto dulja i nosi više misli od prethodne. Zatim opet kratko. A sada slijedi vrlo dugačka rečenica koja se proteže kroz mnogo riječi jer autor želi razraditi složeniju misao s više podređenih dijelova. Mala. Srednje duga rečenica ide ovdje.'
  it('jednolik ritam je lošiji od raznolikog', () => {
    const flat = score({ sections: [{ title: 'Uvod', text: same }], sources: [] }, 'sentenceVariance')!
    const mixed = score({ sections: [{ title: 'Uvod', text: varied }], sources: [] }, 'sentenceVariance')!
    expect(flat).toBeLessThan(0.1)
    expect(mixed).toBeGreaterThan(0.7)
  })
})

describe('rubric: duljina odlomaka', () => {
  const para = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`).join(' ') + '.'
  it('odlomci od 40 do 250 riječi su u redu', () => expect(score({ sections: [{ title: 'Uvod', text: [para(60), para(120)].join('\n\n') }], sources: [] }, 'paragraphLength')).toBe(1))
  it('kratki i predugi odlomci kažnjavaju', () => {
    const result = runRubric({ sections: [{ title: 'Uvod', text: [para(10), para(12), para(400)].join('\n\n') }], sources: [] })
    expect(result.scores.paragraphLength).toBe(0)
    expect(result.findings.filter((f) => f.dimension === 'paragraphLength').length).toBeGreaterThan(0)
  })
})

describe('rubric: generičke fraze', () => {
  it('čist tekst je 1', () => expect(score(manuscript(), 'fillers')).toBe(1))
  it('hvata hrvatske i engleske fraze', () => {
    const m = withSection(manuscript(), 1, 'U današnje vrijeme, kao što je poznato, tema igra ključnu ulogu. It is important to note that in today’s world nothing is simple.')
    const result = runRubric(m)
    expect(result.scores.fillers).toBeLessThan(0.5)
    expect(result.findings.find((f) => f.dimension === 'fillers')?.evidence).toContain('u danasnje vrijeme')
  })
})

describe('rubric: pomoćno', () => {
  it('countWords broji riječi s dijakriticima', () => expect(countWords('Čovjek je žedan, đak je sit.')).toBe(6))
})
