// Pojmovna jezgra teme i presuda o relevantnosti izvora (deterministicki, bez modela).
//
// Zasto: preklapanje opcih rijeci ("security", "state", "politics") pustalo je u popis radove o energetskoj sigurnosti,
// inovacijama ili migracijama za temu o intergovernmentalizmu i ZVSP-u. Ovdje se iz teme i istrazivackog pitanja
// izvlace POJMOVNE SKUPINE (rjecnik struke, hrvatski i engleski oblici), a izvor ulazi u rad samo kad mu naslov i
// sazetak pogadaju jezgru: glavni pojam teme uz jos jedan pojam, ili dva jaka pojma teme (bar jedan u naslovu).
// Opce rijeci nikad nisu pojam. Sumnjiv izvor (samo jedan jak pojam) ide na popis "mozda relevantno", nikad tiho u rad.
//
// Metoda je iz paketa (katedra-lite references/istrazivanje.md par. 3): 3 do 5 pojmova iz pitanja, svaki s hrvatskom i
// engleskom inacicom; kriterij se pise prije pretrage. Rjecnik nosi samo pojmove struke, nikad naslove radova.
import { foldDiacritics } from '../../evidence/text'
import { glossaryEnglish } from './queries'
import type { SourceCandidate } from './types'

export interface ConceptGroup {
  key: string
  /** Jak pojam nosi temu; slab (npr. "države članice", "EU") samo potvrduje jak pojam. */
  strong: boolean
  en: string
  hr: string
  re: RegExp
}

export interface TopicConcepts {
  /** Skupine redom pojavljivanja u temi (pa u pitanju). */
  groups: ConceptGroup[]
  /** Glavni pojam: prvi jak pojam teme. */
  head: ConceptGroup | null
  /** Tema je o EU (ugovori, politike EU): ukljucuje katalog primarnih izvora EU. */
  eu: boolean
  /** Podrucja politika EU prepoznata u temi (kljucevi kataloga primarnih izvora). */
  euAreas: string[]
}

/** Svodenje za usporedbu: mala slova, đ -> d, bez dijakritika, interpunkcija u razmake. */
export function foldText(text: string): string {
  return ` ${foldDiacritics(text).replace(/[^a-z0-9]+/g, ' ').trim()} `
}

const g = (key: string, strong: boolean, en: string, hr: string, re: RegExp): ConceptGroup => ({ key, strong, en, hr, re })

/** Rjecnik pojmova politologije i europskih studija (svedeni tekst, bez dijakritika). Samo pojmovi, nikad naslovi. */
export const CONCEPT_VOCABULARY: readonly ConceptGroup[] = [
  g('intergov', true, 'intergovernmentalism', 'intergovernmentalizam',
    / (?:intergovernmentali[sz]\w*|medjuvladin\w*|intergovernmental (?:cooperation|bargain\w*|method|conference\w*|decision\w*|integration|governance))/),
  g('supranational', true, 'supranationalism', 'nadnacionalnost', / (?:supranational\w*|supranacional\w*|nadnacionaln\w*)/),
  g('neofunctional', true, 'neofunctionalism', 'neofunkcionalizam', / neo ?functional\w*| neofunkcional\w*/),
  g('cfsp', true, 'common foreign and security policy', 'zajednička vanjska i sigurnosna politika',
    / (?:cfsp|zvsp|csdp|esdp|zsop|foreign (?:and )?security (?:and defen[cs]e )?polic\w*|vanjsk\w* i sigurnosn\w* politik\w*|security and defen[cs]e polic\w*|sigurnosn\w* i obramben\w* politik\w*)\b/),
  g('lisbon', false, 'Lisbon Treaty', 'Lisabonski ugovor', / (?:lisbon treaty|treaty of lisbon|lisabonsk\w* ugovor\w*)/),
  g('foreignPolicy', false, 'EU foreign policy', 'vanjska politika', / (?:foreign polic\w*|vanjsk\w* politik\w*|external action|vanjsk\w* djelovanj\w*)/),
  g('memberStates', false, 'member states', 'države članice', / (?:member states?|drzav\w* clanic\w*|zemalj\w* clanic\w*)\b/),
  g('eu', false, 'European Union', 'Europska unija', / (?:european union|europsk\w* unij\w*|eu)\b/),
  g('integration', false, 'European integration', 'europska integracija', / (?:european integration|europsk\w* integracij\w*)/),
  g('populism', true, 'populism', 'populizam', / populi\w*/),
  g('socialMedia', true, 'social media', 'društvene mreže', / (?:social media|social network\w*|drustven\w* mrez\w*|socijaln\w* mrez\w*|facebook|twitter|instagram|tiktok)\b/),
  g('politicalCommunication', true, 'political communication', 'politička komunikacija', / (?:political communication|politick\w* komunikacij\w*)/),
  g('campaign', false, 'election campaign', 'izborna kampanja', / (?:campaign\w*|kampanj\w*|predizborn\w*)/),
  g('communication', false, 'political communication', 'komunikacija', / (?:communicat\w*|komunikac\w*|rhetoric\w*|retori\w*|discours\w*|diskurs\w*)/),
  g('elections', false, 'elections', 'izbori', / (?:election\w*|elector\w*|parliamentary elect\w*|izbor\w*)/),
  g('politicians', false, 'politicians', 'političari', / (?:politician\w*|politicar\w*|political leader\w*|party leader\w*|celni\w*)/),
  g('croatia', false, 'Croatia', 'Hrvatska', / (?:croatia\w*|hrvatsk\w*)/),
]

