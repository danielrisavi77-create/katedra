import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { DoctrineProfileHint } from '../../../academic/profile-hint'
import { formatSpecForPlan, formatSpecForSection, minBooksFromProfile, resolvePaperSpec, specSectionFor, type PaperSpec } from './index'
import { DEFAULT_WORDS, SOURCE_MIX } from './tables'
import { croatianQueries, englishQueries, topicKeywords } from './keywords'

interface PackProfile extends DoctrineProfileHint { id: string }
const PACK = (JSON.parse(readFileSync(path.join(process.cwd(), 'public', 'katedra-pack.json'), 'utf8')) as { profiles: PackProfile[] }).profiles
const packProfile = (id: string): DoctrineProfileHint => {
  const found = PACK.find((item) => item.id === id)
  if (!found) throw new Error(`profil ${id} nije u paketu`)
  return found
}

const countedSum = (spec: PaperSpec) => spec.sections.filter((s) => !s.outsideTotal).reduce((sum, s) => sum + s.wordTarget, 0)

describe('resolvePaperSpec: verificirani FPZG profil', () => {
  const spec = resolvePaperSpec({ profile: packProfile('fpzg-politologija-diplomski'), discipline: 'drustvene', workType: 'd', topic: 'Euroskepticizam u Hrvatskoj nakon pristupanja Europskoj uniji' })

  it('opseg, citiranje i minimum izvora dolaze iz profila s potvrdom', () => {
    // Pravilnik 2022. ima prednost pred Uputama (Lekta, odluka vlasnika 2026-12-19).
    expect(spec.totalWords).toMatchObject({ min: 10000, max: 15000, target: 12500 })
    expect(spec.provenance.totalWords).toBe('profil:verified')
    expect(spec.citation).toEqual({ key: 'fpzg', known: true, confirmed: true })
    expect(spec.provenance.citation).toBe('profil:verified')
    expect(spec.minSources).toMatchObject({ total: 15, books: 3 })
    expect(spec.provenance.minSources).toBe('profil:verified')
  })

  it('obvezni dijelovi profila ulaze, a tijelo je iz struke jer profil ne nabraja poglavlja', () => {
    const titles = spec.sections.map((s) => s.title)
    expect(titles).toEqual(['Izjava o autorstvu', 'Sažetak', 'Summary', 'Ključne riječi', 'Sadržaj', 'Uvod', 'Teorijski okvir', 'Metodologija', 'Analiza', 'Zaključak', 'Literatura'])
    expect(spec.provenance.structure).toBe('struka')
    expect(spec.provenance.requiredParts).toBe('profil:verified')
    expect(spec.sections.find((s) => s.title === 'Izjava o autorstvu')).toMatchObject({ source: 'profil', required: true, wordTarget: 0 })
    expect(spec.sections.find((s) => s.title === 'Analiza')?.source).toBe('struka')
  })

  it('zbroj riječi po dijelovima je točno ukupni cilj, sažetak je izvan njega', () => {
    expect(countedSum(spec)).toBe(12500)
    const abstract = spec.sections.find((s) => s.role === 'sazetak')
    expect(abstract).toMatchObject({ outsideTotal: true, wordTarget: 250 })
    expect(spec.sections.every((s) => s.wordMin <= s.wordTarget && s.wordTarget <= s.wordMax)).toBe(true)
    expect(spec.sections.every((s) => s.wordTarget % 50 === 0)).toBe(true)
  })

  it('diplomski ima više analize nego teorije (35:65, razina.json)', () => {
    const words = (title: string) => spec.sections.find((s) => s.title === title)?.wordTarget ?? 0
    expect(words('Teorijski okvir')).toBeLessThan(words('Analiza') + words('Metodologija'))
    const body = words('Teorijski okvir') + words('Metodologija') + words('Analiza')
    expect(words('Teorijski okvir') / body).toBeCloseTo(0.35, 1)
  })
})

describe('resolvePaperSpec: djelomični profil bez citiranja', () => {
  const profile = packProfile('adu-montaza-diplomski')
  it('citiranje pada na zadano struke i nije potvrđeno', () => {
    expect(profile.citation).toBeUndefined()
    const spec = resolvePaperSpec({ profile, discipline: 'umjetnost', workType: 'd' })
    expect(spec.citation).toEqual({ key: 'chicago-author', known: true, confirmed: false })
    expect(spec.provenance.citation).toBe('struka')
    expect(spec.provenance.minSources).toBe('struka')
    expect(spec.minSources.total).toBe(15)
  })

  it('meta citiranje vrijedi kad profil šuti i označeno je zadano', () => {
    const spec = resolvePaperSpec({ profile, discipline: 'umjetnost', workType: 'd', metaCitation: 'APA' })
    expect(spec.citation).toEqual({ key: 'apa', known: true, confirmed: false })
    expect(spec.provenance.citation).toBe('zadano')
  })

  it('citiranje djelomičnog profila nije potvrđeno ni kad ga profil navodi', () => {
    const spec = resolvePaperSpec({ profile: { status: 'partial', citation: 'ieee' }, discipline: 'tehnika', workType: 'z' })
    expect(spec.citation).toEqual({ key: 'ieee', known: true, confirmed: false })
    expect(spec.provenance.citation).toBe('profil:partial')
  })
})

