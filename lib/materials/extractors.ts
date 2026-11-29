import { EXTRACTION_TIMEOUT_MESSAGE, runInTerminableWorker } from './isolated-worker'
import { DOCX_LIMITS, validateDocxBuffer } from '../docx/validation'
import type { OcrProvider } from './types'

export const MATERIAL_LIMITS = {
  maxBytes: DOCX_LIMITS.maxBytes,
  maxTextChars: 250_000,
  maxPdfPages: 200,
  timeoutMs: 20_000,
} as const

export interface MaterialInput {
  name: string
  mimeType: string
  buffer: Buffer
}

export interface MaterialExtractionResult {
  status: 'extracted' | 'partial' | 'failed' | 'needs_review'
  text: string
  pageCount?: number
  warnings: string[]
}

export async function extractMaterial(input: MaterialInput, options: { ocr?: OcrProvider; signal?: AbortSignal } = {}): Promise<MaterialExtractionResult> {
  if (!Buffer.isBuffer(input.buffer) || input.buffer.length > MATERIAL_LIMITS.maxBytes) {
    return failed('Datoteka je prevelika ili nije valjan binarni sadržaj.')
  }

  const extension = input.name.toLowerCase().split('.').pop()
  try {
    if (!isMimeCompatible(extension, input.mimeType)) return failed('MIME tip i ekstenzija materijala nisu usklađeni.')
    const signatureError = validateBinarySignature(extension, input.buffer)
    if (signatureError) return failed(signatureError)
    if (extension === 'txt' || extension === 'md') return normalizeText(input.buffer.toString('utf8'))
    if (extension === 'docx') return await extractDocx(input, options.signal)
    if (extension === 'pdf') return await extractPdf(input, options.signal)
    if (input.mimeType.startsWith('image/')) {
      if (!options.ocr) return { status: 'needs_review', text: '', warnings: ['OCR provider nije konfiguriran.'] }
      const result = await runOcr(options.ocr, input)
      return normalizeOcr(result.text, result.warnings)
    }
  } catch (error) {
    return failed(safeExtractionError(error))
  }

  return failed('Format materijala nije podržan.')
}

function isMimeCompatible(extension: string | undefined, mimeType: string): boolean {
  const type = mimeType.trim().toLowerCase()
  if (!type) return true
  if (extension === 'txt') return type === 'text/plain'
  if (extension === 'md') return type === 'text/markdown' || type === 'text/plain'
  if (extension === 'docx') return type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || type === 'application/zip'
  if (extension === 'pdf') return type === 'application/pdf'
  const imageMimeTypes: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    webp: 'image/webp', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff',
  }
  return imageMimeTypes[extension || ''] === type
}

function validateBinarySignature(extension: string | undefined, buffer: Buffer): string | null {
  if (extension === 'pdf' && !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    return 'Datoteka nema valjan PDF potpis.'
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'tif', 'tiff'].includes(extension || '') && !hasImageSignature(extension, buffer)) {
    return `Datoteka nema valjan ${String(extension).toUpperCase()} potpis.`
  }
  return null
}

function hasImageSignature(extension: string | undefined, buffer: Buffer): boolean {
  if (extension === 'png') return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  if (extension === 'jpg' || extension === 'jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  if (extension === 'gif') return buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a'
  if (extension === 'webp') return buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  if (extension === 'tif' || extension === 'tiff') return buffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) || buffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))
  return false
}

async function extractDocx(input: MaterialInput, signal?: AbortSignal): Promise<MaterialExtractionResult> {
  const validation = validateDocxBuffer(input.buffer, { name: input.name, type: input.mimeType })
  if (!validation.ok) return failed(validation.error)
  const result = await runInTerminableWorker<{ text: string; messages: string[] }>(
    { kind: 'docx', buffer: input.buffer },
    { timeoutMs: MATERIAL_LIMITS.timeoutMs, signal },
  )
  return normalizeText(result.text, result.messages)
}

async function extractPdf(input: MaterialInput, signal?: AbortSignal): Promise<MaterialExtractionResult> {
  const result = await runInTerminableWorker<{ text?: string; pageCount?: number; tooManyPages?: boolean }>(
    { kind: 'pdf', buffer: input.buffer, maxPdfPages: MATERIAL_LIMITS.maxPdfPages },
    { timeoutMs: MATERIAL_LIMITS.timeoutMs, signal },
  )
  if (result.tooManyPages) return failed('PDF ima previše stranica.')
  return { ...normalizeText(result.text ?? ''), pageCount: result.pageCount }
}

// OCR is a caller-supplied closure and cannot run in a worker; it gets an AbortSignal
// that fires on timeout so the provider can cancel its own request.
async function runOcr(ocr: OcrProvider, input: MaterialInput) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      ocr({ ...input, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(EXTRACTION_TIMEOUT_MESSAGE))
        }, MATERIAL_LIMITS.timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function normalizeOcr(text: string, warnings: string[]): MaterialExtractionResult {
  const normalized = normalizeText(text, warnings)
  return normalized.text ? normalized : { ...normalized, status: 'needs_review' }
}

function normalizeText(text: string, warnings: string[] = []): MaterialExtractionResult {
  const trimmed = text.trim()
  if (!trimmed) return { status: 'needs_review', text: '', warnings: [...warnings, 'Dokument nema prepoznat tekst.'] }
  const truncated = trimmed.length > MATERIAL_LIMITS.maxTextChars
  const truncationMarker = '\n\n[tekst skraćen zbog ograničenja]'
  return {
    status: truncated ? 'partial' : warnings.length ? 'partial' : 'extracted',
    text: truncated ? `${trimmed.slice(0, MATERIAL_LIMITS.maxTextChars - truncationMarker.length)}${truncationMarker}` : trimmed,
    warnings: truncated ? [...warnings, 'Tekst je skraćen zbog ograničenja veličine.'] : warnings,
  }
}

function failed(message: string): MaterialExtractionResult {
  return { status: 'failed', text: '', warnings: [message] }
}

function safeExtractionError(error: unknown): string {
  if (error instanceof Error && error.message === EXTRACTION_TIMEOUT_MESSAGE) {
    return error.message
  }
  return 'Ekstrakcija materijala nije uspjela.'
}
