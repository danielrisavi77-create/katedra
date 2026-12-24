import 'fake-indexeddb/auto'

import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from './model'
import { createManuscriptStore, storageIssue } from './storage'
import type { ManuscriptV1 } from './types'
import { importVersions, isVersionSafe, loadVersions, moveLocalVersions, saveVersion, secureCurrentText, versionsFile } from './version-store'
import { readVersionHistory, recordManuscriptVersion, versionHistoryKey, type StorageLike } from './versions-history'

const base = createManuscript({ projectId: 'p1', workType: 'z', title: 'Rad', now: '2026-01-01T00:00:00.000Z' })
const withText = (text: string, projectId = 'p1'): ManuscriptV1 => ({ ...base, projectId, sections: base.sections.map((section, index) => index === 0 ? { ...section, content: plainTextDocument(text) } : section) })
const memory = (): StorageLike & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value) }, removeItem: (key) => { map.delete(key) } }
}
const stores: Array<ReturnType<typeof createManuscriptStore>> = []
const tab = () => { const store = createManuscriptStore(); stores.push(store); return store }
const labels = (list: { versions: Array<{ label: string }> }) => list.versions.map((version) => version.label)
/** Povijest kakvu je ostavila prethodna inačica. */
const oldHistory = (count = 3) => {
  const storage = memory()
  for (let index = 0; index < count; index += 1) recordManuscriptVersion(storage, withText(`Stara verzija broj ${index}.`), { reason: 'manual', label: `v${index}`, now: 1_000 * (index + 1) })
  return storage
}

/** Pohrana ograničene veličine: zapis koji ne stane baca kao preglednik, a brisanje stvarno oslobađa mjesto. */
function limited(chars: number) {
  const sizes = new Map<string, number>()
  const { put, delete: remove } = IDBObjectStore.prototype
  const total = () => [...sizes.values()].reduce((sum, size) => sum + size, 0)
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: { id?: string; projectId: string }, key?: IDBValidKey) {
    const name = `${this.name}|${this.name === 'manuscripts' ? value.projectId : value.id}`
    const size = JSON.stringify(value).length
    if (total() - (sizes.get(name) ?? 0) + size > chars) throw new DOMException('puno', 'QuotaExceededError')
    sizes.set(name, size)
    return put.call(this, value, key)
  })
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) { sizes.delete(`${this.name}|${String(key)}`); return remove.call(this, key) })
}

beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
afterEach(() => { vi.restoreAllMocks(); stores.splice(0).forEach((store) => store.close()) })