describe('resolvePaperSpec: medicina i pravo', () => {
  it('medicina je IMRaD s Vancouverom i fiksnim udjelima', () => {
    const spec = resolvePaperSpec({ profile: null, discipline: 'medicina', workType: 'z', topic: 'Dijabetes tipa 2 i sestrinska skrb' })
    expect(spec.sections.map((s) => s.role)).toEqual(['sazetak', 'uvod', 'cilj', 'metodologija', 'rezultati', 'rasprava', 'zakljucak', 'literatura'])
    expect(spec.citation).toEqual({ key: 'vancouver', known: true, confirmed: false })
    expect(spec.totalWords).toMatchObject({ min: 6000, max: 9000, target: 7500 })
    expect(spec.provenance.totalWords).toBe('struka')
    expect(countedSum(spec)).toBe(7500)
    const words = (role: string) => spec.sections.find((s) => s.role === role)?.wordTarget ?? 0
    expect(words('rezultati')).toBeGreaterThan(words('uvod'))
    expect(words('rasprava')).toBeGreaterThan(words('zakljucak'))
    expect(spec.researchPlan.databases.slice(0, 2).map((d) => d.name)).toEqual(['PubMed i MEDLINE', 'Cochrane Library'])
  })

  it('pravo koristi fusnote i počinje propisima i sudskom praksom', () => {
    const spec = resolvePaperSpec({ profile: null, discipline: 'pravo', workType: 'd', topic: 'Naknada neimovinske štete' })
    expect(spec.citation.key).toBe('legal-footnote')
    expect(spec.sections.map((s) => s.title)).toContain('Analiza sudske prakse')
    expect(spec.researchPlan.databases.slice(0, 3).map((d) => d.name)).toEqual(['Narodne novine', 'sudska praksa (VSRH, Ustavni sud)', 'EUR-Lex'])
    expect(spec.researchPlan.databases.find((d) => d.name === 'HeinOnline')?.access).toBe('institucijski')
    expect(countedSum(spec)).toBe(spec.totalWords.target)
  })
})