/** Opce rijeci koje same nikad nisu pojam teme (korijeni, svedeno). */
const GENERIC_ROOTS = [
  'securi', 'sigurn', 'state', 'drzav', 'politi', 'polici', 'europ', 'social', 'socija', 'drustv', 'public', 'javn', 'nation', 'nacion',
  'econom', 'gospod', 'analy', 'analiz', 'theor', 'teori', 'role', 'ulog', 'model', 'system', 'sustav', 'process', 'proces', 'develop', 'razvoj',
  'govern', 'vlad', 'power', 'moc', 'unij', 'union', 'study', 'studij', 'case', 'slucaj', 'impact', 'utjec', 'effect', 'ucin',
]
const isGeneric = (stem: string) => GENERIC_ROOTS.some((r) => stem.startsWith(r) || r.startsWith(stem))

const FALLBACK_STOP = new Set(['koliko', 'teorije', 'teorija', 'nacin', 'nakon', 'prije', 'tijekom', 'izmedu', 'unutar', 'kojem', 'kojoj', 'koji', 'koja', 'koje',
  'djeluje', 'oblikuje', 'imaju', 'objasnjavaju', 'ponajprije', 'okvir', 'okviru', 'akter', 'podrucju', 'mjeri', 'kojim', 'what', 'which', 'how', 'does'])

function fallbackGroups(text: string, taken: ConceptGroup[]): ConceptGroup[] {
  const out: ConceptGroup[] = []
  for (const raw of foldDiacritics(text).split(/[^a-z0-9]+/)) {
    if (raw.length < 5 || /^\d+$/.test(raw) || FALLBACK_STOP.has(raw)) continue
    // Korijen bez nastavka (skolama -> skol, obrazovanje -> obrazo): hrvatska sklonidba mijenja zadnja slova.
    const stem = raw.slice(0, Math.min(6, Math.max(4, raw.length - 3)))
    if (isGeneric(stem) || out.some((x) => x.key === `t:${stem}`)) continue
    if (taken.some((t) => t.re.test(` ${raw} `))) continue
    // Engleski oblik iz rjecnika (obrazovanje -> education), da engleski rad pogodi isti pojam.
    const en = glossaryEnglish(raw)
    const enStem = en ? foldDiacritics(en).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 6) : null
    const re = new RegExp(` (?:${stem}${enStem && enStem !== stem ? `|${enStem}` : ''})\\w*`)
    out.push(g(`t:${stem}`, true, en ?? raw, raw, re))
    if (out.length >= 4) break
  }
  return out
}

const EU_AREA_KEYS = ['cfsp', 'lisbon'] as const

