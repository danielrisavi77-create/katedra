/**
 * Prikazni oblik oznake dijela rada iz Lektina profila. Lekta neke oznake cuva svedene (mala slova, bez dijakritika:
 * "sazetak i kljucne rijeci"), jer ih koristi za prepoznavanje naslova; Katedra ih pise kao naslove poglavlja, pa ih
 * vraca u pravopisni oblik. Deterministicki: samo rijeci s popisa dobivaju dijakritike, nepoznata rijec ostaje kakva jest.
 */
const DIACRITICS: Record<string, string> = {
  zakljucak: 'zaključak', zakljucci: 'zaključci', zakljucka: 'zaključka', sadrzaj: 'sadržaj', sazetak: 'sažetak',
  sazetka: 'sažetka', sazecima: 'sažecima', rijeci: 'riječi', rijecima: 'riječima', kljucne: 'ključne', kljucnim: 'ključnim',
  kljucnih: 'ključnih', istrazivanja: 'istraživanja', istrazivanje: 'istraživanje', istrazivacko: 'istraživačko',
  istrazivacka: 'istraživačka', istrazivacki: 'istraživački', zivotopis: 'životopis', cestitosti: 'čestitosti',
  sredisnji: 'središnji', dosadasnjih: 'dosadašnjih', prakticni: 'praktični', koristenih: 'korištenih',
  koristene: 'korištene', tehnicke: 'tehničke', obrazlozenje: 'obrazloženje', umjetnicko: 'umjetničko',
  autenticnosti: 'autentičnosti', polazista: 'polazišta', zahvala: 'zahvala', clanak: 'članak', cimbenici: 'čimbenici',
  strucni: 'stručni', znanstveni: 'znanstveni', pocetni: 'početni', zavrsni: 'završni', zavrsna: 'završna',
}

const HAS_DIACRITICS = /[čćžšđČĆŽŠĐ]/

export function sectionLabelDisplay(label: string): string {
  const trimmed = label.replace(/\s+/g, ' ').trim()
  if (!trimmed) return trimmed
  const restored = HAS_DIACRITICS.test(trimmed)
    ? trimmed
    : trimmed.replace(/[A-Za-z]+/g, (word) => {
      const fixed = DIACRITICS[word.toLowerCase()]
      if (!fixed) return word
      return word[0] === word[0].toUpperCase() ? fixed[0].toUpperCase() + fixed.slice(1) : fixed
    })
  // Veliko pocetno slovo samo kad je oznaka cijela malim slovima (kratice i vlastiti oblik profila ostaju).
  return restored === restored.toLowerCase() ? restored[0].toUpperCase() + restored.slice(1) : restored
}
