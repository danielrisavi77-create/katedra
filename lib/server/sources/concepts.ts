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
import { glossaryEnglish, glossaryPhrases, isStopTerm } from './queries'
import type { StudyLanguage } from './study-language'
import { studyTermFor } from './study-language'
import type { SourceCandidate } from './types'

export interface ConceptGroup {
  key: string
  /** Jak pojam nosi temu; slab (npr. "države članice", "EU") samo potvrduje jak pojam. */
  strong: boolean
  en: string
  hr: string
  re: RegExp
  /** Srodni pojmovi struke (svedeni tekst): samo za provjeru prijedloga modela, kad tema nosi kraticu ili pojam (GDPR -> osobni podaci, privatnost). */
  expand?: string
  /** Okvir mjesta (naziv zemlje): sam nije pojam teme. Ne ide na popis pojmova probira ni u samostalan upit; ostaje u upitima uz glavni pojam, u presudi i u poretku. */
  geo?: boolean
  /**
   * Prijevod modela kojeg rječnik ne potvrđuje ("dekubitus": "pressure injury"): služi samo za engleske upite i za presudu
   * "možda", pa o radu odlučuje probir. Nikad ne čini rad relevantnim i ne postaje engleski oblik pojma.
   */
  searchEn?: { en: string; re: RegExp }
  /**
   * Riječ teme koju već nosi višerječni pojam modela ("dijagnostike" uz "vibracijska dijagnostika"). Sama nije pojam ni upit: služi
   * samo da hrvatski rad s dvjema takvim riječima, u drugom slogu, stigne do probira.
   */
  part?: boolean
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
  /** Pojmovi koje je predlozio model (concept step), nakon deterministicke provjere; bez prijedloga nema polja. */
  proposal?: { accepted: string[]; rejected: Array<{ hr: string; en: string; reason: string }> }
}

/** Pojam koji predlaze model (uloga checks) iz teme i pitanja: hrvatski i engleski oblik, jak ili slab. */
export interface ProposedConcept { hr: string; en: string; strong: boolean }

/** Svodenje za usporedbu: mala slova, đ -> d, bez dijakritika, interpunkcija u razmake. */
export function foldText(text: string): string {
  return ` ${foldDiacritics(text).replace(/[^a-z0-9]+/g, ' ').trim()} `
}

const g = (key: string, strong: boolean, en: string, hr: string, re: RegExp, expand?: string): ConceptGroup => ({ key, strong, en, hr, re, ...(expand ? { expand } : {}) })
const geoGroup = (key: string, en: string, hr: string, re: RegExp): ConceptGroup => ({ ...g(key, false, en, hr, re), geo: true })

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
  g('communication', false, 'communication', 'komunikacija', / (?:communicat\w*|komunikac\w*|rhetoric\w*|retori\w*|discours\w*|diskurs\w*)/),
  g('elections', false, 'elections', 'izbori', / (?:election\w*|elector\w*|parliamentary elect\w*|izbor\w*)/),
  g('politicians', false, 'politicians', 'političari', / (?:politician\w*|politicar\w*|political leader\w*|party leader\w*|celni\w*)/),
  geoGroup('croatia', 'Croatia', 'Hrvatska', / (?:croatia\w*|hrvatsk\w*)/),
  // Pravo i zastita podataka (kratice potvrduju puni oblik i engleski oblik; "expand" pusta srodne pojmove u provjeru prijedloga modela).
  g('gdpr', true, 'General Data Protection Regulation', 'GDPR',
    / (?:gdpr|ouzp|opc\w* uredb\w* o zastit\w* (?:osobnih )?podata\w*|general data protection regulation|data protection regulation)\b/,
    'opca uredba o zastiti podataka OUZP zastita osobnih podataka personal data protection privatnost privacy'),
  g('employeeMonitoring', true, 'employee monitoring', 'nadzor zaposlenika',
    / (?:nadzor\w*(?: \w+){0,3} (?:zaposlenik\w*|zaposlen\w*|radnik\w*)|(?:zaposlenik\w*|radnik\w*) nadzor\w*|nadzir\w*(?: \w+){0,3} (?:zaposlenik\w*|radnik\w*)|nadzor\w* na radno\w* mjest\w*|(?:employee|workplace|employer) (?:monitoring|surveillance)|surveillance (?:in|at) the workplace|surveillance of (?:employees|workers)|monitoring (?:of )?(?:employees|workers)|privacy (?:at work|in the workplace))/,
    'video nadzor videonadzor video surveillance privatnost na radnom mjestu privacy at work zastita osobnih podataka zaposlenika employee data protection'),
  g('videoSurveillance', true, 'video surveillance', 'videonadzor', / (?:video ?nadzor\w*|video surveillance|cctv)/),
  g('privacy', false, 'privacy', 'privatnost', / (?:privatnost\w*|privacy)/),
]

