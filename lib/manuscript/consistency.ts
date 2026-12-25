// Dosljednost cijelog rada (Val 7), deterministički dio: kratice i unakrsne reference na poglavlja.
// Čiste funkcije nad rukopisom, bez modela; ništa ne mijenjaju. Popis kratica koji iz njih nastaje
// Word izvoz dodaje kao zaseban dio (docx-document.ts), a dijalog izvoza imenuje nedosljednosti.
import { isNumberedSection } from './section-numbering'
import { plainTextDocument } from './model'
import { termVariants } from '../quality/field/check'
import type { ManuscriptV1, TiptapNode } from './types'

export interface AbbreviationDefinition {
  abbreviation: string
  /** Puni naziv kako ga je student napisao pri prvom uvođenju. */
  expansion: string
}

export interface AbbreviationReport {
  /** Kratice uvedene punim nazivom, abecedno; to je sadržaj popisa kratica. */
  defined: AbbreviationDefinition[]
  /** Kratice upotrijebljene prije mjesta na kojem su uvedene. */
  usedBeforeDefinition: string[]
  /** Kratice koje se koriste, a nigdje nisu uvedene punim nazivom (opće poznate su izuzete). */
  undefined: string[]
  /** Kratice uvedene više puta (puni naziv ponovljen). */
  definedTwice: string[]
}

/**
 * Opće poznate kratice koje se ne uvode punim nazivom. Namjerno kratak popis: sve ostalo (i BDP, OECD, WHO)
 * student uvodi pri prvoj uporabi, a provjera ga na to podsjeća.
 */
const COMMON = new Set(['EU', 'RH', 'SAD', 'UN', 'NATO', 'NN', 'DOI', 'ISBN', 'ISSN', 'URL', 'PDF', 'HTML', 'CC', 'BY', 'SA', 'OK', 'TV', 'ID'])
const ABBREVIATION = /(?<![\p{L}\d])(\p{Lu}[\p{Lu}\d]{1,7})(?:-(?:a|u|om|e|i|ima|ovi|ova|ove|ovim|ovih))?(?![\p{L}\d])/gu
/** Uvođenje: "Puni Naziv Više Riječi (KRATICA)" ili "puni naziv (u nastavku: KRATICA)" / "(dalje: KRATICA)". */
const DEFINITION = /\((?:u\s+nastavku:\s*|dalje:\s*|engl\.\s+[^;)]{2,80};\s*)?(\p{Lu}[\p{Lu}\d]{1,7})\)/gu
const NAME_CHAR = /[\p{L}\s,'’-]/u

/**
 * Uvođenja "Puni naziv (KRATICA)". Prvo se traži zagrada, a naziv čita unatrag (do 161 znak): izraz koji naziv traži
 * unaprijed kreće od svakog slova, pa je na doktoratu trošio sekunde pri svakom izvozu.
 */
export function abbreviationDefinitions(text: string): Array<{ index: number; name: string; abbreviation: string }> {
  const out: Array<{ index: number; name: string; abbreviation: string }> = []
  let from = 0
  for (const match of text.matchAll(DEFINITION)) {
    let end = match.index
    while (end > from && /\s/.test(text[end - 1])) end -= 1
    let start = end
    while (start > from && end - start < 161 && NAME_CHAR.test(text[start - 1])) start -= 1
    while (start < end && !/\p{L}/u.test(text[start])) start += 1
    if (start === end || match.index - start < 4) continue
    out.push({ index: start, name: text.slice(start, end), abbreviation: match[1] })
    from = match.index + match[0].length
  }
  return out
}

/** Tekst rada redom sekcija, bez tablica, grafikona, dijagrama i slika; fusnote uključene (i ondje se uvode kratice). */
function workText(manuscript: Pick<ManuscriptV1, 'sections'>): string {
  const parts: string[] = []
  const visit = (node: TiptapNode) => {
    if (node.type === 'dataTable' || node.type === 'dataChart' || node.type === 'dataDiagram' || node.type === 'figureImage') return
    if (typeof node.text === 'string') parts.push(node.text)
    if (node.type === 'footnote' && typeof node.attrs?.text === 'string') parts.push(` (${node.attrs.text}) `)
    ;(node.content || []).forEach(visit)
    if (node.type === 'paragraph' || node.type === 'heading') parts.push('\n')
  }
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    if (section.kind === 'references' || /^\s*(literatura|popis kratica|bibliografija)/i.test(section.title)) continue
    parts.push(`${section.title}\n`)
    visit(section.content)
  }
  return parts.join('')
}