describe('prijenos povijesti iz localStoragea', () => {
  it('prenosi sve verzije s vremenom i nazivom, a stari zapis briše; drugi prolaz ništa ne mijenja', async () => {
    const storage = oldHistory()
    const before = readVersionHistory(storage, 'p1').versions
    const places = { store: tab(), storage }
    const list = await loadVersions('p1', places)
    expect(list.versions.map(({ label, createdAt, reason, manuscript }) => ({ label, createdAt, reason, manuscript }))).toEqual(before.map(({ label, createdAt, reason, manuscript }) => ({ label, createdAt, reason, manuscript })))
    expect(storage.map.has(versionHistoryKey('p1'))).toBe(false)
    expect(labels(await loadVersions('p1', places))).toEqual(['v0', 'v1', 'v2'])
  })

  it('prekid nakon upisa, a prije brisanja: ponavljanje ne stvara duplikate', async () => {
    const storage = oldHistory()
    const store = tab()
    const cut = { ...storage, removeItem: () => { throw new Error('kartica je zatvorena') } }
    await expect(moveLocalVersions('p1', { store, storage: cut })).rejects.toThrow()
    expect(storage.map.has(versionHistoryKey('p1'))).toBe(true)
    expect(labels(await loadVersions('p1', { store: tab(), storage }))).toEqual(['v0', 'v1', 'v2'])
    expect(await store.listSnapshots('p1')).toHaveLength(3)
  })

  it('neuspio upis ne briše stari zapis, a verzije se i dalje vide', async () => {
    const storage = oldHistory()
    let calls = 0
    const { put } = IDBObjectStore.prototype
    // Pad na drugoj od tri verzije: ne ostaje ni prva.
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown) { calls += 1; if (calls === 2) throw new DOMException('puno', 'QuotaExceededError'); return put.call(this, value) })
    const store = tab()
    await expect(moveLocalVersions('p1', { store, storage })).rejects.toSatisfy((error) => storageIssue(error) === 'full')
    spy.mockRestore()
    expect(await store.listSnapshots('p1')).toHaveLength(0)
    expect(readVersionHistory(storage, 'p1').versions).toHaveLength(3)
  })

  it('dvije kartice istodobno: svaka verzija jednom', async () => {
    const storage = oldHistory(5)
    const lists = await Promise.all([loadVersions('p1', { store: tab(), storage }), loadVersions('p1', { store: tab(), storage })])
    expect(lists.map((list) => list.versions.length)).toEqual([5, 5])
    expect(await tab().listSnapshots('p1')).toHaveLength(5)
  })

  it('što druga kartica dopiše tijekom prijenosa ne briše se neprenošeno', async () => {
    const storage = oldHistory(2)
    const store = tab()
    const addVersions = vi.fn(async (...args: Parameters<typeof store.addVersions>) => {
      await store.addVersions(...args)
      if (addVersions.mock.calls.length === 1) recordManuscriptVersion(storage, withText('Dopisano usput.'), { reason: 'manual', label: 'usput', now: 9_000 })
    })
    await moveLocalVersions('p1', { store: { ...store, addVersions }, storage })
    expect(labels(await loadVersions('p1', { store, storage }))).toEqual(['v0', 'v1', 'usput'])
  })

  it('kopija koja je već u bazi pod istim nazivom ne prenosi se drugi put', async () => {
    const storage = memory()
    const store = tab()
    await store.snapshot(withText('Isti tekst.'), 'Prije uvoza')
    recordManuscriptVersion(storage, withText('Isti tekst.'), { reason: 'before_restore', label: 'Prije uvoza' })
    await moveLocalVersions('p1', { store, storage })
    expect(await store.listSnapshots('p1')).toHaveLength(1)
  })

  it('nečitljiv zapis ostaje, a oštećena verzija se prenosi za preuzimanje', async () => {
    const storage = memory()
    storage.map.set(versionHistoryKey('p1'), '{prekinuto')
    const places = { store: tab(), storage }
    expect((await loadVersions('p1', places)).status).toBe('available')
    expect(storage.map.get(versionHistoryKey('p1'))).toBe('{prekinuto')
    storage.map.set(versionHistoryKey('p1'), JSON.stringify({ schemaVersion: 1, projectId: 'p1', versions: [{ id: 'x', createdAt: '2026-01-01T00:00:00.000Z', reason: 'auto', label: 'kvar', manuscript: { projectId: 'p1', sections: null } }] }))
    const list = await loadVersions('p1', places)
    expect([list.versions.length, list.damaged.map((entry) => entry.reason)]).toEqual([0, ['kvar']])
  })
})