describe('resolvePaperSpec: opseg', () => {
  it('samo stranice: množi s 300 i to piše u osnovi', () => {
    const spec = resolvePaperSpec({ profile: { status: 'partial', pageMin: 20, pageMax: 25 }, discipline: 'drustvene', workType: 'z' })
    expect(spec.totalWords).toMatchObject({ min: 6000, max: 7500, target: 6750 })
    expect(spec.totalWords.basis).toContain('300')
    expect(spec.provenance.totalWords).toBe('profil:partial')
    expect(countedSum(spec)).toBe(6750)
  })

  it('jedna donja granica daje raspon do 125 posto', () => {
    const spec = resolvePaperSpec({ profile: packProfile('adu-kazalisna-rezija-diplomski'), discipline: 'umjetnost', workType: 'd' })
    expect(spec.totalWords.min).toBe(7500)
    expect(spec.totalWords.max).toBe(9375)
    expect(spec.totalWords.target).toBe(8250)
    expect(countedSum(spec)).toBe(8250)
  })

  it('opseg naveden samo tekstom profila vrijedi ispred struke, podrijetlo fakultet:profil', () => {
    const profile = packProfile('ffzg-povijest-umjetnosti-diplomski')
    expect(profile.wordMin ?? profile.wordMax ?? profile.pageMin ?? profile.pageMax ?? profile.charMin ?? profile.charMax).toBeUndefined()
    const spec = resolvePaperSpec({ profile, discipline: 'humanistika', workType: 'd' })
    expect(spec.totalWords).toMatchObject({ min: 13500, max: 16500, target: 15000 })
    expect(spec.provenance.totalWords).toBe('fakultet:profil')
    expect(spec.totalWords.basis).toContain('50 kartica')
    expect(spec.totalWords.basis).toContain('1800')
    expect(formatSpecForPlan(spec)).toContain('fakultet, navedeno u profilu')
    expect(countedSum(spec)).toBe(15000)
  })

  it('stranice iz teksta profila pomnožene s 300, približna vrijednost daje raspon 90 do 110 posto', () => {
    const pages = resolvePaperSpec({ profile: packProfile('agr-zavrsni'), discipline: 'prirodne', workType: 'z' })
    // agr-zavrsni od 2026-12-19 ima potpisana polja (Lekta #497), pa isti raspon dolazi iz polja.
    expect(pages.totalWords).toMatchObject({ min: 6000, max: 9000, target: 7500 })
    expect(pages.provenance.totalWords).toMatch(/^profil:/)
    const approx = resolvePaperSpec({ profile: packProfile('pravo-integrirani-diplomski'), discipline: 'pravo', workType: 'd' })
    expect(approx.totalWords).toMatchObject({ min: 8100, max: 9900, target: 9000 })
  })

  it('v6 plan: izričit opseg studenta nadjačava približni iskaz profila ("oko 30 stranica"), ne i strukturirana polja', () => {
    const profile = packProfile('pravo-integrirani-diplomski')
    const spec = resolvePaperSpec({ profile, discipline: 'pravo', workType: 'd', requestedWords: { min: 12000, max: 20000 } })
    expect(spec.totalWords).toMatchObject({ min: 12000, max: 20000, target: 16000 })
    expect(spec.totalWords.basis).toContain('12000 do 20000')
    expect(spec.totalWords.basis).toContain('profil preporučuje')
    expect(spec.provenance.totalWords).toBe('student')
    // negativna kontrola: bez zahtjeva ostaje 9000 iz profila
    expect(resolvePaperSpec({ profile, discipline: 'pravo', workType: 'd' }).totalWords.target).toBe(9000)
    // strukturirana polja profila vrijede ispred zahtjeva
    const fields = resolvePaperSpec({ profile: packProfile('agr-zavrsni'), discipline: 'prirodne', workType: 'z', requestedWords: { min: 12000, max: 20000 } })
    expect(fields.totalWords).toMatchObject({ min: 6000, max: 9000 })
    // bez profila zahtjev vrijedi ispred zadane vrijednosti struke
    expect(resolvePaperSpec({ profile: null, discipline: 'pravo', workType: 'd', requestedWords: { min: 12000, max: 20000 } }).totalWords.min).toBe(12000)
  })

  it('negativna kontrola: profil bez opsega zadržava zadano po struci', () => {
    const profile = packProfile('fer-zavrsni')
    expect(profile.wordMin ?? profile.wordMax ?? profile.pageMin ?? profile.pageMax).toBeUndefined()
    const spec = resolvePaperSpec({ profile, discipline: 'tehnika', workType: 'z' })
    const [a, b] = DEFAULT_WORDS.z.tehnika
    expect(spec.totalWords).toMatchObject({ min: a, max: b })
    expect(spec.provenance.totalWords).toBe('struka')
  })

  it('cijeli paket: svaki profil s opsegom (polje ili tekst) nadjačava struku, profil bez opsega ne', () => {
    const abstractOnly: string[] = []
    let fromFields = 0, fromText = 0, fromDraft = 0, none = 0
    for (const profile of PACK) {
      const spec = resolvePaperSpec({ profile, discipline: 'drustvene', workType: 'z' })
      // MEF: wordMin i wordMax opisuju sažetak (200 do 400 riječi), ne rad, pa ne smiju postati opseg rada.
      const top = profile.wordMax ?? profile.wordMin
      if (top && top <= 500) { abstractOnly.push(profile.id); none += 1; expect(spec.provenance.totalWords, profile.id).toBe('struka'); continue }
      const fields = Boolean(profile.wordMin || profile.wordMax || profile.pageMin || profile.pageMax || profile.charMin || profile.charMax)
      const prov = spec.provenance.totalWords
      if (fields) { fromFields += 1; expect(prov, profile.id).toMatch(/^profil:/) }
      else if (prov === 'fakultet:profil') fromText += 1
      else if (prov === 'fakultet:nacrt') { fromDraft += 1; expect(profile.draft, profile.id).toBeDefined() }
      else { none += 1; expect(prov, profile.id).toBe('struka') }
      expect(spec.totalWords.min, profile.id).toBeLessThanOrEqual(spec.totalWords.target)
      expect(spec.totalWords.target, profile.id).toBeLessThanOrEqual(spec.totalWords.max)
    }
    expect(fromFields + fromText + fromDraft + none).toBe(PACK.length)
    expect(abstractOnly.sort()).toEqual(['mef-diplomski', 'mef-doktorski'])
    // Snimak paketa 2026-12-20 (Lekta #497 i #499: paket iz složenih pravila): opseg samo u tekstu ima 5 profila (od #502 nacrt opsega ima prednost pred tekstom napomena; #511 potpisao dio nacrta),
    // ostali su dobili potpisana polja; promjena broja znači novi paket ili novi parser.
    expect(fromText).toBe(5)
  })

  it('profil s riječima ima prednost pred stranicama', () => {
    const spec = resolvePaperSpec({ profile: { status: 'verified', wordMin: 5000, wordMax: 6000, pageMin: 40, pageMax: 50 }, discipline: 'drustvene', workType: 'z' })
    expect(spec.totalWords).toMatchObject({ min: 5000, max: 6000 })
  })

  it('bez profila vrijedi tablica struke po vrsti rada za sve struke', () => {
    for (const workType of ['s', 'z', 'd', 'p', 'r'] as const) {
      for (const discipline of Object.keys(SOURCE_MIX) as Array<keyof typeof SOURCE_MIX>) {
        const [a, b] = DEFAULT_WORDS[workType][discipline]
        const spec = resolvePaperSpec({ discipline, workType })
        expect(spec.totalWords).toMatchObject({ min: a, max: b })
        expect(countedSum(spec)).toBe(spec.totalWords.target)
        expect(spec.sections.some((s) => s.wordTarget < 0)).toBe(false)
      }
    }
  })

  it('omjer teorije i analize ovisi o razini iz registra razine: 65:35, 50:50, 35:65', () => {
    const ratio = (workType: 's' | 'z' | 'd') => {
      const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', level: ({ s: 'preddiplomski-1-2', z: 'preddiplomski-3', d: 'diplomski' } as const)[workType] })
      const w = (title: string) => spec.sections.find((s) => s.title === title)?.wordTarget ?? 0
      return w('Teorijski okvir') / (w('Teorijski okvir') + w('Metodologija') + w('Analiza'))
    }
    expect(ratio('s')).toBeCloseTo(0.65, 1)
    expect(ratio('z')).toBeCloseTo(0.5, 1)
    expect(ratio('d')).toBeCloseTo(0.35, 1)
  })

  it('profil s poglavljima iz struke preuzima njihov redoslijed', () => {
    const spec = resolvePaperSpec({ profile: { status: 'verified', sections: ['Uvod', 'Teorijski okvir', 'Empirijski dio', 'Zaključak', 'Literatura'] }, discipline: 'drustvene', workType: 'z' })
    expect(spec.sections.map((s) => s.title)).toEqual(['Uvod', 'Teorijski okvir', 'Empirijski dio', 'Zaključak', 'Literatura'])
    expect(spec.provenance.structure).toBe('profil:verified')
    expect(spec.sections.every((s) => s.source === 'profil')).toBe(true)
  })
})

