import { sectionRole } from '../academic/section-roles'
import { readAiLedger, WHOLE_WORK, type AiLedgerEntry, type AiLedgerSnapshot, type LedgerAction } from './ai-ledger'
import { originLogKey, parseOrigin } from './origin-log'
import { screeningState } from './source-verdict'
import type { ManuscriptV1 } from './types'

/**
 * Izjava o korištenju AI-ja složena iz dnevnika korištenja, bez ijednog AI poziva i bez slanja podataka.
 *
 * Tvrdi samo ono što je zabilježeno ili što je student sam upisao i potvrdio. Sve ostalo ostaje vidljivo prazno
 * mjesto ([DOPUNI: ...] ili [POTVRDI: ...]). Ništa ovdje ne zaustavlja pisanje ni izvoz.
 *
 * Izvori formulacija:
 * - FPZG: Smjernice za uporabu generativne umjetne inteligencije u nastavi i izradi studentskih radova, čl. 9. st. 1.
 *   (alat, svrha, faza rada, ispis razgovora) i čl. 15. (dvije izjave).
 * - ERF: Smjernice za odgovorno korištenje alata umjetne inteligencije (Klasa 011-04/26-01/6), točka 4. (razine) i
 *   Prilog 1. točka 2. (izjave po razinama i završetak svake izjave).
 * - Ostali fakulteti: opći oblik, bez pozivanja na tuđe pravilo.
 */
export type StatementForm = 'fpzg' | 'erf' | 'opci'
export type AiLevel = 0 | 1 | 2 | 3 | 4

export const FPZG_USED = 'Ja, nižepotpisani/a, izjavljujem da sam pri izradi svojeg eseja/završnog/diplomskog rada koristio alate generativne umjetne inteligencije, sukladno Smjernicama za uporabu generativne umjetne inteligencije u nastavi i izradi studentskih radova i da sam pravilno i potpuno dokumentirao/la način, vrste i opseg korištenja tih alata.'
export const FPZG_UNUSED = 'Ja, nižepotpisani/a, izjavljujem da pri izradi svojeg eseja/završnog/diplomskog rada nisam koristio alate generativne umjetne inteligencije.'
export const ERF_UNUSED = 'U izradi ovog rada nisu korišteni alati umjetne inteligencije.'
export const ERF_CLOSING = 'Sav sadržaj provjerio/la sam i preuzimam punu odgovornost za njega. Potvrđujem da je izjava točna i potpuna.'
const GENERAL_UNUSED = 'Pri izradi ovog rada nisam koristio/la alate umjetne inteligencije.'
export const NO_TRANSCRIPT = 'Katedra ne čuva pune upite ni odgovore, pa ispis razgovora s Katedrom ne postoji. Postoji popis zabilježenih koraka (datum, korak, dio rada, model i tvoja odluka), koji se može izvesti.'

export const LEVEL_NAME: Readonly<Record<AiLevel, string>> = {
  0: 'Razina 0, bez korištenja', 1: 'Razina 1, jezična i tehnička podrška', 2: 'Razina 2, podrška ideaciji', 3: 'Razina 3, potpora izradi', 4: 'Razina 4, integrirana uporaba',
}

/** Svrhe vanjskih alata. `level` je najniža razina po ERF točki 4; null kad je Smjernice ne određuju izrijekom. */
export const EXTERNAL_PURPOSES = {
  jezik: { label: 'jezična i tehnička podrška (pravopis, gramatika, oblikovanje)', level: 1 },
  prijevod: { label: 'prevođenje', level: null },
  ideje: { label: 'generiranje početnih ideja i pronalaženje mogućih izvora', level: 2 },
  tekst: { label: 'nacrt ili preoblikovanje teksta', level: 3 },
  podaci: { label: 'obrada podataka', level: 3 },
  drugo: { label: 'druga svrha', level: null },
} as const satisfies Record<string, { label: string; level: AiLevel | null }>
export type ExternalPurpose = keyof typeof EXTERNAL_PURPOSES