/** Opce rijeci koje same nikad nisu pojam teme (korijeni, svedeno). */
const GENERIC_ROOTS = [
  'securi', 'sigurn', 'state', 'drzav', 'politi', 'polici', 'europ', 'social', 'socija', 'drustv', 'public', 'javn', 'nation', 'nacion',
  'econom', 'gospod', 'analy', 'analiz', 'theor', 'teori', 'role', 'ulog', 'model', 'system', 'sustav', 'process', 'proces', 'develop', 'razvoj',
  'govern', 'vlad', 'power', 'moc', 'unij', 'union', 'study', 'studij', 'case', 'slucaj', 'impact', 'utjec', 'effect', 'ucin',
  // Opce rijeci tema ("primjena alata", "granice nadzora"): povukle su GIS, CAM i telemedicinu u probir i upite.
  'primjen', 'applic', 'alat', 'tool', 'granic', 'boundar', 'praks', 'practi', 'mogucn', 'izazov', 'challen',
  // Mjere i vremenski pridjevi ("ucestalost", "dnevnim") i pridjevi zemlje ili jezika ("francuskim"): ostatak recenice, ne pojam teme.
  // Jezik studija nosi study-language.ts, naziv zemlje je okvir (geo), pa ni jedno ni drugo samo nije pojam.
  'ucesta', 'frequ', 'dnevn', 'daily', 'tjedn', 'mjesec', 'godisn', 'francu', 'frenc', 'njemac', 'german', 'talijan', 'italia', 'spanj', 'spani', 'engles', 'englis', 'americ', 'hrvats', 'croati',
]
const isGeneric = (stem: string) => GENERIC_ROOTS.some((r) => stem.startsWith(r) || r.startsWith(stem))

const FALLBACK_STOP = new Set(['koliko', 'teorije', 'teorija', 'nacin', 'nakon', 'prije', 'tijekom', 'izmedu', 'unutar', 'kojem', 'kojoj', 'koji', 'koja', 'koje',
  'djeluje', 'oblikuje', 'imaju', 'objasnjavaju', 'ponajprije', 'okvir', 'okviru', 'akter', 'podrucju', 'mjeri', 'kojim', 'what', 'which', 'how', 'does'])

function fallbackGroups(text: string, taken: ConceptGroup[]): ConceptGroup[] {
  const out: Array<{ at: number; c: ConceptGroup }> = []
  const folded = foldDiacritics(text)
  // Izvorni oblik (s dijakriticima) kad svodenje cuva duljinu (NFC tekst), inace svedeni.
  const original = (a: number, b: number, fallback: string) => (folded.length === text.length ? text.slice(a, b).toLowerCase() : fallback)
  // Visecrijecni pojmovi iz rjecnika ("pravo na zaborav", "strojno ucenje") ostaju jedna skupina s engleskim oblikom.
  const covered: Array<[number, number]> = []
  for (const p of glossaryPhrases(text)) {
    if (taken.some((t) => t.re.test(` ${p.match} `)) || covered.some(([a, b]) => p.at < b && p.end > a)) continue
    covered.push([p.at, p.end])
    const hr = original(p.at, p.end, p.match)
    out.push({ at: p.at, c: g(`t:${p.match.replace(/\s+/g, '_').slice(0, 24)}`, true, p.en, hr, groupRegex(p.match, p.en)) })
  }
  const re = /[a-z0-9]+/g
  let single = 0
  for (let m = re.exec(folded); m; m = re.exec(folded)) {
    const raw = m[0]
    if (single >= 4) break
    if (raw.length < 5 || /^\d+$/.test(raw) || FALLBACK_STOP.has(raw) || isStopTerm(raw)) continue
    if (covered.some(([a, b]) => m!.index >= a && m!.index < b)) continue
    // Korijen bez nastavka (skolama -> skol, obrazovanje -> obrazo): hrvatska sklonidba mijenja zadnja slova.
    const stem = raw.slice(0, Math.min(6, Math.max(4, raw.length - 3)))
    if (isGeneric(stem) || out.some((x) => x.c.key === `t:${stem}`)) continue
    if (taken.some((t) => t.re.test(` ${raw} `))) continue
    // Engleski oblik iz rjecnika (obrazovanje -> education), da engleski rad pogodi isti pojam.
    const en = glossaryEnglish(raw)
    const enStem = en ? foldDiacritics(en).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 6) : null
    const pattern = new RegExp(` (?:${stem}${enStem && enStem !== stem ? `|${enStem}` : ''})\\w*`)
    out.push({ at: m.index, c: g(`t:${stem}`, true, en ?? raw, raw, pattern) })
    single += 1
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 5).map((x) => x.c)
}

