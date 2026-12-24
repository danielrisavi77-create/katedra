import type { AiLedgerEntry } from './ai-ledger'
import { anchorStatus, type MentorTaskV1 } from './mentor-feedback'
import { documentText } from './model'
import { countTags, dayKey, retag, wordsOf, type OriginState, type OriginTag, type OriginTotals } from './origin-log'
import { sourceProvenance } from './source-provenance'
import type { ManuscriptSourceV1, ManuscriptV1 } from './types'
import type { ManuscriptVersion, VersionHistoryStatus } from './versions-history'

/**
 * Izvještaj "Kako je rad nastajao": samo slaže ono što je zabilježeno na uređaju. Ništa ne procjenjuje; gdje zapisa
 * nema, piše "nije zabilježeno". Nije dokaz autorstva. Udio Katedre je uvijek u rezultatu i nema opcije koja ga miče.
 */
export const NOT_RECORDED = 'nije zabilježeno'

export type OriginVerdict = 'prazno' | 'katedra_vecina' | 'mozda_vecina' | 'nije_vecina'
export interface OriginRow extends OriginTotals { id: string; title: string; total: number }
export interface OriginDay { day: string; items: string[] }
export interface OriginReport {
  verdict: OriginVerdict
  headline: string
  totals: OriginTotals & { total: number }
  sections: OriginRow[]
  paragraphs: { katedra: number; revised: number; student: number; unknown: number; total: number }
  accepted: { count: number; words: number }
  days: OriginDay[]
  sources: Array<{ id: string; title: string; origin: string; added: string }>
  mentor: Array<{ id: string; text: string; status: string; added: string; anchor: string | null }>
  gaps: string[]
}

export interface OriginReportInput {
  manuscript: ManuscriptV1
  origin: OriginState | null
  versions: readonly ManuscriptVersion[]
  versionStatus: VersionHistoryStatus
  aiEntries: readonly AiLedgerEntry[]
  aiStatus: string
  /** Dio evidencije nije sačuvan (granica, oštećen redak ili neuspjelo spremanje). */
  aiIncomplete?: boolean
  log: ReadonlyArray<{ occurredAt: string; action: string; sectionId: string }>
  tasks: readonly MentorTaskV1[]
}

/** "1 riječ", "2 riječi", "21 riječ"; `few` za 2 do 4, `many` za ostalo. */
export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10
  const mod100 = count % 100
  const noun = mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many
  return `${count.toLocaleString('hr-HR')} ${noun}`
}
const wordCount = (count: number) => plural(count, 'riječ', 'riječi', 'riječi')

/** Postotak bez uljepšavanja: mali udio nije 0 %, a gotovo sve nije 100 %. */
export function share(part: number, total: number): string {
  if (!total || !part) return '0\u00a0%'
  if (part === total) return '100\u00a0%'
  const value = part / total * 100
  return value < 1 ? 'manje od 1\u00a0%' : value > 99 ? 'više od 99\u00a0%' : `${Math.round(value)}\u00a0%`
}

const ACTION_LABEL: Record<string, string> = {
  question: 'odgovor na pitanje', draft: 'nacrt teksta', expand: 'proširenje', shorten: 'skraćivanje', improve: 'poboljšanje', review: 'pregled', mentor: 'mentorski savjet', coach: 'savjet', next: 'sljedeći korak',
  'AI poglavlje (rad uživo)': 'poglavlje iz pisanja uživo', 'Verificirani agenticni rezultat': 'poglavlje iz Radionice',
}
const actionLabel = (action: string) => ACTION_LABEL[action] ?? action
/** Stavke dnevnika koje ne unose tekst u poglavlja. */
const NOT_TEXT = /^(Plan rada|Izvori iz registara|Provjera relevantnosti)/

export function formatDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  return `${date}. ${month}. ${year}.`
}
const dateOf = (iso: string | undefined): string => iso && Number.isFinite(Date.parse(iso)) ? formatDay(dayKey(new Date(iso))) : NOT_RECORDED

function sectionOrigin(section: ManuscriptV1['sections'][number], origin: OriginState | null): { text: string; tags: string } {
  const text = documentText(section.content)
  const words = wordsOf(text)
  if (!origin) return { text, tags: 'U'.repeat(words.length) }
  return { text, tags: retag(origin.sections.get(section.id) ?? { words: [], tags: '' }, words, origin, 'external').tags }
}

