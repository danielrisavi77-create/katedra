// Hrvatski markdown sazetak izvjesca obranjenih parova.
import type { MatrixReport } from './matrix'

export interface CaseEntry {
  id: string
  profileId: string
  status: 'izmjereno' | 'preskoceno' | 'predlozak' | 'zaustavljeno' | 'ceka'
  reason?: string
  hard?: { ok: boolean; failed: string[]; counts: Record<string, number>; signals?: Array<{ source: string; id: string; message: string }>; band?: string; skipped?: string[] }
  similarity?: { coverage: number; longestRun: number; flagged: boolean }
  pairwise?: { ok: boolean; tally: { win: number; tie: number; loss: number }; lostCriteria: string[]; positionBiased: number; errors: string[] }
  /** U načinu datoteke trošak je procjena po cjeniku API-ja (basis), ne stvarni račun. */
  cost?: { usd: number | null; seconds: number | null; basis?: string }
  pending?: string[]
  judgeModel?: string
  judgeIndependence?: 'same-provider' | 'cross-provider' | null
  models?: string[]
  /** Otvoreni puni tekst odabranih izvora (fulltext.ts) i odlomci poslani uz poglavlja. */
  fullText?: { attempted: number; withPassages: number; passages: number; failures: Record<string, number>; passagesPerChapter?: Record<string, number> }
}

/** "4/12 izvora, 380 odlomaka" (izvori s odlomcima od pokušanih); '-' kad dohvat nije pokrenut. */
export function fullTextCell(fullText: CaseEntry['fullText']): string {
  if (!fullText) return '-'
  const sent = fullText.passagesPerChapter ? Object.values(fullText.passagesPerChapter).reduce((a, b) => a + b, 0) : null
  return `${fullText.withPassages}/${fullText.attempted} izvora, ${fullText.passages} odlomaka${sent === null ? '' : `, poslano uz poglavlja ${sent}`}`
}

export function renderMarkdown(report: { label: string; generatedAt: string; mode: string; judgeSameProvider?: boolean; cases: CaseEntry[]; matrix?: MatrixReport; budget?: { maxUsd: number | null; spentUsd: number; estimateUsd: number | null } }): string {
  const L: string[] = [`# Izvješće: Katedra naspram obranjenih radova (${report.label})`, '', `Generirano: ${report.generatedAt}. Način: ${report.mode}.`, '']
  if (report.budget) L.push(`Proračun: potrošeno ${report.budget.spentUsd.toFixed(2)} USD${report.budget.maxUsd !== null ? ` od ${report.budget.maxUsd} USD` : ''}; procjena ${report.budget.estimateUsd === null ? 'nepoznata' : `${report.budget.estimateUsd.toFixed(2)} USD`}.`, '')
  if (report.judgeSameProvider) L.push('UPOZORENJE: sudac je istog davatelja kao pisac (router je uzeo drugi model istog davatelja jer nema ključa drugog). Neovisnost suda je slabija; slijepa ocjena mentora je mjerodavnija.', '')
  L.push('## Slučajevi', '', '| Slučaj | Stanje | Puni tekst | Tvrde provjere | Sličnost | Pobjede/neriješeno/porazi | Trošak |', '|---|---|---|---|---|---|---|')
  for (const c of report.cases) {
    const state = c.status === 'izmjereno' ? 'izmjereno' : `${c.status}${c.reason ? `: ${c.reason}` : ''}`
    L.push(`| ${c.id} | ${state} | ${fullTextCell(c.fullText)} | ${c.hard ? (c.hard.ok ? 'prošle' : `pale (${c.hard.failed.join(', ')})`) : '-'} | ${c.similarity ? `${(c.similarity.coverage * 100).toFixed(1)}%${c.similarity.flagged ? ' OZNAČENO' : ''}` : '-'} | ${c.pairwise ? (c.pairwise.ok ? `${c.pairwise.tally.win}/${c.pairwise.tally.tie}/${c.pairwise.tally.loss}` : 'nevaljan sud') : '-'} | ${c.cost ? `${c.cost.usd === null ? '?' : c.cost.usd.toFixed(2)} USD${c.cost.basis ? ` (${c.cost.basis})` : ''}${c.cost.seconds === null ? '' : `, ${c.cost.seconds.toFixed(0)} s`}` : '-'} |`)
  }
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