/** Puni naziv iz teksta ispred zagrade: onoliko zadnjih riječi koliko kratica ima slova, uz veznike. */
function expansionFor(before: string, abbreviation: string): string | null {
  const words = before.trim().split(/\s+/)
  const letters = abbreviation.replace(/\d/g, '').length
  const small = new Set(['i', 'za', 'o', 'u', 'na', 'od', 'and', 'of', 'the', 'for', 'de', 'des', 'du', 'la'])
  const picked: string[] = []
  let count = 0
  for (let index = words.length - 1; index >= 0 && count < letters; index -= 1) {
    const word = words[index].replace(/^[,(]+|[,)]+$/g, '')
    if (!word) continue
    picked.unshift(word)
    if (!small.has(word.toLocaleLowerCase('hr'))) count += 1
  }
  if (count < Math.min(2, letters)) return null
  // Barem prvo slovo kratice mora se poklapati s početkom punog naziva (ili je naziv strani pa ide u "engl.").
  const first = picked[0]?.[0]?.toLocaleUpperCase('hr')
  return first && abbreviation[0] === first ? picked.join(' ') : null
}

/** Katedrine oznake ([PROVJERI STR.], [TREBA IZVOR], [PODATAK: ...]) nisu kratice rada; razmaci čuvaju položaje. */
const OWN_MARKER = /\[(?:TREBA|PROVJERI|PODATAK|DOPUNI)[^\]\n]*\]/g

export function abbreviationReport(manuscript: Pick<ManuscriptV1, 'sections'>): AbbreviationReport {
  const text = workText(manuscript).replace(OWN_MARKER, (marker) => ' '.repeat(marker.length))
  const definitions = new Map<string, { expansion: string; index: number; count: number }>()
  for (const { index, name, abbreviation } of abbreviationDefinitions(text)) {
    if (COMMON.has(abbreviation)) continue
    const expansion = expansionFor(name, abbreviation)
    if (!expansion) continue
    const seen = definitions.get(abbreviation)
    if (seen) seen.count += 1
    else definitions.set(abbreviation, { expansion, index, count: 1 })
  }
  // Riječ napisana velikim slovima (naslov "UVOD", naglasak) nije kratica: ista riječ postoji i malim slovima,
  // ili stoji u retku koji je cijeli velikim slovima.
  const lowerWords = new Set((text.match(/\p{L}*\p{Ll}\p{L}*/gu) ?? []).map((word) => word.toLocaleLowerCase('hr')))
  const capsLine = (index: number) => {
    const start = text.lastIndexOf('\n', index) + 1
    const end = text.indexOf('\n', index)
    const line = text.slice(start, end < 0 ? undefined : end)
    const words = (line.match(/\p{L}+/gu) ?? []).length
    return (words >= 2 || line.trim().length >= 5) && line === line.toLocaleUpperCase('hr')
  }
  const firstUse = new Map<string, number>()
  for (const match of text.matchAll(ABBREVIATION)) {
    const abbreviation = match[1]
    if (COMMON.has(abbreviation) || /^\d/.test(abbreviation) || /^[IVXLCDM]+$/.test(abbreviation)) continue
    if (lowerWords.has(abbreviation.toLocaleLowerCase('hr')) || capsLine(match.index ?? 0)) continue
    if (!firstUse.has(abbreviation)) firstUse.set(abbreviation, match.index ?? 0)
  }
  const usedBeforeDefinition: string[] = []
  const undefinedAbbreviations: string[] = []
  for (const [abbreviation, index] of firstUse) {
    const definition = definitions.get(abbreviation)
    // Uvođenje "Puni naziv (KRATICA)": kratica u zagradi je dio uvođenja, ne raniji poziv.
    if (!definition) undefinedAbbreviations.push(abbreviation)
    else if (index < definition.index) usedBeforeDefinition.push(abbreviation)
  }
  return {
    defined: [...definitions].map(([abbreviation, item]) => ({ abbreviation, expansion: item.expansion })).sort((a, b) => a.abbreviation.localeCompare(b.abbreviation, 'hr')),
    usedBeforeDefinition: usedBeforeDefinition.sort(),
    undefined: undefinedAbbreviations.sort(),
    definedTwice: [...definitions].filter(([, item]) => item.count > 1).map(([abbreviation]) => abbreviation).sort(),
  }
}

// ---------------------------------------------------------------- unakrsne reference