// ---------------------------------------------------------------------------------------------
// Pojmovi koje predlaze model: vrijede samo kad ih deterministicka provjera potvrdi iz teme i pitanja.

const CONNECTORS = new Set(['i', 'u', 'na', 'za', 'od', 'do', 'te', 'sa', 's', 'o', 'po', 'pri', 'kroz', 'of', 'the', 'and', 'to', 'be', 'in', 'on', 'for', 'a', 'an', 'by', 'with'])
const formWords = (form: string) => foldDiacritics(form).split(/[^a-z0-9]+/).filter((w) => w && !CONNECTORS.has(w))
/** Hrvatski korijen bez nastavka, 3 do 6 znakova (suma -> sum, promet -> prome, podataka -> podata). */
const hrStem = (w: string) => (w.length <= 5 ? w.slice(0, Math.max(3, w.length - 1)) : w.slice(0, Math.max(5, Math.min(w.length - 2, 6))))
const enStem = (w: string) => (w.length <= 4 ? w : w.replace(/(?:ies|es|s|y|e)$/, ''))
/** Srodnica: hrvatski i engleski oblik istog korijena (inflacija/inflation, autoenkoder/autoencoder, komunikacija/communication). */
const cognate = (w: string) => w.replace(/([a-z])\1/g, '$1').replace(/ph/g, 'f').replace(/th/g, 't').replace(/k/g, 'c').replace(/z/g, 's').replace(/[jy]/g, 'i')

function formPattern(words: string[], stem: (w: string) => string): string {
  return words.map((w) => `${stem(w)}\\w*`).join(' (?:\\w+ ){0,2}')
}

/** Regex skupine iz hrvatskog i engleskog oblika (svedeni tekst, do dvije umetnute rijeci izmedu pojmova). */
export function groupRegex(hr: string, en: string): RegExp {
  const hw = formWords(hr)
  const ew = formWords(en)
  const parts = [hw.length ? formPattern(hw, hrStem) : '', ew.length ? formPattern(ew, enStem) : ''].filter(Boolean)
  return new RegExp(` (?:${[...new Set(parts)].join('|')})`)
}

const PROPOSAL_MAX = 6
const FORM_MAX = 80

/**
 * Deterministicka provjera prijedloga modela. Hrvatski oblik mora biti u temi ili pitanju (svaka sadrzajna rijec
 * korijenom). Engleski oblik mora biti u temi ili pitanju, ili prijevod iz rjecnika struke (rijec ili visecrijecni
 * pojam iz teme), ili srodnica rijeci teme (isti korijen od 5 slova). Ono sto ne prode ne ulazi; opca rijec nije jak pojam.
 */
