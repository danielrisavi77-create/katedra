// Jedan izvor istine za citatni dijalekt rada: profil (potpisani sloj, pa nepotvrđeni nacrt uputa) ispred studenta,
// student ispred sloja fakulteta, sloj ispred zadanog za struku. Isti odabir ulazi u specifikaciju (resolve.ts) i u
// sve upute (plan, poglavlja, provjera citata), pa dvije upute istog zahtjeva ne mogu navesti dva dijalekta.
// Server-only: vidi bundle-guard.test.ts.
import { chooseCitationStyle, type CitationStyleChoice, type CitationStyleInput } from '../../academic/citation-style'
import { QUOTE_ONLY_STYLES } from '../../academic/page-locator'
import { citationDialectText, citationLine } from '../../agents/doctrine'

export { statedCitation, type CitationOrigin } from '../../academic/citation-style'
export type CitationChoice = CitationStyleChoice
export type CitationChoiceInput = CitationStyleInput

/** Izbor je u lib/academic/citation-style (dijele ga provjere, popis i izvoz); ovdje je samo tekst upute. */
export const resolveCitationChoice = chooseCitationStyle

const NEEDS_CONFIRMATION = 'Student mora potvrditi stil u službenim uputama fakulteta.'

/** Fakultet traži stranicu i ondje gdje je stil ne traži (npr. APA 7 uz parafrazu): to je iznimka od teksta dijalekta. */
const EVERY_PAGE = 'Upute ovog fakulteta traže stranicu uz svaki citat, i uz parafrazu.'

/** Redak uputa o dijalektu: jedan tekst za plan, poglavlja i provjeru citata. */
export function citationDirective(choice: CitationChoice): string {
  const line = dialectDirective(choice)
  return choice.pages === 'svaki' && QUOTE_ONLY_STYLES.has(choice.key) ? `${line} ${EVERY_PAGE}` : line
}

function dialectDirective(choice: CitationChoice): string {
  if (choice.ownStyle && choice.origin === 'struka') {
    return `Fakultet propisuje vlastiti citatni stil koji profil ne opisuje. Njegov oblik ne pogađaj; do potvrde vrijedi zadano za struku: ${citationDialectText(choice.key) ?? choice.key} ${NEEDS_CONFIRMATION}`
  }
  if (choice.origin === 'struka') {
    return `Citatni dijalekt nije zadan profilom ni rukopisom; zadano za struku: ${citationDialectText(choice.key) ?? choice.key} ${NEEDS_CONFIRMATION}`
  }
  const base = citationLine({ citation: choice.key })
  if (choice.origin === 'napomena') return `${base} (iz napomene profila fakulteta. ${NEEDS_CONFIRMATION})`
  if (choice.origin === 'nacrt') return `${base} (nacrt iz uputa fakulteta, nepotvrđen u Lekti. ${NEEDS_CONFIRMATION})`
  return base
}