/** Pojmovne skupine teme i pitanja: rjecnik struke, a bez rjecnika prvi razlikovni pojmovi teme. Deterministicki. */
export function topicConcepts(topic: string, researchQuestion = ''): TopicConcepts {
  const positioned = (text: string) => {
    const folded = foldText(text)
    return CONCEPT_VOCABULARY.map((c) => ({ c, at: folded.search(c.re) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.c)
  }
  const fromTopic = positioned(topic)
  const fromQuestion = positioned(researchQuestion).filter((c) => !fromTopic.includes(c))
  let groups = [...fromTopic, ...fromQuestion]
  // Srodni slabi pojam: ZVSP je dio vanjske politike EU, pa "EU foreign policy" potvrduje temu (sam ne daje relevantnost).
  if (groups.some((c) => c.key === 'cfsp') && !groups.some((c) => c.key === 'foreignPolicy')) groups.push(CONCEPT_VOCABULARY.find((c) => c.key === 'foreignPolicy')!)
  if (!groups.some((c) => c.strong)) groups = [...fallbackGroups(topic, groups), ...groups]
  const head = fromTopic.find((c) => c.strong) ?? groups.find((c) => c.strong) ?? null
  const keys = new Set(groups.map((c) => c.key))
  const eu = ['cfsp', 'lisbon', 'eu', 'integration', 'intergov', 'supranational'].some((k) => keys.has(k)) && (keys.has('eu') || keys.has('cfsp') || keys.has('lisbon'))
  return { groups, head, eu, euAreas: EU_AREA_KEYS.filter((k) => keys.has(k)) }
}

export type RelevanceLevel = 'relevant' | 'maybe'

export interface RelevanceVerdict {
  level: RelevanceLevel
  /** Hrvatsko obrazlozenje za studenta (koji pojmovi teme i gdje). */
  reason: string
  basis: 'pojmovi' | 'temeljni' | 'primarni' | 'model'
}

const TITLE_STOP = new Set(['with', 'from', 'into', 'their', 'between', 'within', 'about', 'after', 'before', 'under', 'over', 'through', 'towards', 'toward', 'what', 'which', 'when', 'this', 'that', 'these', 'those', 'does', 'case', 'study',
  'koji', 'koja', 'koje', 'kroz', 'prema', 'nakon', 'izmedu', 'unutar', 'slucaj', 'primjer', 'posebnim', 'osvrtom'])

/**
 * Usmjerenost naslova na temu: udio sadrzajnih rijeci naslova (4+ slova) koje pripadaju pojmovima teme.
 * Rad kojem je pojam teme samo usput u dugom naslovu ("... Islamic Learning ... Religious Populism ...") nije o temi.
 */
export function titleFocus(title: string, groups: readonly ConceptGroup[]): { share: number; words: number } {
  const folded = foldText(title)
  const covered: Array<[number, number]> = []
  for (const c of groups) {
    const re = new RegExp(c.re.source, 'g')
    for (let m = re.exec(folded); m; m = re.exec(folded)) { covered.push([m.index, m.index + m[0].length]); if (m[0].length === 0) re.lastIndex += 1 }
  }
  let words = 0
  let inTopic = 0
  const re = /[a-z0-9]+/g
  for (let m = re.exec(folded); m; m = re.exec(folded)) {
    if (m[0].length < 4 || TITLE_STOP.has(m[0]) || /^\d+$/.test(m[0])) continue
    words += 1
    if (covered.some(([a, b]) => m!.index >= a && m!.index < b)) inTopic += 1
  }
  return { share: words ? inTopic / words : 0, words }
}

function hits(text: string, groups: readonly ConceptGroup[]): ConceptGroup[] {
  const folded = foldText(text)
  return groups.filter((c) => c.re.test(folded))
}

/**
 * Stroga presuda iz naslova i sazetka (bez modela). Relevantno: glavni pojam uz jos jedan pojam teme (a jak pojam
 * u naslovu), ili dva jaka pojma teme od kojih je bar jedan u naslovu. Mozda: jak pojam teme bez potvrde.
 * Inace null (izvor ne ide ni na jedan popis). Bez pojmova teme presude nema (null), pa pozivatelj ne bodu.
 */
export function conceptVerdict(candidate: Pick<SourceCandidate, 'title' | 'abstract'>, concepts: TopicConcepts): RelevanceVerdict | null {
  if (!concepts.groups.length) return null
  const inTitle = hits(candidate.title, concepts.groups)
  const inAbstract = hits(candidate.abstract ?? '', concepts.groups).filter((c) => !inTitle.includes(c))
  const all = [...inTitle, ...inAbstract]
  const strongAll = all.filter((c) => c.strong)
  const strongTitle = inTitle.some((c) => c.strong)
  const head = concepts.head
  const describe = () => {
    const parts = [] as string[]
    if (inTitle.length) parts.push(`naslov: ${inTitle.map((c) => c.hr).join(', ')}`)
    if (inAbstract.length) parts.push(`sažetak: ${inAbstract.map((c) => c.hr).join(', ')}`)
    return parts.join('; ')
  }
  const headHit = head !== null && all.includes(head)
  // Jezgra: glavni pojam i prvi sljedeci jak pojam TEME (npr. intergovernmentalizam i ZVSP); u naslovu uz jos jedan pojam je dovoljna.
  const core = concepts.groups.filter((c) => c.strong).slice(0, 2)
  const coreTitle = inTitle.some((c) => core.includes(c))
  if (strongTitle && ((headHit && all.length >= 2) || strongAll.length >= 2 || (coreTitle && all.length >= 2))) {
    const focus = titleFocus(candidate.title, concepts.groups)
    const headTitle = head !== null && inTitle.includes(head)
    if (focus.share >= 0.3 || (headTitle && focus.words <= 6)) return { level: 'relevant', basis: 'pojmovi', reason: `Pogađa jezgru teme (${describe()}).` }
    return { level: 'maybe', basis: 'pojmovi', reason: `Pojmovi teme su u naslovu samo usput (${describe()}); rad je možda o drugoj temi.` }
  }
  // Bez jakog pojma: tri slaba pojma teme (npr. vanjska politika EU, Lisabonski ugovor, drzave clanice), jedan u naslovu, su "mozda".
  if (strongAll.length || (all.length >= 3 && inTitle.length > 0)) {
    return { level: 'maybe', basis: 'pojmovi', reason: `Samo djelomično pogađa temu (${describe()}); provjeri prije uvrštavanja.` }
  }
  return null
}

/** Kratki upiti iz pojmova (glavni pojam uz ostale, hrvatski i engleski). Prazno bez pojmova. */
export function conceptQueries(concepts: TopicConcepts, max = 3): { hr: string[]; en: string[] } {
  const { head, groups } = concepts
  if (!head) return { hr: [], en: [] }
  const others = groups.filter((c) => c !== head && c.key !== 'eu')
  const strongOthers = others.filter((c) => c.strong)
  const pairs: Array<[ConceptGroup, ConceptGroup]> = others.map((o) => [head, o])
  if (strongOthers.length >= 1) {
    const s = strongOthers[0]
    for (const o of others) if (o !== s && !o.strong) pairs.push([s, o])
  }
  const build = (lang: 'hr' | 'en') => {
    const out: string[] = [head[lang]]
    for (const [a, b] of pairs) out.push(`${a[lang]} ${b[lang]}`)
    return [...new Set(out)].slice(0, max)
  }
  return { hr: build('hr'), en: build('en') }
}

/** Hrvatski upiti iz pojmova (za OpenAlex s filtrom jezika): svaki jak pojam sam, pa glavni pojam uz ostale. */
export function croatianQueries(concepts: TopicConcepts, max = 4): string[] {
  const { head, groups } = concepts
  if (!head) return []
  const strong = groups.filter((c) => c.strong)
  const out = [...strong.map((c) => c.hr), ...groups.filter((c) => c !== head && c.key !== 'eu').map((c) => `${head.hr} ${c.hr}`)]
  return [...new Set(out)].slice(0, max)
}

/** Koliko pojmova teme rad pogada (naslov i sazetak) i pogada li glavni pojam: za poredak unutar relevantnih. */
export function conceptCoverage(candidate: Pick<SourceCandidate, 'title' | 'abstract'>, concepts: TopicConcepts): { groups: number; head: boolean } {
  const found = hits(`${candidate.title} ${candidate.abstract ?? ''}`, concepts.groups)
  return { groups: found.filter((c) => c.key !== 'eu').length, head: concepts.head !== null && found.includes(concepts.head) }
}