export function validateProposedConcepts(proposed: readonly ProposedConcept[], topic: string, researchQuestion = '', taken: readonly ConceptGroup[] = []): { groups: ConceptGroup[]; rejected: Array<{ hr: string; en: string; reason: string }>; covered: Array<{ hr: string; en: string }> } {
  const source = `${topic} ${researchQuestion}`
  // Kratica ili pojam struke u temi (GDPR, nadzor zaposlenika) potvrduje i svoje srodne oblike (puni naziv, osobni podaci, privatnost).
  const foldedSource = foldText(source)
  const expansion = CONCEPT_VOCABULARY.filter((c) => c.expand && c.re.test(foldedSource)).map((c) => `${c.hr} ${c.en} ${c.expand}`).join(' ')
  const topicWords = [...new Set(foldDiacritics(`${source} ${expansion}`).split(/[^a-z0-9]+/).filter((w) => w.length >= 3))]
  const glossary = new Set<string>()
  for (const w of topicWords) for (const e of formWords(glossaryEnglish(w) ?? '')) glossary.add(e)
  for (const p of glossaryPhrases(source)) for (const e of formWords(p.en)) glossary.add(e)
  const inTopic = (w: string) => topicWords.some((t) => t === w || (w.length >= 5 && t.startsWith(w.slice(0, 5))))
  const hrOk = (w: string) => { const st = hrStem(w).slice(0, 5); return topicWords.some((t) => t.startsWith(st)) }
  const enOk = (w: string) => inTopic(w) || glossary.has(w) || (w.length >= 5 && topicWords.some((t) => cognate(t).startsWith(cognate(w).slice(0, 5))))
  const groups: ConceptGroup[] = []
  const rejected: Array<{ hr: string; en: string; reason: string }> = []
  // Prijedlog koji je rjecnicki par vec postojeceg pojma (GDPR i "Opca uredba o zastiti podataka"): pojam je pokriven, a prijedlog nije odbijen.
  const covered: Array<{ hr: string; en: string }> = []
  for (const p of proposed.slice(0, PROPOSAL_MAX * 2)) {
    const hr = (p.hr ?? '').replace(/\s+/g, ' ').trim().slice(0, FORM_MAX)
    const en = (p.en ?? '').replace(/\s+/g, ' ').trim().slice(0, FORM_MAX)
    const hw = formWords(hr).filter((w) => w.length >= 3)
    const ew = formWords(en).filter((w) => w.length >= 2)
    if (!hw.length || !ew.length) { rejected.push({ hr, en, reason: 'prazan oblik' }); continue }
    if (hw.length > 5 || ew.length > 6) { rejected.push({ hr, en, reason: 'predug pojam' }); continue }
    if (!hw.every(hrOk)) { rejected.push({ hr, en, reason: 'hrvatski oblik nije u temi ni pitanju' }); continue }
    // Hrvatski oblik je potvrden temom; nepotvrden engleski oblik ne ulazi, ali pojam ostaje na hrvatskom (kao pojmovi
    // teme bez rjecnika). Prije se cijeli pojam odbacivao, pa je pretraga isla na opce rijeci teme ("primjena", "granice").
    // Samo visecrijecni pojam (jednu rijec teme vec pokriva pojam teme s rjecnikom) i samo kao slab pojam: hrvatski oblik
    // ne pogada engleske naslove, pa ne smije odlucivati o relevantnosti, samo daje hrvatske upite i potporu.
    const enConfirmed = ew.every(enOk)
    // Jedna riječ teme vrijedi kad je razlikovna, kad je rječnik nema i kad je model prevodi stručnim nazivom ("dekubitus": "pressure injury").
    const single = hw.length === 1 && p.strong && ew.length >= 2 && !isGeneric(hrStem(hw[0])) && !glossaryEnglish(hw[0])
    if (!enConfirmed && hw.length < 2 && !single) { rejected.push({ hr, en, reason: 'engleski oblik nije u temi, rjecniku ni srodnica' }); continue }
    const useEn = enConfirmed ? en : hr
    if (!enConfirmed) rejected.push({ hr, en, reason: 'engleski oblik nije u temi, rjecniku ni srodnica; prijevod služi samo pretrazi' })
    const re = groupRegex(hr, useEn)
    const probe = foldText(`${hr} ${useEn}`)
    const known = [...taken, ...groups]
    // Sužen pojam ("alati digitalnog marketinga" uz "digitalni marketing"): imenica ispred CIJELOG visecrijecnog pojma nije taj
    // isti pojam, pa ne otpada kao duplikat; ulazi kao slab (ne sužava presudu relevantnosti). Ostala preklapanja
    // ("video nadzor" uz videonadzor, "Opca uredba o zastiti podataka" uz GDPR) i dalje su pokrivena.
    const tail = foldText(formWords(hr).slice(1).join(' '))
    const narrowing = known.some((t) => formWords(t.hr).length >= 2 && new RegExp(`^ ${formPattern(formWords(t.hr), hrStem)} $`).test(tail))
    if (!narrowing && known.some((t) => t.re.test(probe) || re.test(foldText(`${t.hr} ${t.en}`)))) { if (enConfirmed) covered.push({ hr, en }); continue }
    if (narrowing && known.some((t) => foldText(t.hr) === foldText(hr))) continue
    const generic = hw.length === 1 && isGeneric(hrStem(hw[0]))
    const group = g(`m:${hw.map(hrStem).join('_').slice(0, 24)}`, enConfirmed && Boolean(p.strong) && !generic && !narrowing, useEn, hr, re)
    // Samo jak pojam s višerječnim prijevodom: jedna opća riječ ("prevention", "bearings") vraća radove iz tuđih područja.
    groups.push(!enConfirmed && p.strong && ew.length >= 2 ? { ...group, searchEn: { en, re: new RegExp(` (?:${formPattern(ew, enStem)})`) } } : group)
    if (groups.length >= PROPOSAL_MAX) break
  }
  return { groups, rejected, covered }
}

const EU_AREA_KEYS = ['cfsp', 'lisbon'] as const

/**
 * Pojmovne skupine teme i pitanja: rjecnik struke, pojmovi koje je predlozio model (nakon deterministicke provjere),
 * a bez oba prvi razlikovni pojmovi teme s rjecnikom. Deterministicki za isti ulaz.
 */
