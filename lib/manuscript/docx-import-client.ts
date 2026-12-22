'use client'

// Browser-side extraction: the .docx is read with mammoth in the student's own browser and never
// leaves it (the manuscript is local-first). mammoth's "browser" build is loaded lazily.
import { readDisplayData } from './display-data'
import { DOCX_IMPORT_ERRORS, docxHtmlToImport, docxMammothOptions, validateDocxImportFile, type DocxImportResult } from './docx-import'

export async function importDocxFile(file: File): Promise<DocxImportResult> {
  const validation = validateDocxImportFile(file)
  if (validation.ok === false) return { ok: false, reason: validation.reason }
  try {
    const buffer = await file.arrayBuffer()
    const signature = new Uint8Array(buffer.slice(0, 4))
    if (signature[0] !== 0x50 || signature[1] !== 0x4b) return { ok: false, reason: 'unreadable' }
    const mammoth = (await import('mammoth')).default
    const { value } = await mammoth.convertToHtml({ arrayBuffer: buffer }, docxMammothOptions(mammoth))
    return docxHtmlToImport(value, { displays: await readDisplayData(new Uint8Array(buffer)) })
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
}

export function docxImportErrorMessage(reason: keyof typeof DOCX_IMPORT_ERRORS): string {
  return DOCX_IMPORT_ERRORS[reason]
}
