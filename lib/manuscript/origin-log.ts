import { documentText } from './model'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'

/**
 * Bilješka o podrijetlu teksta, riječ po riječ, samo na ovom uređaju (localStorage).
 *
 * Svaka riječ rukopisa nosi jednu oznaku:
 *   K  ušla je iz prihvaćenog Katedrinog prijedloga i nije mijenjana;
 *   S  student ju je upisao ili prepravio u uređivaču;
 *   U  nije zabilježeno (zalijepljeno, uvezeno, izdiktirano, sinkronizirano ili napisano prije početka praćenja).
 *
 * Pravilo sumnje: nepoznato je uvijek U, nikad S. Tekst koji se poklapa s Katedrinim prijedlogom (pet riječi zaredom)
 * je K i kad ga student zalijepi, vrati iz verzije ili prepiše. Bilješka nije dokaz autorstva: ne zna je li upisani
 * tekst prepisan s drugog mjesta, a podaci u pregledniku mogu se mijenjati i brisati.
 */
export type OriginTag = 'K' | 'S' | 'U'
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
type SectionOrigin = { words: string[]; tags: string }

export type OriginEvent = { id: string; at: string } & (
  | { kind: 'katedra'; sectionId: string; title: string; action: string; words: number }
  | { kind: 'izvor_dodan' | 'izvor_uklonjen'; title: string }
  | { kind: 'primjedba_dodana' | 'primjedba_rijesena' | 'primjedba_otvorena'; title: string }
)
type NewOriginEvent = OriginEvent extends infer E ? E extends OriginEvent ? Omit<E, 'id' | 'at'> : never : never

export interface OriginTotals { katedra: number; student: number; unknown: number }

export interface OriginState {
  projectId: string
  startedAt: string
  /** Rukopis je na početku praćenja bio prazan, pa je zabilježen od prve riječi. */
  fromEmpty: boolean
  sections: Map<string, SectionOrigin>
  /** Sažeci (hash) nizova od pet riječi iz Katedrinih prijedloga i iz teksta koji je student upisao pa izrezao. */
  katedra: Set<string>
  typed: Set<string>
  events: OriginEvent[]
  eventsDropped: boolean
  /** Stanje teksta na kraju svakog dana (lokalni datum). */
  days: Map<string, OriginTotals>
  sources: Map<string, { title: string; addedAt?: string }>
  tasks: Map<string, { done: boolean; addedAt?: string; doneAt?: string }>
  saved: boolean
}

export const ORIGIN_NGRAM = 5
const MAX_TYPED_WORDS = 3
const MAX_TYPED_CHARS = 40
const MAX_EVENTS = 400
const MAX_KATEDRA = 60_000
const MAX_TYPED = 10_000
export const originLogKey = (projectId: string) => `katedra_origin_log_v1:${projectId}`

export const wordsOf = (text: string): string[] => text.split(/\s+/u).filter(Boolean)
const fold = (word: string): string => word.toLocaleLowerCase('hr').replace(/[^\p{L}\p{N}]/gu, '')

function hash(value: string): string {
  let result = 2166136261
  for (let index = 0; index < value.length; index += 1) result = Math.imul(result ^ value.charCodeAt(index), 16777619)
  return (result >>> 0).toString(36)
}

/** Hash niza od pet riječi na svakom početku; bez interpunkcije i velikih slova. */
function grams(words: readonly string[]): string[] {
  const folded = words.map(fold)
  const result: string[] = []
  for (let index = 0; index + ORIGIN_NGRAM <= folded.length; index += 1) result.push(hash(folded.slice(index, index + ORIGIN_NGRAM).join(' ')))
  return result
}

type RetagMode = 'typed' | 'katedra' | 'external'