describe('spremanje verzije', () => {
  it('rukopis iznad 400.000 znakova, i cijeli u jednom poglavlju: verzija postoji i vraća se cijela nakon osvježavanja', async () => {
    const large = withText('riječ '.repeat(100_000))
    expect(JSON.stringify(large).length).toBeGreaterThan(600_000)
    const storage = memory()
    const places = { store: tab(), storage }
    expect(await saveVersion(large, { kind: 'auto' }, places)).toBe('saved')
    // Negativna kontrola: stara povijest ga i dalje preskače, pa verzija nije mogla doći odande.
    expect(recordManuscriptVersion(storage, large)).toBe('too_large')
    await places.store.save(large)
    const reopened = tab()
    expect((await reopened.load('p1'))?.sections[0].content).toEqual(large.sections[0].content)
    expect((await loadVersions('p1', { store: reopened, storage })).versions.map((version) => version.manuscript.sections[0].content)).toEqual([large.sections[0].content])
  })

  it('povremena verzija traži stvarnu promjenu, a dvije kartice je ne spremaju dvaput', async () => {
    const storage = memory()
    const [a, b] = [{ store: tab(), storage }, { store: tab(), storage }]
    expect(await saveVersion(withText(''), { kind: 'auto' }, a)).toBe('skipped')
    const value = withText('riječ '.repeat(50))
    expect((await Promise.all([saveVersion(value, { kind: 'auto' }, a), saveVersion(value, { kind: 'auto' }, b)])).sort()).toEqual(['saved', 'skipped'])
    expect(await saveVersion(withText(`${'riječ '.repeat(50)}još`), { kind: 'auto' }, a)).toBe('skipped')
    expect(await saveVersion(withText('riječ '.repeat(90)), { kind: 'auto' }, a)).toBe('saved')
    expect(await saveVersion(value, { kind: 'manual' }, a)).toBe('saved')
    expect(await saveVersion(value, { kind: 'manual' }, a)).toBe('unchanged')
  })

  it('povijest ima granicu, a povremene verzije ne istiskuju one koje je student sam spremio', async () => {
    const places = { store: tab(), storage: memory() }
    await saveVersion(withText('Moja verzija.'), { kind: 'manual', label: 'moja' }, places)
    for (let index = 1; index <= 20; index += 1) await saveVersion(withText('riječ '.repeat(40 * index)), { kind: 'auto' }, places)
    const { versions } = await loadVersions('p1', places)
    expect(versions.filter((version) => version.reason === 'auto')).toHaveLength(15)
    expect(labels({ versions })).toContain('moja')
    expect(versions.some((version) => version.wordCount === 800)).toBe(true)
  })

  it('bez IndexedDB-a radi kao dosad kroz localStorage, a prevelik rad javlja da nije spremljen', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new DOMException('blokirano', 'SecurityError') })
    const places = { store: tab(), storage: memory() }
    expect(await saveVersion(withText('Privatni prozor.'), { kind: 'copy', label: 'Prije' }, places)).toBe('saved')
    expect(await loadVersions('p1', places)).toMatchObject({ status: 'available', versions: [{ label: 'Prije' }] })
    const failed = await saveVersion(withText('a'.repeat(400_001)), { kind: 'copy' }, places)
    expect([failed, isVersionSafe(failed)]).toEqual(['unavailable', false])
    // Kad baza proradi, verzija prelazi u nju.
    vi.restoreAllMocks()
    expect(labels(await loadVersions('p1', places))).toEqual(['Prije'])
    expect(places.storage.map.size).toBe(0)
  })

  it('baza koja se ne može pročitati ne prikazuje se kao prazna povijest', async () => {
    const store = tab()
    const broken = { ...store, listSnapshots: async () => { throw new DOMException('kvar', 'UnknownError') } }
    expect((await loadVersions('p1', { store: broken, storage: memory() })).status).toBe('unavailable')
  })

  it('baza koja se ne odaziva ne zaustavlja rad', async () => {
    vi.useFakeTimers()
    try {
      const store = { snapshot: () => new Promise<never>(() => undefined), addVersions: async () => undefined, listSnapshots: async () => [] }
      const saving = saveVersion(withText('Tekst.'), { kind: 'copy' }, { store, storage: memory() })
      await vi.advanceTimersByTimeAsync(8_000)
      expect(await saving).toBe('saved')
    } finally { vi.useRealTimers() }
  })
})

