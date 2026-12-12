/**
 * Statistički konektori empirijskog modula (WP-C1, docs/product/EMPIRIJSKI_MODUL.md, D2). Samo server.
 * Modul je iza KATEDRA_EMPIRICAL_MODULE (zadano isključeno); ovdje nema rute ni uključenja.
 */
import type { SourcePolicyId } from '../../../empirical/source-policy'
import type { StatisticalConnector } from './core'
import { dzsConnector } from './dzs'
import { eurostatConnector } from './eurostat'
import { oecdConnector } from './oecd'
import { whoConnector } from './who'
import { worldbankConnector } from './worldbank'

export type StatisticalSourceId = Extract<SourcePolicyId, 'eurostat' | 'worldbank' | 'oecd' | 'who' | 'dzs'>

export const STATISTICAL_CONNECTORS: Readonly<Record<StatisticalSourceId, StatisticalConnector>> = {
  eurostat: eurostatConnector,
  worldbank: worldbankConnector,
  oecd: oecdConnector,
  who: whoConnector,
  dzs: dzsConnector,
}

export function statisticalConnector(id: string): StatisticalConnector | null {
  return Object.prototype.hasOwnProperty.call(STATISTICAL_CONNECTORS, id) ? STATISTICAL_CONNECTORS[id as StatisticalSourceId] : null
}

export {
  contactEmail,
  EmpiricalRequestError,
  empiricalUserAgent,
  fetchRegistered,
  type ArchivedResponse,
  type CollectionFailureReason,
  type CollectionLogEntry,
  type ConnectorContext,
  type ConnectorResult,
  type SeriesRequest,
  type StatisticalConnector,
} from './core'
