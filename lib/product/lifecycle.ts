import type { AcademicWorkType } from '@/lib/academic-suite/contracts'

export type ProductTier = 'free' | 'seminarski' | 'zavrsni' | 'diplomski' | 'specijalisticki' | 'doktorski'

export type ProjectStage =
  | 'started'
  | 'scanned'
  | 'planned'
  | 'researching'
  | 'writing'
  | 'review'
  | 'lekta'
  | 'defense'
  | 'completed'

export type ProjectCapability =
  | 'completion_scan'
  | 'basic_plan'
  | 'lekta_free_check'
  | 'contextual_ai'
  | 'section_writing'
  | 'full_generation'
  | 'source_suggestions'
  | 'web_research'
  | 'mentor_review'
  | 'methodology'
  | 'research_design'
  | 'data_analysis'
  | 'multiple_reviews'
  | 'defense_simulator'
  | 'autonomous_run'

export type KatedraWorkType = 'seminarski' | 'zavrsni' | 'diplomski' | 'specijalisticki' | 'doktorski'

export const PRODUCT_TIER_BY_WORK_TYPE: Record<KatedraWorkType, ProductTier> = {
  seminarski: 'seminarski',
  zavrsni: 'zavrsni',
  diplomski: 'diplomski',
  specijalisticki: 'specijalisticki',
  doktorski: 'doktorski',
}

export const PRODUCT_TIER_BY_CANONICAL_WORK_TYPE: Record<Extract<AcademicWorkType, 'seminar' | 'final' | 'graduate' | 'specialist' | 'doctoral'>, ProductTier> = {
  seminar: 'seminarski',
  final: 'zavrsni',
  graduate: 'diplomski',
  specialist: 'specijalisticki',
  doctoral: 'doktorski',
}

export function productTierForWorkType(value: unknown): ProductTier | null {
  if (value === 's' || value === 'seminar' || value === 'seminarski') return 'seminarski'
  if (value === 'z' || value === 'final' || value === 'zavrsni') return 'zavrsni'
  if (value === 'd' || value === 'graduate' || value === 'diplomski') return 'diplomski'
  if (value === 'p' || value === 'specialist' || value === 'specijalisticki') return 'specijalisticki'
  if (value === 'r' || value === 'doctoral' || value === 'doktorski') return 'doktorski'
  return null
}

export function isPaidProductTier(value: ProductTier): value is Exclude<ProductTier, 'free'> {
  return value !== 'free'
}
