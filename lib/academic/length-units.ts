// Mjere opsega (KAKO_NASTAJE_RAD.md): bez ovisnosti, smije u preglednik.
export const WORDS_PER_PAGE = 300
/** Kartica teksta: 1800 znakova s razmacima, oko 300 riječi, dakle jedna stranica. */
export const CHARS_PER_CARD = 1800
/** Znakova s razmacima po riječi (1800 / 300): pretvorba opsega zadanog znakovima u riječi. */
export const CHARS_PER_WORD = CHARS_PER_CARD / WORDS_PER_PAGE
