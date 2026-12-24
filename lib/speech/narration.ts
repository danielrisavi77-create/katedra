import { MARKERS } from '../academic/markers'
import { citationsIn } from '../quality/style/citation-refs'

/**
 * "Ispričaj poglavlje": studentov prijepis ide postojećim zadatkom `improve` kao tekst koji se sređuje.
 * Uputa traži samo studentove riječi; provjera ispod deterministički hvata ono što je model ipak dodao.
 */
export const NARRATION_INSTRUCTION = `Gornji tekst je prijepis onoga što sam sam ispričao o ovom poglavlju. Složi ga u suvisli akademski nacrt koristeći samo moje riječi i moje tvrdnje: poredaj misli, makni poštapalice i ponavljanja, popravi rečenice i očite greške prepoznavanja govora. Ne dodaj činjenice, primjere, brojke, imena, citate ni izvore koje nisam rekao i ne produljuj tekst. Gdje tvrdnja treba izvor, iza nje napiši ${MARKERS.needsSource}.`

const numbersIn = (text: string): Set<string> =>
  new Set((text.replace(/\[[^\]]*\]/g, ' ').match(/\d+(?:[.,]\d+)*/g) ?? []).map((value) => value.replace(/[.,]/g, '')))

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length

/** Napomene uz prijedlog: brojke i citati kojih nema u prijepisu te neočekivano dulji tekst. */
export function narrationNotes(transcript: string, draft: string): string[] {
  const notes: string[] = []
  const said = numbersIn(transcript)
  const added = [...numbersIn(draft)].filter((value) => !said.has(value))
  if (added.length) notes.push(`Brojke kojih nema u tvom prijepisu: ${added.slice(0, 10).join(', ')}. Provjeri ih ili izbriši.`)
  const saidCitations = new Set(citationsIn(transcript).map((ref) => ref.key))
  const citations = [...new Set(citationsIn(draft).filter((ref) => !saidCitations.has(ref.key)).map((ref) => ref.raw))]
  if (citations.length) notes.push(`Citati koje nisi izgovorio: ${citations.slice(0, 5).join(' ')}. Zadrži ih samo ako si izvor sam provjerio.`)
  if (words(draft) > words(transcript) * 1.5 + 20) notes.push('Nacrt je znatno dulji od onoga što si rekao. Provjeri ima li dodanih tvrdnji.')
  return notes
}
