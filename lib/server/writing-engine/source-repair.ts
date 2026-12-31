// Uputa za popravak izvora (source_repair): model za svaku rečenicu bira odlomak koji je nosi ili predlaže užu rečenicu.
// Ne piše citate ni stranice: citati su oznake ⟦n⟧, a stranicu, zapis citata, brojke i imena provjerava ili upisuje kod
// (lib/manuscript/source-repair). Nakon izmjene ista provjera citata odlučuje ostaje li popravak.
import { cleanAbstract } from '../../academic/source-names'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import { abstractRef, passageKeys, passageRef, SOURCE_REPAIR_LIMITS as R, type SourceRepairItem } from '../../manuscript/source-repair/contract'
import { abstractExcerpt } from '../../academic/abstract-excerpt'
import { REPAIR_LIMITS } from '../../manuscript/source-repair/types'
import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { DATA_RULE, fenceData } from './fence'

export const SOURCE_REPAIR_TASK_LINE = 'Zadatak: za svaku danu rečenicu odredi koji je odlomak nosi ili kako je suziti na ono što odlomak kaže.'

/** Izlaz: redak JSON-a po rečenici, s jednom rečenicom teksta. */
export const sourceRepairOutputTokens = (items: number): number => 300 + Math.max(1, items) * 450

const PASSAGE_CHARS = REPAIR_LIMITS.passageChars
const HEAD_CHARS = 160

const PROBLEM: Readonly<Record<string, string>> = {
  provjeri_stranicu: 'tvrdnja je u redu, ne zna se koji je odlomak nosi',
  bez_izvora: 'tvrdnja nema izvor',
  brojka_bez_izvora: 'brojka nema izvor',
  izvor_ne_podupire: 'citirani izvor ne nosi tvrdnju',
  brojka_nije_u_izvoru: 'brojke nema u citiranom izvoru',
  brojka_nije_u_gradi: 'brojke nema u citiranom izvoru',
  brojka_iz_drugog_izvora: 'brojka pripada drugom izvoru',
  izvor_nije_na_popisu: 'citiranog izvora nema na popisu',
  oznaka: 'tvrdnja čeka izvor ili stranicu',
}