describe('resolvePaperSpec: izvori i istraživanje', () => {
  it('omjer izvora zbraja 100, a brojevi daju točno minimum i poštuju knjige iz profila', () => {
    for (const mix of Object.values(SOURCE_MIX)) expect(mix.primary + mix.peerReviewed + mix.books + mix.other).toBe(100)
    const spec = resolvePaperSpec({ profile: packProfile('fpzg-politologija-diplomski'), discipline: 'drustvene', workType: 'd' })
    const c = spec.minSources.mixCounts
    expect(c.primary + c.peerReviewed + c.books + c.other).toBe(15)
    expect(c.books).toBeGreaterThanOrEqual(3)
  })

  it('knjige se čitaju iz napomena profila', () => {
    expect(minBooksFromProfile({ manualChecks: ['Među najmanje 15 klasičnih znanstvenih izvora trebaju biti najmanje tri knjige.'] })).toBe(3)
    expect(minBooksFromProfile({ manualChecks: ['nešto drugo'] })).toBeNull()
  })

  it('upiti iz teme su deterministički i bez modela', () => {
    const keywords = topicKeywords('Utjecaj turizma na gospodarski oporavak Hrvatske nakon pandemije')
    expect(keywords).toEqual(['turizma', 'gospodarski', 'oporavak', 'Hrvatske', 'pandemije'])
    expect(croatianQueries(keywords)[0]).toBe('turizma AND gospodarski AND oporavak')
    expect(englishQueries(keywords)[0]).toBe('tourism AND economic AND recovery')
    expect(englishQueries(['nepoznatica'])).toEqual([])
  })

  it('akronim kratak od četiri slova ostaje ključna riječ', () => {
    expect(topicKeywords('Uloga EU u NATO savezu')).toEqual(['EU', 'NATO', 'savezu'])
  })

  it('kriteriji uključivanja i redoslijed baza imaju numerirane korake', () => {
    const spec = resolvePaperSpec({ discipline: 'ekonomija', workType: 'z', topic: 'Inflacija i plaće' })
    expect(spec.researchPlan.databases.map((d) => d.order)).toEqual(spec.researchPlan.databases.map((_, i) => i + 1))
    expect(spec.researchPlan.databases.slice(0, 3).map((d) => d.name)).toEqual(['DZS', 'HNB', 'Eurostat'])
    expect(spec.researchPlan.inclusion.join(' ')).toContain('10 godina')
  })

  it('kriterij izravnosti: rad o istoj regiji ili populaciji i istoj pojavi je izravan (test engina 2026-12-20, treci krug)', () => {
    const inclusion = resolvePaperSpec({ discipline: 'ekonomija', workType: 'z', topic: 'Inflacija i plaće' }).researchPlan.inclusion.join(' | ')
    expect(inclusion).toContain('izravno obrađuje istu pojavu kao pitanje')
    expect(inclusion).toContain('ista regija ili populacija je izravna')
    // negativna kontrola: stara formulacija, koja je odbacivala regionalne radove, vise ne vrijedi
    expect(inclusion).not.toContain('ne samo na temu')
  })
})