export interface ExternalTool { id: string; name: string; version: string; purpose: ExternalPurpose; detail: string; phase: string; transcript: string }
export interface AiStatementInput {
  schemaVersion: 1
  external: ExternalTool[]
  /** Student izričito kaže da drugih alata nije bilo. */
  noExternal: boolean
  unused: boolean
  level: AiLevel | null
  approval: { name: string; date: string; purpose: string; level: string; where: string }
  /** Baze u kojima je student provjerio izvore i prilog u kojem su upiti (ERF, razine 2 i 4). */
  databases: string
  appendix: string
  /** Tvrdnje iz službenog teksta koje može potvrditi samo student. */
  claims: ClaimId[]
  /** Otisak teksta koji je student potvrdio; promjena zapisa ili unosa poništava potvrdu. */
  confirmed: string
}
export const CLAIM_IDS = ['vlastito', 'samostalno', 'izvori', 'tekst', 'dorada', 'zakljucci', 'oznake', 'podaci', 'prilog'] as const
export type ClaimId = typeof CLAIM_IDS[number]

export const emptyStatementInput = (): AiStatementInput => ({
  schemaVersion: 1, external: [], noExternal: false, unused: false, level: null,
  approval: { name: '', date: '', purpose: '', level: '', where: '' }, databases: '', appendix: '', claims: [], confirmed: '',
})

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const text = (value: unknown, max = 300): string => typeof value === 'string' ? value.slice(0, max) : ''

/** Unos iz pohrane ili sigurnosne kopije: samo poznata polja ispravnog oblika. */
export function parseStatementInput(value: unknown): AiStatementInput | null {
  const row = record(value)
  if (row?.schemaVersion !== 1) return null
  const approval = record(row.approval) ?? {}
  return {
    schemaVersion: 1, noExternal: row.noExternal === true, unused: row.unused === true,
    level: [0, 1, 2, 3, 4].includes(row.level as number) ? row.level as AiLevel : null,
    external: (Array.isArray(row.external) ? row.external : []).slice(0, 30).flatMap((item): ExternalTool[] => {
      const tool = record(item)
      if (!tool || typeof tool.id !== 'string' || typeof tool.purpose !== 'string' || !Object.hasOwn(EXTERNAL_PURPOSES, tool.purpose)) return []
      return [{ id: tool.id.slice(0, 100), purpose: tool.purpose as ExternalPurpose, name: text(tool.name), version: text(tool.version), detail: text(tool.detail, 1_000), phase: text(tool.phase), transcript: text(tool.transcript, 1_000) }]
    }),
    approval: { name: text(approval.name), date: text(approval.date), purpose: text(approval.purpose, 1_000), level: text(approval.level), where: text(approval.where) },
    databases: text(row.databases), appendix: text(row.appendix),
    claims: CLAIM_IDS.filter((id) => Array.isArray(row.claims) && row.claims.includes(id)),
    confirmed: text(row.confirmed),
  }
}

