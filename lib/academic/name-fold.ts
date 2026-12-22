// Jedan način usporedbe imena autora: registri i tekst rada isto prezime pišu različitim crticama ("Živčić–Bećirević" iz
// OpenAlexa, "Živčić-Bećirević" u tekstu) i slovima ("Engstrøm", "Pułaczewska"). Tko uspoređuje imena, uspoređuje ih ovako.

/** Crtice koje u imenu znače isto: spojnica U+2010, neprekidna U+2011, brojčana U+2012, en U+2013, em U+2014, minus U+2212. */
const DASH_IN_WORD = /(?<=\p{L})[\u2010-\u2014\u2212](?=\p{L})/gu
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g
const LETTERS: Record<string, string> = { đ: 'd', ð: 'd', ł: 'l', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i' }

/** Crtica unutar riječi kao obična spojnica; duljina teksta ostaje ista, pa vrijede i položaji u izvorniku. */
export function plainHyphens(text: string): string {
  return text.replace(/[\u2010\u2011]/g, '-').replace(DASH_IN_WORD, '-')
}

/** Ime za usporedbu: mala slova, bez dijakritika i nevidljivih znakova, crtica uvijek "-", apostrof uvijek "'". */
export function foldName(text: string): string {
  return plainHyphens(text.replace(INVISIBLE, ''))
    .normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/[’‘ʼ]/g, "'")
    .toLowerCase()
    .replace(/[đðłøßæœı]/g, (letter) => LETTERS[letter])
}

/** Crtica u imenu osobe s razmacima ili bez njih ("Đapić – Kolak") kao spojnica bez razmaka; za zapis imena, ne za prozu. */
export function joinHyphens(name: string): string {
  return name.replace(INVISIBLE, '').replace(/(?<=\p{L})\s*[\u2010-\u2014\u2212]\s*(?=\p{L})/gu, '-').replace(/(?<=\p{L})\s+-\s+(?=\p{L})/gu, '-')
}

/** Padežni i posvojni nastavci hrvatske sklonidbe iza cijelog prezimena ("Keatinga", "Theocharisom", "Görlachov"). */
const CASE_ENDING = /^(?:a|u|om|em|e|i|ov[aeiou]?|ev[aeiou]?|ja|ju|jem)$/

/** Je li `word` prezime `family` u kosom padežu. Oba zapisa već kroz foldName. Nominativ se ovdje ne broji. */
export function isInflectedName(word: string, family: string): boolean {
  if (family.length < 3 || word === family) return false
  if (word.startsWith(family) && CASE_ENDING.test(word.slice(family.length))) return true
  const stem = family.slice(0, -1)
  if (family.endsWith('a') && word.startsWith(stem) && /^(?:e|i|u|om|in[aeiou]?)$/.test(word.slice(stem.length))) return true
  // Pridjevska prezimena: "Nikolovski" daje "Nikolovskog(a)", "Nikolovskom(e/u)", "Nikolovskim".
  return /[scz]ki$/.test(family) && word.startsWith(stem) && /^(?:oga?|om[eu]?|im)$/.test(word.slice(stem.length))
}
