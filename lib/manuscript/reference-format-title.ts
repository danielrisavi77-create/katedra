// Naslov pisan velikim slovima u rečeničnom obliku (popis literature i ustanova iz registra). Registri i časopisi ponekad daju
// "PREVENCIJA TLAČNOG VRIJEDA (DEKUBITUSA)": to je prijelom naslovnice, a ne naslov. Čisto i bez modela. Vlastito ime i kratica
// ostaju velikim slovom kad ih tako piše sažetak istog rada ili kad su na kratkom popisu; ostalo se ne pogađa.

/** Kratice koje i u rečeničnom obliku ostaju velikim slovima. */
const ACRONYMS = new Set(('EU EZ UN NATO WHO OECD GDPR RH SAD UK USA US BIH HR AI UI IT ICT IOT GPS COVID SARS HIV AIDS DNA RNA MRI CT ICU VAC ISO DIN EN IEC IEEE HRN CNC CAD CAM ' +
  'MATLAB SPSS STEM PISA ECTS NN HNB DZS AZOP ESLJP EKLJP ECHR CJEU HZZO HZJZ PTSD ADHD BMI II III IV VI VII VIII IX XI XII XIX XX XXI').split(' '))
/** Osnove vlastitih imena (bez dijakritika): zemlje i gradovi čest su dio naslova i naziva ustanova. Pridjev ("hrvatski") ih nema. */
const PROPER = /^(?:hrvatsk(?:a|oj|u|om)|zagreb(?:a|u|om)?|split(?:a|u|om)?|rijek[aeu]|rijeci|osijek(?:a|u|om)?|zad(?:ar|ra|ru)|dubrovnik(?:a|u)?|pul[aeiu]|karlov(?:ac|ca|cu)|bjelovar(?:a|u)?|knin(?:a|u)?|varazdin(?:a|u)?|europ[aeiu]|srbij[aeiu]|slovenij[aeiu]|croatian?|europe(?:an)?|serbian?|slovenian?|germany?|german|french|english|france|italian?|italy|china|chinese|america|american|google|facebook|twitter|instagram|tiktok|youtube|covid)$/
/** "Hrvatska" je i pridjev ("u hrvatskoj obitelji"), pa je ime samo na kraju dijela, ispred veznika ili godine, ili iza "Republika". */
const COUNTRY = /^hrvatsk/
const COUNTRY_ENDS = /^\s*(?:$|[,.;:()]|\d|(?:i|od|do|nakon|prije|tijekom)(?!\p{L}))/iu
const INSTITUTION = /^(?:sveucilist|veleucilist|fakultet|akademij|univers|faculty|odjel|department|school|institut|polytechnic)/

const fold = (word: string): string => word.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const letters = (text: string): string => text.replace(/[^\p{L}]/gu, '')
const shouts = (text: string): boolean => { const only = letters(text); return only.length > 0 && only === only.toUpperCase() && only !== only.toLowerCase() }
const longWords = (text: string): number => (text.match(/\p{L}{3,}/gu) ?? []).length

/** Oblik riječi iz sažetka kad je u sredini rečenice uvijek pisana velikim slovom ("Zagreb", "GDPR"); inače null. */
function evidenceForm(word: string, evidence: string): string | null {
  if (!evidence || shouts(evidence)) return null
  const forms = [...evidence.matchAll(/(?<=[\p{Ll},;(]\s?)\p{L}[\p{L}'’]*/gu)].map((m) => m[0]).filter((form) => form.toLowerCase() === word.toLowerCase())
  return forms.length && forms.every((form) => /^\p{Lu}/u.test(form)) ? forms[0] : null
}

/** Naslov (ili njegov dio) pisan samo velikim slovima u rečeničnom obliku; naslov uobičajenog zapisa vraća se nepromijenjen. */
export function sentenceCaseTitle(title: string, evidence = ''): string {
  const whole = shouts(title) && longWords(title) >= 2
  let startsSentence = true
  return title.split(/(\s[-–—]\s|[:?!.]\s+)/).map((part, index, parts) => {
    if (/^(?:\s[-–—]\s|[:?!.]\s+)$/.test(part)) {
      // Točka iza broja je redni broj ili datum ("OD 2019. DO 2023. GODINE"), a ne kraj rečenice.
      startsSentence = !/^\s/.test(part) && !(part.startsWith('.') && /\d$/.test(parts[index - 1] ?? ''))
      return part
    }
    const opens = startsSentence
    startsSentence = false
    if (!shouts(part) || !(whole || longWords(part) >= 3)) return part
    let first = opens
    let afterComma = false
    return part.replace(/[\p{L}\d][\p{L}\d'’-]*|,/gu, (word, at: number) => {
      if (word === ',') { afterComma = true; return word }
      const folded = fold(word)
      const lower = word.toLowerCase()
      const capital = `${lower[0].toUpperCase()}${lower.slice(1)}`
      const isName = PROPER.test(folded) && (!COUNTRY.test(folded) || COUNTRY_ENDS.test(part.slice(at + word.length)) || /republik\p{L}*\s+$/iu.test(part.slice(0, at)))
      const initial = first || (afterComma && INSTITUTION.test(folded))
      first = false
      afterComma = false
      if (ACRONYMS.has(word) || (/\d/.test(word) && /\p{L}/u.test(word))) return word
      return evidenceForm(word, evidence) ?? (isName || initial ? capital : lower)
    })
  }).join('')
}

/** Riječi koje u engleskom nazivu časopisa ostaju malim slovom. */
const SMALL_WORDS = new Set('a an and as at by for from in of on or the to with'.split(' '))
/** Riječi po kojima se naziv prepoznaje kao engleski. */
const ENGLISH_NAME = /\b(?:journal|review|studies|quarterly|proceedings|bulletin|yearbook|annals|of|and|the)\b/i

/** Naziv časopisa ili zbornika pisan samo velikim slovima: engleski dobiva veliko slovo u svakoj punoj riječi, ostali rečenični oblik. */
export function venueCase(venue: string): string {
  if (!shouts(venue) || longWords(venue) < 3) return venue
  if (!ENGLISH_NAME.test(venue)) return sentenceCaseTitle(venue)
  return venue.replace(/\p{L}[\p{L}'’]*/gu, (word, at: number) => {
    const lower = word.toLowerCase()
    if (ACRONYMS.has(word) || (at > 0 && SMALL_WORDS.has(lower))) return ACRONYMS.has(word) ? word : lower
    return `${lower[0].toUpperCase()}${lower.slice(1)}`
  })
}
