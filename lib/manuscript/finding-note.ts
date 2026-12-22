// Bilješka nalaza o izvoru ili stranici opisuje otvoreno mjesto i ne daje nalog studentu: izvore popravlja Katedra
// (odluka vlasnika 2026-12-22). Rečenica s nalogom ispada; ispred naloga ostaje samostalna surečenica s opisom.
const COMMAND = /(?<!\p{L})(?:dodaj|provjeri|potvrdi|ukloni|makni|ublaži|zamijeni|upiši|izbriši|navedi|ispravi|pronađi|nađi|potraži|priloži|pročitaj|uskladi|objasni|dopuni|preformuliraj|označi|stavi|citiraj)(?:te)?(?!\p{L})/giu
const DUTY = /(?<!\p{L})(?:treba\p{L}*|mora(?:š|te)?|valja|potrebno je|preporuč\p{L}*)\s+(?:\S+\s+){0,4}?(?:dodati|provjeriti|potvrditi|ukloniti|maknuti|ublažiti|zamijeniti|upisati|navesti|ispraviti|pronaći|naći|priložiti|pročitati|uskladiti|dopuniti|preformulirati|označiti|citirati|potkrijepiti)(?!\p{L})/iu
/** "Izvor to ne potvrdi", "autor koji navedi ...": isti oblik glagola u opisu, ne nalog. */
const DESCRIPTIVE = /(?<!\p{L})(?:ne|da|kad|kada|ako|dok|što|koj\p{L}+)\s+(?:\S+\s+)?$/iu
/** Granica surečenice neposredno pred nalogom: "nije pročitan, pa je | provjeri". */
const CLAUSE = /[,;:]\s+(?:(?:pa|te|a|zato|stoga|ali|no)\s+(?:\S+\s+){0,3})?$/iu

function commandAt(sentence: string): number {
  const hits = [...sentence.matchAll(COMMAND)].map((match) => match.index).filter((at) => !DESCRIPTIVE.test(sentence.slice(0, at)))
  const duty = DUTY.exec(sentence)
  return Math.min(...hits, duty ? duty.index : Infinity)
}

/** Samo opis; prazno kad je cijela bilješka nalog. */
export function describeOnly(note: string): string {
  return note.split(/(?<=[.!?])\s+(?=\p{Lu})/u).flatMap((raw) => {
    const sentence = raw.trim()
    const at = commandAt(sentence)
    if (at === Infinity) return [sentence]
    const clause = CLAUSE.exec(sentence.slice(0, at))
    const head = clause ? sentence.slice(0, clause.index).trim() : ''
    return head.split(/\s+/).length > 1 ? [`${head}.`] : []
  }).join(' ').trim()
}
