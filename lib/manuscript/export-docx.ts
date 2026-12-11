import { Packer } from 'docx'

import type { DocumentFormat } from '../academic/document-format'
import { buildManuscriptDocument, docxFilename, type ManuscriptDocumentSummary, type TitlePageInfo } from './docx-document'
import type { ManuscriptV1 } from './types'

/**
 * Preuzimanje Word dokumenta u pregledniku. Izgled dolazi iz Lekta profila (ili zadanih
 * vrijednosti); datoteka ostaje na uređaju studenta. Katedra je ne provjerava: to radi Lekta.
 */
export async function exportManuscriptDocx(
  manuscript: ManuscriptV1,
  format: DocumentFormat,
  titlePage: TitlePageInfo,
): Promise<ManuscriptDocumentSummary & { filename: string }> {
  const { document, summary } = buildManuscriptDocument(manuscript, format, titlePage)
  const blob = await Packer.toBlob(document)
  const filename = docxFilename(manuscript.title || 'Rad bez naslova')
  const anchor = window.document.createElement('a')
  anchor.href = URL.createObjectURL(blob)
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(anchor.href)
  return { ...summary, filename }
}
