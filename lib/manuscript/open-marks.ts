// Otvorene oznake u tekstu rada ([TREBA IZVOR], [PROVJERI STR.], [PODATAK: ...]) prije izvoza. Oznake su namjerne: ostaju u tekstu i u
// Wordu dok ih student ne riješi, a dijalog izvoza kaže koliko ih je i gdje su. Ne zaustavlja izvoz.
import { documentText } from './model'
import type { ManuscriptV1 } from './types'

const OPEN_MARK = /\[(?:TREBA|PROVJERI|PODATAK|DOPUNI)[^\]\n]*\]/g
const nameOf = (mark: string): string => (mark.startsWith('[PODATAK') ? '[PODATAK]' : /^\[PROVJERI:/.test(mark) ? '[PROVJERI]' : mark)

export function openMarkNotes(manuscript: Pick<ManuscriptV1, 'sections'>): string[] {
  const counts = new Map<string, number>()
  const parts: string[] = []
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    const marks = documentText(section.content).match(OPEN_MARK) ?? []
    if (marks.length) parts.push(section.title)
    for (const mark of marks) counts.set(nameOf(mark), (counts.get(nameOf(mark)) ?? 0) + 1)
  }
  if (!counts.size) return []
  return [`U tekstu su otvorene oznake: ${[...counts].map(([mark, n]) => `${mark} (${n})`).join(', ')}. Mjesta su u dijelovima: ${parts.join('; ')}. Oznake ostaju vidljive i u Wordu, pa ih riješi prije predaje: dodaj izvor, stranicu ili podatak, ili izostavi tvrdnju.`]
}