/** Brojevi poglavlja i potpoglavlja kakve daje Word izvoz (1., 1.1., 1.1.1.) uz naslov. */
export function headingNumbers(manuscript: Pick<ManuscriptV1, 'sections'>): Map<string, string> {
  const numbers = new Map<string, string>()
  let chapter = 0
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    if (/^\s*(sadržaj|sadrzaj|kazalo)\s*$/i.test(section.title) || !isNumberedSection(section)) continue
    chapter += 1
    numbers.set(String(chapter), section.title)
    let sub = 0
    let subsub = 0
    for (const node of section.content.content || []) {
      if (node.type !== 'heading') continue
      const title = (node.content || []).map((child) => child.text || '').join('')
      if (Number(node.attrs?.level ?? 2) >= 3) { subsub += 1; numbers.set(`${chapter}.${sub}.${subsub}`, title) } else { sub += 1; subsub = 0; numbers.set(`${chapter}.${sub}`, title) }
    }
  }
  return numbers
}

/** Pozivi na poglavlje ili potpoglavlje kojega u radu nema ("u poglavlju 7", "vidi potpoglavlje 3.4"). */
export function brokenCrossReferences(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const numbers = headingNumbers(manuscript)
  if (!numbers.size) return []
  const text = workText(manuscript)
  const broken = new Set<string>()
  for (const match of text.matchAll(/(?<![\p{L}])(?:pot)?poglavlj\p{L}*\s+(\d{1,2}(?:\.\d{1,2}){0,2})\.?(?![\d])/giu)) {
    if (!numbers.has(match[1])) broken.add(match[1])
  }
  return [...broken].sort((a, b) => a.localeCompare(b, 'hr', { numeric: true }))
}

/** Napomene za dijalog izvoza; prazno kad je sve dosljedno. */
export function consistencyNotes(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const notes: string[] = []
  const report = abbreviationReport(manuscript)
  if (report.usedBeforeDefinition.length) notes.push(`Kratica upotrijebljena prije nego što je uvedena punim nazivom: ${report.usedBeforeDefinition.join(', ')}. Puni naziv ide uz prvu uporabu.`)
  if (report.undefined.length) notes.push(`Kratica bez punog naziva u radu: ${report.undefined.slice(0, 12).join(', ')}${report.undefined.length > 12 ? ' i još' : ''}. Uvedi je pri prvoj uporabi, npr. "bruto domaći proizvod (BDP)".`)
  if (report.definedTwice.length) notes.push(`Kratica uvedena više puta: ${report.definedTwice.join(', ')}. Puni naziv dovoljno je navesti jednom.`)
  const broken = brokenCrossReferences(manuscript)
  if (broken.length) notes.push(`Poziv na poglavlje kojega u radu nema: ${broken.join(', ')}. Brojeve daje Word iz redoslijeda poglavlja; provjeri poziv.`)
  return notes
}

// ---------------------------------------------------------------- memorija rada (odluke za model)

/**
 * Odluke koje je rad već donio, iz poglavlja ispred zadanog (spremljeni sadržaj ili novi nacrt iz `proposed`):
 * kratice uvedene punim nazivom (dalje samo kratica) i oblik pojma koji rad najčešće koristi. Ide u uputu
 * modelu za sljedeće poglavlje, da ne uvodi kraticu ponovno i ne mijenja oblik pojma. Prazno kad nema odluka.
 */
export function workDecisions(manuscript: Pick<ManuscriptV1, 'sections'>, sectionId: string, proposed: Readonly<Record<string, string>> = {}): string[] {
  const ordered = [...manuscript.sections].sort((a, b) => a.order - b.order)
  const index = ordered.findIndex((section) => section.id === sectionId)
  if (index <= 0) return []
  const earlier = ordered.slice(0, index).map((section) => (proposed[section.id] !== undefined ? { ...section, content: plainTextDocument(proposed[section.id]) } : section))
  const lines: string[] = []
  const defined = abbreviationReport({ sections: earlier }).defined.slice(0, 30)
  if (defined.length) lines.push(`Kratice već uvedene u ranijim poglavljima (dalje piši samo kraticu, bez ponovnog punog naziva): ${defined.map((item) => `${item.abbreviation} (${item.expansion})`).join('; ')}.`)
  const text = workText({ sections: earlier })
  const forms = termVariants(text).slice(0, 10).map((variant) => {
    const counts = variant.forms.map((form) => ({ form, count: (text.toLocaleLowerCase('hr').match(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length }))
    const chosen = counts.sort((a, b) => b.count - a.count)[0].form
    return `"${chosen}" (ne ${variant.forms.filter((form) => form !== chosen).map((form) => `"${form}"`).join(', ')})`
  })
  if (forms.length) lines.push(`Oblik pojma koji rad već koristi, drži ga se: ${forms.join('; ')}.`)
  return lines
}