describe('puna pohrana', () => {
  const page = (tag: string) => withText(`${tag} ${'a'.repeat(5_000)}`)

  it('najnoviji tekst ima prednost: najstarije povremene verzije odlaze, ručna i zadnje kopije ostaju', async () => {
    const size = JSON.stringify(page('x')).length
    limited(size * 8)
    const store = tab()
    await store.snapshot(page('ručna'), 'ručna', { manual: true })
    for (const name of ['k1', 'k2', 'k3']) await store.snapshot(page(name), name)
    for (const count of [1, 2, 3]) await store.addVersions('p1', [{ id: `a${count}`, createdAt: `2026-01-0${count}T00:00:00.000Z`, reason: 'auto', label: `a${count}`, manuscript: page(`a${count}`) }])
    const outcome = await store.save(withText(`Najnoviji ${'b'.repeat(6_000)}`))
    expect(outcome).toEqual({ status: 'saved', evicted: 1 })
    expect((await store.listSnapshots('p1')).map((entry) => entry.reason).sort()).toEqual(['a2', 'a3', 'k1', 'k2', 'k3', 'ručna'])
    expect((await tab().load('p1'))?.sections[0].content).toEqual(withText(`Najnoviji ${'b'.repeat(6_000)}`).sections[0].content)
  })

  it('kad uklanjanje ne pomaže, povijest se ne troši do kraja i student vidi grešku', async () => {
    const store = tab()
    for (let index = 0; index < 10; index += 1) await store.snapshot(page(`k${index}`), `k${index}`)
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('puno', 'QuotaExceededError') })
    for (let attempt = 0; attempt < 4; attempt += 1) expect(storageIssue(await store.save(page('novo')).catch((error: unknown) => error))).toBe('full')
    expect((await store.listSnapshots('p1')).length).toBeGreaterThanOrEqual(6)
  })

  it('spremanje koje oslobađa mjesto ne prepisuje noviji tekst', async () => {
    const store = tab()
    await store.save(page('početni'))
    for (let index = 0; index < 5; index += 1) await store.snapshot(page(`m${index}`), `m${index}`, { manual: true })
    const { put, delete: remove } = IDBObjectStore.prototype
    let room = false
    let newer: Promise<unknown> = Promise.resolve()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown) { if (!room) throw new DOMException('puno', 'QuotaExceededError'); return put.call(this, value) })
    // Noviji tekst stiže točno dok starije spremanje oslobađa mjesto.
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) { if (!room) { room = true; newer = store.save(page('noviji')) } return remove.call(this, key) })
    expect(await store.save(page('stariji'))).toEqual({ status: 'saved', evicted: 1 })
    expect(await newer).toEqual({ status: 'saved' })
    expect((await tab().load('p1'))?.sections[0].content).toEqual(page('noviji').sections[0].content)
  })

  it.each(['manuscripts', 'snapshots'])('greška zahtjeva (%s) prepoznaje se kao puna pohrana, pa verzije ustupaju mjesto', async (target) => {
    const store = tab()
    for (let index = 0; index < 5; index += 1) await store.snapshot(page(`m${index}`), `m${index}`, { manual: true })
    const { put } = IDBObjectStore.prototype
    // Preglednik ne baca iz put(): zahtjev padne poslije, a transaction.error je u onerror još prazan.
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown) {
      if (this.name !== target) return put.call(this, value)
      const transaction = this.transaction as unknown as { _execRequestAsync: (job: { operation: () => void; source: IDBObjectStore }) => IDBRequest<IDBValidKey> }
      return transaction._execRequestAsync({ operation: () => { throw new DOMException('puno', 'QuotaExceededError') }, source: this })
    })
    const job: Promise<unknown> = target === 'manuscripts' ? store.save(page('novo')) : store.snapshot(page('novo'), 'novo')
    expect(storageIssue(await job.catch((error: unknown) => error))).toBe('full')
    expect(await store.countSnapshots('p1')).toBeLessThan(5)
  })

  it('zapis zatvorene kartice nikad ne odlazi zbog mjesta', async () => {
    const store = tab()
    await store.save(base)
    await store.leave(page('zadnje rečenice'))
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('puno', 'QuotaExceededError') })
    await tab().save(page('novo')).catch(() => undefined)
    expect(await store.listSnapshots('p1')).toHaveLength(1)
  })

  it('verzija koja ne stane nigdje nije "spremljena"', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('puno', 'QuotaExceededError') })
    const full: StorageLike = { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: () => undefined }
    const result = await saveVersion(page('x'), { kind: 'copy' }, { store: tab(), storage: full })
    expect([result, isVersionSafe(result)]).toEqual(['full', false])
  })
})

