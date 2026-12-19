import { describe, expect, it } from 'vitest'

import { checkField, termVariants, type FieldCheckInput } from './check'

const run = (text: string, over: Partial<FieldCheckInput> = {}) => checkField({ text, discipline: 'pravo', role: 'teorija', sectionTitle: 'Razrada', ...over }).map((item) => item.id)

describe('provjere po struci: pravo', () => {
  it('uredan pravni tekst nema nalaza', () => {
    expect(run('Zakon o radu (NN 93/14, 127/17) u čl. 7. st. 2. propisuje obvezu. Vrhovni sud je u presudi Rev 1234/2019 od 12. 3. 2020. to potvrdio.')).toEqual([])
  })

  it('miješani oblici NN, broj članka bez točke, propis bez NN i odluka bez broja', () => {
    expect(run('Prema NN 93/14 i Narodne novine, br. 127/17 vrijedi pravilo.')).toContain('struka-pravo-nn-oblik')
    expect(run('Odredba čl. 7 Zakona o radu (NN 93/14) jasna je.')).toContain('struka-pravo-redni-broj')
    expect(run('Zakon o obveznim odnosima to uređuje.')).toContain('struka-pravo-propis-bez-nn')
    expect(run('U presudi Vrhovnog suda zauzeto je stajalište (NN 93/14).')).toContain('struka-pravo-odluka-bez-broja')
  })

  it('negativne kontrole: FPZG citat ugovora "(UEU, 2016: čl. 24)", oznaka [PROVJERI NN BR.] i druga struka', () => {
    expect(run('Načelo je u Ugovoru (UEU, 2016: čl. 24) jasno (Službeni list EU C 202).')).not.toContain('struka-pravo-redni-broj')
    expect(run('Zakon o radu [PROVJERI NN BR.] to uređuje.')).not.toContain('struka-pravo-propis-bez-nn')
    expect(run('Zakon o obveznim odnosima to uređuje.', { discipline: 'drustvene' })).toEqual([])
  })
})

describe('provjere po struci: medicina i prirodne znanosti', () => {
  const method = (text: string, discipline: FieldCheckInput['discipline'] = 'medicina') => run(text, { discipline, role: 'metodologija', sectionTitle: 'Metode' })

  it('metode s ispitanicima bez etičkog povjerenstva i privole', () => {
    expect(method('U istraživanju je sudjelovalo 120 ispitanika.')).toContain('struka-medicina-etika')
    expect(method('Sudjelovalo je 120 ispitanika. Istraživanje je odobrilo Etičko povjerenstvo KBC-a, a svi su dali informirani pristanak.')).not.toContain('struka-medicina-etika')
  })

  it('nacrt istraživanja prema smjernicama: CONSORT i STROBE', () => {
    expect(method('Randomizirano kontrolirano ispitivanje provedeno je na 80 pacijenata; Etičko povjerenstvo, privola.')).toContain('struka-smjernice-consort')
    const strobe = 'Presječno istraživanje. Kriteriji uključivanja bili su dob iznad 18 godina, a kriteriji isključivanja trudnoća. Podaci su prikupljeni u razdoblju od 2023. do 2024. Ograničenja su opisana u raspravi.'
    expect(method(strobe, 'prirodne')).toEqual([])
    expect(method('Kohortno istraživanje bez daljnjeg opisa.', 'prirodne')).toContain('struka-smjernice-strobe')
  })

  it('negativna kontrola: provjere metoda ne rade izvan dijela s metodologijom', () => {
    expect(run('Randomizirano ispitivanje na ispitanicima.', { discipline: 'medicina', role: 'rasprava' })).toEqual([])
  })
})

describe('provjere po struci: tehnika', () => {
  it('evaluacija bez ijednog mjerenja s jedinicom', () => {
    expect(run('Sustav radi brzo i pouzdano.', { discipline: 'tehnika', role: 'rezultati', sectionTitle: 'Evaluacija' })).toEqual(['struka-tehnika-evaluacija-bez-mjerenja'])
    expect(run('Prosječno vrijeme odziva je 120 ms, što je 35 % brže od postojećeg rješenja.', { discipline: 'tehnika', role: 'rezultati', sectionTitle: 'Evaluacija' })).toEqual([])
  })
})

describe('provjere po struci: humanistika', () => {
  const run2 = (text: string) => checkField({ text, discipline: 'humanistika', role: 'analiza', sectionTitle: 'Analiza' }).map((item) => item.id)
  it('dugi doslovni navod bez lokatora; s lokatorom ili fusnotom je uredan', () => {
    expect(run2('Pjesnik piše "nebo je bilo sivo i teško nad gradom koji je spavao" i time otvara zbirku.')).toContain('struka-humanistika-navod-bez-lokatora')
    expect(run2('Pjesnik piše "nebo je bilo sivo i teško nad gradom koji je spavao" (Ujević, 1920: 14).')).toEqual([])
    expect(run2('Pjesnik piše "nebo je bilo sivo i teško nad gradom koji je spavao".^[Ujević, Lelek sebra, Zagreb, 1920, str. 14.]')).toEqual([])
    // Negativna kontrola: kratka sintagma u navodnicima nije navod primarne građe.
    expect(run2('Pojam "lirski subjekt" ovdje je ključan.')).toEqual([])
  })
})

describe('dosljednost pojmova (sve struke)', () => {
  it('isti pojam sa spojnicom, odvojeno i sastavljeno', () => {
    const variants = termVariants('E-učenje je u porastu. Mnogi biraju e učenje, a neki eučenje. Socio-ekonomski status i socioekonomski položaj.')
    expect(variants.map((item) => item.forms)).toEqual([['e-učenje', 'e učenje', 'eučenje'], ['socio-ekonomski', 'socioekonomski']])
    expect(checkField({ text: 'Socio-ekonomski i socioekonomski.', discipline: 'drustvene', role: null, sectionTitle: 'x' })[0].id).toBe('struka-pojam-vise-oblika')
  })

  it('negativne kontrole: dosljedan oblik, veliko slovo na početku rečenice i kratice nisu nalaz', () => {
    expect(termVariants('E-učenje raste. Svi govore o e-učenju i e-učenje.')).toEqual([])
    expect(termVariants('Članice EU-a i EU a, COVID-19 i COVID 19.')).toEqual([])
  })
})

describe('provjere po struci: umjetnost i tehnika (jednadžbe, kod)', () => {
  it('opis nastanka rada bez slike; s pozivom na sliku je uredan', () => {
    const art = (text: string) => checkField({ text, discipline: 'umjetnost', role: 'analiza', sectionTitle: 'Proces' }).map((item) => item.id)
    expect(art('Prve skice nastale su u ožujku, a materijali su odabrani prema postavu u galeriji.')).toContain('struka-umjetnost-rad-bez-slike')
    expect(art('Prve skice (slika 2) nastale su u ožujku, a materijali su odabrani prema postavu.')).toEqual([])
  })

  it('poziv na jednadžbu ili ispis bez oznake; negativna kontrola s oznakom', () => {
    const tech = (text: string) => checkField({ text, discipline: 'tehnika', role: 'teorija', sectionTitle: 'Model' }).map((item) => item.id)
    expect(tech('Iz jednadžbe (2) slijedi rješenje, kao u ispisu 1.')).toEqual(['struka-tehnika-jednadzba-bez-oznake', 'struka-tehnika-ispis-bez-natpisa'])
    expect(tech('Brzina je zadana izrazom\nv = s / t (2)\nIz jednadžbe (2) slijedi rješenje.\nIspis 1. Funkcija za izračun\nKao u ispisu 1, petlja je kratka.')).toEqual([])
  })
})
