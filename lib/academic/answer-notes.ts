// Odgovor modela za dio rada u dva dijela: tijelo (ide u rukopis) i napomene nakon teksta (popis "RUČNO PROVJERI",
// "NAKON TEKSTA" s [PROVJERI STR.] i [TREBA IZVOR] stavkama). Doktrina traži taj popis na kraju izlaza (pravilo 7,
// writing-brief "NAKON TEKSTA"), ali on nije dio rada: ne ide u sekciju, izvoz u Word, opseg, stil, pokrivenost ni
// provjeru citata. Studio ga prikazuje uz poglavlje kao "Ručno provjeri". Oznake unutar proze ostaju u tekstu.
//
// Čisto i determinističko: bez modela, bez I/O. Dijeli samo kad je sve nakon naslova popisa (ili cijeli završni blok)
// popis, tablica ili prazan redak; proza nakon naslova znači da to nije popis napomena i tekst ostaje netaknut.

/** Najviše napomena po odgovoru i znakova po napomeni (pohrana uz poglavlje). */
export const ANSWER_NOTES_MAX = 40
export const ANSWER_NOTE_CHARS = 600

export interface AnswerParts {
  /** Tekst rada bez popisa napomena. */
  body: string
  /** Stavke popisa napomena, bez oznake stavke; prazno kad popisa nema. */
  notes: string[]
}

/** Naslov popisa napomena: RUČNO PROVJERI, NAKON TEKSTA (uz zagrade, dvotočku, markdown naglasak ili naslov). */
const NOTES_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:ručno\s+provjeri|rucno\s+provjeri|nakon\s+teksta|napomene\s+nakon\s+teksta)\b[^\n]*$/i
const BULLET = /^\s*(?:[-*•–]|\d{1,3}[.)])\s+/
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/
const SEPARATOR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
/** Fiksne oznake (lib/academic/markers) na početku stavke popisa bez naslova. */
const MARKER_ITEM = /^\[(?:TREBA IZVOR|PROVJERI[^\]]*|TREBA AUTORA[^\]]*)\]/i

/** Oznaka napomene uz tekst u istom retku (velika slova): RUČNO PROVJERI, NAKON TEKSTA, MANUAL CHECK. */
const NOTE_LABEL = /^\s*(?:\*\*|__)?\s*(?:RUČNO PROVJERI|RUCNO PROVJERI|NAKON TEKSTA|MANUAL CHECK|MANUAL VERIFICATION)\s*:?\s*(?:\*\*|__)?\s*:?\s*(\S.*)$/

const NOTE_PROSE_MAX = 1200
const UNMARKED_NOTE_MAX = 200
const HEADING_MAX = 80
const clip = (value: string) => (value.length <= ANSWER_NOTE_CHARS ? value : `${value.slice(0, ANSWER_NOTE_CHARS - 1).trimEnd()}…`)

/** Naslov točno kako ga traži uputa (velika slova, sam u retku): iza njega više nema teksta rada. */
const EXACT_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:NAKON TEKSTA\s*)?\(?RUČNO PROVJERI\)?\s*:?\s*(?:\*\*|__)?\s*:?\s*$/
const PLAIN_NOTE_MAX = 400
/** Napomena koja se sama predstavlja ("U tekstu nema oznaka izvora. Prije predaje provjeri ...") smije biti dulja od PLAIN_NOTE_MAX. */
const SELF_DECLARED_NOTE = /^U tekstu (?:nema|su|ostaju|stoje)\b[^.]*\boznak|\bprije predaje (?:provjeri|potvrdi|usporedi)/iu
const noteLimit = (item: string): number => (SELF_DECLARED_NOTE.test(item) ? NOTE_PROSE_MAX : PLAIN_NOTE_MAX)

/**
 * Napomene bez crtice i oznake ("Brojeve točaka provjeriti na HUDOC-u.") iza točnog naslova: kratki retci do kraja
 * odgovora. Naslov iza kojeg stoji dulja proza ili novi naslov nije popis.
 */
