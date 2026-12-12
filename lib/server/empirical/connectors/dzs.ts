/**
 * Državni zavod za statistiku (WP-C1): bez automatskog dohvata.
 *
 * Plan (odjeljak 13, WP-C1): "DZS tek kad se potvrdi strojni pristup". Stanje 12. 12. 2026.:
 * - redak registra `dzs` ima `automated: false` i pokriva samo podaci.dzs.hr (tamo nema API-ja: /api/v1/
 *   vraća 404);
 * - na web.dzs.hr postoji PxWeb API (/PXWeb/api/v1/hr/ vraća popis baza u JSON-u), ali taj host nije u
 *   registru, uvjeti korištenja API-ja nisu provjereni, a upit podataka u PxWebu ide metodom POST, koju
 *   zajednički klijent (lib/server/sources/http.ts) ne podržava.
 * Zato svaki poziv vraća odbijanje u dnevniku, bez mrežnog zahtjeva. Studentovo preuzimanje DZS tablica
 * ostaje put za DZS podatke (licenca i navod iz istog retka registra). Uključenje traži novi redak
 * registra (WP-A2) s provjerenim uvjetima i zaseban paket za dohvat.
 */
import type { DatasetMetadata, DatasetSearchHit, TidyDataset } from '../../../empirical/types'
import { empiricalModuleEnabled } from '../../../empirical/flag'
import { effectivePolicy } from '../../../empirical/source-policy'
import type { CollectionLogEntry, ConnectorContext, ConnectorOperation, ConnectorResult, SeriesRequest, StatisticalConnector } from './core'

const ID = 'dzs' as const
// Dnevnik nosi samo kod skupa valjanog oblika; slobodan tekst zahtjeva (upit, URL) nikad ne ulazi u dnevnik.
const LOGGABLE_CODE = /^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,79}$/
const loggableCode = (code: unknown): string | null => (typeof code === 'string' && LOGGABLE_CODE.test(code) ? code : null)

function refuse<T>(operation: ConnectorOperation, datasetCode: string | null, ctx: ConnectorContext): ConnectorResult<T> {
  const env = ctx.env ?? process.env
  const now = ctx.now ?? (() => new Date())
  let code = 'no_automated_api'
  if (!empiricalModuleEnabled(env)) code = 'module_disabled'
  else if (effectivePolicy(ID, { register: ctx.register, asOf: ctx.asOf })?.access.automated === false) code = 'student_only'
  const entry: CollectionLogEntry = {
    at: now().toISOString(),
    sourcePolicyId: ID,
    operation,
    datasetCode,
    reason: code === 'module_disabled' ? 'module_disabled' : 'not_in_policy',
    code,
    httpStatus: null,
    host: null,
    redirected: false,
  }
  return { ok: false, provenance: [], log: [entry], archives: [] }
}

export const dzsConnector: StatisticalConnector = {
  id: ID,
  automated: false,
  search: async (_query: string, ctx: ConnectorContext = {}) => refuse<DatasetSearchHit[]>('search', null, ctx),
  metadata: async (code: string, ctx: ConnectorContext = {}) => refuse<DatasetMetadata>('metadata', loggableCode(code), ctx),
  fetchSeries: async (request: SeriesRequest, ctx: ConnectorContext = {}) => refuse<TidyDataset>('series', loggableCode(request?.dataset), ctx),
}
