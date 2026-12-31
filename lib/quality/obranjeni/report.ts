// Hrvatski markdown sazetak izvjesca obranjenih parova.
import type { SourceQuotas } from '../../server/sources/discover'
import type { MatrixReport } from './matrix'
import { UNSUPPORTED } from './checks'
import { REPAIR_TITLE } from '../../manuscript/source-repair/view'
import { REPAIR_SEARCH_OMITTED, type ChapterReport, type PlanReport, type SourceRepairReport } from './pipeline'

/** Poglavlje u izvješću: isporučeno naspram provjereno, HARD i SIGNAL nalazi, popravak, pokrivenost, provjera citata. */
export interface ChapterEntry {
  title: string
  written: boolean
  delivered: boolean
  verified: boolean
  status: string
  hard: Array<{ id: string; category?: string; message: string; part?: number }>
  signals: Array<{ id: string; source: string; message: string; part?: number }>
  fix: 'nije trazen' | 'prihvacen' | `odbijen: ${string}`
  coverage: string
  citationCheck: string
  notRun: string[]
  failed: string[]
  steps: string[]
  note?: string
  sourceRepair?: SourceRepairReport
}

export function chapterEntry(report: ChapterReport): ChapterEntry {
  const checks = report.checks
  const fix = checks?.fix
  // Tvrdnja bez potpore koja je ostala u tekstu obara i stanje poglavlja, ne samo provjeru cijelog rada.
  const unsupported = (report.openCitations ?? []).filter((item) => UNSUPPORTED[item.problem]?.has(item.severity))
  return {
    title: report.title,
    written: report.written,
    delivered: checks?.delivered ?? false,
    verified: (checks?.verified ?? false) && !unsupported.length,
    status: unsupported.length && (!checks || checks.verified || checks.status === 'isporuceno') ? 'otvorene tvrdnje' : checks?.status ?? 'nepoznato',
    hard: [...(checks?.hard ?? []).map((item) => ({ id: item.id, ...(item.category ? { category: item.category } : {}), message: item.message, ...(item.part ? { part: item.part } : {}) })), ...unsupported.map((item) => ({ id: `citat-${item.problem}`, category: item.severity, message: `"${item.quote}": ${item.note}` }))],
    signals: (checks?.manual ?? []).map((item) => ({ id: item.id, source: item.source, message: item.message, ...(item.part ? { part: item.part } : {}) })),
    fix: !fix?.attempted ? 'nije trazen' : fix.applied ? 'prihvacen' : `odbijen: ${fix.reasons.join('; ') || 'bez razloga'}`,
    coverage: checks ? `${checks.coverage.verdict}${checks.coverage.recommendedWords !== null ? ` (građa nosi oko ${checks.coverage.recommendedWords} riječi)` : ''}` : 'nepoznato',
    citationCheck: report.citationCheck,
    notRun: checks?.notRun ?? [],
    failed: checks?.failed ?? [],
    steps: report.steps,
    ...(report.note ? { note: report.note } : {}),
    ...(report.sourceRepair ? { sourceRepair: report.sourceRepair } : {}),
  }
}

