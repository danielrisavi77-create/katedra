// Spremište slika na uređaju (IndexedDB): bajtovi slike pod `imageId`, odvojeno od rukopisa (figures.ts).
// Slike ne idu u sinkronizaciju ni na server: rukopis nosi samo referencu, a na drugom uređaju slike nema
// dok je student ondje ponovno ne doda. Bez IndexedDB-a (privatni način, testovi) radi spremište u memoriji.
import { FIGURE_LIMITS } from './figures'

export interface StoredImage { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' }

export interface FigureStore {
  put(imageId: string, image: StoredImage): Promise<void>
  get(imageId: string): Promise<StoredImage | null>
  remove(imageIds: readonly string[]): Promise<void>
  backend: 'indexeddb' | 'memory'
}

export function createMemoryFigureStore(): FigureStore {
  const data = new Map<string, StoredImage>()
  return {
    backend: 'memory',
    async put(imageId, image) { data.set(imageId, { bytes: image.bytes.slice(), mime: image.mime }) },
    async get(imageId) { const image = data.get(imageId); return image ? { bytes: image.bytes.slice(), mime: image.mime } : null },
    async remove(imageIds) { imageIds.forEach((id) => data.delete(id)) },
  }
}

const STORE = 'images'

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
}

export function createIndexedDbFigureStore(databaseName = 'katedra-figures'): FigureStore {
  let dbPromise: Promise<IDBDatabase> | null = null
  const db = () => {
    dbPromise ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(databaseName, 1)
      open.onupgradeneeded = () => { open.result.createObjectStore(STORE) }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    return dbPromise
  }
  return {
    backend: 'indexeddb',
    async put(imageId, image) {
      if (image.bytes.byteLength > FIGURE_LIMITS.maxBytes) throw new Error('Slika je prevelika.')
      const tx = (await db()).transaction(STORE, 'readwrite')
      await req(tx.objectStore(STORE).put({ bytes: image.bytes, mime: image.mime }, imageId))
    },
    async get(imageId) {
      const row = await req<{ bytes: Uint8Array; mime: StoredImage['mime'] } | undefined>((await db()).transaction(STORE).objectStore(STORE).get(imageId))
      return row ? { bytes: new Uint8Array(row.bytes), mime: row.mime } : null
    },
    async remove(imageIds) {
      if (!imageIds.length) return
      const tx = (await db()).transaction(STORE, 'readwrite')
      imageIds.forEach((id) => tx.objectStore(STORE).delete(id))
      await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error) })
    },
  }
}

let shared: FigureStore | null = null

/** Zajedničko spremište preglednika (uređivač i izvoz čitaju isto). */
export function figureStore(): FigureStore {
  shared ??= typeof indexedDB === 'undefined' ? createMemoryFigureStore() : createIndexedDbFigureStore()
  return shared
}

/** Samo za testove. */
export function setFigureStoreForTests(store: FigureStore | null): void {
  shared = store
}

/** Novi id slike (dovoljno slučajan za jedan uređaj; nije tajna). */
export function newImageId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `img-${random.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40)}`
}

/**
 * Datoteka slike u PNG ili JPEG unutar granica: dulja stranica najviše 1600 px. JPEG ostaje JPEG (fotografije),
 * sve ostalo postaje PNG (sheme, snimke zaslona). Samo u pregledniku.
 */
export async function prepareImageFile(file: File): Promise<StoredImage & { width: number; height: number }> {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('Slika mora biti PNG, JPEG, GIF ili WebP.')
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, FIGURE_LIMITS.maxSide / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Preglednik ne može obraditi sliku.')
  const mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
  if (mime === 'image/jpeg') { context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height) }
  context.drawImage(bitmap, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.9))
  if (!blob) throw new Error('Preglednik ne može obraditi sliku.')
  if (blob.size > FIGURE_LIMITS.maxBytes) throw new Error('Slika je i nakon smanjivanja veća od 3 MB.')
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width, height }
}
