import type { BillingAttemptState } from '../ai/billing-contract'
import type { SourceRepairLog } from '../manuscript/source-repair/types'
import type { WholePaperV1 } from '../manuscript/whole-paper'
import type { AutopilotChecksV1 } from './autopilot-checks'

export const AGENT_IDS = ['intake', 'sources', 'structure', 'planning', 'writing', 'citation', 'review', 'export'] as const
export type AgentId = typeof AGENT_IDS[number]

export type AgentCapability = 'text' | 'vision' | 'web_research'

export interface AgentInput {
  projectId: string
  runId?: string
  payload: unknown
  attempt: number
}

export interface AgentDeltaEvent {
  type: 'delta'
  value: string
}

export interface AgentCompletedEvent {
  type: 'completed'
  value: {
    output: string
    usage: UsageRecord
    /** Izlaz je odrezan na granici; pozivatelj ga ne smije prihvatiti kao dovrsen. */
    truncated?: boolean
  }
}

export interface AgentErrorEvent {
  type: 'error'
  message: string
  retryable?: boolean
}

export type AgentEvent = AgentDeltaEvent | AgentCompletedEvent | AgentErrorEvent

export interface AgentProvider {
  id: string
  model?: string
  capabilities: AgentCapability[]
  run(input: AgentInput): AsyncIterable<AgentEvent>
}

export interface CitationEvidence {
  id: string
  title?: string
  authors?: string
  year?: number
  url?: string
  doi?: string
  verified: boolean
  verification?: CitationVerification
}

export type CitationVerificationMethod = 'crossref' | 'url_fetch'
export type CitationVerificationStatus = 'verified' | 'needs_review' | 'blocked'

export interface CitationVerification {
  status: CitationVerificationStatus
  method: CitationVerificationMethod
  checkedAt: string
  titleMatch?: boolean
  authorMatch?: boolean
  yearMatch?: boolean
  evidenceUrl?: string
  retracted?: boolean
}

export interface ClaimSupport {
  citationId: string
  quote: string
  locator?: string
  verification?: ClaimSupportVerification
}

export type ClaimSupportVerificationStatus = 'verified' | 'needs_review' | 'blocked'
export type ClaimSupportVerificationMethod = 'independent_gateway' | 'deterministic_excerpt'
export type ClaimSupportAssessment = 'supported' | 'unclear' | 'contradicted'

export interface ClaimSupportVerification {
  status: ClaimSupportVerificationStatus
  method: ClaimSupportVerificationMethod
  checkedAt: string
  claimSupported?: ClaimSupportAssessment
  confidence?: number
  evidenceUrl?: string
}

export interface ClaimEvidence {
  id: string
  text: string
  citationIds: string[]
  support?: ClaimSupport[]
}

export interface UsageRecord {
  /** Svi ulazni tokeni, ukljucujuci procitane i upisane cache tokene. */
  inputTokens: number
  outputTokens: number
  /** Dio inputTokens procitan iz cachea (naplata po cache cijeni modela). */
  cachedInputTokens?: number
  /** Dio inputTokens upisan u cache (Anthropic eksplicitni cache). */
  cacheWriteInputTokens?: number
}

export interface AgentResultV1 {
  agent: AgentId
  output: unknown
  citations: CitationEvidence[]
  claims?: ClaimEvidence[]
  inputArtifactIds?: string[]
  provider: string
  usage?: UsageRecord
  /** Izlaz providera odrezan na granici; izvrsitelj takav rezultat odbija. */
  truncated?: boolean
  billingState?: Exclude<BillingAttemptState, 'reserved'>
  sectionId?: string
  baseRevision?: string
  /** Autopilot: AI provjera citata isporucenog poglavlja (uloga checks), spremljena uz poglavlje. */
  citationCheck?: AgentCitationCheckV1
  /**
   * Autopilot: odgovor je nastao i naplacen dok je pravilo fakulteta dopustalo pisanje, a pri
   * isporuci (oporavak istog koraka) pravilo ga vise ne dopusta. Studio ga mora prikazati uz tekst.
   */
  policyNotice?: AgentPolicyNoticeV1
  /**
   * Autopilot (RP7): ishod determinističkih sadržajnih provjera poglavlja (isporučeno naspram provjereno, RUČNO
   * PROVJERI, pitanja za autora). Nije tehnička provjera dokumenta; formu provjerava samo Lekta.
   */
  autopilotChecks?: AutopilotChecksV1
  /**
   * Autopilot: popis napomena nakon teksta (RUCNO PROVJERI) odvojen od teksta rada (lib/academic/answer-notes). Nije dio
   * rada: ne ide u sekciju, izvoz, opseg ni provjere; studio ga prikazuje uz poglavlje.
   */
  answerNotes?: string[]
  /** Autopilot: popravci izvora iza provjere citata (što je bilo, što je sada, zašto) i mjesta koja su ostala otvorena. */
  sourceRepair?: SourceRepairLog
  /** Autopilot (pipelineVersion 3): cijeli rad uz prvi korak pisanja. */
  wholePaper?: WholePaperV1
}

export interface AgentPolicyNoticeV1 {
  kind: 'produced_before_policy_block'
  message: string
}

/**
 * AI provjera citata jednog poglavlja na serveru. `output` je sirovi odgovor modela (studio ga cita
 * istim parserom kao u pregledniku); `failed` je iskren neuspjeh, nikad prazna "prosla" provjera.
 */
export type AgentCitationCheckV1 =
  | { status: 'done'; output: string }
  | { status: 'failed'; message: string }

/** Cinjenica koja je zaustavila korak pravilom fakulteta; studio po njoj otvara mentorov dijalog. */
export interface AgentPolicyBlockFact {
  capability: 'generate_large_sections'
  stance: 'allowed' | 'conditional' | 'banned' | 'unspecified'
  sourceFactId: string | null
  mentorUnlockable: boolean
  /** Verzija izjave mentorove potvrde koju server prihvaca (MENTOR_ACK_STATEMENT_VERSION). */
  statementVersion: string
}

export interface VerificationIssue {
  code: 'missing_source' | 'missing_claim_evidence' | 'missing_passage_evidence' | 'unverified_passage_evidence' | 'unsupported_passage_evidence' | 'unverified_source' | 'incomplete_source' | 'invalid_output' | 'provider_capability_unavailable' | 'billing_released' | 'billing_reconciliation_pending' | 'gate_finding' | 'gate_step_skipped' | 'gate_step_failed' | 'verifier_error' | 'academic_policy_block' | 'pass_budget_exhausted'
  message: string
  citationId?: string
  /** Samo uz `academic_policy_block`: koje pravilo je zaustavilo korak. */
  policy?: AgentPolicyBlockFact
}

export type VerificationStatus = 'verified' | 'needs_revision' | 'blocked' | 'failed'

export interface VerificationResultV1 {
  status: VerificationStatus
  issues: VerificationIssue[]
  evidence: CitationEvidence[]
  billingState?: Exclude<BillingAttemptState, 'reserved'>
  resultPayloadId?: string
}

export interface AgentContract {
  agent: AgentId
  verifier: `${AgentId}_verifier`
  provider: string
  maxAttempts: 3
}

export function isAgentId(value: unknown): value is AgentId {
  return typeof value === 'string' && (AGENT_IDS as readonly string[]).includes(value)
}

export function createAgentContract(agent: AgentId, provider: AgentProvider): AgentContract {
  return {
    agent,
    verifier: `${agent}_verifier`,
    provider: provider.id,
    maxAttempts: 3,
  }
}
