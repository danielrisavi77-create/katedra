// Jezik rada iz Lektina profila (writing.language). Zasad se posebno obrađuje samo engleski; svaki drugi jezik i izostanak
// podatka ostaju hrvatski tok. Hrvatski sažetak engleskog rada ostaje hrvatski. Čisto, bez ovisnosti o serveru.
export type WorkLanguage = 'hr' | 'en'

export const workLanguage = (writing?: { language?: string } | null): WorkLanguage => (writing?.language === 'en' ? 'en' : 'hr')

const fold = (title: string) => title.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()

/** Naslovi koje sama aplikacija zadaje (struke, specifikacija, zadani outline). "Sažetak" namjerno nije ovdje. */
const TITLES: Readonly<Record<string, string>> = {
  'uvod': 'Introduction',
  'zakljucak': 'Conclusion',
  'literatura': 'References',
  'sadrzaj': 'Contents',
  'kljucne rijeci': 'Keywords',
  'prilozi': 'Appendices',
  'izjava o autorstvu': 'Declaration of Authorship',
  'popis tablica': 'List of Tables',
  'popis slika': 'List of Figures',
  'popis kratica': 'List of Abbreviations',
  'razrada': 'Main Discussion',
  'teorijski okvir': 'Theoretical Framework',
  'teorijski dio': 'Theoretical Part',
  'teorijski okvir i pregled literature': 'Theoretical Framework and Literature Review',
  'teorijski i povijesni okvir': 'Theoretical and Historical Framework',
  'pregled literature': 'Literature Review',
  'pregled dosadasnjih istrazivanja': 'Review of Previous Research',
  'pregled podrucja': 'Overview of the Field',
  'metodologija': 'Methodology',
  'analiza': 'Analysis',
  'analiza s vlastitim izracunom': 'Analysis with Own Calculations',
  'kriticka analiza': 'Critical Analysis',
  'rasprava': 'Discussion',
  'rasprava i znanstveni doprinos': 'Discussion and Scholarly Contribution',
  'rezultati': 'Results',
  'cilj rada': 'Aim of the Thesis',
  'ispitanici i metode': 'Participants and Methods',
  'materijali i metode': 'Materials and Methods',
  'pristup i grada': 'Approach and Material',
  'pretraga i odabir literature': 'Literature Search and Selection',
  'postav i postupak': 'Setup and Procedure',
  'rjesenje': 'Solution',
  'implementacija': 'Implementation',
  'evaluacija': 'Evaluation',
  'usporedba postojecih rjesenja': 'Comparison of Existing Solutions',
  'pojam i pravni okvir': 'Concept and Legal Framework',
  'razrada po institutima': 'Discussion by Legal Institutes',
  'analiza sudske prakse': 'Case Law Analysis',
}

/** Zadani hrvatski naslov dijela na engleskom; vlastiti naslov (i "Sažetak") ostaje kakav jest. Ručni broj se čuva. */
export function englishTitle(title: string): string {
  const [, number = '', name = title] = /^(\s*\d+(?:\.\d+)*[.)]?\s+)?([\s\S]*)$/.exec(title) ?? []
  const translated = TITLES[fold(name)]
  return translated ? `${number}${translated}` : title
}

export const localTitle = (title: string, language: WorkLanguage): string => (language === 'en' ? englishTitle(title) : title)

/** Stalni nizovi dokumenta (Word i prikaz stranica). Hrvatski su nepromijenjeni. */
export const DOCUMENT_STRINGS = {
  hr: {
    lang: 'hr-HR',
    workType: { s: 'Seminarski rad', z: 'Završni rad', d: 'Diplomski rad', p: 'Specijalistički rad', r: 'Doktorski rad' },
    table: 'Tablica', figure: 'Slika', chart: 'Grafikon', diagram: 'Dijagram', source: 'Izvor',
    toc: 'Sadržaj', listTables: 'Popis tablica', listFigures: 'Popis slika', abbreviations: 'Popis kratica', mentor: 'Mentor',
    tocHint: 'Ako se popis ne prikazuje, desnom tipkom klikni ovdje i odaberi Ažuriraj polje.',
    figureMissing: '[Slika nije na ovom uređaju: dodaj je u Katedri na uređaju na kojem je spremljena ili je umetni u Wordu.]',
    license: { vlastito: '', 'javno-dobro': 'javno dobro', cc0: 'CC0', 'cc-by': 'CC BY', 'cc-by-sa': 'CC BY-SA', dopustenje: 'uz dopuštenje nositelja prava' },
  },
  en: {
    lang: 'en-GB',
    workType: { s: 'Seminar Paper', z: 'Undergraduate Thesis', d: 'Master\'s Thesis', p: 'Specialist Thesis', r: 'Doctoral Dissertation' },
    table: 'Table', figure: 'Figure', chart: 'Chart', diagram: 'Diagram', source: 'Source',
    toc: 'Contents', listTables: 'List of Tables', listFigures: 'List of Figures', abbreviations: 'List of Abbreviations', mentor: 'Supervisor',
    tocHint: 'If the list is not shown, right-click here and choose Update Field.',
    figureMissing: '[The image is not on this device: add it in Katedra on the device where it is saved, or insert it in Word.]',
    license: { vlastito: '', 'javno-dobro': 'public domain', cc0: 'CC0', 'cc-by': 'CC BY', 'cc-by-sa': 'CC BY-SA', dopustenje: 'used with permission of the rights holder' },
  },
} as const