/** Oznake nakon jedne promjene. Dirano je samo područje između zajedničkog početka i kraja. */
export function retag(previous: SectionOrigin, next: string[], known: Pick<OriginState, 'katedra' | 'typed'>, mode: RetagMode): SectionOrigin {
  const old = previous.words
  let start = 0
  while (start < old.length && start < next.length && old[start] === next[start]) start += 1
  let tail = 0
  while (tail < old.length - start && tail < next.length - start && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1
  const end = next.length - tail
  const inserted = next.slice(start, end)
  const removed = old.slice(start, old.length - tail)
  const small = inserted.length <= MAX_TYPED_WORDS && inserted.join(' ').length - removed.join(' ').length <= MAX_TYPED_CHARS
  const fallback: OriginTag = mode === 'katedra' ? 'K' : mode === 'typed' && small ? 'S' : 'U'
  const tags: string[] = inserted.map(() => fallback)

  const from = Math.max(0, start - ORIGIN_NGRAM + 1)
  const windows = grams(next.slice(from, Math.min(next.length, end + ORIGIN_NGRAM - 1)))
  const paint = (window: number, tagAt: (offset: number, current: string) => string) => {
    for (let offset = 0; offset < ORIGIN_NGRAM; offset += 1) {
      const target = from + window + offset - start
      if (target >= 0 && target < tags.length) tags[target] = tagAt(offset, tags[target])
    }
  }
  if (inserted.length && removed.length >= ORIGIN_NGRAM) {
    // Rečenice koje su i prije bile na ovom mjestu zadržavaju svoje oznake (Katedra je popravila samo dio odlomka).
    const before = new Map<string, string>()
    grams(removed).forEach((gram, index) => { if (!before.has(gram)) before.set(gram, previous.tags.slice(start + index, start + index + ORIGIN_NGRAM)) })
    windows.forEach((gram, window) => { const kept = before.get(gram); if (kept) paint(window, (offset) => kept[offset]) })
  }
  windows.forEach((gram, window) => { if (known.typed.has(gram)) paint(window, (_offset, current) => current === 'U' ? 'S' : current) })
  const result = [...previous.tags.slice(0, start), ...tags, ...previous.tags.slice(old.length - tail)]
  // Katedrin niz je Katedrin u cijelosti, i kad ga student prepisuje riječ po riječ.
  windows.forEach((gram, window) => { if (known.katedra.has(gram)) result.fill('K', from + window, from + window + ORIGIN_NGRAM) })
  return { words: next, tags: result.join('') }
}

/** Nizovi koje je student upisao i nakon toga izrezao: premještanje vlastitog odlomka ne briše njegovo podrijetlo. */
function rememberTyped(state: OriginState, previous: SectionOrigin, next: readonly string[]) {
  if (previous.words.length - next.length < ORIGIN_NGRAM) return
  const kept = new Set(grams(next))
  grams(previous.words).forEach((gram, index) => {
    if (!kept.has(gram) && previous.tags.slice(index, index + ORIGIN_NGRAM) === 'SSSSS') state.typed.add(gram)
  })
  trim(state.typed, MAX_TYPED)
}

function trim(set: Set<string>, limit: number) {
  for (const value of set) { if (set.size <= limit) return; set.delete(value) }
}

export function originTotals(state: Pick<OriginState, 'sections'>): OriginTotals {
  const totals: OriginTotals = { katedra: 0, student: 0, unknown: 0 }
  for (const { tags } of state.sections.values()) countTags(tags, totals)
  return totals
}

export function countTags(tags: string, into: OriginTotals = { katedra: 0, student: 0, unknown: 0 }): OriginTotals {
  for (const tag of tags) { if (tag === 'K') into.katedra += 1; else if (tag === 'S') into.student += 1; else into.unknown += 1 }
  return into
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// ---------------------------------------------------------------- pohrana

const encodeTags = (tags: string): string => tags.replace(/(.)\1*/g, (run) => `${run[0]}${run.length}`)
const decodeTags = (value: string): string => value.replace(/([KSU])(\d+)/g, (_match, tag: string, count: string) => tag.repeat(Math.min(Number(count), 500_000)))

export function serializeOrigin(state: OriginState): string {
  return JSON.stringify({
    schemaVersion: 1, projectId: state.projectId, startedAt: state.startedAt, fromEmpty: state.fromEmpty,
    sections: [...state.sections].map(([id, section]) => [id, section.words.join(' '), encodeTags(section.tags)]),
    katedra: [...state.katedra].join(','), typed: [...state.typed].join(','),
    events: state.events, eventsDropped: state.eventsDropped,
    days: [...state.days], sources: [...state.sources], tasks: [...state.tasks],
  })
}

const EVENT_KINDS = new Set(['katedra', 'izvor_dodan', 'izvor_uklonjen', 'primjedba_dodana', 'primjedba_rijesena', 'primjedba_otvorena'])
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value))
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const pairs = (value: unknown): Array<[string, Record<string, unknown>]> => (Array.isArray(value) ? value : [])
  .filter((entry): entry is [string, Record<string, unknown>] => Array.isArray(entry) && typeof entry[0] === 'string' && Boolean(entry[1]) && typeof entry[1] === 'object')