export interface CaseEntry {
  id: string
  profileId: string
  status: 'izmjereno' | 'preskoceno' | 'predlozak' | 'zaustavljeno' | 'ceka' | 'plan-odbijen' | 'stalo'
  reason?: string
  hard?: { ok: boolean; failed: string[]; counts: Record<string, number>; signals?: Array<{ source: string; id: string; message: string }>; band?: string; skipped?: string[]; coverage?: Array<{ title: string; verdict: string }> }
  abstractComparison?: ReturnType<typeof import('./similarity').compareAbstract>
  similarity?: {
    coverage: number
    longestRun: number
    flagged: boolean
    pdfRange?: { first: number; last: number; total: number }
    body?: { draftWords: number; originalWords: number; draftRepeated?: number; originalRepeated?: number; coverage: number; longestRun: number }
  }
  pairwise?: { ok: boolean; tally: { win: number; tie: number; loss: number }; lostCriteria: string[]; positionBiased: number; errors: string[] }
  /** U načinu datoteke trošak je procjena po cjeniku API-ja (basis), ne stvarni račun. */
  cost?: { usd: number | null; seconds: number | null; basis?: string }
  pending?: string[]
  judgeModel?: string
  judgeIndependence?: 'same-provider' | 'cross-provider' | null
  models?: string[]
  /** Otvoreni puni tekst odabranih izvora (fulltext.ts) i odlomci poslani uz poglavlja. */
  fullText?: { attempted: number; withPassages: number; passages: number; failures: Record<string, number>; passagesPerChapter?: Record<string, number> }
  /** PLAN GATE, promjene plana i (simulirano) odobrenje. */
  plan?: PlanReport
  chapters?: ChapterEntry[]
  /** Kako su izvori otkriveni (pojmovi, web pretraga, probir); web pretraga u datoteke-nacinu nosi oznaku nacina. */
  sources?: {
    concepts: string | null
    web: { mode: string; model: string; queries: string[]; searches: number; overLimit: number; results: number; hits: number; rejected: number; confirmed: number | null; titles: string[] } | null
    screening: string
    accepted: number
    /** Kvote profila nad popisom (discover.ts measureQuotas): manjci i koliko je izvora potvrđeno, a koliko samo dopuna. */
    quotas?: Pick<SourceQuotas, 'shortfalls' | 'confirmed'> | null
    /** Pogoci web pretrage koji nisu usli ni na jedan popis, s razlogom (discover.ts webDropped). */
    webDropped?: ReadonlyArray<{ title: string; url: string; reason: string }>
  }
}

/** Odjeljak izvjesca "Otkrivanje izvora" za jedan slucaj (prazno kad nema podataka). */
export function renderSources(c: Pick<CaseEntry, 'id' | 'sources'>): string[] {
  const s = c.sources
  if (!s) return []
  const L: string[] = [`### ${c.id}`, '', `- pojmovi teme (source_concepts): model ${s.concepts ?? 'nepoznat'}`]
  if (s.web) {
    L.push(`- web pretraga (source_web_search), model ${s.web.model}: ${s.web.searches} pretraga, ${s.web.results} rezultata, ${s.web.hits} prihvaćenih pogodaka, ${s.web.rejected} odbačenih (poveznica nije među rezultatima ili blokirana domena), potvrđeno u registru ${s.web.confirmed ?? '?'}`)
    L.push(`- NAČIN WEB PRETRAGE: ${s.web.mode}`)
    if (s.web.overLimit) L.push(`- UPOZORENJE: agent je izveo ${s.web.overLimit} pretraga više od granice (max_uses u produkciji je ${s.web.searches})`)
    if (s.web.queries.length) L.push(`- upiti: ${s.web.queries.join(' | ')}`)
  }
  if (s.webDropped?.length) {
    L.push(`- WEB POGOCI IZVAN POPISA (${s.webDropped.length}):`)
    for (const d of s.webDropped) L.push(`  - ${d.title.replace(/\s+/g, ' ')}: ${d.reason.replace(/\s+/g, ' ')}${d.url ? ` (${d.url})` : ''}`)
  }
  L.push(`- probir (source_screen): ${s.screening}`, `- izvora u radu nakon probira: ${s.accepted}`)
  if (s.quotas) {
    L.push(`- KVOTE PROFILA: ${s.quotas.shortfalls.length ? `manjak: ${s.quotas.shortfalls.join('; ')}` : 'ispunjene'}`)
    if (s.quotas.confirmed.have < s.quotas.confirmed.need) L.push(`- UPOZORENJE: potvrđeno ${s.quotas.confirmed.have} od najmanje ${s.quotas.confirmed.need} izvora; ostatak je dopuna ("možda")`)
  }
  L.push('')
  return L
}