function paragraphKinds(text: string, tags: string, into: OriginReport['paragraphs']) {
  let position = 0
  for (const paragraph of text.split(/\n\s*\n/)) {
    const count = wordsOf(paragraph).length
    if (!count) continue
    const own = new Set(tags.slice(position, position + count) as Iterable<OriginTag>)
    position += count
    into.total += 1
    if (own.has('K')) { if (own.size === 1) into.katedra += 1; else into.revised += 1 } else if (own.has('U')) into.unknown += 1
    else into.student += 1
  }
}

function describe(totals: OriginReport['totals']): Pick<OriginReport, 'verdict' | 'headline'> {
  const { katedra, unknown, total } = totals
  if (!total) return { verdict: 'prazno', headline: 'Rad još nema teksta.' }
  if (katedra * 2 > total) return { verdict: 'katedra_vecina', headline: `Većinu ovog teksta napisala je Katedra: ${unknown ? 'najmanje ' : ''}${share(katedra, total)} riječi.` }
  const known = katedra ? `Zabilježeno je da je Katedra napisala ${share(katedra, total)} riječi.` : 'Nije zabilježen nijedan Katedrin prijedlog u sadašnjem tekstu.'
  if (unknown && (katedra + unknown) * 2 >= total) return { verdict: 'mozda_vecina', headline: `Za ${share(unknown, total)} riječi nije zabilježeno kako su nastale, pa je moguće da je većinu napisala Katedra ili netko drugi. ${known}` }
  return { verdict: 'nije_vecina', headline: unknown ? `${known} Za ${share(unknown, total)} riječi nije zabilježeno kako su nastale.` : known }
}

function sourceOrigin(source: ManuscriptSourceV1): string {
  if (source.origin === 'student') return 'unio student'
  if (source.origin !== 'registry') return NOT_RECORDED
  const provenance = sourceProvenance(source)
  return provenance === 'registry' ? 'iz bibliografskog registra, pronašla Katedra' : provenance === 'web' ? 'iz web pretrage, pronašla Katedra' : NOT_RECORDED
}