describe('kopija prije zamjene teksta', () => {
  it('zamjena čeka potvrđen zapis i obuhvaća ono što je dopisano dok se zapisivalo', async () => {
    let text = withText('Prvo.')
    const later = withText('Prvo i dopisano.')
    const kept: ManuscriptV1[] = []
    let finish: (ok: boolean) => void = () => undefined
    const settled = vi.fn()
    const job = secureCurrentText({ current: () => text, archive: (value) => { kept.push(value); return new Promise((resolve) => { finish = resolve }) }, unsaved: () => false })
    void job.then(settled)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).not.toHaveBeenCalled()
    text = later
    finish(true)
    await vi.waitFor(() => expect(kept).toHaveLength(2))
    finish(true)
    expect(await job).toEqual({ status: 'secured', value: later })
    expect(kept[1]).toBe(later)
  })

  it('bez zapisa odlučuje student, a tekst koji se stalno mijenja ne zamjenjuje se', async () => {
    const value = withText('Tekst.')
    expect(await secureCurrentText({ current: () => value, archive: async () => false, unsaved: () => false })).toEqual({ status: 'stopped' })
    expect(await secureCurrentText({ current: () => value, archive: async () => false, unsaved: () => true })).toEqual({ status: 'secured', value })
    expect(await secureCurrentText({ current: () => withText('novo'), archive: async () => true, unsaved: () => true })).toEqual({ status: 'changing' })
    // Projekt je u međuvremenu zamijenjen.
    expect(await secureCurrentText({ current: () => null, archive: async () => true, unsaved: () => true })).toEqual({ status: 'stopped' })
  })
})

describe('preuzimanje i vraćanje svih verzija', () => {
  it('datoteka nosi sve verzije i vraća ih na drugom uređaju; tuđa se ne prima', async () => {
    const places = { store: tab(), storage: oldHistory() }
    await saveVersion(withText('Nova.'), { kind: 'manual', label: 'nova' }, places)
    const file = await versionsFile('p1', places)
    globalThis.indexedDB = new IDBFactory()
    const next = { store: tab(), storage: memory() }
    expect(await importVersions(file ?? '', 'p1', next)).toBe(4)
    await importVersions(file ?? '', 'p1', next)
    expect(labels(await loadVersions('p1', next))).toEqual(['v0', 'v1', 'v2', 'nova'])
    expect(await importVersions(file ?? '', 'p2', next)).toBeNull()
    expect(await importVersions(JSON.stringify(base), 'p1', next)).toBeNull()
    expect(await versionsFile('p2', next)).toBeNull()
  })

  it('uvezene verzije ne nestaju sa sljedećom povremenom, ni one ne istiskuju vlastite', async () => {
    const places = { store: tab(), storage: memory() }
    const versions = (name: string, month: number, count: number) => Array.from({ length: count }, (_, index) => ({ id: `${name}${index}`, createdAt: new Date(Date.UTC(2026, month, 1 + index)).toISOString(), reason: 'auto' as const, label: `${name}${index}`, manuscript: withText(`${name}${index}`) }))
    await places.store.addVersions('p1', versions('vlastita', 5, 15))
    expect(await importVersions(JSON.stringify({ schemaVersion: 1, projectId: 'p1', versions: versions('uvezena', 0, 10) }), 'p1', places)).toBe(10)
    expect(await saveVersion(withText('riječ '.repeat(60)), { kind: 'auto' }, places)).toBe('saved')
    const names = labels(await loadVersions('p1', places))
    expect(names.filter((name) => name.startsWith('uvezena'))).toHaveLength(10)
    // Granica i dalje vrijedi za vlastite: nova je istisnula najstariju od petnaest.
    expect(names.filter((name) => name.startsWith('vlastita'))).toHaveLength(14)
    expect((await loadVersions('p1', places)).versions.find((version) => version.label === 'uvezena0')?.createdAt).toBe('2026-01-01T00:00:00.000Z')
  })
})
