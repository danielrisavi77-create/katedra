// Upute za rad na engleskom (writing.language = "en"): upute modelu smiju ostati hrvatske, a svaki tekst koji ulazi u rad
// mora biti engleski. Server-only, kao i ostale upute.

export const ENGLISH_WORK_MARK = 'JEZIK RADA: ENGLESKI (LANGUAGE OF THE THESIS: ENGLISH).'
export const CROATIAN_ABSTRACT_MARK = 'HRVATSKI SAŽETAK ENGLESKOG RADA.'

/** Zadnji redak upute: nadjačava svako hrvatsko pravilo i primjer iznad. */
export const ENGLISH_WORK_DIRECTIVE = [
  ENGLISH_WORK_MARK,
  'Upute iznad pisane su hrvatskim, ali sav tekst koji ulazi u rad piši ISKLJUČIVO na engleskom (write every sentence of the thesis in English): prozu, teze i istraživačko pitanje, naslove poglavlja i potpoglavlja, natpise tablica i slika, ćelije, nazive na prikazima i ključne riječi.',
  'English typography: decimal point and comma as thousands separator (1,234.56), straight double quotation marks (" ... "), years without an ordinal period, percent sign without a space (12%), plain hyphen in ranges (2019-2023). Hrvatska tipografska i stilska pravila iz uputa iznad ovdje ne vrijede.',
  'In the text use "Table N.", "Figure N.", "Source:", "Keywords:", and in citations "and" and "et al." (never "i" or "i dr"), "p." or "pp." (never "str.").',
  'Iznimke, ostaju doslovno jer ih aplikacija čita: oznake u uglatim zagradama ([TREBA IZVOR], [PROVJERI STR.], [PODATAK: ...], [DOPUNI: ...], ključevi [@...]), redak "RUČNO PROVJERI" i popis pod njim, JSON ključevi i vrijednosti "role", te oblik podataka za prikaze koje crta Katedra ("Grafikon (...):", "Dijagram (...):", "Izvor:").',
].join('\n')

/** Za pomoć studentu (pitanja, recenzija, mentor): odgovor može biti hrvatski, ali tekst za rad nije. */
export const ENGLISH_ADVICE_DIRECTIVE = `${ENGLISH_WORK_MARK} Studentu smiješ odgovoriti na hrvatskom, ali svaki predloženi tekst za sam rad piši na engleskom, s engleskom tipografijom.`

export const CROATIAN_ABSTRACT_DIRECTIVE = `${CROATIAN_ABSTRACT_MARK} Rad je na engleskom, ali ovaj sažetak i njegove ključne riječi (redak "Ključne riječi:") piši na hrvatskom jeziku, s hrvatskom tipografijom.`

export const ENGLISH_DOCTRINE = [
  'DOKTRINA PISANJA (English academic prose):',
  '- Analytical tone, third person, precise terms; connected paragraphs, no bulleted lists.',
  '- No empty phrases ("throughout history", "in today\'s world", "plays a crucial role") and no filler openers ("Moreover", "Furthermore", "Additionally").',
  '- Vary sentence length (median about 20 words, none above 45); a paragraph has 4 to 8 sentences and carries one idea.',
  '- A claim carries its scope, condition or reason; hedge once where it matters, not at the end of every paragraph.',
].join('\n')