/** Neispravan zapis se ne pogađa: bez njega je podrijetlo nepoznato. */
export function parseOrigin(raw: string | null, projectId: string): OriginState | null {
  if (!raw) return null
  try {
    const body = JSON.parse(raw) as Record<string, unknown>
    if (body?.schemaVersion !== 1 || body.projectId !== projectId || !isDate(body.startedAt) || !Array.isArray(body.sections)) return null
    const sections = new Map<string, SectionOrigin>()
    for (const entry of body.sections as unknown[]) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string' || typeof entry[2] !== 'string') return null
      const words = wordsOf(entry[1])
      const tags = decodeTags(entry[2])
      sections.set(entry[0], { words, tags: tags.length === words.length && /^[KSU]*$/.test(tags) ? tags : 'U'.repeat(words.length) })
    }
    const set = (value: unknown) => new Set(typeof value === 'string' ? value.split(',').filter(Boolean) : [])
    const events = (Array.isArray(body.events) ? body.events as OriginEvent[] : []).filter((event) => event && typeof event.id === 'string' && isDate(event.at)
      && EVENT_KINDS.has(event.kind) && typeof event.title === 'string' && (event.kind !== 'katedra' || (isCount(event.words) && typeof event.action === 'string' && typeof event.sectionId === 'string')))
    return {
      projectId, startedAt: body.startedAt, fromEmpty: body.fromEmpty === true, sections,
      katedra: set(body.katedra), typed: set(body.typed), events, eventsDropped: body.eventsDropped === true,
      days: new Map(pairs(body.days).flatMap(([day, value]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && isCount(value.katedra) && isCount(value.student) && isCount(value.unknown)
        ? [[day, { katedra: value.katedra, student: value.student, unknown: value.unknown }]] : [])),
      sources: new Map(pairs(body.sources).map(([id, value]) => [id, { title: String(value.title ?? ''), ...(isDate(value.addedAt) ? { addedAt: value.addedAt } : {}) }])),
      tasks: new Map(pairs(body.tasks).map(([id, value]) => [id, { done: value.done === true, ...(isDate(value.addedAt) ? { addedAt: value.addedAt } : {}), ...(isDate(value.doneAt) ? { doneAt: value.doneAt } : {}) }])),
      saved: true,
    }
  } catch { return null }
}

function readRaw(storage: StorageLike | null, projectId: string): string | null {
  try { return storage?.getItem(originLogKey(projectId)) ?? null } catch { return null }
}

// ---------------------------------------------------------------- bilježenje

export type OriginTask = { id: string; text: string; done: boolean }