describe('resolvePaperSpec: determinizam', () => {
  it('isti ulaz daje identičnu specifikaciju', () => {
    const input = { profile: packProfile('fpzg-politologija-zavrsni'), discipline: 'drustvene' as const, workType: 'z' as const, topic: 'Populizam u Europi' }
    expect(JSON.stringify(resolvePaperSpec(input))).toBe(JSON.stringify(resolvePaperSpec({ ...input })))
  })
})

describe('format', () => {
  const spec = resolvePaperSpec({ profile: packProfile('fpzg-politologija-zavrsni'), discipline: 'drustvene', workType: 'z', topic: 'Populizam u Europi' })
  it('plan nosi ukupni opseg, riječi po dijelu, citiranje i bazu istraživanja', () => {
    const text = formatSpecForPlan(spec)
    expect(text).toContain('ukupno 5500 riječi')
    expect(text).toContain('Teorijski okvir')
    expect(text).toContain('fpzg')
    expect(text).toContain('1. Hrčak')
    expect(text).toContain('profil, potvrđeno')
  })
  it('dio vraća svoj cilj i prazan niz za nepoznati dio', () => {
    const analysis = specSectionFor(spec, { title: '3. Analiza' })
    expect(analysis).not.toBeNull()
    expect(formatSpecForSection(spec, { title: '3. Analiza' })[0]).toContain(`${analysis?.wordTarget} riječi`)
    expect(formatSpecForSection(spec, { title: 'Nešto sasvim drugo' })).toEqual([])
  })
})

describe('sloj fakulteta u specifikaciji', () => {
  const structure = ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura', 'Prilozi', 'Sažetak s ključnim riječima', 'Summary s ključnim riječima (Keywords)']
  const profile = { status: 'verified', sections: ['izjava o autorstvu', 'sadržaj', 'uvod', 'zaključak', 'literatura', 'sažetak / abstract', 'ključne riječi / keywords'] }

  it('redoslijed sloja preuređuje dijelove i označava podrijetlo strukture', () => {
    const spec = resolvePaperSpec({ profile, discipline: 'drustvene', workType: 'z', overlayStructure: structure })
    // Bez teme i podataka FPZG završni je teorijski (research-kind.ts), pa nema Metodologije struke.
    expect(spec.sections.map((s) => s.title)).toEqual(['Izjava o autorstvu', 'Ključne riječi', 'Sadržaj', 'Uvod', 'Teorijski okvir', 'Analiza', 'Zaključak', 'Literatura', 'Sažetak', 'Summary'])
    expect(spec.provenance.structure).toBe('fakultet:sloj')
    expect(countedSum(spec)).toBe(spec.totalWords.target)
  })

  it('bez sloja ili uz poglavlja iz profila redoslijed se ne mijenja', () => {
    const plain = resolvePaperSpec({ profile, discipline: 'drustvene', workType: 'z' })
    expect(plain.provenance.structure).toBe('struka')
    const own = resolvePaperSpec({ profile: { status: 'verified', sections: ['Uvod', 'Teorijski okvir', 'Empirijski dio', 'Zaključak', 'Literatura'] }, discipline: 'drustvene', workType: 'z', overlayStructure: structure })
    expect(own.provenance.structure).toBe('profil:verified')
  })
})

