import { documentText } from '../manuscript/model'
import type { TiptapNode } from '../manuscript/types'
import { sentences, withoutFixedMarkers, withoutFootnoteBodies } from '../quality/style/text'

/** Zagrada koja je citat: "(Horvat, 2020)", "(ibid., str. 4)", "[12]" i sl. Obična zagrada ostaje. */
const PAREN_CITATION = /\s*\((?=[^()]*(?:\p{Lu}[^()]*,\s*(?:1[89]|20)\d{2}|\b(?:str|pp?)\.\s*\d|\b(?:1[89]|20)\d{2}\.?[a-z]?\s*:\s*\d|\bibid\b|\bNN\s+\d))[^()]*\)/gu
/** Narativni citat "Horvat (2020)": ime se čita, godina u zagradi ne. */
const NARRATIVE_YEAR = /(?<=\p{Lu}[\p{L}'’-]+(?:\s+(?:i sur\.|et al\.))?)\s*\((?:1[89]|20)\d{2}\.?[a-z]?\)/gu
const NUMERIC_CITATION = /\s*\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]/g

export function withoutCitations(text: string): string {
  return text.replace(PAREN_CITATION, '').replace(NARRATIVE_YEAR, '').replace(NUMERIC_CITATION, '')
}

/** Rečenice poglavlja za čitanje naglas: bez fusnota, radnih oznaka i redaka tablica. */
export function readingSentences(content: TiptapNode, options: { skipCitations: boolean }): string[] {
  const text = withoutFixedMarkers(withoutFootnoteBodies(documentText(content).replace(/\r\n?/g, '\n')))
  return text.split(/\n+/)
    .filter((line) => !/^\s*\|/.test(line))
    .flatMap((line) => sentences(options.skipCitations ? withoutCitations(line) : line))
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence))
}