/** Bilježnik jednog projekta. `observe` prima svako novo stanje rukopisa; ostalo su najave što slijedi. */
export function createOriginRecorder(storage: () => StorageLike | null, projectId: string, now: () => Date = () => new Date()) {
  let state = parseOrigin(readRaw(storage(), projectId), projectId)
  let attached = false
  let external = false
  const pending = new Set<string>()
  const seenContent = new Map<string, unknown>()

  const log = (event: NewOriginEvent) => {
    if (!state) return
    const id = globalThis.crypto?.randomUUID?.() || `${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    state.events.push({ ...event, id, at: now().toISOString() } as OriginEvent)
    if (state.events.length > MAX_EVENTS) { state.events.splice(0, state.events.length - MAX_EVENTS); state.eventsDropped = true }
  }

  const trackSources = (sources: readonly ManuscriptSourceV1[], baseline: boolean) => {
    if (!state) return
    const at = now().toISOString()
    const present = new Set(sources.map((source) => source.id))
    for (const source of sources) {
      if (state.sources.has(source.id)) continue
      state.sources.set(source.id, { title: source.title, ...(baseline ? {} : { addedAt: at }) })
      if (!baseline) log({ kind: 'izvor_dodan', title: source.title })
    }
    for (const [id, source] of [...state.sources]) {
      if (present.has(id)) continue
      state.sources.delete(id)
      log({ kind: 'izvor_uklonjen', title: source.title })
    }
  }

  const trackTasks = (tasks: readonly OriginTask[], baseline: boolean) => {
    if (!state) return
    const at = now().toISOString()
    for (const task of tasks) {
      const known = state.tasks.get(task.id)
      if (!known) {
        state.tasks.set(task.id, { done: task.done, ...(baseline ? {} : { addedAt: at }) })
        if (!baseline) log({ kind: 'primjedba_dodana', title: task.text })
      } else if (known.done !== task.done) {
        state.tasks.set(task.id, { done: task.done, ...(known.addedAt ? { addedAt: known.addedAt } : {}), ...(task.done ? { doneAt: at } : {}) })
        log({ kind: task.done ? 'primjedba_rijesena' : 'primjedba_otvorena', title: task.text })
      }
    }
  }

  /** Nizovi koji su već bili studentovi ili nezabilježeni ne postaju Katedrini zato što ih je Katedra ponovila. */
  const learn = (text: string) => {
    if (!state) return
    const own = new Set<string>()
    for (const section of state.sections.values()) grams(section.words).forEach((gram, index) => { if (/[SU]/.test(section.tags.slice(index, index + ORIGIN_NGRAM))) own.add(gram) })
    const offered = grams(wordsOf(text))
    // Niz koji zahvaća zadržanu rečenicu preskače se cijeli, inače bi rubne riječi te rečenice postale Katedrine.
    const kept = new Set<number>()
    offered.forEach((gram, index) => { if (own.has(gram)) for (let offset = 0; offset < ORIGIN_NGRAM; offset += 1) kept.add(index + offset) })
    offered.forEach((gram, index) => { if (!kept.has(index) && !kept.has(index + ORIGIN_NGRAM - 1)) state!.katedra.add(gram) })
    trim(state.katedra, MAX_KATEDRA)
  }

  return {
    observe(manuscript: ManuscriptV1, tasks: readonly OriginTask[] = []) {
      if (manuscript.projectId !== projectId) return
      const first = !state
      if (!state) {
        state = {
          projectId, startedAt: now().toISOString(), fromEmpty: manuscript.sections.every((section) => !documentText(section.content)) && !manuscript.sources.length,
          sections: new Map(), katedra: new Set(), typed: new Set(), events: [], eventsDropped: false, days: new Map(), sources: new Map(), tasks: new Map(), saved: false,
        }
      }
      // Prvi pogled nakon otvaranja: razlika prema zapisu nije nastala pred nama, pa je nepoznata.
      const unseen = !attached || external
      attached = true
      external = false
      const present = new Set(manuscript.sections.map((section) => section.id))
      let textChanged = false
      // Prvo nestali dijelovi, da se tekst premješten u drugo poglavlje prepozna.
      for (const [id, section] of [...state.sections]) if (!present.has(id)) { rememberTyped(state, section, []); state.sections.delete(id); seenContent.delete(id); textChanged = true }
      const changes = manuscript.sections.filter((section) => !seenContent.has(section.id) || seenContent.get(section.id) !== section.content)
        .map((section) => ({ id: section.id, content: section.content, next: wordsOf(documentText(section.content)), previous: state!.sections.get(section.id) ?? { words: [], tags: '' } }))
      for (const change of changes) rememberTyped(state, change.previous, change.next)
      for (const { id, content, next, previous } of changes) {
        seenContent.set(id, content)
        const result = retag(previous, next, state, pending.has(id) ? 'katedra' : unseen ? 'external' : 'typed')
        if (result.words.length !== previous.words.length || result.words.some((word, index) => word !== previous.words[index])) textChanged = true
        state.sections.set(id, result)
      }
      pending.clear()
      trackSources(manuscript.sources, first)
      trackTasks(tasks, first)
      if (textChanged) state.days.set(dayKey(now()), originTotals(state))
    },
    /** Katedrin tekst upravo ulazi u rukopis (prije nego što ga `observe` vidi). */
    accept(section: { id: string; title: string }, text: string, action: string) {
      learn(text)
      pending.add(section.id)
      log({ kind: 'katedra', sectionId: section.id, title: section.title, action, words: wordsOf(text).length })
    },
    /** Katedra je pokazala prijedlog; ako ga student zalijepi umjesto da ga prihvati, i dalje je Katedrin. */
    offer: learn,
    /** Sljedeća promjena dolazi izvana (drugi uređaj, stara verzija, sigurnosna kopija), ne iz pisanja pred nama. */
    expectExternal() { external = true },
    state: () => state,
    save(): boolean {
      if (!state) return false
      const target = storage()
      // Druga kartica: Katedrini nizovi i događaji se spajaju, da nijedna ne izbriše trag druge.
      const stored = parseOrigin(readRaw(target, projectId), projectId)
      if (stored) {
        for (const gram of stored.katedra) state.katedra.add(gram)
        const known = new Set(state.events.map((event) => event.id))
        const missing = stored.events.filter((event) => !known.has(event.id))
        if (missing.length && !state.eventsDropped) state.events = [...state.events, ...missing].sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_EVENTS)
        state.eventsDropped ||= stored.eventsDropped
      }
      try { if (!target) throw new Error('bez pohrane'); target.setItem(originLogKey(projectId), serializeOrigin(state)); state.saved = true } catch { state.saved = false }
      return state.saved
    },
  }
}

export type OriginRecorder = ReturnType<typeof createOriginRecorder>