describe('regresije pregleda PR-a', () => {
  it('naslovnica i slični dijelovi dokumenta nemaju riječi i nisu poglavlja plana', () => {
    const spec = resolvePaperSpec({ profile: packProfile('ufzg-diplomski'), discipline: 'drustvene', workType: 'd' })
    const cover = spec.sections.find((s) => s.title === 'Naslovna stranica')
    expect(cover).toMatchObject({ role: 'pomocni', wordTarget: 0 })
    expect(spec.sections[0].title).toBe('Naslovna stranica')
    expect(countedSum(spec)).toBe(spec.totalWords.target)
    expect(formatSpecForPlan(spec)).not.toMatch(/\d\. Naslovna stranica \|/)
    expect(formatSpecForPlan(spec)).toContain('Naslovna stranica')
  })

  it('uvod koji profil ne navodi stoji ispred poglavlja profila', () => {
    const spec = resolvePaperSpec({ profile: packProfile('dizajn-diplomski'), discipline: 'umjetnost', workType: 'd' })
    expect(spec.sections.map((s) => s.title)).toEqual(['Uvod', 'Istraživačko-teorijski dio', 'Projektni dio', 'Zaključak', 'Literatura'])
  })

  it('preprinti i radni materijali ne ulaze u kvotu recenziranih izvora i imaju upozorenje u promptu', () => {
    for (const [discipline, name] of [['tehnika', 'arXiv'], ['ekonomija', 'SSRN']] as const) {
      const spec = resolvePaperSpec({ discipline, workType: 'z' })
      const text = formatSpecForPlan(spec)
      expect(text).toMatch(new RegExp(`${name} \\(preprint ili radni materijal, nije recenzirano`))
      expect(text).not.toContain(`${name} (recenzirani`)
      expect(text).toContain('ISKLJUČI:')
    }
  })

  it('dvije sekcije iste uloge u rukopisu ne dobivaju cijeli proračun uloge', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd' })
    const all = [{ title: 'Analiza intervjua' }, { title: 'Analiza ankete' }]
    expect(specSectionFor(spec, all[0], all)).toBeNull()
    expect(formatSpecForSection(spec, all[0], all)).toEqual([])
    expect(specSectionFor(spec, all[0], [all[0]])?.role).toBe('analiza')
  })
})

describe('RP4: metodologija i dijelovi iz sloja fakulteta', () => {
  const fpzgZ = ['Uvod', 'poglavlja razrade', 'Zaključak', 'Literatura', 'Prilozi', 'Sažetak s ključnim riječima', 'Summary s ključnim riječima (Keywords)']

  it('FPZG završni bez profila: Sažetak i Summary iz sloja ulaze u specifikaciju, izvan ukupnog opsega', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', overlayStructure: fpzgZ })
    const abstracts = spec.sections.filter((s) => s.role === 'sazetak' || s.role === 'summary')
    expect(abstracts.map((s) => s.title)).toEqual(['Sažetak', 'Summary'])
    expect(abstracts.every((s) => s.source === 'sloj' && s.required && s.outsideTotal && s.wordTarget > 0)).toBe(true)
    expect(spec.provenance.requiredParts).toBe('fakultet:sloj')
    expect(countedSum(spec)).toBe(spec.totalWords.target)
    // Negativna kontrola: bez sloja nema sažetka (struka ga za društvene ne traži).
    expect(resolvePaperSpec({ discipline: 'drustvene', workType: 'z' }).sections.some((s) => s.role === 'sazetak')).toBe(false)
  })

  it('empirijski rad dobiva Metodologiju s osam odjeljaka ispred Analize', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'z', topic: 'Populizam u objavama političara na društvenim mrežama tijekom kampanje' })
    const titles = spec.sections.map((s) => s.title)
    expect(titles.indexOf('Metodologija')).toBe(titles.indexOf('Analiza') - 1)
    expect(spec.method).toMatchObject({ kind: 'empirijski', placement: 'poglavlje' })
    expect(spec.method?.sections.map((s) => s.title)).toEqual([
      'Istraživačko pitanje i očekivanja', 'Istraživački dizajn', 'Korpus i jedinica analize', 'Instrument (kodna knjiga)',
      'Operacionalizacija', 'Postupak', 'Etika i autorsko pravo', 'Ograničenja metode',
    ])
    expect(formatSpecForPlan(spec)).toContain('METODOLOGIJA [rad s vlastitim istraživanjem')
    expect(formatSpecForSection(spec, { title: 'Metodologija' }).join('\n')).toContain('Operacionalizacija')
    expect(countedSum(spec)).toBe(spec.totalWords.target)
  })

  it('struktura koja već ima metodologiju ne dobiva drugu', () => {
    const spec = resolvePaperSpec({ discipline: 'drustvene', workType: 'd' })
    expect(spec.sections.filter((s) => s.role === 'metodologija')).toHaveLength(1)
    const medicine = resolvePaperSpec({ discipline: 'medicina', workType: 'z' })
    expect(medicine.sections.filter((s) => s.role === 'metodologija').map((s) => s.title)).toEqual(['Ispitanici i metode'])
  })

  it('teorijski rad (pravo, humanistika ili bez vlastite analize) dobiva pristup i građu u Uvodu, bez novog poglavlja', () => {
    for (const input of [{ discipline: 'pravo', workType: 'd' }, { discipline: 'humanistika', workType: 'z' }, { discipline: 'drustvene', workType: 's' }] as const) {
      const spec = resolvePaperSpec(input)
      expect(spec.method).toMatchObject({ kind: 'teorijski', title: 'Pristup i građa', placement: 'uvod' })
      expect(spec.method?.sections.map((s) => s.title)).toEqual(['Korpus', 'Postupak čitanja', 'Granice korpusa'])
      expect(spec.sections.some((s) => s.title === 'Pristup i građa')).toBe(false)
      expect(formatSpecForPlan(spec)).toContain('PRISTUP I GRAĐA')
    }
    const intro = resolvePaperSpec({ discipline: 'humanistika', workType: 'z' })
    expect(formatSpecForSection(intro, { title: 'Uvod' }).join('\n')).toContain('Pristup i građa')
  })

  it('zadana vrsta istraživanja ima prednost pred izvedenom', () => {
    expect(resolvePaperSpec({ discipline: 'drustvene', workType: 'z', research: 'teorijski' }).sections.some((s) => s.role === 'metodologija')).toBe(false)
    expect(resolvePaperSpec({ discipline: 'drustvene', workType: 's', research: 'empirijski' }).sections.map((s) => s.title)).toContain('Metodologija')
  })

  it('struktura iz profila se ne mijenja: metodologiju smješta plan', () => {
    const spec = resolvePaperSpec({ profile: { status: 'verified', sections: ['Uvod', 'Teorijski okvir', 'Empirijski dio', 'Zaključak', 'Literatura'] }, discipline: 'drustvene', workType: 'z' })
    expect(spec.sections.map((s) => s.title)).toEqual(['Uvod', 'Teorijski okvir', 'Empirijski dio', 'Zaključak', 'Literatura'])
    expect(spec.method).toMatchObject({ kind: 'empirijski', placement: 'profil' })
  })
})