export function buildSourceRepairPrompt(input: { title: string; sectionTitle: string; items: readonly SourceRepairItem[]; sources: readonly ManuscriptSourceV1[]; evidence: readonly EvidenceSnapshot[]; english?: boolean }): string {
  const sources = new Map(input.sources.map((source) => [source.id, source]))
  const texts = new Map(input.evidence.map((item) => [passageRef(item), { sourceId: item.sourceId, text: item.text }]))
  for (const source of input.sources) {
    const text = cleanAbstract(source.abstract)
    if (text) texts.set(abstractRef(source.id), { sourceId: source.id, text: abstractExcerpt(text, REPAIR_LIMITS.abstractChars, 1) })
  }
  const keys = passageKeys(input.items)
  const passages = [...keys].flatMap(([ref, key]) => {
    const item = texts.get(ref)
    if (!item) return []
    const source = sources.get(item.sourceId)
    return [`${key} (${[source?.authors?.split(';')[0]?.trim(), source?.year, source?.title].filter(Boolean).join(', ').slice(0, HEAD_CHARS)}${ref === abstractRef(item.sourceId) ? '; sažetak' : ''}): "${ref === abstractRef(item.sourceId) ? item.text : item.text.slice(0, PASSAGE_CHARS)}"`]
  })
  const items = input.items.map((item, index) => [
    `${index + 1}. ${item.sentence}`,
    ...(item.marks.length ? [`   Oznake: ${item.marks.map((mark, at) => `⟦${at + 1}⟧ = ${mark}`).join('; ')}`] : []),
    `   Problem: ${PROBLEM[item.problem] ?? item.problem}. ${item.note}`,
    `   Ponuđeni odlomci: ${item.passages.map((ref) => keys.get(ref)).join(', ') || 'nijedan'}`,
  ].join('\n'))
  return [
    `Provjeravaš potporu tvrdnji u akademskom radu na ${input.english ? 'engleskom' : 'hrvatskom'} jeziku. Oprezan si: odlomak o istoj temi nije potpora.`,
    DATA_RULE,
    SOURCE_REPAIR_TASK_LINE,
    ...(input.sources.some(s => s.sourceProof && s.abstract) ? ['Sažetak podupire samo opći prikaz. Za pojedinost, brojku ili doslovni navod traži odlomak punog teksta.'] : []),
    '',
    'Za svaku rečenicu odaberi točno jednu radnju, ovim redom prednosti:',
    '- "podupire": jedan ponuđeni odlomak izravno kaže ono što kaže cijela rečenica, uključujući svaku brojku, smjer i opseg. Navedi ga u "odlomak". Rečenicu ne mijenjaš.',
    '- "ublazi": nijedan odlomak ne nosi cijelu tvrdnju. U "recenica" prepiši istu rečenicu bez dijela koji nema potporu: izbaci samo taj dio, a sve ostale riječi, njihov redoslijed i oblik prepiši točno kakvi jesu. Ne zamjenjuj riječi drugima i ne piši drugu tvrdnju. Smiješ dodati samo ogradu ("može", "često", "uglavnom", "prema") i popraviti veznik ili oblik glagola na mjestu reza. Ako odlomak nosi ono što ostaje, navedi ga u "odlomak". Ako bez izbačenog dijela rečenica gubi smisao ili glavnu misao, odaberi "nista".',
    '- "ukloni": samo kad ponuđeni odlomak izravno kaže suprotno od cijele rečenice, pa se ne može suziti. Navedi taj odlomak. To što odlomak o tvrdnji šuti nije razlog za uklanjanje.',
    '- "nista": rečenica je autorov zaključak, najava ili opis vlastitog postupka pa izvor ne traži, ili nisi siguran.',
    'Kad je problem samo to što se ne zna odlomak ("tvrdnja je u redu"), dopušteno je samo "podupire" ili "nista".',
    '',
    `Pravila za "recenica": jedna rečenica na ${input.english ? 'engleskom' : 'hrvatskom'}, istim stilom i terminima, ne dulja od izvorne. Oznake ⟦n⟧ prepiši točno kakve jesu, na smislenom mjestu, bez novih oznaka. Ne upisuj autore, godine, stranice, zagrade s citatom ni brojke kojih nema u odabranom odlomku. Ne spominji odlomke, izvatke, sažetke ni građu. Bez dugih crtica.`,
    '"traziti" je true samo kad je tvrdnja činjenična, a nijedan ponuđeni odlomak je ne nosi, pa bi vrijedilo potražiti nov izvor.',
    '',
    `RAD: ${fenceData('naslov rada', input.title || 'rad bez konačnog naslova')}`,
    fenceData(`rečenice poglavlja "${input.sectionTitle}"`, items.join('\n')),
    fenceData('odlomci izvora', passages.join('\n') || 'Nema odlomaka.'),
    '',
    'Odgovori ISKLJUČIVO JSON-om, bez drugog teksta, s jednim retkom po rečenici:',
    '{"popravci":[{"id":1,"radnja":"podupire|ublazi|ukloni|nista","odlomak":"P1 ili null","recenica":"samo uz ublazi, inače prazno","traziti":false}]}',
  ].join('\n')
}

/** Popis rečenica iz zahtjeva; `fail` baca grešku pozivatelja (400 ili 413). */
export function parseRepairItems(raw: unknown, refs: ReadonlySet<string>, fail: (message: string, tooBig?: boolean) => never): SourceRepairItem[] {
  if (!Array.isArray(raw) || !raw.length) return fail('Popravak izvora traži rečenice.')
  if (raw.length > R.items) return fail('Previše rečenica za jedan popravak izvora.', true)
  const text = (value: unknown, max: number): string => {
    if (typeof value !== 'string') return fail('Neispravna rečenica za popravak izvora.')
    return value.length > max ? fail('Zahtjev je prevelik.', true) : value
  }
  const list = (value: unknown, max: number, chars: number): string[] => {
    if (!Array.isArray(value)) return fail('Neispravna rečenica za popravak izvora.')
    return value.length > max ? fail('Zahtjev je prevelik.', true) : value.map((item) => text(item, chars))
  }
  return raw.map((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Neispravna rečenica za popravak izvora.')
    const row = value as Record<string, unknown>
    const sentence = text(row.sentence, R.sentenceChars).trim()
    const problem = text(row.problem, 40)
    if (!sentence || !Object.hasOwn(PROBLEM, problem)) return fail('Neispravna rečenica za popravak izvora.')
    const passages = list(row.passages, R.passages, R.refChars)
    // Odlomak mora biti u istom zahtjevu: model ne smije birati nešto čega u uputi nema.
    if (passages.some((ref) => !refs.has(ref))) return fail('Odlomak za popravak izvora nije u zahtjevu.')
    return { sentence, marks: list(row.marks, R.marks, R.markChars), problem, note: text(row.note, R.noteChars), passages }
  })
}
