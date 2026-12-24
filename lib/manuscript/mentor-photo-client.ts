/** Priprema fotografije u pregledniku i čitanje primjedbi kroz /api/chat. Slika se nigdje ne sprema. */
import { streamAiTask } from './ai-task-client'
import { cleanJpeg } from './jpeg'
import { manuscriptForPhoto, MENTOR_PHOTO_LIMITS as L, MentorPhotoError, parsePhotoRemarks, type PhotoRemark } from './mentor-photo'
import type { ManuscriptV1 } from './types'

export interface PreparedPhoto { base64: string; blob: Blob }

const CANNOT_OPEN = 'Ovu sliku nije moguće otvoriti. Spremi je kao JPG ili PNG.'

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

/** Smanji, uspravi po EXIF orijentaciji, ponovno kodira u JPEG i makne sve metapodatke. */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  if (file.size > L.fileBytes) throw new MentorPhotoError('Slika je prevelika. Najviše 40 MB.')
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { throw new MentorPhotoError(CANNOT_OPEN) }
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, L.maxEdge / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new MentorPhotoError(CANNOT_OPEN)
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.85, 0.7, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      const clean = blob && cleanJpeg(new Uint8Array(await blob.arrayBuffer()))
      if (!clean) throw new MentorPhotoError(CANNOT_OPEN)
      const base64 = toBase64(clean.bytes)
      if (base64.length <= L.base64Chars) return { base64, blob: new Blob([clean.bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) }
    }
    throw new MentorPhotoError('Slika je prevelika i nakon smanjivanja. Slikaj manji dio stranice.')
  } finally {
    bitmap.close()
    // iOS drži memoriju platna dok mu se ne smanji površina.
    canvas.width = 0
    canvas.height = 0
  }
}

/** Jedan naplaćen AI zahtjev po slici, istim putem i s istim kvotama kao ostali zadaci. */
export async function readPhotoRemarks(input: { manuscript: ManuscriptV1; photo: PreparedPhoto; signal?: AbortSignal }): Promise<{ remarks: PhotoRemark[]; more: boolean }> {
  const raw = await streamAiTask({
    manuscript: manuscriptForPhoto(input.manuscript),
    task: { kind: 'mentor_photo' },
    context: { photo: { mediaType: 'image/jpeg', data: input.photo.base64 } },
    signal: input.signal,
    onText: () => {},
  })
  return parsePhotoRemarks(raw, input.manuscript)
}
