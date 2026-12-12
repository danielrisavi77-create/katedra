// Port `katedra-lite/scripts/argument_methodology.py`: metodoloski svjesne politike za heuristike argumenta.
// Politika mijenja samo KOJI su signali relevantni; nikad ne proglasava metodologiju akademski ispravnom i ne zamjenjuje
// rucni pregled. Izricita metodologija pobjeduje profil; bez oba vrijedi neutralna `generic` (ne pretpostavlja se empirijski dizajn).

export interface MethodologyPolicy {
  type: string
  label: string
  requiresAnalyticalSection: boolean
  theoryShareMax: number | null
  displayContribution: 'optional' | 'expected'
  analyticalTitleMarkers: readonly string[]
}

const COMMON_EMPIRICAL = ['analiz', 'empirij', 'rezultat', 'istrazivanj', 'rasprav', 'nalaz'] as const

const policy = (
  type: string,
  label: string,
  o: Partial<Omit<MethodologyPolicy, 'type' | 'label'>> = {},
): MethodologyPolicy => ({
  type,
  label,
  requiresAnalyticalSection: false,
  theoryShareMax: null,
  displayContribution: 'optional',
  analyticalTitleMarkers: [],
  ...o,
})

export const POLICIES: Record<string, MethodologyPolicy> = {
  generic: policy('generic', 'neutralna / neodređena metodologija', { analyticalTitleMarkers: COMMON_EMPIRICAL }),
  quantitative: policy('quantitative', 'kvantitativna', {
    requiresAnalyticalSection: true,
    theoryShareMax: 0.65,
    displayContribution: 'expected',
    analyticalTitleMarkers: [...COMMON_EMPIRICAL, 'statist', 'model', 'regres', 'podac'],
  }),
  qualitative: policy('qualitative', 'kvalitativna', {
    requiresAnalyticalSection: true,
    analyticalTitleMarkers: [...COMMON_EMPIRICAL, 'tematsk', 'kodir', 'intervju', 'diskurs', 'interpret'],
  }),
  mixed_methods: policy('mixed_methods', 'mješovite metode', {
    requiresAnalyticalSection: true,
    theoryShareMax: 0.65,
    displayContribution: 'expected',
    analyticalTitleMarkers: [...COMMON_EMPIRICAL, 'statist', 'tematsk', 'intervju', 'podac'],
  }),
  case_study: policy('case_study', 'studija slučaja', {
    requiresAnalyticalSection: true,
    analyticalTitleMarkers: [...COMMON_EMPIRICAL, 'studija slucaja', 'case study', 'slucaj'],
  }),
  doctrinal_legal: policy('doctrinal_legal', 'doktrinarno-pravna', { analyticalTitleMarkers: ['pravn', 'doktrin', 'normativ', 'sudsk', 'tumacen', 'rasprav'] }),
  theoretical: policy('theoretical', 'teorijska / konceptualna', { analyticalTitleMarkers: ['teor', 'koncept', 'rasprav', 'usporedb', 'kritik'] }),
  historical: policy('historical', 'povijesna', { analyticalTitleMarkers: ['povij', 'razvoj', 'razdob', 'usporedb', 'interpret'] }),
  review: policy('review', 'pregledna / sintezna', { analyticalTitleMarkers: ['sintez', 'pregled', 'rasprav', 'usporedb', 'kritik'] }),
  systematic_review: policy('systematic_review', 'sustavni pregled', {
    requiresAnalyticalSection: true,
    analyticalTitleMarkers: ['rezultat', 'sintez', 'nalaz', 'rasprav', 'pregled'],
  }),
}

export const METHODOLOGY_TYPES = Object.keys(POLICIES)

export function resolveMethodology(explicit?: string | null, profileType?: string | null): { policy: MethodologyPolicy; source: 'cli' | 'profile' | 'default' } {
  const value = explicit || profileType || 'generic'
  const source = explicit ? 'cli' : profileType ? 'profile' : 'default'
  if (!(value in POLICIES)) throw new Error(`nepoznata metodologija: ${value}; dopušteno: ${METHODOLOGY_TYPES.join(', ')}`)
  return { policy: POLICIES[value], source }
}