export function topicConcepts(topic: string, researchQuestion = '', proposed?: readonly ProposedConcept[] | null): TopicConcepts {
  const positioned = (text: string) => {
    const folded = foldText(text)
    return CONCEPT_VOCABULARY.map((c) => ({ c, at: folded.search(c.re) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.c)
  }
  const fromTopic = positioned(topic)
  const fromQuestion = positioned(researchQuestion).filter((c) => !fromTopic.includes(c))
  let groups = [...fromTopic, ...fromQuestion]
  // Bez jakog pojma iz rjecnika struke vrijede pojmovi iz teme (fallbackGroups); prihvaceni prijedlog modela ih ne smije
  // ugasiti za rijeci teme koje nijedan prihvaceni pojam ne pokriva (djelomicno odbijen prijedlog).
  const vocabularyStrong = groups.some((c) => c.strong)
  let accepted: ConceptGroup[] = []
  let lead: ConceptGroup | null = null
  let proposal: TopicConcepts['proposal']
  if (proposed?.length) {
    const checked = validateProposedConcepts(proposed, topic, researchQuestion, groups)
    accepted = checked.groups
    proposal = { accepted: [...checked.groups.map((c) => c.hr), ...checked.covered.map((c) => c.hr)], rejected: checked.rejected }
    if (checked.groups.length) {
      // Redom pojavljivanja u temi pa u pitanju (isti poredak kao rjecnik), da glavni pojam bude prvi pojam teme.
      const at = (c: ConceptGroup) => { const t = foldText(topic).search(c.re); if (t >= 0) return t; const q = foldText(researchQuestion).search(c.re); return q >= 0 ? 10_000 + q : 20_000 }
      groups = [...groups, ...checked.groups].map((c, i) => ({ c, i, at: at(c) })).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.c)
    }
  }
  // Srodni slabi pojam: ZVSP je dio vanjske politike EU, pa "EU foreign policy" potvrduje temu (sam ne daje relevantnost).
  if (groups.some((c) => c.key === 'cfsp') && !groups.some((c) => c.key === 'foreignPolicy')) groups.push(CONCEPT_VOCABULARY.find((c) => c.key === 'foreignPolicy')!)
  // Srodni pojam: videonadzor je oblik nadzora zaposlenika (rad "Videonadzor na radnom mjestu" nosi temu iako ne kaze "nadzor zaposlenika").
  // Isti pojam koji je model vec predlozio (hr i en oblik) ne dodaje se drugi put ("videonadzor" dvaput).
  const videoProbe = foldText('videonadzor video surveillance')
  if (groups.some((c) => c.key === 'employeeMonitoring') && !groups.some((c) => c.key === 'videoSurveillance' || c.re.test(videoProbe))) groups.push(CONCEPT_VOCABULARY.find((c) => c.key === 'videoSurveillance')!)
  // Tema izvan rječnika: jaki pojmovi modela (hrvatski oblik potvrđen temom, engleski samo za pretragu) nose temu umjesto njezinih
  // pojedinačnih riječi. Prije su upiti bili "sestrinska", "vibracijske", "prevention", pa su u probir dolazila tuđa područja.
  // Pojam čije sve riječi rječnik zna prevesti ne treba prijevod modela (koji se s rječnikom ne slaže).
  const beyondGlossary = (c: ConceptGroup) => Boolean(c.searchEn) && !formWords(c.hr).filter((w) => w.length >= 3).every((w) => glossaryEnglish(w))
  if (!groups.some((c) => c.strong) && accepted.some(beyondGlossary)) {
    const strongOnes = accepted.map((c) => (beyondGlossary(c) ? { ...c, strong: true } : c))
    groups = groups.map((c) => strongOnes[accepted.indexOf(c)] ?? c)
    accepted = strongOnes
    // Prvi pojam modela je pojam o kojem je rad; "sestrinska skrb" na početku naslova teme je tek okvir.
    lead = accepted.find((c) => c.strong) ?? null
    const words = accepted.flatMap((c) => formWords(c.hr).filter((w) => w.length >= 3))
    const rest = fallbackGroups(topic, groups)
    groups = [...groups, ...rest.map((c) => (formWords(c.hr).some((w) => words.some((a) => sameWordRoot(a, w))) ? { ...c, strong: false, part: true } : c))]
  } else if (!groups.some((c) => c.strong)) groups = [...fallbackGroups(`${topic}`, groups.filter((c) => !(c.key.startsWith('m:') && foldText(c.en) === foldText(c.hr)))), ...groups]
  else if (!vocabularyStrong && accepted.length) groups = [...groups, ...uncoveredFallback(topic, groups, accepted)]
  const inTopic = (c: ConceptGroup) => foldText(topic).search(c.re) >= 0
  const head = lead ?? groups.find((c) => c.strong && inTopic(c)) ?? groups.find((c) => c.strong) ?? null
  const keys = new Set(groups.map((c) => c.key))
  const eu = ['cfsp', 'lisbon', 'eu', 'integration', 'intergov', 'supranational'].some((k) => keys.has(k)) && (keys.has('eu') || keys.has('cfsp') || keys.has('lisbon'))
  return { groups, head, eu, euAreas: EU_AREA_KEYS.filter((k) => keys.has(k)), ...(proposal ? { proposal } : {}) }
}

/** Rijec je pokrivena kad dijeli korijen s rijecju pojma: hrvatska sklonidba mijenja kraj (mala/malim, srednja/srednjim, poduzeca/poduzecima). */
function sameWordRoot(a: string, b: string): boolean {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1
  return n >= 3 && n >= Math.min(5, Math.min(a.length, b.length) - 1)
}

/**
 * Pojmovi teme iz rjecnika (fallbackGroups) koje nijedan prihvaceni prijedlog ne pokriva ni jednom rijecju. Dodaju se
 * iza prijedloga (glavni pojam i jezgra ostaju pojmovi modela); pojam ciju rijec prijedlog vec nosi ne dodaje se, da isti
 * pojam ne bude dvije jake skupine (to bi olaksalo presudu "relevantno"), niti kao ostatak recenice kraj pojma modela
 * ("malim", "srednjim" kraj "mala i srednja poduzeca").
 */
function uncoveredFallback(topic: string, taken: readonly ConceptGroup[], accepted: readonly ConceptGroup[]): ConceptGroup[] {
  // Pojam samo na hrvatskom (nepotvrden engleski oblik) ne pokriva rijeci teme koje imaju engleski oblik iz rjecnika:
  // inace bi slab hrvatski pojam sakrio jaki engleski (izmjereno: "primary health care"). Rijec bez engleskog oblika
  // (nema je u rjecniku) ne pogada nista sto pojam modela vec ne pogada, pa je pokriva svaki prihvaceni pojam.
  const hrOnly = (c: ConceptGroup) => c.key.startsWith('m:') && foldText(c.en) === foldText(c.hr)
  const wordsOf = (cs: readonly ConceptGroup[]) => cs.flatMap((c) => formWords(c.hr).filter((w) => w.length >= 3))
  const coveredByAny = wordsOf(accepted)
  const coveredByEnglish = wordsOf(accepted.filter((c) => !hrOnly(c)))
  return fallbackGroups(topic, taken.filter((c) => !hrOnly(c))).filter((c) => {
    const hasEnglish = foldText(c.en) !== foldText(c.hr)
    const by = hasEnglish ? coveredByEnglish : coveredByAny
    return !formWords(c.hr).filter((w) => w.length >= 3).some((w) => by.some((a) => sameWordRoot(a, w)))
  })
}

/**
 * Pojmovi na jeziku studija: conceptVerdict inace poznaje samo hrvatske i engleske oblike pa strani kandidati (npr. francuski
 * rad o anglicizmima) padaju na presudi. Oblik na jeziku dolazi iz rjecnika struke (study-language.ts); pojam bez oblika ostaje kakav je.
 */
export function withStudyForms(concepts: TopicConcepts, languages: readonly StudyLanguage[]): TopicConcepts {
  if (!languages.length) return concepts
  const widen = (c: ConceptGroup): ConceptGroup => {
    const extra = languages.map((l) => studyTermFor(l, c.hr)).filter((t): t is string => Boolean(t)).map((t) => groupRegex(t, t).source)
    return extra.length ? { ...c, re: new RegExp(`${c.re.source}|${extra.join('|')}`) } : c
  }
  const groups = concepts.groups.map(widen)
  const head = concepts.head ? groups[concepts.groups.indexOf(concepts.head)] ?? concepts.head : null
  return { ...concepts, groups, head }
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
export function conceptVerdict(candidate: Pick<SourceCandidate, 'title' | 'abstract'> & { type?: SourceCandidate['type'] }, concepts: TopicConcepts): RelevanceVerdict | null {
  if (!concepts.groups.length) return null
  const topical = concepts.groups.filter((c) => !c.part)
  const inTitle = hits(candidate.title, topical)
  const inAbstract = hits(candidate.abstract ?? '', topical).filter((c) => !inTitle.includes(c))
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
    const focus = titleFocus(candidate.title, topical)
    const headTitle = head !== null && inTitle.includes(head)
    if (focus.share >= 0.3 || (headTitle && focus.words <= 6)) return { level: 'relevant', basis: 'pojmovi', reason: `Pogađa jezgru teme (${describe()}).` }
    return { level: 'maybe', basis: 'pojmovi', reason: `Pojmovi teme su u naslovu samo usput (${describe()}); rad je možda o drugoj temi.` }
  }
  // Knjiga ili poglavlje o glavnom pojmu teme (udzbenik, prirucnik, monografija): nosi pojam i teorijski okvir i bez sazetka u kojem bi bio
  // drugi pojam (registri knjigama rijetko daju sazetak), pa jedan jak pojam u naslovu usmjerenom na njega dovoljan je za "relevantno".
  // Naslov mora biti dovoljno usmjeren (bar pola sadrzajnih rijeci je pojam teme); probir modelom odlucuje je li izvor o temi rada.
  if ((candidate.type === 'book' || candidate.type === 'chapter') && head !== null && inTitle.includes(head) && head.strong) {
    const focus = titleFocus(candidate.title, topical)
    if (focus.share >= 0.5) return { level: 'relevant', basis: 'pojmovi', reason: `Knjiga ili poglavlje o glavnom pojmu teme (${describe()}); nosi pojam i teorijski okvir.` }
  }
  // Bez jakog pojma: tri slaba pojma teme (npr. vanjska politika EU, Lisabonski ugovor, drzave clanice), jedan u naslovu, su "mozda".
  if (strongAll.length || (all.length >= 3 && inTitle.length > 0)) {
    return { level: 'maybe', basis: 'pojmovi', reason: `Samo djelomično pogađa temu (${describe()}); provjeri prije uvrštavanja.` }
  }
  // Prijevod modela izvan rječnika u naslovu: engleski rad o temi ne smije otpasti prije probira, ali sam prijevod ne presuđuje.
  const proposed = topical.find((c) => c.searchEn?.re.test(foldText(candidate.title)))
  if (proposed) return { level: 'maybe', basis: 'pojmovi', reason: `Naslov nosi engleski oblik pojma "${proposed.hr}" koji rječnik ne potvrđuje; odlučuje probir.` }
  const parts = hits(candidate.title, concepts.groups.filter((c) => c.part))
  if (parts.length >= 2) return { level: 'maybe', basis: 'pojmovi', reason: `Naslov nosi riječi teme (${parts.map((c) => c.hr).join(', ')}), ali ne i cijeli pojam; odlučuje probir.` }
  return null
}

/** Pojam bez engleskog oblika (nepotvrdeni engleski oblik ostaje hrvatski): u engleskom upitu bio bi hrvatska rijec usred engleskog upita. */
const hrOnlyForm = (c: ConceptGroup) => foldText(c.en) === foldText(c.hr)

/** Engleski oblici koje je dao samo model (searchEn), redom pojmova teme. */
export const proposedEnglish = (concepts: Pick<TopicConcepts, 'groups'>): string[] => [...new Set(concepts.groups.flatMap((c) => (c.searchEn ? [c.searchEn.en] : [])))]

/** Kratki upiti iz pojmova (glavni pojam uz ostale, hrvatski i engleski). Prazno bez pojmova. Engleski upit nikad ne miješa hrvatski pojam. */
export function conceptQueries(concepts: TopicConcepts, max = 3): { hr: string[]; en: string[] } {
  const { head, groups } = concepts
  if (!head) return { hr: [], en: [] }
  const others = groups.filter((c) => c !== head && c.key !== 'eu' && !c.part)
  const strongOthers = others.filter((c) => c.strong)
  const pairs: Array<[ConceptGroup, ConceptGroup]> = others.map((o) => [head, o])
  if (strongOthers.length >= 1) {
    const s = strongOthers[0]
    for (const o of others) if (o !== s && !o.strong) pairs.push([s, o])
  }
  const build = (lang: 'hr' | 'en') => {
    const out: string[] = [head[lang]]
    for (const [a, b] of pairs) {
      if (lang === 'en' && (hrOnlyForm(a) || hrOnlyForm(b))) continue
      // Isti oblik dvaput ("videonadzor videonadzor") nije upit.
      if (foldText(a[lang]) === foldText(b[lang])) continue
      // Suzeni pojam vec nosi siri ("alati digitalnog marketinga"): spoj bi ponovio iste rijeci.
      out.push(groupRegex(a[lang], a[lang]).test(foldText(b[lang])) ? b[lang] : `${a[lang]} ${b[lang]}`)
    }
    return [...new Set(out)].slice(0, max)
  }
  // Pojmovi čiji je prijevod dao samo model: bez njih je engleska pretraga tema izvan rječnika bila prazna ili jedna opća riječ.
  const proposed = proposedEnglish(concepts)
  if (!proposed.length) return { hr: build('hr'), en: build('en') }
  const known = build('en').filter((q) => !(hrOnlyForm(head) && foldText(q) === foldText(head.en)))
  const pair = proposed.length >= 2 ? [`${proposed[0]} ${proposed[1]}`] : []
  return { hr: build('hr'), en: [...new Set([...known.slice(0, 1), ...proposed.slice(0, 2), ...pair, ...known.slice(1)])].slice(0, max + 1) }
}

/**
 * Upiti za knjige i poglavlja: glavni pojam uz SVAKI jak pojam teme (ne samo uz prvi), jedan jezik po upitu. Opci upit "social media"
 * vraca prirucnike o drustvenim mrezama bez veze s pitanjem (druga tema), pa knjiga o temi nema; pojam uz drugi pojam teme
 * ("social media youth political engagement") trazi knjigu o samom pitanju. Prazno kad nema pojmova.
 */
export function bookQueries(concepts: TopicConcepts, max = 4): { hr: string[]; en: string[] } {
  const { head, groups } = concepts
  if (!head) return { hr: [], en: [] }
  const others = groups.filter((c) => c !== head && c.key !== 'eu' && !c.geo && !c.part)
  const strong = others.filter((c) => c.strong)
  const build = (lang: 'hr' | 'en') => {
    const usable = (lang === 'en' ? others.filter((c) => !hrOnlyForm(c)) : others)
    const preferred = [...usable.filter((c) => c.strong), ...usable.filter((c) => !c.strong)]
    const out = preferred.filter((o) => foldText(o[lang]) !== foldText(head[lang])).map((o) => `${head[lang]} ${o[lang]}`)
    // Dva jaka pojma teme bez glavnog ("youth political engagement") su i sama upit za knjigu o pitanju.
    if (lang === 'en' && strong.length >= 2) out.push(strong.filter((c) => !hrOnlyForm(c)).slice(0, 2).map((c) => c.en).join(' '))
    out.push(head[lang])
    return [...new Set(out.filter((q) => q.trim().split(/\s+/).length >= 1))].slice(0, max)
  }
  const proposed = proposedEnglish(concepts)
  const known = build('en').filter((q) => !proposed.length || !(hrOnlyForm(head) && q.startsWith(head.en)))
  return { hr: build('hr'), en: [...new Set([...proposed.slice(0, 2), ...known])].slice(0, max) }
}

/** Hrvatski upiti iz pojmova (za OpenAlex s filtrom jezika): svaki jak pojam sam, pa glavni pojam uz ostale. */
export function croatianQueries(concepts: TopicConcepts, max = 4): string[] {
  const { head, groups } = concepts
  if (!head) return []
  const strong = groups.filter((c) => c.strong)
  const out = [...strong.map((c) => c.hr), ...groups.filter((c) => c !== head && c.key !== 'eu' && !c.part).map((c) => `${head.hr} ${c.hr}`)]
  return [...new Set(out)].slice(0, max)
}

/** Koliko pojmova teme rad pogada (naslov i sazetak) i pogada li glavni pojam: za poredak unutar relevantnih. */
export function conceptCoverage(candidate: Pick<SourceCandidate, 'title' | 'abstract'>, concepts: TopicConcepts): { groups: number; head: boolean } {
  const text = `${candidate.title} ${candidate.abstract ?? ''}`
  const folded = foldText(text)
  // Engleski oblik iz prijedloga modela broji se u poretku i kao glavni pojam (presudu daje probir); inače bi strani radovi bili samo dopuna.
  const found = concepts.groups.filter((c) => !c.part && (c.re.test(folded) || Boolean(c.searchEn?.re.test(folded))))
  return { groups: found.filter((c) => c.key !== 'eu').length, head: concepts.head !== null && found.includes(concepts.head) }
}


/**
 * Upiti za pravo: glavni pojam s pravnim kvalifikatorom (zakon, uredba, "labour law", "data protection law"). Bez njega "employee monitoring"
 * vraca tehnicke naslove (Android, IoT sustavi za nadzor), a ne propise ni pravnu literaturu. Prazno bez glavnog pojma.
 */
export function legalQueries(concepts: TopicConcepts, text: string): { hr: string[]; en: string[] } {
  const { head } = concepts
  if (!head) return { hr: [], en: [] }
  const f = foldText(text)
  const labour = /\b(?:zaposlen|radnik|radni|poslodav|rad(?:u|a)\b|employ|worker|labou?r)/.test(f)
  const data = concepts.groups.some((c) => c.key === 'gdpr' || c.key === 'privacy') || /\b(?:podat|privat|gdpr|data|privacy)/.test(f)
  // Pojam bez potvrdenog engleskog oblika trazi se prijevodom modela, nikad hrvatskom rijecju u engleskom upitu.
  const headEn = hrOnlyForm(head) ? head.searchEn?.en : head.en
  const en = headEn ? [`${headEn} law`] : []
  if (headEn && labour) en.push(`${headEn} labour law`)
  if (headEn && data) en.push(`${headEn} data protection law`)
  const hr = [`${head.hr} pravo`, `${head.hr} zakon`]
  if (data) hr.push(`${head.hr} zaštita osobnih podataka`)
  return { hr: [...new Set(hr)], en: [...new Set(en)] }
}