describe('sloj fakulteta navodi opseg i najmanji broj izvora (test s modelom, 19. 12. 2026.)', () => {
  it('bez profila specifikacija uzima opseg i izvore iz sloja, ne zadanu vrijednost struke', () => {
    const spec = resolvePaperSpec({ profile: null, discipline: 'drustvene', workType: 'd', overlayWords: { min: 10000, max: 15000 }, overlayMinSources: 15 })
    expect(spec.totalWords).toMatchObject({ min: 10000, max: 15000, target: 12500 })
    expect(spec.provenance.totalWords).toBe('fakultet:sloj')
    expect(spec.minSources.total).toBe(15)
    expect(spec.provenance.minSources).toBe('fakultet:sloj')
  })

  it('profil s opsegom ima prednost pred slojem', () => {
    const spec = resolvePaperSpec({ profile: { status: 'verified', wordMin: 8000, wordMax: 9000, minReferences: 12 }, discipline: 'drustvene', workType: 'd', overlayWords: { min: 10000, max: 15000 }, overlayMinSources: 20 })
    expect(spec.totalWords).toMatchObject({ min: 8000, max: 9000 })
    expect(spec.minSources.total).toBe(12)
  })

  it('negativna kontrola: bez sloja i profila vrijedi zadana vrijednost struke', () => {
    const spec = resolvePaperSpec({ profile: null, discipline: 'drustvene', workType: 'd' })
    expect(spec.provenance.totalWords).toBe('struka')
    expect(spec.totalWords.min).toBe(DEFAULT_WORDS.d.drustvene[0])
  })
})

