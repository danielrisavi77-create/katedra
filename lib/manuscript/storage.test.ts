import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createManuscript, plainTextDocument } from './model'
import { CLOSED_TAB_COPY, createManuscriptStore, manuscriptRevision, openStoredManuscript, storageIssue } from './storage'
import type { ManuscriptV1 } from './types'

describe('IndexedDB manuscript store', () => {
  beforeEach(async () => {
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase('katedra-manuscripts-test')
      request.onsuccess = () => resolve()
      request.onerror = () => resolve()
      request.onblocked = () => resolve()
    })
  })

  it('persists and restores a manuscript by project id', async () => {
    const store = createManuscriptStore({ databaseName: 'katedra-manuscripts-test' })
    const manuscript = createManuscript({
      projectId: 'project-1',
      title: 'Testni rad',
      workType: 's',
      now: '2026-08-13T12:00:00.000Z',
    })

    await store.save(manuscript)

    expect(await store.load('project-1')).toEqual(manuscript)
    store.close()
  })

  it('uklanja rad zajedno s njegovim kopijama, a drugi rad ostaje', async () => {
    const store = createManuscriptStore({ databaseName: 'katedra-manuscripts-test' })
    const mine = createManuscript({ projectId: 'project-1', title: 'Moj', workType: 's' })
    const other = createManuscript({ projectId: 'project-2', title: 'Drugi', workType: 's' })
    for (const item of [mine, other]) { await store.save(item); await store.snapshot(item, 'kopija') }

    const removed = await store.remove('project-1')

    expect(removed.length).toBeGreaterThanOrEqual(2)
    expect(removed.every((item) => item.projectId === 'project-1')).toBe(true)
    expect(await store.load('project-1')).toBeNull()
    expect(await store.listSnapshots('project-1')).toEqual([])
    expect(await store.load('project-2')).toEqual(other)
    expect(await store.listSnapshots('project-2')).toHaveLength(1)
    store.close()
  })

  it('ignores malformed stored data instead of returning it to the workspace', async () => {
    const store = createManuscriptStore({ databaseName: 'katedra-manuscripts-test' })
    const manuscript = createManuscript({ projectId: 'project-1', workType: 's' })
    await store.save({ ...manuscript, sections: null as never })

    const loaded = await store.load('project-1')
    store.close()
    expect(loaded).toBeNull()
  })

  it('keeps only the newest twenty snapshots per project', async () => {
    const store = createManuscriptStore({ databaseName: 'katedra-manuscripts-test' })
    const manuscript = createManuscript({
      projectId: 'project-1',
      title: 'Testni rad',
      workType: 's',
      now: '2026-08-13T12:00:00.000Z',
    })

    for (let index = 0; index < 22; index += 1) {
      await store.snapshot({
        ...manuscript,
        updatedAt: `2026-08-13T12:00:${String(index).padStart(2, '0')}.000Z`,
      }, `snapshot-${index}`)
    }

    const snapshots = await store.listSnapshots('project-1')
    expect(snapshots).toHaveLength(20)
    expect(snapshots[0].reason).toBe('snapshot-21')
    expect(snapshots.at(-1)?.reason).toBe('snapshot-2')
    store.close()
  })
})

const DB = 'katedra-manuscripts-test'
const written = (manuscript: ManuscriptV1, text: string, updatedAt = '2026-08-13T13:00:00.000Z'): ManuscriptV1 => ({
  ...manuscript, updatedAt, sections: manuscript.sections.map((section, index) => index === 0 ? { ...section, content: plainTextDocument(text), updatedAt } : section),
})

