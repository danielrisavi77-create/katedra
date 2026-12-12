/**
 * Podjela hrvatskog teksta na rečenice. Doslovan prijenos `recenice()` i `_zastiti()` iz
 * katedra-pkg `katedra-lite/scripts/hr_text.py` (v1.1): redni brojevi i godine s točkom,
 * kratice, pravne reference i inicijali nisu kraj rečenice; nova rečenica počinje tek velikim
 * slovom, navodnikom ili zagradom.
 *
 * Razlika od Pythona je samo tehnička: Pythonov `\b` i `\w` su unikodni, a JavaScriptovi nisu,
 * pa granicu riječi ovdje izražavamo s `\p{L}\p{N}_` (inače bi "čl." i "čl" ostali nezaštićeni).
 * Ne dodaje nova pravila; ako se Python promijeni, mijenja se i ovaj prijenos (segment.test.ts
 * drži zamrznute izlaze Pythona).
 */

const W = '[\\p{L}\\p{N}_]'
/** Pythonov `\b` ispred riječi. */
const START = `(?<!${W})`

const KRATICE = 'str|izd|sur|dr|mr|prof|doc|br|tj|npr|god|mln|mlrd|tis|cca|'
  + 'odn|usp|op|cit|itd|sl|tzv|čl|st|sv|god|Nar|nov|'
  + 'sc|ur|prev|mag|univ|spec|akad|vol'

/** Riječi iza kojih redni broj nije kraj rečenice ("prema članku 5. Zakona..."). */
const REDNI_GOVERNORI = 'čl|član(?:ak|ka|ku|kom)?|stavak|stavk(?:a|u|om)|'
  + 'točk(?:a|e|i|u)|tablic(?:a|e|i|u)|slik(?:a|e|i|u)|'
  + 'poglavlj(?:e|a|u|em)|br|str'

/** Naziv propisa u genitivu koji smije slijediti "članku 5." a da to nije nova rečenica. */
const PROPIS_NASTAVAK = 'Zakon|Ustav|Pravilnik|Uredb|Direktiv|Odluk|Statut|Ugovor|'
  + 'Konvencij|Sporazum|Poslovnik|Naredb|Kodeks|Protokol|'
  + 'Smjernic|Uput|Strategij|Program|Plan'

const ZASTITA = ''

const RE_GOVERNOR_PROPIS = new RegExp(`${START}(${REDNI_GOVERNORI})(\\.?\\s+\\d+)\\.(?=\\s+(?:${PROPIS_NASTAVAK}))`, 'giu')
const RE_KRATICA = new RegExp(`${START}(${KRATICE})\\.`, 'giu')
const RE_BROJ_MALO = /(\d)\.(?=\s*[a-zčćžšđ(])/gu
const RE_BROJ_BROJ = /(\d)\.(?=\s*\d)/gu
const RE_BROJ_CRTICA = /(\d)\.(?=\s*[–—-])/gu
const RE_PRAVNA = new RegExp(
  `${START}(čl|st|t|toč|točk${W}*|član${W}*|stav${W}*|alinej${W}*|paragraf${W}*|odjelj${W}*|redak|retku|r\\.\\s*br)\\.?\\s*\\d+[a-z]?\\.(?=\\s+[A-ZČĆŽŠĐ])`,
  'giu',
)
const RE_INICIJAL = new RegExp(`${START}([A-ZČĆŽŠĐ])\\.(?=\\s+[A-ZČĆŽŠĐ])`, 'gu')

const ZATVARANJE = '”“"»«›’\'\\)\\]'
const OTVARANJE = 'A-ZČĆŽŠĐ„“"»(\\['
const GRANICA = new RegExp(`(?:(?<=[.!?])|(?<=[.!?][${ZATVARANJE}]))\\s+(?=[${OTVARANJE}])`, 'u')

/** Zamijeni točke koje nisu kraj rečenice privremenim znakom (`_zastiti`). */
function protect(text: string): string {
  let t = text.replace(RE_GOVERNOR_PROPIS, `$1$2${ZASTITA}`)
  t = t.replace(RE_KRATICA, `$1${ZASTITA}`)
  t = t.replace(RE_BROJ_MALO, `$1${ZASTITA}`)
  t = t.replace(RE_BROJ_BROJ, `$1${ZASTITA}`)
  t = t.replace(RE_BROJ_CRTICA, `$1${ZASTITA}`)
  t = t.replace(RE_PRAVNA, (match) => match.slice(0, -1) + ZASTITA)
  t = t.replace(RE_INICIJAL, `$1${ZASTITA}`)
  return t
}

/** Rečenice teksta, uz hrvatske redne brojeve i kratice (`recenice`). */
export function splitSentences(text: string): string[] {
  return protect(text)
    .split(GRANICA)
    .filter((part) => part.trim())
    .map((part) => part.split(ZASTITA).join('.').trim())
}