function plainNotes(lines: readonly string[]): string[] | null {
  const start = lines.findIndex((line) => line.trim())
  const block = lines.slice(Math.max(0, start)).join('\n').trimEnd().split('\n')
  // Prazan redak unutar popisa: iza njega može opet početi tekst rada, pa se ne reže.
  if (start < 0 || block.some((line) => !line.trim())) return null
  const items = block.map((line) => line.replace(BULLET, '').trim())
  const total = items.reduce((sum, item) => sum + item.length, 0)
  return items.length && total <= NOTE_PROSE_MAX && items.every((item) => item.length <= noteLimit(item) && !/^#{1,6}\s/.test(item) && !/^\d+(?:\.\d+)+\.?\s/.test(item)) ? items : null
}

/** Naslov skupine stavki unutar popisa ("Ostalo za provjeru:"). */
const GROUP_LABEL = /^\s*(?:\*\*|__)?[^.!?\n]{1,80}:\s*(?:\*\*|__)?\s*$/
const CLOSING_NOTE = /\b(?:Lekt[aeiou]|DOCX|mentor\p{L}*|prije predaje)\b/iu
const isItem = (line: string) => BULLET.test(line) || TABLE_ROW.test(line) || MARKER_ITEM.test(line.trim())

/**
 * Kratki redak proze unutar popisa iza točnog naslova: uvod u skupinu stavki ("Oznake u tekstu:", "U tekstu nema oznaka. Prije
 * predaje provjeri:") ili završna rečenica iza stavki. Proba 2026-12-25: model je popis dijelio u skupine, pa su napomene
 * ostajale usred poglavlja. Redak iza kojeg slijedi još proze nije ni jedno ni drugo i popis se ne odvaja.
 */
function isListProse(line: string, rest: readonly string[], hasItems: boolean): boolean {
  if (line.trim().length > PLAIN_NOTE_MAX || /^\s*#{1,6}\s/.test(line) || /^\s*\d+(?:\.\d+)+\.?\s/.test(line)) return false
  const following = rest.filter((item) => item.trim() && !SEPARATOR.test(item))
  // Kratak odlomak rada iza popisa ostaje u tekstu; završna napomena govori o provjeri, a ne o temi.
  if (!following.length) return hasItems && CLOSING_NOTE.test(line)
  // "U tekstu nema oznaka izvora." pa naslov skupine pa stavke.
  return isItem(following[0]) || (GROUP_LABEL.test(following[0]) && following.length > 1 && isItem(following[1]))
}

/** Stavke popisa iz redaka nakon naslova; null kad među njima ima proze (tada to nije popis napomena). */
function listItems(lines: readonly string[], grouped = false): string[] | null {
  const items: string[] = []
  // Popis bez grafičkih oznaka: redak počinje fiksnom oznakom, a kratak redak odmah uz njega pripada popisu.
  let marked = false
  for (const [at, line] of lines.entries()) {
    if (!line.trim() || SEPARATOR.test(line) || TABLE_RULE.test(line)) { marked = false; continue }
    if (MARKER_ITEM.test(line.trim())) { items.push(line.trim()); marked = true; continue }
    if (BULLET.test(line)) { items.push(line.replace(BULLET, '').trim()); continue }
    if (TABLE_ROW.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()).filter(Boolean)
      if (cells.length) items.push(cells.join(' | '))
      continue
    }
    // Nastavak prethodne stavke (uvučen redak) pripada stavci; nova proza bez stavke nije popis.
    if (/^\s{2,}\S/.test(line) && items.length) { items[items.length - 1] = `${items[items.length - 1]} ${line.trim()}`; continue }
    if (marked && line.trim().length <= UNMARKED_NOTE_MAX) { items.push(line.trim()); continue }
    if (grouped && isListProse(line, lines.slice(at + 1), items.length > 0)) {
      // Naslov skupine ("Oznake u tekstu:") nije napomena; rečenica uz njega jest.
      if (!GROUP_LABEL.test(line)) items.push(line.trim())
      continue
    }
    return null
  }
  return items
}

/**
 * Interne oznake građe iz upute: odlomak "[I1.1]" ili "[I1.1, str. 12]", i izvor "[I1]" odmah iza zagrade s godinom.
 * Uputa ih u tekstu zabranjuje, a čitatelju ne znače ništa. Samo "[I2]" bez takve zagrade ostaje: u kemiji je to
 * koncentracija joda, a ne oznaka izvora.
 */
const PASSAGE_ID = /[ \t]*\[[IX]\d+\.\d+(?:,[^\][\n]*)?\]/g
const SOURCE_ID = /(\([^()\n]*\b(?:1[5-9]|20)\d{2}[a-z]?[^()\n]*\))[ \t]*\[I\d+\]/g

export function withoutSourceIds(text: string): string {
  return text.replace(PASSAGE_ID, '').replace(SOURCE_ID, '$1')
}

const FENCE = /^\s*```(?:markdown|md|text|txt)?[ \t]*\n([\s\S]*?)\n```\s*$/i
const PREAMBLE = /^\s*(?:naravno[,!.]\s+)?(?:evo|here is|here's)\b[^\n.]{0,160}:[ \t]*\n\s*\n/i
// Zvjezdice značajnosti ("0,45**", "** p < 0,01") nisu podebljanje: ispred oznake ne smije stajati znak riječi ni broja.
const BOLD = /(?<![\p{L}\p{N}*).,])\*\*(?=\S)([^*\n]*[^\s*])\*\*(?!\*)/gu

const ITALIC = /(?<![\p{L}\p{N}*).,])\*(?=\p{L})([^*\n]*[\p{L}\p{N}])\*(?![*\p{L}\p{N}])/gu