type Kind = 'plan' | 'izvori' | 'tekst' | 'prikaz' | 'savjet' | 'provjera' | 'mentor' | 'izjava' | 'obrana' | 'radionica'
const KINDS: Readonly<Record<Kind, { purpose: string; phase: string; level: 2 | 3 }>> = {
  plan: { purpose: 'prijedlog plana i strukture rada', phase: 'planiranje rada', level: 2 },
  izvori: { purpose: 'prijedlog pojmova za pretragu, pronalaženje mogućih izvora i procjena njihove relevantnosti', phase: 'prikupljanje literature', level: 2 },
  tekst: { purpose: 'nacrt ili prerada teksta', phase: 'pisanje i dorada teksta', level: 3 },
  prikaz: { purpose: 'prijedlog dijagrama iz teksta', phase: 'izrada prikaza', level: 3 },
  savjet: { purpose: 'odgovori na pitanja i savjeti', phase: 'izrada rada', level: 2 },
  provjera: { purpose: 'pregled teksta i provjera potpore citata', phase: 'pregled i provjera', level: 2 },
  mentor: { purpose: 'prijepis rukom pisanih primjedbi mentora', phase: 'dorada prema primjedbama', level: 2 },
  izjava: { purpose: 'prijedlog teksta izjave o korištenju AI alata', phase: 'priprema predaje', level: 2 },
  obrana: { purpose: 'nacrt govora i odgovora te vježba obrane', phase: 'priprema obrane', level: 2 },
  radionica: { purpose: 'izrada rada u Radionici', phase: 'izrada rada', level: 3 },
}
const KIND_OF: Readonly<Record<LedgerAction, Kind>> = {
  plan: 'plan', plan_revision: 'plan', source_concepts: 'izvori', source_screen: 'izvori', source_web_search: 'izvori',
  draft: 'tekst', expand: 'tekst', shorten: 'tekst', improve: 'tekst', source_repair: 'tekst', diagram: 'prikaz',
  question: 'savjet', coach: 'savjet', next: 'savjet', mentor: 'savjet', review: 'provjera', citation_check: 'provjera', final_review: 'provjera',
  mentor_photo: 'mentor', ai_statement: 'izjava', defense: 'obrana', workshop: 'radionica',
}
export const LEDGER_ACTION_LABEL: Readonly<Record<LedgerAction, string>> = {
  plan: 'Plan rada', plan_revision: 'Izmjena plana', source_concepts: 'Pojmovi za pretragu izvora', source_screen: 'Provjera relevantnosti izvora', source_web_search: 'Pretraga izvora na webu', source_repair: 'Popravak rečenica uz izvor',
  draft: 'Nacrt teksta', expand: 'Proširenje teksta', shorten: 'Skraćivanje teksta', improve: 'Poboljšanje teksta', diagram: 'Dijagram iz teksta',
  question: 'Odgovor na pitanje', coach: 'Savjet', next: 'Sljedeći korak', mentor: 'Mentorski savjet', review: 'Pregled teksta', citation_check: 'Provjera citata', final_review: 'Završni pregled',
  mentor_photo: 'Prijepis primjedbi s fotografije', ai_statement: 'Prijedlog izjave o AI-ju', defense: 'Priprema obrane', workshop: 'Korak u Radionici',
}

/** Prihvaćen Katedrin tekst iz starijih zapisa (povijest projekta, bilješka o podrijetlu), koji nema red u evidenciji. */
export interface AcceptedRecord { at: string; sectionId: string }

export interface StatementRow { tool: string; purpose: string; phase: string; scope: string; count: string }
export interface AiStatement {
  form: StatementForm
  state: 'korišteno' | 'nije korišteno' | 'neodređeno'
  text: string
  rows: StatementRow[]
  /** Zašto zapis nije potpun; isto piše i u izjavi. */
  gaps: string[]
  warnings: string[]
  /** Razlog zbog kojeg se izjava „nisam koristio/la” ne može dati. */
  unusedBlocked: string | null
  /** Samo ERF: prijedlog razine, najniža razina koju zapis dopušta i obrazloženje. */
  level: { proposed: AiLevel | null; min: AiLevel; reason: string } | null
  claims: Array<{ id: ClaimId; sentence: string; confirmed: boolean }>
  fingerprint: string
  confirmed: boolean
}