describe('isti rad u dvije kartice', () => {
  const base = createManuscript({ projectId: 'project-1', title: 'Rad', workType: 's', now: '2026-08-13T12:00:00.000Z' })
  const stores: Array<ReturnType<typeof createManuscriptStore>> = []
  const tab = () => { const store = createManuscriptStore({ databaseName: DB }); stores.push(store); return store }
  const twoTabs = async () => {
    const [a, b] = [tab(), tab()]
    await a.save(base)
    await a.load('project-1')
    await b.load('project-1')
    return { a, b }
  }

  beforeEach(async () => {
    await new Promise<void>((resolve) => { const request = indexedDB.deleteDatabase(DB); request.onsuccess = request.onerror = request.onblocked = () => resolve() })
  })
  afterEach(() => { stores.splice(0).forEach((store) => store.close()); vi.restoreAllMocks() })

  it('druga kartica s vlastitim izmjenama ne prepisuje prvu, nego javlja sukob', async () => {
    const { a, b } = await twoTabs()
    const first = written(base, 'Napisano u prvoj.')
    expect(await a.save(first)).toEqual({ status: 'saved' })
    expect(await b.save(written(base, 'Napisano u drugoj.'))).toEqual({ status: 'conflict', stored: first })
    expect(await tab().load('project-1')).toEqual(first)
    // Negativna kontrola: ista kartica smije spremati redom, bez sukoba.
    expect(await a.save(written(base, 'Napisano u prvoj, dalje.'))).toEqual({ status: 'saved' })
  })

  it('istodobno spremanje: jedna prolazi, druga dobiva sukob', async () => {
    const { a, b } = await twoTabs()
    const outcomes = await Promise.all([a.save(written(base, 'A')), b.save(written(base, 'B'))])
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['conflict', 'saved'])
  })

  it('kartica bez svojih izmjena dobiva noviju verziju, a ne sukob', async () => {
    const { a, b } = await twoTabs()
    const first = written(base, 'Napisano u prvoj.')
    await a.save(first)
    const onlyLooked = { ...base, activeSectionId: base.sections[1].id, updatedAt: '2026-08-13T14:00:00.000Z' }
    expect(await b.check(onlyLooked)).toEqual({ status: 'outdated', stored: first })
    expect(await b.save(onlyLooked)).toEqual({ status: 'outdated', stored: first })
    // Nakon učitavanja te verzije kartica opet normalno piše.
    expect(await b.save(first)).toEqual({ status: 'saved' })
    expect(await b.save(written(base, 'Nastavak u drugoj.'))).toEqual({ status: 'saved' })
  })

  it('otvaranje druge sekcije u jednoj kartici ne stvara sukob u drugoj', async () => {
    const { a, b } = await twoTabs()
    await b.save({ ...base, activeSectionId: base.sections[1].id, updatedAt: '2026-08-13T14:00:00.000Z' })
    expect(await a.save(written(base, 'Napisano u prvoj.'))).toEqual({ status: 'saved' })
  })

  it('potvrda vrijedi samo za verziju koju je student vidio', async () => {
    const { a, b } = await twoTabs()
    const first = written(base, 'Napisano u prvoj.')
    await a.save(first)
    const mine = written(base, 'Napisano u drugoj.')
    await b.save(mine)
    b.acknowledge(first)
    await a.save(written(base, 'Prva je pisala dalje.'))
    expect((await b.save(mine)).status).toBe('conflict')
    b.acknowledge(written(base, 'Prva je pisala dalje.'))
    expect(await b.save(mine)).toEqual({ status: 'saved' })
  })

  it('kartica koja nije uspjela učitati rad ne prepisuje spremljeni', async () => {
    await tab().save(written(base, 'Napisano prije.'))
    expect((await tab().save(base)).status).toBe('conflict')
  })

  it('kartica koja se zatvara u sukobu ostavlja svoju verziju kao kopiju', async () => {
    const { a, b } = await twoTabs()
    await a.save(written(base, 'Napisano u prvoj.'))
    const mine = written(base, 'Napisano u drugoj.')
    await b.save(mine)
    expect(await b.listSnapshots('project-1')).toHaveLength(0)
    await b.save(mine, { keepCopy: 'Izmjene iz zatvorene kartice' })
    expect((await b.listSnapshots('project-1')).map((entry) => [entry.reason, entry.manuscript])).toEqual([['Izmjene iz zatvorene kartice', mine]])
  })

  it('zadnje rečenice pri zatvaranju nastavljaju rad kad ga nitko drugi nije mijenjao', async () => {
    const { b } = await twoTabs()
    const mine = written(base, 'Zadnja rečenica.')
    await b.leave(mine)
    expect(await tab().load('project-1')).toEqual(mine)
    expect(await tab().listSnapshots('project-1')).toHaveLength(0)
    // Bez izmjena nema ni zapisa; spremanje koje je ipak dovršeno za sobom briše zapis.
    const next = tab()
    await next.load('project-1')
    await next.leave(mine)
    expect(await next.listSnapshots('project-1')).toHaveLength(0)
    await next.leave(written(base, 'Dalje.'))
    expect(await next.save(written(base, 'Dalje.'))).toEqual({ status: 'saved' })
    expect(await next.listSnapshots('project-1')).toHaveLength(0)
  })

  describe('preglednik koji pri zatvaranju ne dovrši upis u IndexedDB (Safari)', () => {
    const memory = new Map<string, string>()
    const local = new Proxy({
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, value) },
      removeItem: (key: string) => { memory.delete(key) },
    }, { ownKeys: () => [...memory.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) })
    beforeEach(() => { memory.clear(); vi.stubGlobal('window', { localStorage: local }) })
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
    /** Zatvaranje prije nego što baza primi zapis: transakcija se nikad ne potvrdi. */
    const closeEarly = async (store: ReturnType<typeof tab>, value: ManuscriptV1) => {
      const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore) { this.transaction.abort(); return {} as IDBRequest<IDBValidKey> })
      await store.leave(value).catch(() => undefined)
      put.mockRestore()
    }

    it('zadnje rečenice ipak nastavljaju rad, a zapis se zatim briše', async () => {
      const { b } = await twoTabs()
      const mine = written(base, 'Napisano netom prije osvježavanja.')
      await closeEarly(b, mine)
      expect(memory.size).toBe(1)
      expect(await tab().load('project-1')).toEqual(mine)
      expect(memory.size).toBe(0)
      expect(await tab().listSnapshots('project-1')).toHaveLength(0)
    })

    it('noviju verziju iz druge kartice ne prepisuju, nego ostaju kao kopija', async () => {
      const { a, b } = await twoTabs()
      const theirs = written(base, 'Napisano u prvoj.')
      await closeEarly(b, written(base, 'Napisano u drugoj.'))
      await a.save(theirs)
      const next = tab()
      expect(await next.load('project-1')).toEqual(theirs)
      expect((await next.listSnapshots('project-1')).map((entry) => entry.manuscript)).toEqual([written(base, 'Napisano u drugoj.')])
    })

    it('dovršen upis, kasnije spremanje i uklanjanje rada ne ostavljaju zapis', async () => {
      const { b } = await twoTabs()
      await b.leave(written(base, 'Potvrđeno.'))
      expect(memory.size).toBe(0)
      await closeEarly(b, written(base, 'Stranica je ostala živa.'))
      expect(memory.size).toBe(1)
      await b.save(written(base, 'Stranica je ostala živa.'))
      expect(memory.size).toBe(0)
      await closeEarly(b, written(base, 'Rad se uklanja.'))
      await b.remove('project-1')
      expect(memory.size).toBe(0)
    })

    it('puna mala pohrana ne prekida redoviti zapis', async () => {
      const { b } = await twoTabs()
      vi.spyOn(memory, 'set').mockImplementation(() => { throw new DOMException('puno', 'QuotaExceededError') })
      const mine = written(base, 'Stane samo u bazu.')
      await b.leave(mine)
      expect(await tab().load('project-1')).toEqual(mine)
    })
  })

  it('zadnje rečenice zatvorene kartice ne prepisuju noviju verziju iz druge, nego ostaju kao kopija', async () => {
    const { a, b } = await twoTabs()
    const theirs = written(base, 'Napisano u prvoj.')
    await a.save(theirs)
    await b.leave(written(base, 'Napisano u drugoj.'))
    const next = tab()
    expect(await next.load('project-1')).toEqual(theirs)
    await next.load('project-1')
    expect((await next.listSnapshots('project-1')).map((entry) => [entry.reason, entry.leaving, entry.manuscript])).toEqual([[CLOSED_TAB_COPY, undefined, written(base, 'Napisano u drugoj.')]])
  })

  it('spremanje prekinuto zatvaranjem ne računa se kao spremljeno', async () => {
    const { b } = await twoTabs()
    const mine = written(base, 'U zraku.')
    const saving = b.save(mine)
    await b.leave(mine)
    await saving
    expect(await tab().load('project-1')).toEqual(mine)
    expect(await tab().listSnapshots('project-1')).toHaveLength(0)
  })

  it('zapis koji se ne može otvoriti ostaje kao kopija kad se spremi novi', async () => {
    const broken = { ...base, sections: null as never }
    await tab().save(broken)
    const next = tab()
    expect(await next.load('project-1')).toBeNull()
    expect(await next.save(base)).toEqual({ status: 'saved' })
    expect((await next.listSnapshots('project-1')).map((entry) => entry.manuscript)).toEqual([broken])
    // Negativna kontrola: sljedeće spremanje ispravnog rada ne stvara nove kopije.
    await next.save(written(base, 'Dalje.'))
    expect(await next.listSnapshots('project-1')).toHaveLength(1)
  })

  it.each([['prazna sekcija u popisu', [null]], ['bez popisa', null]])('oštećen zapis (%s) ne ruši učitavanje ni spremanje, nego ostaje kao kopija', async (id, sections) => {
    const store = createManuscriptStore()
    const manuscript = createManuscript({ projectId: id, workType: 'z', title: 'Novi' })
    await store.save(manuscript)
    const db = await new Promise<IDBDatabase>((resolve) => { const request = indexedDB.open('katedra-manuscripts', 1); request.onsuccess = () => resolve(request.result) })
    const broken = { ...manuscript, title: 7, sections }
    await new Promise((resolve) => { const transaction = db.transaction('manuscripts', 'readwrite'); transaction.objectStore('manuscripts').put(broken); transaction.oncomplete = resolve })
    db.close()
    const reopened = createManuscriptStore()
    expect(await reopened.load(id)).toBeNull()
    expect((await reopened.list()).find((item) => item.projectId === id)?.title).toBe('Rad bez naslova')
    expect(await reopened.raw(id)).toEqual(broken)
    expect(await reopened.save(manuscript)).toEqual({ status: 'saved' })
    expect((await reopened.listSnapshots(id)).map((copy) => copy.manuscript)).toEqual([broken])
    expect(await reopened.load(id)).toEqual(manuscript)
    store.close(); reopened.close()
  })

  it('učitavanje koje kasni ne dopušta praznom radu da prepiše pravi tekst', async () => {
    const real = { ...createManuscript({ projectId: 'spor', workType: 'z', title: 'Pravi tekst' }) }
    const seed = createManuscriptStore()
    await seed.save(real)
    seed.close()
    const slow = () => {
      const store = createManuscriptStore()
      return { ...store, load: async (projectId: string) => { await new Promise((resolve) => setTimeout(resolve, 60)); return store.load(projectId) } }
    }
    const opened = await openStoredManuscript('spor', 10, slow)
    expect([opened.manuscript, opened.failed]).toEqual([null, true])
    expect(await opened.late).toEqual(real)
    const empty = createManuscript({ projectId: 'spor', workType: 'z' })
    expect(await opened.store.save(empty)).toMatchObject({ status: 'conflict', stored: { title: 'Pravi tekst' } })
    // Tek kad kartica stvarno preuzme zakašnjeli tekst, njegove izmjene smiju ga nastaviti.
    opened.store.acknowledge(real)
    expect(await opened.store.save({ ...real, title: 'Pravi tekst, dopunjen' })).toEqual({ status: 'saved' })
    opened.store.close()
    const quick = await openStoredManuscript('spor', 2_000)
    expect([quick.manuscript?.title, quick.failed, quick.late]).toEqual(['Pravi tekst, dopunjen', false, null])
    quick.store.close()
  })

  it('neuspio zapis javlja razlog i ne pamti se kao spremljen', async () => {
    const { a } = await twoTabs()
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('puno', 'QuotaExceededError') })
    const error = await a.save(written(base, 'Ne stane.')).catch((reason: unknown) => reason)
    expect(storageIssue(error)).toBe('full')
    put.mockRestore()
    expect(await a.load('project-1')).toEqual(base)
    expect(await a.save(written(base, 'Sada stane.'))).toEqual({ status: 'saved' })
  })

  it('neuspjelo otvaranje baze ne gasi spremanje zauvijek', async () => {
    const store = tab()
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new DOMException('zabranjeno', 'SecurityError') })
    expect(storageIssue(await store.save(base).catch((reason: unknown) => reason))).toBe('unavailable')
    open.mockRestore()
    expect(await store.save(base)).toEqual({ status: 'saved' })
  })

  it('revizija ovisi o sadržaju, ne o vremenu i otvorenoj sekciji', () => {
    expect(manuscriptRevision({ ...base, updatedAt: 'x', activeSectionId: 'y' })).toBe(manuscriptRevision(base))
    expect(manuscriptRevision({ ...base, title: 'Drugi naslov' })).not.toBe(manuscriptRevision(base))
  })

  it('kopija starije verzije ne ispada čim je spremljena, a povremene imaju svoju granicu', async () => {
    const store = tab()
    for (let index = 0; index < 20; index += 1) await store.snapshot(written(base, `v${index}`, `2026-08-13T15:00:${String(index).padStart(2, '0')}.000Z`), `v${index}`)
    await store.snapshot(written(base, 'stara', '2026-01-01T00:00:00.000Z'), 'Prije učitavanja novije')
    expect((await store.listSnapshots('project-1')).some((entry) => entry.reason === 'Prije učitavanja novije')).toBe(true)
    await store.snapshot(written(base, 'velika'), 'Automatska kopija', { auto: true })
    await store.snapshot(written(base, 'velika, odmah zatim'), 'Automatska kopija', { auto: true })
    const all = await store.listSnapshots('project-1')
    expect(all.filter((entry) => entry.auto)).toHaveLength(1)
    expect(all.filter((entry) => !entry.auto)).toHaveLength(20)
  })
})