/** Markdown i obraćanje modela koji nisu tekst rada, a u Wordu bi ostali vidljivi. */
export function withoutMarkup(text: string): string {
  const fenced = FENCE.exec(text)
  const body = fenced && !fenced[1].includes('```') ? fenced[1] : text
  return body.replace(PREAMBLE, '').replace(/^[ \t]*#{2,6}[ \t]+(?=\S)/gm, '').replace(/^\s*#[ \t]+(?=\S)/, '').replace(BOLD, '$1').replace(ITALIC, '$1').replace(/[ \t]*<br\s*\/?>[ \t]*/gi, ' ')
}

/**
 * Razdvaja tijelo i popis napomena nakon teksta. Popis je (a) naslov RUČNO PROVJERI ili NAKON TEKSTA nakon kojeg do
 * kraja stoje samo stavke, retci tablice ili prazni retci, ili (b) završni blok stavki koje sve počinju fiksnom
 * oznakom ([PROVJERI STR.], [TREBA IZVOR] ...). Zadnji takav popis se uzima; tablica-zaglavlje ("Oznaka | Razlog") se
 * ne broji kao napomena. Bez popisa tijelo je ulazni tekst (normaliziran CR) i napomena nema.
 */
export function splitAnswerNotes(text: string): AnswerParts {
  const normalized = withoutMarkup(withoutSourceIds(text.replace(/\r\n?/g, '\n')))
  const lines = normalized.split('\n')
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    // Naslov je kratak redak; rečenica proze koja počinje istim riječima nije naslov popisa.
    if (lines[at].trim().length > HEADING_MAX || !NOTES_HEADING.test(lines[at])) continue
    const items = listItems(lines.slice(at + 1), EXACT_HEADING.test(lines[at])) ?? (EXACT_HEADING.test(lines[at]) ? plainNotes(lines.slice(at + 1)) : null)
    if (items === null) break
    // Naslov s popisom u istom retku ("RUČNO PROVJERI: [PROVJERI STR.] uz ...").
    const inline = lines[at].replace(/^[^:]*:\s*/, '').replace(/\*\*|__/g, '').trim()
    const own = lines[at].includes(':') && MARKER_ITEM.test(inline) ? [inline] : []
    if (!items.length && !own.length) break
    let end = at
    while (end > 0 && (!lines[end - 1].trim() || SEPARATOR.test(lines[end - 1]))) end -= 1
    return finish(lines.slice(0, end).join('\n'), [...own, ...items])
  }
  // Napomena kao proza: završni odlomak "RUČNO PROVJERI: sažetak ne nosi oznake; ..." (sažetak i summary nemaju popis
  // stavki, pa model napomenu piše kao rečenicu iza oznake). Veliko slovo je dio oznake; prijevod "MANUAL CHECK:" isto.
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const found = NOTE_LABEL.exec(lines[at])
    if (!found) continue
    if (at > 0 && lines[at - 1].trim() && !SEPARATOR.test(lines[at - 1])) continue
    const rest = lines.slice(at + 1)
    // Napomena je kratka: dulji nastavak je proza rada, ne napomena.
    if (`${found[1]} ${rest.join(' ')}`.length > NOTE_PROSE_MAX) continue
    const items = listItems(rest)
    const lead = found[1].trim()
    const tail = items ?? []
    const prose = items === null ? [`${lead} ${rest.map((line) => line.trim()).filter(Boolean).join(' ')}`.trim()] : [lead]
    let end = at
    while (end > 0 && (!lines[end - 1].trim() || SEPARATOR.test(lines[end - 1]))) end -= 1
    return finish(lines.slice(0, end).join('\n'), [...prose, ...tail])
  }
  // Bez naslova: završni blok stavki koje sve počinju fiksnom oznakom.
  let start = lines.length
  while (start > 0 && !lines[start - 1].trim()) start -= 1
  const tailEnd = start
  while (start > 0 && BULLET.test(lines[start - 1]) && MARKER_ITEM.test(lines[start - 1].replace(BULLET, '').trim())) start -= 1
  if (start < tailEnd && start > 0 && !lines[start - 1].trim()) {
    const items = lines.slice(start, tailEnd).map((line) => line.replace(BULLET, '').trim())
    let end = start
    while (end > 0 && (!lines[end - 1].trim() || SEPARATOR.test(lines[end - 1]))) end -= 1
    return finish(lines.slice(0, end).join('\n'), items)
  }
  return { body: normalized.trim(), notes: [] }
}

function finish(body: string, items: string[]): AnswerParts {
  const header = /^(?:oznaka|stavka|što|sto|mjesto)\b.*\|/i
  const notes = items.filter((item) => item && !header.test(item)).map(clip)
  return { body: body.trim(), notes: notes.slice(0, ANSWER_NOTES_MAX) }
}

/** Pohranjene napomene: popis kratkih nepraznih nizova unutar granica (rezultat koraka, poglavlje u studiju). */
export function isAnswerNotes(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= ANSWER_NOTES_MAX
    && value.every((item) => typeof item === 'string' && item.trim().length > 0 && item.length <= ANSWER_NOTE_CHARS)
}

/** Napomene više dijelova jednog poglavlja, redom, bez ponavljanja i unutar granice. */
export function mergeAnswerNotes(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const out: string[] = []
  for (const list of lists) for (const note of list ?? []) if (!out.includes(note) && out.length < ANSWER_NOTES_MAX) out.push(note)
  return out
}
