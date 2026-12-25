// Uputa drugog pogleda na tvrdnje bez izvora (lib/manuscript/citation-review.ts): prijavljena rečenica i njezin odlomak.
import { CITATION_REVIEW_LIMITS } from '../../manuscript/citation-review'
import { DATA_RULE, fenceData } from './fence'

export const CITATION_REVIEW_TASK_LINE = 'Zadatak: za svaku prijavljenu rečenicu odluči treba li joj vlastiti izvor.'

/** Izlaz: redak JSON-a s kratkim razlogom po rečenici. */
export const citationReviewOutputTokens = (count: number): number => 200 + Math.max(1, count) * 90

export function buildCitationReviewPrompt(input: { chapterText: string; sentences: readonly string[] }): string {
  const lines = input.chapterText.split(/\n+/)
  const items = input.sentences.map((sentence, index) => `${index + 1}. REČENICA: ${sentence}\nODLOMAK: ${lines.find((line) => line.includes(sentence)) ?? ''}`)
  return [
    'Provjera citata označila je ove rečenice akademskog rada kao tvrdnje bez izvora. Uz svaku je njezin odlomak.',
    CITATION_REVIEW_TASK_LINE,
    DATA_RULE,
    '',
    'potreban: rečenica donosi nešto što se ne može znati iz citiranih rečenica istog odlomka: podatak, učestalost ili uobičajenu praksu, uzrok ili kretanje, definiciju, sadržaj propisa ili stajalište suda. Tako je i kad rečenicu otvara "zato" ili "stoga", a ono što tvrdi iz odlomka ne slijedi.',
    'nije_potreban: čitatelj istinitost može prosuditi iz samog odlomka i rada: zaključak koji slijedi iz citiranih rečenica, usporedba ili vaganje već citiranog, ocjena i preporuka autora, rečenica o ovom radu, njegovoj građi, tablici, tezi ili ograničenju.',
    '',
    'Primjeri. Odlomak: "Zakon traži suglasnost stanara za kamere (Horvat, 2020)." Rečenica "Kamera postavljena bez suglasnosti zato nije zakonita." nije_potreban. Rečenica "Zato većina zgrada kamere nema." potreban. Rečenica "Upravitelj stoga snimke mora brisati nakon tjedan dana." potreban.',
    'U dvojbi: potreban.',
    '',
    fenceData('prijavljene rečenice i odlomci', items.join('\n\n')),
    '',
    'Za svaku rečenicu redom vrati {"ocjene":[{"n":1,"razlog":"što tvrdi i nosi li to odlomak, najviše 20 riječi","izvor":"potreban|nije_potreban"}]}. Samo JSON.',
  ].join('\n')
}

/** Rečenice za pregled iz zahtjeva; `fail` baca grešku pozivatelja (400 ili 413). */
export function parseReviewSentences(raw: unknown, chapterText: string, fail: (message: string, tooBig?: boolean) => never): string[] {
  if (!Array.isArray(raw) || !raw.length) return fail('Pregled nalaza traži rečenice.')
  if (raw.length > CITATION_REVIEW_LIMITS.sentences) return fail('Previše rečenica za jedan pregled nalaza.', true)
  return raw.map((value) => {
    if (typeof value !== 'string' || !value.trim()) return fail('Neispravna rečenica za pregled nalaza.')
    if (value.length > CITATION_REVIEW_LIMITS.sentenceChars) return fail('Zahtjev je prevelik.', true)
    // Rečenica mora stajati u priloženom odlomku: bez njega se ne može prosuditi.
    return chapterText.split(/\n+/).some((line) => line.includes(value)) ? value : fail('Rečenica za pregled nalaza nije u tekstu.')
  })
}
