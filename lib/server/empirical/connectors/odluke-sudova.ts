/**
 * Odluke sudova RH s odluke.sudovi.hr. ISKLJUČENO: dvije neovisne brave, i svaka sama zaustavlja dohvat prije mreže.
 *   1. varijabla okoline KATEDRA_COURT_DECISIONS_ENABLED mora biti točno "true" (zadano isključeno);
 *   2. redak `odluke-sudovi` u registru politika izvora mora dopuštati automatski pristup (danas `automated: false`).
 *
 * Što treba za uključenje (vlasnik, 2026-12-22):
 *   - pročitati https://odluke.sudovi.hr/robots.txt i potvrditi da dopušta stranice odluka;
 *   - osigurati jednu stalnu izlaznu IP adresu, jer uvjeti dopuštaju automatiku samo s jedne adrese, a serverless funkcije
 *     izlaze s promjenjivih: npr. zaseban radnik na stroju sa stalnom adresom ili vlastiti proxy kroz koji ide samo ovaj izvor;
 *   - jedan proces za sve zahtjeve, jer se razmak od jedne sekunde broji unutar procesa;
 *   - novi redak registra s novim datumom provjere, putanjama i `automated: true`, pa tek tada varijabla okoline.
 *
 * Raspored stranice odluke nije provjeren, pa se naziv suda, broj i datum ne čitaju iz HTML-a: daje ih pozivatelj.
 */
import { fetchRegistered, type CollectionLogEntry, type ConnectorContext } from './core'

export const COURT_DECISIONS_FLAG = 'KATEDRA_COURT_DECISIONS_ENABLED'
const HOST = 'odluke.sudovi.hr'
const MAX_BYTES = 2 * 1024 * 1024

export function courtDecisionsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[COURT_DECISIONS_FLAG] === 'true'
}

export interface CourtDecisionRef {
  /** Naziv suda, npr. "Vrhovni sud Republike Hrvatske". */
  court: string
  /** Broj odluke, npr. "Revr 123/2020-2". */
  caseNumber: string
  /** Dan odluke (YYYY-MM-DD). */
  date: string
  url: string
}

export type CourtDecisionResult =
  | { ok: true; text: string; source: { title: string; year: string; type: 'legal'; venue: string; urlOrDoi: string; verified: true }; attribution: string }
  | { ok: false; log: CollectionLogEntry }

/** Zapis izvora za popis literature: naziv odluke, naziv baze i poveznica (uvjet navođenja izvora). */
export function courtDecisionSource(ref: CourtDecisionRef) {
  const [year, month, day] = ref.date.split('-')
  return {
    title: `${ref.court}, ${ref.caseNumber}, ${Number(day)}. ${Number(month)}. ${year}.`,
    year,
    type: 'legal' as const,
    venue: `Sudska praksa RH (${HOST})`,
    urlOrDoi: ref.url,
    verified: true as const,
  }
}

function plainText(html: string): string {
  return html.replace(/<(script|style|head|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(?:p|div|li|h[1-6]|tr)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
}

/** Dohvat jedne odluke. Isključena varijabla vraća redak dnevnika bez ijednog mrežnog poziva. */
export async function fetchCourtDecision(ref: CourtDecisionRef, ctx: ConnectorContext = {}): Promise<CourtDecisionResult> {
  const env = ctx.env ?? process.env
  if (!courtDecisionsEnabled(env)) {
    return { ok: false, log: { at: (ctx.now ?? (() => new Date()))().toISOString(), sourcePolicyId: 'odluke-sudovi', operation: 'metadata', datasetCode: ref.caseNumber, reason: 'module_disabled', code: 'court_decisions_disabled', httpStatus: null, host: HOST, redirected: false } }
  }
  // Registar odlučuje o izvoru; vlastita zastavica ovog konektora zamjenjuje zastavicu empirijskog modula.
  const got = await fetchRegistered('odluke-sudovi', ref.url, { operation: 'metadata', datasetCode: ref.caseNumber, accept: 'text/html', maxBytes: MAX_BYTES }, { ...ctx, mode: 'html', env: { ...env, KATEDRA_EMPIRICAL_MODULE: 'true' } })
  if (got.ok !== true) return { ok: false, log: (got as Extract<typeof got, { ok: false }>).log }
  const source = courtDecisionSource(ref)
  const day = (ctx.now ?? (() => new Date()))().toISOString().slice(0, 10)
  return { ok: true, text: plainText(new TextDecoder().decode(got.bytes)), source, attribution: got.policy.attribution.replace('{dataset}', source.title.replace(/\.$/, '')).replace('{date}', day) }
}