/** Neuspio zahtjev bez zabilježenog modela nije dao nikakav odgovor. Prekinut ili nepoznat ishod smatra se korištenjem. */
const isUse = (entry: AiLedgerEntry) => entry.outcome !== 'failed' || Boolean(entry.model)
const todo = (what: string) => `[DOPUNI: ${what}]`
const list = (items: readonly string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} i ${items[items.length - 1]}`
const times = (count: number) => count === 1 ? 'jednom' : `${count} puta`
const day = (iso: string) => { const at = new Date(iso); return Number.isNaN(at.getTime()) ? 'nepoznat datum' : `${at.getDate()}. ${at.getMonth() + 1}. ${at.getFullYear()}.` }
function fingerprintOf(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619)
  return `${value.length}-${(hash >>> 0).toString(36)}`
}

export function statementForm(manuscript: Pick<ManuscriptV1, 'meta'>): StatementForm {
  const id = (manuscript.meta.unitId || manuscript.meta.profileId || '').toLowerCase()
  return /^fpzg(-|$)/.test(id) ? 'fpzg' : /^erf(-|$)/.test(id) ? 'erf' : 'opci'
}

export function buildAiStatement({ manuscript, ledger, accepted = [], input }: { manuscript: ManuscriptV1; ledger: AiLedgerSnapshot; accepted?: readonly AcceptedRecord[]; input: AiStatementInput }): AiStatement {
  const form = statementForm(manuscript)
  const graded = manuscript.workType !== 's'
  const sections = new Map(manuscript.sections.map((section) => [section.id, section]))
  const titleOf = (id: string) => id === WHOLE_WORK ? 'cijeli rad' : sections.get(id)?.title || 'dio koji više nije u radu'
  const used = ledger.entries.filter(isUse)
  // Prihvat koji evidencija već pokazuje (isti dio, prihvaćen prijedlog) ne navodi se dvaput.
  const known = new Set(used.filter((entry) => entry.decision === 'accepted').map((entry) => entry.sectionId))
  const extra = [...new Set(accepted.map((item) => item.sectionId))].filter((id) => !known.has(id))

  // ---- redci: alat, svrha, faza, opseg
  const groups = new Map<string, { tool: string; kind: Kind; entries: AiLedgerEntry[] }>()
  for (const entry of used) {
    const tool = entry.model ? `Katedra (model ${entry.model})` : 'Katedra (model nije poznat)'
    const kind = KIND_OF[entry.action]
    const group = groups.get(`${tool}|${kind}`) ?? { tool, kind, entries: [] }
    group.entries.push(entry)
    groups.set(`${tool}|${kind}`, group)
  }
  const order = Object.keys(KINDS)
  const rows: StatementRow[] = [...groups.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map(({ tool, kind, entries }) => {
    const n = (test: (entry: AiLedgerEntry) => boolean) => entries.filter(test).length
    const parts = ([
      ...(kind === 'tekst' ? [['prihvaćeno', n((e) => e.decision === 'accepted')], ['odbijeno', n((e) => e.decision === 'rejected')], ['odloženo', n((e) => e.decision === 'discarded')], ['bez zabilježene odluke', n((e) => e.outcome === 'completed' && e.decision === 'none')]] : []),
      ['prekinuto', n((e) => e.outcome === 'cancelled')], ['nedovršeno', n((e) => e.outcome === 'failed')], ['nepoznat ishod', n((e) => e.outcome === 'requested')],
    ] as Array<[string, number]>).filter(([, count]) => count > 0).map(([label, count]) => `${label} ${count}`)
    const from = entries.reduce((min, e) => e.requestedAt < min ? e.requestedAt : min, entries[0].requestedAt)
    const to = entries.reduce((max, e) => e.requestedAt > max ? e.requestedAt : max, entries[0].requestedAt)
    return {
      tool, purpose: KINDS[kind].purpose, phase: KINDS[kind].phase,
      scope: list([...new Set(entries.map((entry) => titleOf(entry.sectionId)))]),
      count: `zabilježeno ${times(entries.length)}${parts.length ? ` (${parts.join(', ')})` : ''}, ${day(from) === day(to) ? day(from) : `od ${day(from)} do ${day(to)}`}`,
    }
  })
  if (extra.length) rows.push({ tool: 'Katedra (model nije poznat)', purpose: KINDS.tekst.purpose, phase: KINDS.tekst.phase, scope: list([...new Set(extra.map(titleOf))]), count: 'prihvaćen tekst prema povijesti projekta' })
  for (const tool of input.external) rows.push({
    tool: `${tool.name.trim() || todo('naziv alata')} (${tool.version.trim() || 'verzija nije poznata'})`,
    purpose: tool.purpose === 'drugo' ? tool.detail.trim() || todo('svrha') : EXTERNAL_PURPOSES[tool.purpose].label,
    phase: tool.phase.trim() || todo('faza rada'),
    scope: tool.purpose === 'drugo' ? '' : tool.detail.trim() || todo('u kojem dijelu i kako'),
    count: 'upisao/la student/ica',
  })

  // ---- nepotpun zapis
  const gaps: string[] = []
  if (ledger.status !== 'available') gaps.push('Evidencija Katedre na ovom uređaju nije čitljiva, pa njezini zapisi nisu u izjavi.')
  if (ledger.gaps?.lost) gaps.push('Dio zapisa nije sačuvan: najstariji redci ispali su zbog ograničenja ili su oštećeni.')
  if (ledger.gaps?.failedWrites) gaps.push('Barem jedan korak nije se uspio zapisati.')
  if (ledger.gaps?.legacy && used.length) gaps.push(`${ledger.gaps.fullSince ? `Do ${day(ledger.gaps.fullSince)} evidencija` : 'Evidencija'} nije bilježila plan rada, izvore, provjere i pripremu obrane.`)
  if (extra.length) gaps.push('Za dio prihvaćenog teksta nije zabilježeno koji ga je model napisao.')

  // ---- „nisam koristio/la”
  const unusedBlocked = used.length || extra.length ? 'Zapis pokazuje da si pri izradi ovog rada koristio/la AI u Katedri, pa ta izjava ne bi bila točna.'
    : ledger.gaps?.lost || ledger.gaps?.failedWrites ? 'Dio zapisa o korištenju Katedre nije sačuvan, ali trag pokazuje da je AI korak bio pokrenut.'
    : input.external.length ? 'Upisao/la si vanjski AI alat. Ukloni ga ako ga nisi koristio/la.' : null
  const hasUse = rows.length > 0 || Boolean(unusedBlocked)
  const state: AiStatement['state'] = hasUse ? 'korišteno' : input.unused ? 'nije korišteno' : 'neodređeno'

  // ---- razina (ERF)
  const written = [...new Set([...used.filter((entry) => KIND_OF[entry.action] === 'tekst').map((entry) => entry.sectionId), ...extra])]
  const chapters = manuscript.sections.filter((section) => section.kind === 'chapter' || section.kind === 'conclusion')
  const drafted = chapters.filter((section) => extra.includes(section.id) || used.some((entry) => entry.sectionId === section.id && entry.action === 'draft')).length
  const kinds = new Set(used.map((entry) => KIND_OF[entry.action]))
  const levels = [...[...kinds].map((kind) => KINDS[kind].level), ...(extra.length ? [3] : []), ...input.external.flatMap((tool) => EXTERNAL_PURPOSES[tool.purpose].level ?? [])]
  const min = (levels.length ? Math.max(...levels) : state === 'korišteno' ? 1 : 0) as AiLevel
  const wide = drafted > 0 && drafted * 2 > chapters.length
  const proposed: AiLevel | null = state === 'neodređeno' || (state === 'korišteno' && !levels.length) ? null : wide ? 4 : min
  const reason = state === 'neodređeno' ? 'Nema zapisa iz kojeg bi se razina predložila.'
    : state === 'nije korišteno' ? 'Izjavljuješ da AI nije korišten.'
    : wide ? `Katedra je pisala nacrt za ${drafted} od ${chapters.length} poglavlja, a to je široka upotreba u izradi rada.`
    : min === 3 ? 'Korišten je nacrt ili prerada sadržaja. To ne pripada Razinama 1 i 2.'
    : min === 2 ? 'Zabilježena je pomoć oko plana, izvora, savjeta ili pregleda, bez pisanja teksta. To je više od jezične podrške.'
    : levels.length ? 'Upisana je samo jezična i tehnička podrška.' : 'Smjernice ovu svrhu ne razvrstavaju izrijekom. Odaberi razinu u dogovoru s mentorom ili nastavnikom.'
  const level = form !== 'erf' ? null : { proposed, min, reason }
  // Razina ispod zapisa ne vrijedi ni kad je ranije odabrana.
  const chosen = state === 'nije korišteno' ? 0 : input.level !== null && input.level >= Math.max(min, 1) ? input.level : null

  // ---- tekst
  const claims: AiStatement['claims'] = []
  const claim = (id: ClaimId, sentence: string) => { const confirmed = input.claims.includes(id); claims.push({ id, sentence, confirmed }); return confirmed ? sentence : `[POTVRDI: ${sentence}]` }
  const a = input.approval
  const approvalIn = `${a.where.trim() || todo('prijavi teme ili pisanoj suglasnosti')} ${a.date.trim() || todo('datum')}`
  const tools = [...new Set(rows.map((row) => row.tool))]
  const one = tools.length === 1
  const purposes = [...new Set(rows.map((row) => row.purpose === KINDS.tekst.purpose ? `${row.purpose} (${row.scope})` : row.purpose))].join('; ')
  const lines: string[] = ['IZJAVA O KORIŠTENJU ALATA UMJETNE INTELIGENCIJE', '', `Rad: ${manuscript.title.trim() || todo('naslov rada')}`, '']
  const warnings: string[] = []

  if (state === 'neodređeno') lines.push(todo('u zapisu nema korištenja; izjavi da AI nisi koristio/la ili upiši alate koje jesi'))
  else if (state === 'nije korišteno') lines.push(form === 'fpzg' ? FPZG_UNUSED : form === 'erf' ? ERF_UNUSED : GENERAL_UNUSED)
  else if (form === 'fpzg') lines.push(FPZG_USED)
  else if (form === 'opci') lines.push('Pri izradi ovog rada koristio/la sam alate umjetne inteligencije kako je navedeno u nastavku.')
  else {
    const named = `${one ? 'Alat' : 'Alati'} ${list(tools) || todo('naziv i verzija alata')} ${one ? 'korišten je' : 'korišteni su'}`
    const allowed = graded ? `odobrenjem mentora/ice ${a.name.trim() || todo('ime')} evidentiranim u ${approvalIn}` : `dopuštenjem nastavnika ${a.name.trim() || todo('ime')}`
    const noPersonalData = graded ? [claim('podaci', 'U alat nisu uneseni osobni podaci sudionika ni neobjavljeni sadržaji drugih autora.')] : []
    if (chosen === null) lines.push(`${named} na ${todo(`razina, prijedlog iz zapisa: ${proposed === null ? 'nema' : LEVEL_NAME[proposed]}`)} prema Smjernicama ERF-a, za: ${purposes || todo('svrha')}.`)
    else if (chosen === 1) lines.push([
      `${named} isključivo za jezičnu i tehničku podršku (pravopis, gramatika, oblikovanje), bez utjecaja na sadržaj, u skladu s Razinom 1.`,
      claim('vlastito', 'Sve ideje, analize i zaključci moji su vlastiti.'),
      ...(graded ? [claim('samostalno', 'Istraživački problem, metodologiju, obradu i interpretaciju podataka te zaključke izradio/la sam samostalno, uz mentorsko vodstvo.')] : []),
    ].join(' '))
    else if (chosen === 2) lines.push([
      `${named} u skladu s Razinom 2 i ${allowed} za: ${purposes}.`,
      claim('izvori', `Postojanje i sadržaj svakog izvora provjerio/la sam u bazama ${input.databases.trim() || todo('npr. Hrčak, Scopus')}.`),
      claim('tekst', 'Tekst, analizu i zaključke izradio/la sam samostalno.'),
      ...noPersonalData,
    ].join(' '))
    else if (chosen === 3) {
      const interpretive = written.filter((id) => { const section = sections.get(id); return section && ['rezultati', 'analiza', 'rasprava', 'zakljucak'].includes(sectionRole(section.title, section.kind)) })
      lines.push([
        `${named} u skladu s Razinom 3 i ${allowed} za: ${purposes}.`,
        ...(written.length ? [claim('dorada', 'Nacrte iz alata sadržajno sam doradio/la.')] : []),
        interpretive.length ? `Korišten je i za nacrt ili preradu teksta u dijelovima koji sadrže interpretaciju ili zaključke: ${list(interpretive.map(titleOf))}.` : claim('zakljucci', 'Nije korišten za interpretaciju rezultata i zaključke.'),
        claim('oznake', 'Dijelovi nastali uz pomoć UI-ja označeni su pri prvom spominjanju i opisani u potpoglavlju „Napomena o primjeni alata UI“.'),
        ...noPersonalData,
      ].join(' '))
    } else lines.push([
      `Rad je izrađen uz široku upotrebu alata ${list(tools)} u skladu s Razinom 4 i ${graded ? allowed : `uputom nastavnika ${a.name.trim() || todo('ime')}`}, za: ${purposes}.`,
      claim('prilog', `Postupak, korišteni upiti (promptovi) i kritička refleksija o doprinosu i ograničenjima alata dokumentirani su u ${input.appendix.trim() || todo('naziv priloga')}.`),
    ].join(' '))
  }

  if (state === 'korišteno') {
    lines.push('', 'Zapis korištenja')
    rows.forEach((row, index) => lines.push('', `${index + 1}. Alat: ${row.tool}`, `Svrha: ${row.purpose}`, `Faza rada: ${row.phase}`, ...(row.scope ? [`Dio rada: ${row.scope}`] : []), `Opseg: ${row.count}`))
    if (!rows.length) lines.push(todo('zapis nije sačuvan; upiši alat, svrhu i fazu rada'))
    lines.push('', `Drugi AI alati: ${input.external.length ? 'navedeni su gore.' : input.noExternal ? 'nisu korišteni.' : todo('upiši ih ili potvrdi da ih nije bilo')}`)
    if (form === 'fpzg' || (form === 'erf' && chosen === 4)) {
      lines.push('', form === 'fpzg' ? 'Ispis razgovora' : 'Korišteni upiti')
      if (used.length || extra.length) lines.push('Katedra: puni upiti i odgovori nisu sačuvani. Postoji samo popis zabilježenih koraka.')
      for (const tool of input.external) lines.push(`${tool.name.trim() || todo('naziv alata')}: ${tool.transcript.trim() || todo('gdje je ispis razgovora')}`)
    }
    lines.push('', 'Odobrenje mentora ili nastavnika', `Ime: ${a.name.trim() || todo('ako postoji')}`, `Datum: ${a.date.trim() || todo('ako postoji')}`, `Svrha: ${a.purpose.trim() || todo('ako postoji')}`, `Razina ili opseg: ${a.level.trim() || todo('ako postoji')}`)
    const overrides = manuscript.sources.filter((source) => screeningState(source, manuscript.title) === 'override')
    if (overrides.length) lines.push('', 'Izvori koje sam zadržao/la unatoč Katedrinu AI probiru relevantnosti (odluka i obrazloženje su moji)', ...overrides.map((source) => `- ${source.title}. Moje obrazloženje: ${source.screening?.override?.justification.trim()}`))
  }
  if (gaps.length) lines.push('', 'Zapis nije potpun', ...gaps.map((gap) => `- ${gap}`))

  // ---- potvrda: vrijedi samo za točno ovaj tekst
  const fingerprint = fingerprintOf(lines.join('\n'))
  const confirmed = state !== 'neodređeno' && input.confirmed === fingerprint
  lines.push('', state === 'neodređeno' ? '' : confirmed ? ERF_CLOSING : `[POTVRDI: ${ERF_CLOSING}]`, '', 'Ime i prezime: ____________________', 'Potpis: ____________________', 'Datum: ____________________')

  if (state === 'korišteno') {
    if (form === 'fpzg' && written.length) warnings.push('Zapis sadrži nacrt ili preradu teksta. Smjernice FPZG-a u čl. 8. st. 4. generiranje dijelova rada navode kao neprimjerenu uporabu, a tekst iz čl. 15. kaže da je korištenje bilo sukladno Smjernicama. Razgovaraj s mentorom prije potpisivanja.')
    if (form === 'fpzg' && (used.length || extra.length)) warnings.push(`Čl. 9. traži i ispis razgovora. ${NO_TRANSCRIPT}`)
    if (form === 'erf' && chosen === 4 && (used.length || extra.length)) warnings.push(`Razina 4 traži dokumentirane upite. ${NO_TRANSCRIPT}`)
    if (form === 'erf' && Math.max(chosen ?? 0, min) >= 2 && !(a.name.trim() && a.date.trim())) warnings.push(graded ? 'Za ocjenske radove ERF zadaje Razinu 1. Viša razina traži odobrenje mentora u prijavi teme ili posebnoj pisanoj suglasnosti.' : 'Ako razina za kolegij nije izrijekom određena, na ERF-u vrijedi Razina 1. Provjeri s nastavnikom.')
    if (form === 'erf' && input.level !== null && chosen === null) warnings.push(`Odabrana razina niža je od one koju pokazuje zapis (najmanje ${LEVEL_NAME[min]}). Odaberi ponovno.`)
  }
  if (form === 'opci') warnings.push('Ovo je opći oblik. Ako tvoj fakultet ima svoj obrazac ili pravilo, vrijedi ono.')
  return { form, state, text: lines.join('\n').replace(/\n{3,}/g, '\n\n'), rows, gaps, warnings, unusedBlocked, level, claims, fingerprint, confirmed }
}

// ---------------------------------------------------------------- pohrana na uređaju

type StorageLike = Pick<Storage, 'getItem' | 'setItem'> | null
export const statementInputKey = (projectId: string) => `katedra_ai_statement_v1:${projectId}`

function readJson(storage: StorageLike, key: string): unknown {
  try { return JSON.parse(storage?.getItem(key) ?? 'null') } catch { return null }
}

export function readStatementInput(storage: StorageLike, projectId: string): AiStatementInput | null {
  return parseStatementInput(readJson(storage, statementInputKey(projectId)))
}

export function writeStatementInput(storage: StorageLike, projectId: string, input: AiStatementInput): boolean {
  try { storage?.setItem(statementInputKey(projectId), JSON.stringify(input)); return Boolean(storage) } catch { return false }
}

/** Radnje iz povijesti projekta koje ne znače prihvaćen Katedrin tekst. */
const NOT_ACCEPTED_TEXT = /^(Plan rada|Izvori iz registara|Provjera relevantnosti|Podaci studenta|Odgovor o podacima)/

/** Prihvaćen Katedrin tekst iz povijesti projekta i bilješke o podrijetlu (stariji radovi i Radionica). */
export function acceptedRecords(storage: StorageLike, projectId: string): AcceptedRecord[] {
  const log = readJson(storage, `katedra_manuscript_log:${projectId}`)
  let origin: string | null = null
  try { origin = storage?.getItem(originLogKey(projectId)) ?? null } catch { /* bez bilješke */ }
  return [
    ...(Array.isArray(log) ? log : []).flatMap((item): AcceptedRecord[] => {
      const row = record(item)
      return row && row.kind === 'ai_proposal_accepted' && typeof row.action === 'string' && !NOT_ACCEPTED_TEXT.test(row.action) && typeof row.sectionId === 'string' && typeof row.occurredAt === 'string' ? [{ at: row.occurredAt, sectionId: row.sectionId }] : []
    }),
    ...(parseOrigin(origin, projectId)?.events ?? []).flatMap((event) => event.kind === 'katedra' ? [{ at: event.at, sectionId: event.sectionId }] : []),
  ]
}

/** Izjava iz svega što je na ovom uređaju zabilježeno; `input` je studentov unos (zadano spremljeni). */
export function storedAiStatement(storage: StorageLike, manuscript: ManuscriptV1, input?: AiStatementInput): AiStatement {
  return buildAiStatement({
    manuscript, ledger: readAiLedger(storage, manuscript.projectId), accepted: acceptedRecords(storage, manuscript.projectId),
    input: input ?? readStatementInput(storage, manuscript.projectId) ?? emptyStatementInput(),
  })
}

/** Popis zabilježenih koraka za prilog. Izričito nije ispis razgovora. */
export function ledgerRecordText(manuscript: ManuscriptV1, ledger: AiLedgerSnapshot): string {
  const titles = new Map(manuscript.sections.map((section) => [section.id, section.title]))
  const outcome = { requested: 'ishod nepoznat', completed: 'dovršeno', failed: 'nije uspjelo', cancelled: 'prekinuto' }
  const decision = { none: '', accepted: ', prihvaćeno', rejected: ', odbijeno', discarded: ', odloženo' }
  return [
    'POPIS ZABILJEŽENIH KORAKA U KATEDRI', `Rad: ${manuscript.title.trim() || 'rad bez naslova'}`, '',
    'Ovo nije ispis razgovora. Katedra ne čuva pune upite ni odgovore.', '',
    ...(ledger.status !== 'available' ? ['Evidencija na ovom uređaju nije čitljiva.'] : ledger.entries.length ? ledger.entries.map((entry, index) =>
      `${index + 1}. ${new Date(entry.requestedAt).toLocaleString('hr-HR')} | ${LEDGER_ACTION_LABEL[entry.action]} | ${entry.sectionId === WHOLE_WORK ? 'cijeli rad' : titles.get(entry.sectionId) ?? 'dio koji više nije u radu'} | model: ${entry.model ?? 'nije poznat'} | ${outcome[entry.outcome]}${decision[entry.decision]}`) : ['Nema zabilježenih koraka.']),
    ...(ledger.gaps?.lost || ledger.gaps?.failedWrites ? ['', 'Popis nije potpun: dio zapisa nije sačuvan.'] : []),
  ].join('\n')
}