/** Popravak izvora po poglavlju i ukupno; prazno kad popravak nije došao na red. */
export function renderSourceRepair(chapters: readonly ChapterEntry[]): string[] {
  const rows = chapters.flatMap((ch) => (ch.sourceRepair ? [{ title: ch.title, ...ch.sourceRepair }] : []))
  if (!rows.length) return []
  const sum = (key: 'before' | 'byCode' | 'byModel' | 'open' | 'calls') => rows.reduce((total, row) => total + row[key], 0)
  const L = ['', '#### Popravak izvora', '', `${REPAIR_SEARCH_OMITTED} "Otvoreno" su mjesta s nalazom nakon popravka, uključivo nova iz ponovljene provjere, pa zbroj stupaca ne mora dati broj prije.`, '', '| Poglavlje | Nalaza prije | Riješio kod | Riješio model | Otvoreno | Poziva modela | Zaustavljeno |', '|---|---|---|---|---|---|---|']
  for (const row of rows) L.push(`| ${row.title} | ${row.before} | ${row.byCode} | ${row.byModel} | ${row.open} | ${row.calls} | ${row.stoppedBy ?? '-'} |`)
  L.push(`| **Ukupno** | ${sum('before')} | ${sum('byCode')} | ${sum('byModel')} | ${sum('open')} | ${sum('calls')} | - |`)
  const line = (value: string) => value.replace(/\s+/g, ' ').trim()
  const details = rows.flatMap((row) => [...(row.note ? [`- ${row.title}: ${row.note}`] : []), ...row.repairs.map((item) => `- ${row.title}: ${REPAIR_TITLE[item.action]} (${item.model ? 'model' : 'kod'}). Bilo: "${line(item.before)}" Sada: ${item.after ? `"${line(item.after)}"` : 'rečenica uklonjena'}`), ...(row.unresolved ?? []).map((item) => `- ${row.title}: OSTAJE OTVORENO: ${item.why} "${line(item.quote).slice(0, 160)}"`)])
  if (details.length) L.push('', ...details)
  return L
}

/** Tijek pisanja jednog slučaja: plan, odobrenje i poglavlja (prazno kad tijek nije pokrenut). */
export function renderFlow(c: Pick<CaseEntry, 'id' | 'plan' | 'chapters'>): string[] {
  if (!c.plan && !c.chapters?.length) return []
  const L: string[] = [`### ${c.id}`, '']
  if (c.plan) {
    for (const round of c.plan.rounds) L.push(`- ${round.step} (${round.origin === 'ai' ? 'plan modela' : 'zamjenski plan struke'}): PLAN GATE ${round.passed ? 'prolazi' : `ne prolazi: ${round.reasons.join('; ')}`}`)
    L.push(`- promjena plana: ${c.plan.revisions} od najviše ${c.plan.maxRevisions}`)
    L.push(c.plan.approval ? `- ODOBRENJE PLANA SIMULIRANO (u produkciji ga daje student); otisak ${c.plan.approval.fingerprint}` : '- plan nije odobren: pisanje nije počelo')
    if (c.plan.structure) L.push(`- struktura rada: ${c.plan.structure === 'apply' ? 'složena iz plana' : 'postojeće sekcije, plan kao kontekst'}`)
  }
  if (c.chapters?.length) {
    L.push('', '| Poglavlje | Isporučeno | Provjereno | Stanje | HARD | SIGNAL | Popravak | Pokrivenost | Provjera citata |', '|---|---|---|---|---|---|---|---|---|')
    for (const ch of c.chapters) {
      L.push(`| ${ch.title} | ${ch.delivered ? 'da' : 'ne'} | ${ch.verified ? 'da' : 'ne'} | ${ch.status} | ${ch.hard.length ? ch.hard.map((h) => `${h.id}${h.category ? ` (${h.category})` : ''}`).join(', ') : '-'} | ${ch.signals.length} | ${ch.fix} | ${ch.coverage} | ${ch.citationCheck} |`)
    }
    const notes = c.chapters.filter((ch) => ch.note || ch.notRun.length || ch.failed.length)
    if (notes.length) L.push('')
    for (const ch of notes) {
      if (ch.note) L.push(`- ${ch.title}: ${ch.note}`)
      for (const item of ch.notRun) L.push(`- ${ch.title}: NIJE IZVEDENO: ${item}`)
      for (const item of ch.failed) L.push(`- ${ch.title}: PUKLA PROVJERA: ${item}`)
    }
    L.push(...renderSourceRepair(c.chapters))
  }
  L.push('')
  return L
}