describe('pravila za pisanje iz profila ulaze u specifikaciju i upute', () => {
  const profile = { status: 'verified', wordMin: 10000, wordMax: 15000, sections: ['Sažetak', 'Summary'], writing: { keywords: { min: 3, max: 5 }, abstractMaxWords: { hr: 200, en: 300 }, quoteLocator: true as const, headingMaxLevel: 4 } }
  const spec = resolvePaperSpec({ profile, discipline: 'drustvene', workType: 'd' })

  it('duljina sažetka iz profila zamjenjuje zadanu; Summary ima svoju', () => {
    expect(spec.sections.find((s) => s.role === 'sazetak')).toMatchObject({ wordMax: 200 })
    expect(spec.sections.find((s) => s.role === 'sazetak')!.wordTarget).toBeLessThanOrEqual(200)
    expect(spec.sections.find((s) => s.role === 'summary')).toMatchObject({ wordMax: 300 })
    expect(spec.writing).toEqual(profile.writing)
  })

  it('plan dobiva sva pravila, dio tijela samo pravila teksta, sažetak svoja', () => {
    expect(formatSpecForPlan(spec)).toContain('PRAVILA PISANJA IZ PROFILA FAKULTETA [Lekta profil]: ključnih riječi 3 do 5; sažetak najviše 200 riječi; Summary najviše 300 riječi; numeracija naslova najviše 4 razine; citat i preuzeta tvrdnja nose stranicu izvora.')
    const body = formatSpecForSection(spec, { title: 'Analiza', kind: 'chapter' }).join('\n')
    expect(body).toContain('PRAVILA PISANJA IZ PROFILA FAKULTETA (Lekta profil): numeracija naslova najviše 4 razine; citat i preuzeta tvrdnja nose stranicu izvora.')
    expect(body).not.toContain('ključnih riječi')
    expect(formatSpecForSection(spec, { title: 'Sažetak', kind: 'frontmatter' }).join('\n')).toContain('(Lekta profil): ključnih riječi 3 do 5; sažetak najviše 200 riječi; Summary najviše 300 riječi.')
  })

  it('negativna kontrola: profil bez pravila za pisanje ne dodaje redak ni ne mijenja sažetak', () => {
    const plain = resolvePaperSpec({ profile: { status: 'verified', wordMin: 10000, wordMax: 15000, sections: ['Sažetak', 'Summary'] }, discipline: 'drustvene', workType: 'd' })
    expect(formatSpecForPlan(plain)).not.toContain('PRAVILA PISANJA IZ PROFILA')
    expect(plain.writing).toBeNull()
    expect(plain.sections.find((s) => s.role === 'sazetak')!.wordMax).toBeGreaterThan(200)
  })

  it('opseg u znakovima iz profila (Lekta char-count) pretvara se u riječi i ima prednost pred stranicama', () => {
    const spec = resolvePaperSpec({ profile: { status: 'verified', charMin: 54000, charMax: 90000, pageMin: 5, pageMax: 6 }, discipline: 'drustvene', workType: 'z' })
    expect(spec.totalWords.min).toBe(9000)
    expect(spec.totalWords.max).toBe(15000)
    expect(spec.totalWords.basis).toContain('znakovi 54000 do 90000')
    // Negativna kontrola: bez znakova vrijede stranice.
    const pages = resolvePaperSpec({ profile: { status: 'verified', pageMin: 5, pageMax: 6 }, discipline: 'drustvene', workType: 'z' })
    expect(pages.totalWords.max).toBeLessThan(15000)
  })

  it('nacrt iz Lekte popunjava samo ono što potpisani profil ne navodi, s vlastitim podrijetlom (2026-12-20)', () => {
    const profile = { status: 'verified', wordMin: 5000, wordMax: 6000, draft: { charMin: 54000, citation: 'apa7', minReferences: 20, writing: { keywords: { min: 3, max: 5 } } } }
    const spec = resolvePaperSpec({ profile, discipline: 'drustvene', workType: 'z' })
    // Potpisani opseg ostaje; nacrt znakova se ne koristi jer je opseg jedna cjelina.
    expect(spec.totalWords).toMatchObject({ min: 5000, max: 6000 })
    expect(spec.provenance.totalWords).toBe('profil:verified')
    expect(spec.citation).toMatchObject({ key: 'apa7', confirmed: false })
    expect(spec.provenance.citation).toBe('fakultet:nacrt')
    expect(spec.minSources.total).toBe(20)
    expect(spec.provenance.minSources).toBe('fakultet:nacrt')
    expect(spec.writing ?? null).toBeNull()
    expect(spec.writingDraft).toEqual({ keywords: { min: 3, max: 5 } })
    expect(formatSpecForPlan(spec)).toContain('nacrt, nepotvrđen u Lekti')
    // Bez potpisanog opsega nacrt opsega vrijedi i nosi oznaku nacrta.
    const scope = resolvePaperSpec({ profile: { status: 'partial', draft: { charMin: 54000, charMax: 90000 } }, discipline: 'drustvene', workType: 'z' })
    expect(scope.totalWords).toMatchObject({ min: 9000, max: 15000 })
    expect(scope.provenance.totalWords).toBe('fakultet:nacrt')
    expect(scope.totalWords.basis).toContain('nacrt nepotvrđen u Lekti')
    // Negativna kontrola: profil bez nacrta nema writingDraft ni podrijetlo nacrta.
    const plain = resolvePaperSpec({ profile: { status: 'verified', citation: 'apa7' }, discipline: 'drustvene', workType: 'z' })
    expect(plain.writingDraft ?? null).toBeNull()
    expect(plain.provenance.citation).toBe('profil:verified')
  })
})