export function buildOriginReport({ manuscript, origin, versions, versionStatus, aiEntries, aiStatus, aiIncomplete, log, tasks }: OriginReportInput): OriginReport {
  const sum: OriginTotals = { katedra: 0, student: 0, unknown: 0 }
  const paragraphs = { katedra: 0, revised: 0, student: 0, unknown: 0, total: 0 }
  const sections = [...manuscript.sections].sort((a, b) => a.order - b.order).map((section): OriginRow => {
    const { text, tags } = sectionOrigin(section, origin)
    paragraphKinds(text, tags, paragraphs)
    countTags(tags, sum)
    return { id: section.id, title: section.title, total: tags.length, ...countTags(tags) }
  })
  const totals = { ...sum, total: sum.katedra + sum.student + sum.unknown }
  const titles = new Map(manuscript.sections.map((section) => [section.id, section.title]))

  const days = new Map<string, string[]>()
  const add = (day: string, item: string) => days.set(day, [...(days.get(day) ?? []), item])
  const addAt = (iso: string, item: string) => { if (Number.isFinite(Date.parse(iso))) add(dayKey(new Date(iso)), item) }

  addAt(manuscript.createdAt, 'Projekt otvoren')
  if (origin) addAt(origin.startedAt, origin.fromEmpty ? 'Početak bilježenja, rad je bio prazan' : 'Početak bilježenja, rad je već imao sadržaj')
  const acceptances = origin?.events.filter((event) => event.kind === 'katedra') ?? []
  const accepted = { count: 0, words: 0 }
  for (const event of origin?.events ?? []) {
    if (event.kind === 'katedra') {
      accepted.count += 1
      accepted.words += event.words
      addAt(event.at, `Prihvaćen Katedrin tekst (${actionLabel(event.action)}) u poglavlju "${event.title}": ${wordCount(event.words)}`)
    } else if (event.kind === 'izvor_dodan') addAt(event.at, `Dodan izvor: ${event.title}`)
    else if (event.kind === 'izvor_uklonjen') addAt(event.at, `Uklonjen izvor: ${event.title}`)
    else if (event.kind === 'primjedba_dodana') addAt(event.at, `Dodana primjedba mentora: ${event.title}`)
    else if (event.kind === 'primjedba_rijesena') addAt(event.at, `Primjedba označena kao riješena: ${event.title}`)
    else addAt(event.at, `Primjedba ponovno otvorena: ${event.title}`)
  }
  let unmeasured = 0
  for (const entry of log) {
    const at = Date.parse(entry.occurredAt)
    if (NOT_TEXT.test(entry.action)) { addAt(entry.occurredAt, entry.action); continue }
    // Isti prihvat je već gore s brojem riječi.
    if (acceptances.some((event) => event.kind === 'katedra' && event.sectionId === entry.sectionId && Math.abs(Date.parse(event.at) - at) < 5000)) continue
    unmeasured += 1
    addAt(entry.occurredAt, `Prihvaćen Katedrin tekst (${actionLabel(entry.action)}) u poglavlju "${titles.get(entry.sectionId) ?? 'koje više ne postoji'}": broj riječi nije zabilježen`)
  }
  const requests = new Map<string, AiLedgerEntry[]>()
  for (const entry of aiEntries) { const day = dayKey(new Date(entry.requestedAt)); requests.set(day, [...(requests.get(day) ?? []), entry]) }
  for (const [day, entries] of requests) {
    const decided = (decision: AiLedgerEntry['decision']) => entries.filter((entry) => entry.decision === decision).length
    add(day, `Zahtjevi Katedri: ${entries.length} (prihvaćeno ${decided('accepted')}, odbijeno ${decided('rejected')}, odloženo ${decided('discarded')}, bez zabilježene odluke ${decided('none')})`)
  }
  for (const version of versions) addAt(version.createdAt, `Spremljena verzija "${version.label}": ${wordCount(version.wordCount)}`)
  for (const [day, value] of origin?.days ?? []) {
    add(day, `Na kraju dana ${wordCount(value.katedra + value.student + value.unknown)}: Katedra ${value.katedra}, student ${value.student}, ${NOT_RECORDED} ${value.unknown}`)
  }

  const gaps: string[] = []
  if (!origin) gaps.push('Podrijetlo teksta nije zabilježeno na ovom uređaju.')
  else {
    if (!origin.fromEmpty) gaps.push(`Tko je napisao tekst prije ${dateOf(origin.startedAt)} nije zabilježeno.`)
    if (!origin.saved) gaps.push('Bilješka o podrijetlu nije se mogla spremiti na uređaj, pa može biti nepotpuna.')
    if (origin.eventsDropped) gaps.push('Najstariji događaji nisu sačuvani.')
  }
  if (unmeasured) gaps.push(`Katedrin tekst prihvaćen je još ${plural(unmeasured, 'put', 'puta', 'puta')} bez zabilježenog broja riječi. Koliko ga je ostalo u radu nije zabilježeno.`)
  if (versionStatus !== 'available') gaps.push('Povijest verzija nije dostupna.')
  else gaps.push('Čuva se najviše 15 zadnjih verzija. Starije nisu sačuvane.')
  if (aiStatus !== 'available') gaps.push('Evidencija zahtjeva Katedri nije dostupna.')
  else if (aiIncomplete) gaps.push('Dio zahtjeva Katedri nije sačuvan u evidenciji.')
  gaps.push('Rad na drugom uređaju ili u Wordu nije zabilježen.')

  return {
    ...describe(totals), totals, sections, paragraphs, accepted, gaps,
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, items]) => ({ day, items })),
    sources: manuscript.sources.map((source) => ({ id: source.id, title: source.title, origin: sourceOrigin(source), added: dateOf(origin?.sources.get(source.id)?.addedAt) })),
    mentor: tasks.map((task) => {
      const known = origin?.tasks.get(task.id)
      const anchor = anchorStatus(manuscript, task)
      return {
        id: task.id, text: task.text, added: dateOf(known?.addedAt),
        status: task.done ? `student označio riješenim, datum: ${dateOf(known?.doneAt)}` : 'otvoreno',
        anchor: anchor === 'izmijenjeno' ? 'tekst na koji se odnosi više nije isti' : anchor === 'nepromijenjeno' ? 'tekst na koji se odnosi nije mijenjan' : null,
      }
    }),
  }
}