/** "4/12 izvora, 380 odlomaka" (izvori s odlomcima od pokušanih); '-' kad dohvat nije pokrenut. */
export function fullTextCell(fullText: CaseEntry['fullText']): string {
  if (!fullText) return '-'
  const sent = fullText.passagesPerChapter ? Object.values(fullText.passagesPerChapter).reduce((a, b) => a + b, 0) : null
  return `${fullText.withPassages}/${fullText.attempted} izvora, ${fullText.passages} odlomaka${sent === null ? '' : `, poslano uz poglavlja ${sent}`}`
}

export function comparisonSummary(cases: readonly CaseEntry[]): string {
  const compared = cases.filter(c => c.similarity).length
  const bodies = cases.filter(c => c.similarity?.body).length
  const judged = cases.filter(c => c.pairwise?.ok).length
  return `Uspoređeno s izvornikom ${compared}/${cases.length}. Prepoznate granice obaju glavnih tekstova ${bodies}/${cases.length}. Valjan sud u paru ${judged}/${cases.length}.`
}

export function renderMarkdown(report: { label: string; generatedAt: string; mode: string; judgeSameProvider?: boolean; cases: CaseEntry[]; matrix?: MatrixReport; budget?: { maxUsd: number | null; spentUsd: number; estimateUsd: number | null } }): string {
  const L: string[] = [`# Izvješće: Katedra naspram obranjenih radova (${report.label})`, '', `Generirano: ${report.generatedAt}. Način: ${report.mode}.`, '']
  L.push(comparisonSummary(report.cases), '')
  if (report.budget) L.push(`Proračun: potrošeno ${report.budget.spentUsd.toFixed(2)} USD${report.budget.maxUsd !== null ? ` od ${report.budget.maxUsd} USD` : ''}; procjena ${report.budget.estimateUsd === null ? 'nepoznata' : `${report.budget.estimateUsd.toFixed(2)} USD`}.`, '')
  if (report.judgeSameProvider) L.push('UPOZORENJE: sudac je istog davatelja kao pisac (router je uzeo drugi model istog davatelja jer nema ključa drugog). Neovisnost suda je slabija; slijepa ocjena mentora je mjerodavnija.', '')
  L.push('## Slučajevi', '', '| Slučaj | Stanje | Puni tekst | Tvrde provjere | Sličnost | Pobjede/neriješeno/porazi | Trošak |', '|---|---|---|---|---|---|---|')
  for (const c of report.cases) {
    const state = c.similarity && c.status === 'preskoceno' ? `uspoređeno (${c.reason ?? 'bez suda'})` : c.status === 'izmjereno' ? 'izmjereno' : `${c.status}${c.reason ? `: ${c.reason}` : ''}`
    L.push(`| ${c.id} | ${state} | ${fullTextCell(c.fullText)} | ${c.hard ? (c.hard.ok ? 'prošle' : `pale (${c.hard.failed.join(', ').replaceAll('|', '\\|').replace(/\s+/g, ' ')})`) : '-'} | ${c.similarity ? `${(c.similarity.coverage * 100).toFixed(1)}%${c.similarity.flagged ? ' OZNAČENO' : ''}` : '-'} | ${c.pairwise ? (c.pairwise.ok ? `${c.pairwise.tally.win}/${c.pairwise.tally.tie}/${c.pairwise.tally.loss}` : 'nevaljan sud') : '-'} | ${c.cost ? `${c.cost.usd === null ? '?' : c.cost.usd.toFixed(2)} USD${c.cost.basis ? ` (${c.cost.basis})` : ''}${c.cost.seconds === null ? '' : `, ${c.cost.seconds.toFixed(0)} s`}` : '-'} |`)
  }
  if (report.cases.some(c => c.similarity?.pdfRange)) {
    L.push('', '## Usporedba s izvornim PDF-ovima', '',
      'Raspon navodi obrađene stranice PDF-a. Zasebna mjera od uvoda do literature koristi isti način brojanja riječi za oba teksta. Crtica označava neprepoznate granice. Ponavljanje je udio riječi u kasnijim pojavama nizova od deset riječi unutar istog teksta uz ujednačene brojeve. Podudarnost nije ocjena rada.', '',
      '| Rad | Stranice PDF-a | Riječi nacrta | Riječi izvornika | Podudarnost tijela | Najdulji niz | Ponavljanje nacrta | Ponavljanje izvornika |',
      '|---|---|---:|---:|---:|---:|---:|---:|')
    for (const c of report.cases) {
      const pdf = c.similarity?.pdfRange
      if (!pdf) continue
      const b = c.similarity?.body
      L.push(`| ${c.id} | ${pdf.first}–${pdf.last} od ${pdf.total} | ${b?.draftWords ?? '-'} | ${b?.originalWords ?? '-'} | ${b ? (100 * b.coverage).toFixed(2) + '%' : '-'} | ${b?.longestRun ?? '-'} | ${b?.draftRepeated == null ? '-' : (b.draftRepeated * 100).toFixed(1) + '%'} | ${b?.originalRepeated == null ? '-' : (b.originalRepeated * 100).toFixed(1) + '%'} |`)
    }
  }
  if (report.cases.some(c => c.abstractComparison)) {
    L.push('', '## Samo hrvatski sažeci', '', 'Podudarnost riječi ne ocjenjuje kvalitetu ni cijeli rad.', '',
      '| Rad | Riječi nacrta | Riječi izvornog sažetka | Udio riječi nacrta u zajedničkim nizovima od pet riječi | Najduži niz |',
      '|---|---:|---:|---:|---:|')
    for (const c of report.cases) {
      const a = c.abstractComparison
      if (a) L.push(['', c.id, a.draftWords, a.referenceWords, (a.coverage * 100).toFixed(1) + '%', a.longestRun, ''].join(' | ').trim())
    }
  }
  const flows = report.cases.flatMap((c) => renderFlow(c))
  if (flows.length) L.push('', '## Tijek pisanja (kao u produkciji)', '', 'Isporučeno znači da poglavlje ima tekst; provjereno da su sve sadržajne provjere izvedene bez blokirajućeg nalaza i uz prošlu pokrivenost. Popravak je najviše jedan i primjenjuje se samo kad ga verify-rewrite prihvati.', '', ...flows)
  const sourceFlows = report.cases.flatMap((c) => renderSources(c))
  if (sourceFlows.length) L.push('', '## Otkrivanje izvora (kao u produkciji)', '', 'Tijek: pojmovi, web pretraga, potvrda u registrima, probir modelom, puni tekst samo za prihvaćene izvore.', '', ...sourceFlows)
  const withSignals = report.cases.filter((c) => c.hard && ((c.hard.signals?.length ?? 0) > 0 || (c.hard.skipped?.length ?? 0) > 0))
  if (withSignals.length) {
    L.push('', '## Signali determinističkih provjera (savjetodavno)', '', 'SIGNAL ne obara slučaj; HARD nalazi su u stupcu "Tvrde provjere". Preskočena provjera nije prošla.', '')
    for (const c of withSignals) {
      L.push(`### ${c.id}`, '')
      if (c.hard?.band) L.push(`- pojas rubrike iz artefakata: ${c.hard.band}`)
      for (const s of c.hard?.signals ?? []) if (!(c.hard?.band && s.id === 'rubrika-pojas')) L.push(`- [${s.source}] ${s.id}: ${s.message}`)
      for (const k of c.hard?.skipped ?? []) L.push(`- PRESKOČENO: ${k}`)
      L.push('')
    }
  }
  if (report.matrix) {
    const m = report.matrix
    L.push('', '## Matrica pokrivenosti', '', `Ćelija ukupno: ${m.cellsTotal}. S punim brojem radova: ${m.cellsWithTarget}. Bez dovoljno obranjenih radova u repozitorijima: ${m.cellsMissingTheses}.`, `Spremno: ${m.byStatus.spremno}. Nije spremno: ${m.byStatus['nije spremno']}. Nema podataka: ${m.byStatus['nema podataka']}.`, '', '| Profil | Status profila | Radova | Stanje ćelije | Izgubljeni kriteriji |', '|---|---|---|---|---|')
    for (const c of m.cells) L.push(`| ${c.profileId} | ${c.profileStatus} | ${c.measured}/${c.cases} | ${c.status} | ${c.lostCriteria.join(', ') || '-'} |`)
  }
  L.push('', 'Napomena: izvornici se koriste samo za internu procjenu; ne objavljuju se i ne prikazuju korisnicima. Savjetodavno, ne zamjenjuje Lektinu provjeru forme.')
  return L.join('\n') + '\n'
}
