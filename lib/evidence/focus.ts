// Rangiranje odlomaka za jedno potpoglavlje: naslov, sadržaj i vlastita imena iz plana, neosjetljivo na dijakritike.
// Neutralno (bez uputa modelu): isti poredak koriste preglednik pri izboru i server pri slaganju upute.
import { glossaryEnglish } from '../server/sources/queries'
import { rankPassages, type ScoredPassage } from './rank'
import { FOCUS_TERMS } from './focus-terms'
import { carriesFormula, carriesTable, DECISION, looksLikeStudyMethod } from './passages'
import { extractNumbers, foldDiacritics, stripCitations, tokenize } from './text'
import { isJudgment, type LegalSourceLike } from '../academic/legal-source'
import { familyNames } from '../academic/source-names'
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import type { DocumentPart } from './document-parts'
import type { EvidencePassage } from './types'

export interface PassageFocus {
  /** Naslov dijela koji se piše. */
  title?: string
  /** Što plan stavlja u dio. */
  text?: string
  /** Uloga poglavlja (metodologija traži opis postupka, ostali dijelovi nalaz i zaključak). */
  role?: string
  /** Naslovi planiranih izvora: vežu hrvatski plan i strani izvor kad rječnik nema pojam. */
  sourceTitles?: string
  /** Širi okvir (poglavlje, tema rada, pitanje, upiti): samo razrješava izjednačene. */
  context?: string
  /** Naslov rada: njegove riječi dijele svi odlomci, pa ne odlučuju o potpoglavlju. */
  topic?: string
  /** Izvori (id) koje plan dodjeljuje dijelu. */
  planned?: readonly string[]
  /** Natpisi tablica koje plan stavlja u ovaj dio: njihovi redci i stupci traže građu jednako kao naslov. */
  table?: string
}

/** Najbolji odlomak planiranog izvora diže se na ovaj udio najboljeg uopće, ali najviše PLANNED_LIFT_MAX puta. */
const PLANNED_LIFT_TO = 0.85
const PLANNED_LIFT_MAX = 3.5

const TOPIC_SHARE = 0.4
const NAME_WEIGHT = 5
const TITLE_WEIGHT = 3
const TEXT_WEIGHT = 2
const CONTEXT_WEIGHT = 0.5
const SOURCE_TITLE_WEIGHT = 0.5
/** Srodna riječ drugog jezika ("komunikacija", "communication") vrijedi manje od iste riječi. */
const COGNATE_WEIGHT = 0.6
/** Prijevod pojma iz rječnika: hrvatski plan i strani izvor inače nemaju zajedničkih riječi. */
const TRANSLATION_WEIGHT = 0.8

/** Riječi plana koje opisuju dio rada, a ne njegovu temu ("Predmet ...", "Nacrt prikaza ..."). */
const PLAN_WORDS = new Set('nacrt nacrta prikaz prikaza prikazi pregled predmet predmeta predmeti pojam pojmovi potpoglavlje poglavlje poglavlja struktura strukture rad rada radu izvori izvora opis kratak dio dijelovi implikacije implikacija implikacijama ocekivane ocekivanih teza teze tezu tezom ishod ishodi ishoda sinteza doprinos smjernice daljnji uvjetno'.split(' '))

/** Najdulja osnova koja otvara riječ ("frekvencije" ne smije uzeti "frek"); kraće od četiri slova traže gotovo cijelu riječ ("sud", "koža"). */
const termOf = (word: string): readonly [string, string] | null => {
  let best: readonly [string, string] | null = null
  for (const term of FOCUS_TERMS) if (word.startsWith(term[0]) && (term[0].length >= 4 || word.length <= term[0].length + 3) && term[0].length > (best?.[0].length ?? 0)) best = term
  return best
}

function translations(text: string): string {
  const out: string[] = []
  for (const word of foldDiacritics(text).split(/[^a-z0-9]+/)) {
    if (word.length < 3) continue
    const english = glossaryEnglish(word)
    if (english) out.push(english)
    const method = termOf(word)
    if (method) out.push(method[1])
  }
  return out.join(' ')
}

const withoutPlanWords = (text: string): string => text.split(/\s+/).filter((word) => !PLAN_WORDS.has(foldDiacritics(word).replace(/[^a-z]/g, ''))).join(' ')

const WORD = /\p{L}[\p{L}'’-]*/gu

/**
 * Vlastita imena (stranke presuda, akti, autori): riječ velikim slovom usred rečenice, ili na početku kad je iza nje
 * "i", "protiv" ili "v." i drugo ime ("Antović i Mirković").
 */
export function properNames(text: string): string[] {
  const out = new Set<string>()
  for (const sentence of text.split(/[.!?:;]\s+|\n/)) {
    const words = [...sentence.matchAll(WORD)].map((match) => match[0])
    const capital = (word: string | undefined) => Boolean(word && word.length >= 3 && /^\p{Lu}/u.test(word))
    words.forEach((word, index) => {
      if (!capital(word)) return
      const paired = /^(?:i|and|et|protiv|v|vs|c)$/.test(words[1] ?? '') && capital(words[2])
      if ((index > 0 || paired) && !PLAN_WORDS.has(foldDiacritics(word))) out.add(word)
    })
  }
  return [...out]
}

/** Zajednički zapis srodnica hrvatskog, engleskog i francuskog: "regresija"/"regression", "algoritamski"/"algorithmic". */
function cognate(word: string): string | null {
  if (word.length < 6 || /\d/.test(word)) return null
  const key = word.replace(/qu/g, 'kv').replace(/cij|cion/g, 'tio').replace(/ph/g, 'f').replace(/th/g, 't').replace(/ck|ch|[cq]/g, 'k').replace(/x/g, 'ks').replace(/[yj]/g, 'i').replace(/w/g, 'v').replace(/z/g, 's').replace(/(.)\1/g, '$1')
  return key.length >= 5 ? `~${key.slice(0, 5)}` : null
}

const cognates = (text: string): string[] => foldDiacritics(text).split(/[^a-z0-9]+/).map(cognate).filter((key): key is string => key !== null)

/** Nepostojano a: "stupanj" i "stupnjevi", "uzorak" i "uzorka" inače imaju različitu osnovu od šest slova. */
const fleeting = (text: string): string[] => foldDiacritics(text).split(/[^a-z0-9]+/).flatMap((word) => {
  const short = word.length >= 5 ? word.replace(/([^aeiou])a(k|c|n|nj|lj|m|t|v)$/, '$1$2') : word
  return short === word ? [] : tokenize(short)
})

/** Tokeni odlomka ili upita: osnove riječi, oblici bez nepostojanog a i srodnice. */
export const focusTokens = (text: string): string[] => [...tokenize(text), ...fleeting(text), ...cognates(text)]

/** Isti odlomak rangira se za svako potpoglavlje: tokeni se računaju jednom. */
const tokenCache = new WeakMap<EvidencePassage, string[]>()
function passageTokens(passage: EvidencePassage): string[] {
  const known = tokenCache.get(passage)
  if (known) return known
  const tokens = focusTokens(passage.text)
  tokenCache.set(passage, tokens)
  return tokens
}

/** Težina svakog pojma upita: najveća među poljima u kojima se javlja (ponavljanje u planu ne diže težinu). */
export function focusWeights(focus: PassageFocus): Map<string, number> {
  const weights = new Map<string, number>()
  const add = (text: string | undefined, weight: number) => {
    if (!text) return
    for (const token of [...tokenize(text), ...fleeting(text)]) weights.set(token, Math.max(weights.get(token) ?? 0, weight))
    for (const token of tokenize(translations(text))) weights.set(token, Math.max(weights.get(token) ?? 0, weight * TRANSLATION_WEIGHT))
    for (const token of cognates(text)) weights.set(token, Math.max(weights.get(token) ?? 0, weight * COGNATE_WEIGHT))
  }
  add(focus.context, CONTEXT_WEIGHT)
  add(focus.sourceTitles, SOURCE_TITLE_WEIGHT)
  add(withoutPlanWords(focus.text ?? ''), TEXT_WEIGHT)
  add(withoutPlanWords(focus.title ?? ''), TITLE_WEIGHT)
  add(withoutPlanWords(focus.table ?? ''), TEXT_WEIGHT)
  // Riječi naslova rada stoje u gotovo svakom odlomku: ne razlikuju potpoglavlja, pa vrijede manje od vlastitih riječi dijela.
  if (focus.topic) {
    for (const token of [...focusTokens(focus.topic), ...tokenize(translations(focus.topic))]) { const weight = weights.get(token); if (weight) weights.set(token, weight * TOPIC_SHARE) }
  }
  add([...properNames(focus.title ?? ''), ...properNames(focus.text ?? '')].join(' '), NAME_WEIGHT)
  return weights
}

/** Udio ocjene prethodnog odlomka: opis presude ili postupka nastavlja se bez ponavljanja imena. */
const CONTINUATION_SHARE = 0.35
/** Najveći razmak rednih brojeva na istoj stranici da odlomak bude nastavak (spojeni retci preskaču brojeve). */
const CONTINUATION_GAP = 10

/**
 * Dio dokumenta mijenja ocjenu: nalaz i zaključak izvora nose tvrdnju, opis postupka i prilog je nose samo u metodologiji,
 * a u sudskoj odluci obrazloženje većine ide ispred navoda stranaka i izdvojenog mišljenja.
 */
const PART_WEIGHT: Partial<Record<DocumentPart, number>> = { zakljucak: 1.25, sazetak: 0.5, rezultati: 1.1, rasprava: 1.1, metoda: 0.65, prilog: 0.5, obrazlozenje: 1.4, cinjenice: 0.7, stranke: 0.55, izdvojeno: 0.3 }
const METHOD_PART_WEIGHT: Partial<Record<DocumentPart, number>> = { ...PART_WEIGHT, zakljucak: 1, sazetak: 1, rezultati: 1, rasprava: 1, uvod: 0.8, metoda: 1.5, prilog: 1 }
/** Mjerila koja izvor sam nabraja ("the following factors", "sljedeća mjerila"): na njih se tvrdnja poglavlja poziva. */
const KEY_STATEMENT = /\b(?:did not|failed to|must) (?:afford|strike|ensure) (?:an? )?(?:adequate|fair)|\bhaving regard to all the (?:above|foregoing)|(?<!\p{L})(?:slijedom|s obzirom na sve) navedeno/iu
const NAMED_CRITERIA = /\bfollowing (?:factors|criteria|principles|conditions|requirements)\b|(?<!\p{L})sljedeć\p{L}+ (?:kriterij|mjeril|čimbeni|uvjet|načel)/iu
const KEY_STATEMENT_WEIGHT = 1.4

/** Što potpoglavlje traži od građe: jednadžbu, podatke iz tablice, određenje pojma, činjenice spora. */
interface FocusNeeds { formula: boolean; table: boolean; definition: boolean; facts: boolean; future: boolean; cases: boolean; relation: boolean; norm: boolean }
const ASKS_FORMULA = /jednadžb|(?<!\p{L})formul[aeiou]|(?<!\p{L})izrazi?(?:m|ma)? za|izveden\p{L}* iz|(?<!\p{L})račun(?:a|aju|aj|anj\p{L}*)(?!\p{L})|proračun\p{L}* (?!pokazatelja stanja)|uvrštav|equation|formula/iu
const ASKS_TABLE = /(?<!\p{L})tablic|ulazn\p{L}+ podat|dimenzij|geometrij|radn\p{L}+ uvjet|objavljen\p{L}+ podat|tehničk\p{L}+ podac/iu
const ASKS_DEFINITION = /određenj|definici|(?<!\p{L})poj(?:am|mov|mom)|značenj|podjel|stupnj|klasifikac|razgranič|razlikovanj|što (?:je|su)(?!\p{L})|vrste(?!\p{L})/iu
const ASKS_FACTS = /činjenic/iu
const needsOf = (focus: PassageFocus): FocusNeeds => {
  const own = `${focus.title ?? ''}. ${focus.text ?? ''}`
  return { formula: ASKS_FORMULA.test(own), table: Boolean(focus.table) || ASKS_TABLE.test(own), definition: Boolean(focus.table) || ASKS_DEFINITION.test(own), facts: ASKS_FACTS.test(own), future: ASKS_FUTURE.test(own), cases: ASKS_CASES.test(own), relation: ASKS_RELATION.test(own), norm: ASKS_NORM.test(own) }
}
/** Rečenica koja određuje pojam ili ga dijeli na vrste. */
const DEFINES = /\b(?:(?:is|are|be|been|was) (?:commonly |usually |often )?(?:defined|understood|classified|divided|described) (?:as|into|in)|refers? to|(?:defines?|defined) \p{L}+ as|definitions? of|consists? of (?:two|three|four|five|six))\b|(?<!\p{L})(?:definir\p{L}+|podrazumijeva|označava|naziva(?:mo)? se|određuje se kao|klasificira|dijeli se na|razlikuju se|radi se o|podjel\p{L}+ na|(?:I|II|III|IV)\. (?:stup|stad|razr))/iu
/** Granice ljestvice u nabrajanju ("visok rizik (10-12)"): retci tablice zapisani u rečenici. */
const carriesScale = (text: string): boolean => (text.match(/\(\s?(?:[<>≤≥]\s?)?\d+(?:[.,]\d+)?\s?(?:[-–]\s?\d+(?:[.,]\d+)?|%)?\s?\)/g)?.length ?? 0) >= 3 && /\d\s?[-–]\s?\d/.test(text)
const ORDINALS: ReadonlyArray<readonly [RegExp, number]> = [[/^(?:prv|first$|premi)/, 1], [/^(?:drug|second$|deuxi)/, 2], [/^(?:trec|third$|troisi)/, 3], [/^(?:cetvrt|fourth$|quatri)/, 4], [/^(?:pet[aio]|fifth$)/, 5]]
const ROMAN: Readonly<Record<string, number>> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 }
const ordinalOf = (word: string): number => ROMAN[word] ?? (/^[1-9]$/.test(word) ? Number(word) : ORDINALS.find(([pattern]) => pattern.test(word))?.[1] ?? 0)
/** Što se u nabrajanju redom broji: stupnjevi, stadiji, faze, razine (hr, en, fr). */
const SERIES_NOUN = /^(?:stup(?:anj|nj)|stadij|faz[aeu]|razin|kategorij|razred|stage|grade|phase|level|category|class$|niveau|stade)/
/** Članovi niza u odlomku ("II. stupanj", "u trećem stupnju", "stage 3"): vrsta niza i redni brojevi. */
export function seriesOf(text: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  const words = foldDiacritics(text).split(/[^a-z0-9]+/).filter(Boolean)
  words.forEach((word, index) => {
    if (!SERIES_NOUN.test(word)) return
    const n = ordinalOf(words[index - 1] ?? '') || ordinalOf(words[index + 1] ?? '')
    if (n) { const key = word.slice(0, 4); out.set(key, (out.get(key) ?? new Set()).add(n)) }
  })
  return out
}
/** Članovi istog niza stoje u izvoru blizu: toliko rednih brojeva odlomka i najviše toliko odlomaka uz jedan izabrani. */
const SERIES_GAP = 6
const SERIES_MAX = 4
/** Koliko vodećih odlomaka dobiva kontekst i koliko odlomaka konteksta stane u jedan dio. */
const CONTEXT_FOR = 10
const CONTEXT_MAX = 8

/** Točke nabrajanja u rečenici ("(i) ... (ii) ...") i prepričani stavci ("(st. 2.) ... (st. 3.)"): mjerila i odredbe čine jednu cjelinu. */
const listMarks = (text: string): number[] => [
  ...[...text.matchAll(/(?:^|\s)\((i|ii|iii|iv|v|vi)\)\s/g)].map((match) => ROMAN[match[1]]),
  ...[...text.matchAll(/\(st(?:avak|\.)\s?(\d)\.?\)/g)].map((match) => Number(match[1])),
]
/** Početak koji upućuje na prethodni odlomak: nastavak rečenice, zamjenica ili veznik zaključivanja (hr, en). */
const LEANS_BACK = /^(?:\p{Ll}|(?:Stoga|Naime|Time|Tako|Međutim|Ipak|Također|Zbog toga|Iz toga|Pri tome|Pritom|Slijedom|U (?:tom|toj|ovom|ovome|konkretnom|navedenom|predmetnom)|Od (?:njih|toga|\d+)|T(?:aj|a|o|i|e|im)|Ov(?:aj|a|o|i|e)|On|Ona|Oni|Navedeno|Sud je|Podnositelj\p{L}*|This|These|Those|It|They|He|She|However|Therefore|Thus|In (?:this|that|the present|such) (?:case|context|connection)|Of (?:these|them)|The (?:latter|former|applicant|Court))(?!\p{L}))/u
/** Udio ili brojka koja bez rečenica oko sebe ne kaže na što se odnosi. */
const CARRIES_SHARE = /\d\s?%|(?<!\p{L})(?:od|of) \d+ (?:slučaj|predmet|postup|ispitani|sudioni|bolesni|studen|cases|participants|patients|students|respondents)/iu
const DRAWS_CONCLUSION = /^(?:Stoga|Zbog toga|Zato|Dakle|Therefore|Thus|Hence|Consequently)(?!\p{L})/u
const closed = (text: string): boolean => !/[\p{L},(–-]$/u.test(text.trim())

type Located = { sourceId: string; passage: number; pageLabel: string | null; text: string; part?: DocumentPart }

/**
 * Uz izabrane odlomke dovodi one bez kojih se ne razumiju: ostale članove istog niza (stupnjevi, mjerila (i) do (vi)), nastavak
 * rečenice prekinute prijelomom i rečenice prije i poslije udjela. Test engina 2026-12-22: tablica stupnjeva stala je na prvom,
 * mjerila presude stigla su bez dva, a "50 % / 50 %" bez rečenice koja kaže da u dva od šest slučajeva odluke nije ni bilo.
 */
export function withCompanions<T extends Located>(chosen: readonly T[], pool: readonly T[], focus: PassageFocus): T[] {
  const needs = needsOf(focus)
  const own = needs.definition || needs.table ? new Set(focusTokens(`${focus.title ?? ''} ${focus.text ?? ''} ${focus.table ?? ''}`)) : new Set<string>()
  const bySource = new Map<string, T[]>()
  for (const item of pool) { const list = bySource.get(item.sourceId); if (list) list.push(item); else bySource.set(item.sourceId, [item]) }
  const page = (item: T) => (item.pageLabel === null ? 0 : Number(item.pageLabel) || 0)
  // Redom izvora; dijelovi istog odlomka zadržavaju zatečeni redoslijed.
  for (const list of bySource.values()) list.sort((a, b) => page(a) - page(b) || a.passage - b.passage)
  const near = (a: T, b: T | undefined, gap: number): b is T => Boolean(b) && (page(a) === page((b as T)) ? Math.abs(a.passage - (b as T).passage) <= gap : a.pageLabel !== null && Math.abs(page(a) - page(b as T)) === 1)
  let context = 0
  // Pratilac koji je i sam izabran, ali kasnije, dolazi uz svoj odlomak: na začelju bi ga proračun odrezao.
  const emitted = new Set<T>()
  return chosen.flatMap((item, position) => {
    if (emitted.has(item)) return []
    emitted.add(item)
    const list = bySource.get(item.sourceId) ?? []
    const at = list.indexOf(item)
    const before: T[] = []
    const after: T[] = []
    const add = (other: T, back: boolean) => { if (emitted.has(other)) return; emitted.add(other); if (back) before.unshift(other); else after.push(other) }

    const series = seriesOf(item.text)
    const wanted = [...series.keys()].filter((key) => [...own].some((token) => token.startsWith(key)))
    const marks = new Set(listMarks(item.text))
    if (wanted.length || marks.size) {
      const seen = new Map(wanted.map((key) => [key, new Set(series.get(key))]))
      const members: T[] = []
      for (const other of list) {
        if (other === item || members.length >= SERIES_MAX || !near(item, other, SERIES_GAP) || emitted.has(other)) continue
        const next = seriesOf(other.text)
        const fresh = wanted.filter((key) => [...(next.get(key) ?? [])].some((n) => !seen.get(key)?.has(n)))
        const listed = marks.size ? listMarks(other.text).filter((n) => !marks.has(n)) : []
        if (!fresh.length && !listed.length) continue
        for (const key of fresh) for (const n of next.get(key) ?? []) seen.get(key)?.add(n)
        for (const n of listed) marks.add(n)
        members.push(other)
      }
      for (const other of members) if (list.indexOf(other) > at) add(other, false)
      for (const other of members.reverse()) if (list.indexOf(other) < at) add(other, true)
    }
    // Ocjena suda bez imena predmeta: odlomak koji odluku imenuje stoji neposredno ispred nje.
    if (needs.cases && !inJudgment(item) && !DECISION.test(item.text)) {
      const naming = [list[at - 1], list[at - 2]].find((other) => near(item, other, 1) && DECISION.test(other.text))
      if (naming) add(naming, true)
    }
    const share = CARRIES_SHARE.test(item.text)
    if (position < CONTEXT_FOR || share) {
      const previous = list[at - 1]
      const following = list[at + 1]
      if (context < CONTEXT_MAX && near(item, previous, 2) && (share || LEANS_BACK.test(item.text)) && !emitted.has(previous)) { add(previous, true); context += 1 }
      if (context < CONTEXT_MAX && near(item, following, 2) && (share || !closed(item.text)) && !emitted.has(following)) {
        add(following, false)
        context += 1
        // Zaključak koji iz njega slijedi ("Stoga sud nije dopustio ...") pripada istoj misli.
        const conclusion = list[at + 2]
        if (share && near(following, conclusion, 2) && DRAWS_CONCLUSION.test(conclusion.text) && !emitted.has(conclusion)) add(conclusion, false)
      }
    }
    return [...before, item, ...after]
  })
}

const COURT = /(?<!\p{L})(?:Vrhovn|Općinsk|Županijsk|Ustavn|Upravn|Visok|Trgovačk)\p{L}+ (?:\p{L}+ )?sud|\b(?:Supreme|Constitutional|District|Labou?r|Appeal|High) Court|(?<!\p{L})(?:ESLJP|VSRH|ECtHR|CJEU)(?!\p{L})/u
const ASKS_CASES = /sudsk\p{L}+ (?:praks|odluk|postup)|praks\p{L}+ (?:\p{L}+ ){0,3}sud|odluk\p{L}+ (?:\p{L}+ ){0,2}sud|(?<!\p{L})presud|case[- ]law|jurisprud|u sporu/iu
/** Presuda sama nosi obrazloženje; ovdje se traži odlomak drugog izvora koji odluku imenuje. */
const OUTCOME = /(?<!\p{L})sud\p{L}{0,2} (?:\p{L}+ ){0,4}(?:dopusti|odbi|usvoji|utvrdi|presudi|ocijeni|smatra)\p{L}*|(?<!\p{L})tužben\p{L}+ zahtjev|(?<!\p{L})sudsk\p{L}+ odluk|\b[Tt]he (?:[Cc]ourt|[Tt]ribunal) (?:held|found|ruled|dismissed|upheld)/u
const namesDecision = (text: string): boolean => DECISION.test(text) || COURT.test(text) || OUTCOME.test(text)
const CASE_WEIGHT = 1.9
/** Najviše odlomaka s poslovnim brojem ili sudom iz izvora koje plan nije dodijelio dijelu o praksi. */
const CASES_MAX = 14

/** Dio o odnosu pojava traži nalaz s veličinom, a dio o uvjetima i zabranama odredbu koja ih propisuje, a ne raspravu o njima. */
const ASKS_RELATION = /(?<!\p{L})(?:odnos|poveza|korela|učin|utjec|predvi|predik|razlik)\p{L}*|\b(?:relationship|association|effect|predict)/iu
const FINDS_RELATION = /poveza|korelac|predvi|predik|razlik|učin|associat|correlat|predict|relationship|differ|effect/iu
const STATISTIC = /(?<![\d.,])[−–-]?0?[.,]\d{2,3}(?!\d)|\bp\s?[<=>]\s?[0.,]|\b(?:OR|RR|HR)\s?=?\s?\d/u
const ASKS_NORM = /(?<!\p{L})(?:uvjet|dopušten|zabran|obvez|dužnost|ovlast)\p{L}*/iu
const STATES_NORM = /(?<!\p{L})(?:(?:ne )?smije|zabranjen\p{L}*|obvezan|dužan|isključivo (?:na temelju|ako|uz)|samo (?:uz|ako|na temelju))(?!\p{L})|\b(?:may only|must not|shall not|is prohibited|prior consent|only (?:if|upon))\b/iu
const STATED_WEIGHT = 1.35

/** Najava vlastite strukture i ciljeva izvora: ne nosi tvrdnju. */
const SIGNPOST = /\b(?:article|paper|study|chapter) (?:is|proceeds) (?:structured|organi[sz]ed|divided)|\bin section \d|\bsection \d+ (?:addresses|presents|describes|discusses)|\bthe (?:second|third|fourth|final) section\b|^H\d+[a-z]?\s*[:.)]|(?:cilj|problem|predmet|svrha) (?:ovog(?:a)? )?(?:rada|istraživanja)(?!\p{L})|(?<!\p{L})u (?:ovom(?:e)? )?radu (?:se|autor\p{L}*) (?:\p{L}+ )?(?:analizira|razmatra|ocjenjuju|prikazuj)|\b(?:the )?(?:aim|purpose|objective)s? of this (?:paper|study|article|review)\b|rad je (?:podijeljen|strukturiran)|u (?:prvom|drugom|trećem) dijelu rada|\b(?:for|see) more (?:details|information)\b|\bin this (?:paper|article|study),? (?:we|the authors)\b|\bthis (?:article|paper|study|research) (?:gives|aims|examines|explores|discusses|presents|has presented|provides an overview)\b|\b(?:overarching )?research question (?:that|is)\b|\bwith this motivation\b|\bwe will (?:next|first|then)\b|autori (?:također )?ukratko|istraživanje u radu usmjereno|ovim (?:se|smo) istraživanjem/iu
/** Prijedlozi za buduća istraživanja vrijede samo u dijelu koji ih traži. */
const FUTURE = /\bfuture (?:research|studies|work)\b|buduć\p{L}+ istraživanj|daljnj\p{L}+ istraživanj/iu
const ASKS_FUTURE = /daljnj|buduć|smjernic|preporuk|ograničenj|implikacij/iu
/** Odlomak koji počinje usred rečenice (ostatak prijeloma stranice) nosi pola misli. */
const MID_SENTENCE = /^\p{Ll}/u
const MID_SENTENCE_WEIGHT = 0.8
const PROCEDURE_WEIGHT = 0.4
const SIGNPOST_WEIGHT = 0.35

function shapeWeight(text: string, role: string | undefined, needs: FocusNeeds | null): number {
  let weight = role !== 'metodologija' && looksLikeStudyMethod(text) ? PROCEDURE_WEIGHT : 1
  if (SIGNPOST.test(text) || (FUTURE.test(text) && !needs?.future)) weight *= SIGNPOST_WEIGHT
  if (MID_SENTENCE.test(text)) weight *= MID_SENTENCE_WEIGHT
  if (needs?.relation && STATISTIC.test(text) && FINDS_RELATION.test(text)) weight *= STATED_WEIGHT
  if (needs?.norm && STATES_NORM.test(text)) weight *= STATED_WEIGHT
  if (needs?.cases && namesDecision(text)) weight *= CASE_WEIGHT
  if (carriesFormula(text)) weight *= needs?.formula ? 1.7 : 0.75
  else if (carriesTable(text)) weight *= needs?.table ? 1.6 : 0.7
  else if (needs?.table && carriesScale(text)) weight *= 1.6
  else if (needs?.definition && (DEFINES.test(text) || seriesOf(text).size > 0)) weight *= 1.4
  return weight
}

function partWeight(passage: Pick<EvidencePassage, 'part' | 'text'>, role: string | undefined, needs: FocusNeeds | null = null): number {
  const table = role === 'metodologija' ? METHOD_PART_WEIGHT : PART_WEIGHT
  const weight = (passage.part === 'cinjenice' && needs?.facts ? 1.1 : (passage.part && table[passage.part]) ?? 1) * shapeWeight(passage.text, role, needs)
  return passage.part !== 'izdvojeno' && passage.part !== 'stranke' && (NAMED_CRITERIA.test(passage.text) || (passage.part === 'obrazlozenje' && KEY_STATEMENT.test(passage.text))) ? weight * KEY_STATEMENT_WEIGHT : weight
}

/** Dijelovi iz kojih se bira vodeći odlomak izvora: ono što izvor nalazi ili zaključuje (sažetak uputa nosi zasebno). */
const CONCLUSIVE: ReadonlySet<DocumentPart> = new Set<DocumentPart>(['zakljucak', 'rezultati', 'rasprava', 'obrazlozenje'])
/** Najmanji udio ocjene najboljeg odlomka izvora uz koji nalaz ili zaključak ide ispred njega; sinteza (uvod, zaključak) traži manje. */
const CONCLUSIVE_SHARE = 0.6
const SYNTHESIS_SHARE = 0.4

/**
 * Vodeći odlomci izvora iz rangiranog popisa: zaključak ili nalaz kad je dovoljno blizu teme, i uz njega uvijek najbolje
 * rangirani odlomak (zaključak ne smije istisnuti odlomak koji izravno govori o potpoglavlju). Bez ijednog rangiranog
 * odlomka (hrvatski plan, strani izvor) vodi zaključak ili sažetak izvora iz `all`: planirani izvor ne smije ostati bez
 * građe samo zato što nema zajedničkih riječi.
 */
export function leadPassages(ranked: readonly ScoredPassage[], all: readonly EvidencePassage[], sourceId: string, role?: string): EvidencePassage[] {
  const own = ranked.filter(({ passage }) => passage.sourceId === sourceId)
  if (!own.length) {
    const rest = all.filter((passage) => passage.sourceId === sourceId)
    const lead = rest.find((passage) => passage.part === 'zakljucak') ?? rest.find((passage) => passage.part === 'sazetak') ?? rest[0]
    return lead ? [lead] : []
  }
  const best = own[0].passage
  if (role === 'metodologija') return [best]
  const floor = own[0].score * (role === 'uvod' || role === 'zakljucak' ? SYNTHESIS_SHARE : CONCLUSIVE_SHARE)
  const conclusive = own.find(({ passage, score }) => passage.part && CONCLUSIVE.has(passage.part) && score >= floor)?.passage
  return conclusive && conclusive !== best ? [conclusive, best] : [best]
}

const JUDGMENT_PARTS: ReadonlySet<DocumentPart> = new Set<DocumentPart>(['cinjenice', 'stranke', 'obrazlozenje', 'izdvojeno'])
const inJudgment = (passage: Pick<EvidencePassage, 'part'>): boolean => passage.part !== undefined && JUDGMENT_PARTS.has(passage.part)
const nameTokens = (focus: PassageFocus): Set<string> => new Set(focusTokens([...properNames(focus.title ?? ''), ...properNames(focus.text ?? '')].join(' ')))

function rankWithContinuation(weights: ReadonlyMap<string, number>, passages: EvidencePassage[], role?: string, needs: FocusNeeds | null = null, names: ReadonlySet<string> = new Set()): ScoredPassage[] {
  const ranked = rankPassages(weights, passages, passageTokens)
  // Ime predmeta stoji na naslovnici i u uvodu odluke, a ne u točkama koje ga rješavaju: unutar same odluke ne odlučuje o poretku.
  if (names.size && passages.some(inJudgment)) {
    const without = new Map([...weights].filter(([token]) => !names.has(token)))
    const own = new Map(rankPassages(without, passages, passageTokens).map(({ passage, score }) => [passage, score]))
    for (const item of ranked) if (inJudgment(item.passage)) item.score = own.get(item.passage) ?? 0
  }
  const scores = new Map(ranked.map(({ passage, score }) => [passage, score * partWeight(passage, role, needs)]))
  const pages = new Map<string, EvidencePassage[]>()
  for (const passage of passages) {
    const key = `${passage.sourceId}\n${passage.pageLabel ?? ''}`
    const page = pages.get(key)
    if (page) page.push(passage)
    else pages.set(key, [passage])
  }
  const out = new Map(scores)
  for (const page of pages.values()) {
    page.sort((a, b) => a.passage - b.passage)
    page.forEach((passage, index) => {
      const before = page[index - 1]
      const carried = before && passage.passage - before.passage <= CONTINUATION_GAP ? (scores.get(before) ?? 0) * CONTINUATION_SHARE : 0
      if (carried > 0) out.set(passage, (scores.get(passage) ?? 0) + carried)
    })
  }
  return [...out].map(([passage, score]) => ({ passage, score })).sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id))
}

/**
 * Hrvatski odlomak s hrvatskim planom dijeli i riječi i osnove, a engleski samo prijevode, pa je presuda na engleskom gubila
 * od svakog domaćeg članka koji je spominje. Plan kaže da izvor nosi dio: njegovi se odlomci natječu od iste visine.
 */
function liftPlanned(scored: ScoredPassage[], planned: readonly string[] | undefined, names: ReadonlySet<string> = new Set()): ScoredPassage[] {
  if (!planned?.length || !scored.length) return scored
  // Dio o imenovanim predmetima ili autorima: izvor koji nijedno ime ne spominje ne diže se (osim same odluke).
  const about = (id: string) => !names.size || scored.some(({ passage }) => passage.sourceId === id && (inJudgment(passage) || passageTokens(passage).some((token) => names.has(token))))
  const top = scored[0].score
  const factor = new Map(planned.map((id) => {
    const best = scored.find(({ passage }) => passage.sourceId === id)?.score ?? 0
    return [id, best > 0 && about(id) ? Math.min(PLANNED_LIFT_MAX, Math.max(1, (top * PLANNED_LIFT_TO) / best)) : 1]
  }))
  return scored.map((item) => ({ ...item, score: item.score * (factor.get(item.passage.sourceId) ?? 1) })).sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id))
}

export function rankForFocus(focus: PassageFocus, passages: EvidencePassage[]): ScoredPassage[] {
  return liftPlanned(rankWithContinuation(focusWeights(focus), passages, focus.role, needsOf(focus), nameTokens(focus)), focus.planned, nameTokens(focus))
}

/** Ocjene već izabranih odlomaka (isti zapis kao u zahtjevu), od najbolje; odlomak bez zajedničkog pojma nema ocjenu. */
function scoreSnapshots(weights: ReadonlyMap<string, number>, snapshots: readonly EvidenceSnapshot[], role?: string, needs: FocusNeeds | null = null, names?: ReadonlySet<string>, planned?: readonly string[]): Array<{ item: EvidenceSnapshot; score: number }> {
  const documents = snapshots.map((item, index) => ({ ...item, pageKind: 'none' as const, id: String(index).padStart(6, '0'), charStart: 0, charEnd: 0 }))
  return liftPlanned(rankWithContinuation(weights, documents, role, needs, names), planned, names).map(({ passage, score }) => ({ item: snapshots[Number(passage.id)], score }))
}

/** Isti odlomci redom ocjene; odlomak bez zajedničkog pojma ostaje iza rangiranih, starim redom. */
function rankSnapshots(weights: ReadonlyMap<string, number>, snapshots: readonly EvidenceSnapshot[]): EvidenceSnapshot[] {
  const ranked = scoreSnapshots(weights, snapshots).map(({ item }) => item)
  const seen = new Set(ranked)
  return [...ranked, ...snapshots.filter((item) => !seen.has(item))]
}

/**
 * Odlomak ispod ovog udjela najbolje ocjene dijeli s potpoglavljem samo općenite riječi (UNIZD: program protiv
 * nepismenosti u implikacijama rada o anglicizmima). Vodeći odlomak planiranog izvora ostaje i ispod toga.
 */
const MIN_SCORE_SHARE = 0.1

export function relevantOnly(ranked: readonly ScoredPassage[]): ScoredPassage[] {
  const floor = (ranked[0]?.score ?? 0) * MIN_SCORE_SHARE
  return ranked.filter(({ score }) => score >= floor)
}

/** Najviše odlomaka jednog izvora za jedno potpoglavlje: planirani izvor nosi dio, ostali ga dopunjuju. */
export const PART_PER_PLANNED_SOURCE = 8
export const PART_PER_OTHER_SOURCE = 2
/** Dio koji nosi jedan ili dva izvora (jedna presuda, jedan udžbenik) treba od njih više građe nego dio s pet izvora. */
const perPlanned = (planned: number): number => (planned === 1 ? 14 : planned === 2 ? 10 : PART_PER_PLANNED_SOURCE)

/** Planirani izvori koji imaju odlomke: samo oni mogu nositi dio, a ostali su u uputi sa sažetkom. */
const readPlanned = (items: readonly { sourceId: string }[], planned: ReadonlySet<string>): number => new Set(items.filter((item) => planned.has(item.sourceId)).map((item) => item.sourceId)).size
/** Manje od polovice planiranih izvora ima puni tekst: tada građu daju i ostali pročitani izvori o istoj temi. */
const poorlyRead = (read: number, planned: ReadonlySet<string>): boolean => read * 2 < planned.size
const PART_PER_OTHER_UNREAD = 5

/** Granica po izvoru za potpoglavlje, redom ranga; bez planiranih izvora s odlomcima svi su izvori ravnopravni (`fallback`). */
export function capPerSource<T extends { sourceId: string }>(ranked: readonly T[], planned: ReadonlySet<string>, fallback: number, extra = 0): T[] {
  const count = new Map<string, number>()
  const read = readPlanned(ranked, planned)
  const carried = read > 0
  return ranked.filter((item) => {
    const n = (count.get(item.sourceId) ?? 0) + 1
    count.set(item.sourceId, n)
    return n <= (!carried ? fallback : planned.has(item.sourceId) ? perPlanned(read) : poorlyRead(read, planned) ? PART_PER_OTHER_UNREAD : PART_PER_OTHER_SOURCE) + extra
  })
}

/** Najmanji udio najbolje ocjene: planirani izvor nosi dio pa smije slabije, ostali ga dopunjuju samo izravnom građom. */
const PLANNED_FLOOR = 0.3
/** Odlomak s odlukom suda ulazi u dio o praksi i kad s planom dijeli malo riječi (domaći predmet, strani naslov izvora). */
export const CASE_FLOOR = 0.18
const OTHER_FLOOR = 0.5
/** Odlomak koji drugom potpoglavlju pripada ovoliko puta više ostaje njemu; ovdje pada za SIBLING_SHARE. */
const SIBLING_MARGIN = 1.35
const SIBLING_SHARE = 0.45
/** Opći odlomak (zaključak izvora) koji odgovara svemu ostaje u najviše toliko potpoglavlja kojima odgovara najviše. */
const SIBLING_HOMES = 2
/** Najmanje odlomaka koje dio dobiva kad ih ima, i ispod praga. */
const PART_MIN_PASSAGES = 5

/**
 * Dio o sudskoj praksi: odlomci koji imenuju odluku (poslovni broj, sud) ulaze i iz izvora koje plan nije dodijelio, redom
 * ocjene. Test engina 2026-12-22: članak s najmanje sedam odluka Vrhovnog suda dao je dijelu o hrvatskoj praksi nula odluka.
 */
export function caseMaterial<T extends { text: string; part?: DocumentPart }>(focus: PassageFocus, ranked: readonly T[]): T[] {
  if (!needsOf(focus).cases) return []
  const named = ranked.filter((item) => !inJudgment(item) && namesDecision(item.text))
  const [withNumber, withCourt] = [named.filter((item) => DECISION.test(item.text)), named.filter((item) => !DECISION.test(item.text))]
  return withNumber.flatMap((item, at) => (withCourt[at] ? [item, withCourt[at]] : [item])).concat(withCourt.slice(withNumber.length)).slice(0, CASES_MAX)
}

/** Kratak izvor (sažetak kongresa, kratki članak): toliko odlomaka ili manje znači da mu je svaki nalaz glavni. */
const SHORT_SOURCE_PASSAGES = 25
/**
 * Glavni nalaz svakog planiranog izvora: kod presude ocjena suda (povreda postoji ili ne), kod kratkog izvora odlomak rezultata s
 * brojkom. Dolazi i bez zajedničkih riječi s planom, jer nalaz često ne ponavlja pojam iz naslova ("2010. kod 19,8 %, 2022. kod 3,4 %").
 */
export function mainFindings<T extends { sourceId: string; text: string; part?: DocumentPart }>(planned: Iterable<string>, pool: readonly T[]): T[] {
  return [...planned].flatMap((id) => {
    const own = pool.filter((item) => item.sourceId === id)
    const holding = own.filter((item) => item.part === 'obrazlozenje' && KEY_STATEMENT.test(item.text)).pop()
    if (holding) return [holding]
    const result = own.length <= SHORT_SOURCE_PASSAGES ? own.find((item) => item.part === 'rezultati' && /\d/.test(item.text)) : undefined
    return result ? [result] : []
  })
}

/** Dva popisa naizmjence: proračun reže od kraja, pa drugi ne smije stajati iza cijelog prvog. */
export const interleave = <T,>(a: readonly T[], b: readonly T[]): T[] => Array.from({ length: Math.max(a.length, b.length) }, (_, at) => [a[at], b[at]]).flat().filter((item): item is T => item !== undefined)

/** Dopuna praznog mjesta u uputi: najmanji udio najbolje ocjene, najviše odlomaka po dijelu i dodatno po izvoru. */
const FILL_FLOOR = 0.15
const FILL_MAX = 10
const FILL_PER_SOURCE = 3

export interface PartPassages {
  /** Odlomci koji dio nose, redom važnosti. */
  strong: EvidenceSnapshot[]
  /** Sljedeći najbolji ispod praga, planirani izvori prvi: pune samo mjesto koje bi u uputi ostalo prazno. */
  filler: EvidenceSnapshot[]
}

/**
 * Odlomci poglavlja redom važnosti za jedno njegovo potpoglavlje, uz granicu po izvoru (capPerSource). `siblings` su ostala
 * potpoglavlja: odlomak koji kojem od njih pripada bitno više ne troši mjesto ovdje i ne ponavlja se kroz cijelo poglavlje.
 */
export function passagesForFocus(focus: PassageFocus, snapshots: readonly EvidenceSnapshot[], planned: ReadonlySet<string>, fallback: number, siblings: readonly PassageFocus[] = []): PartPassages {
  const share = (own: PassageFocus): Map<EvidenceSnapshot, number> => {
    const scored = scoreSnapshots(focusWeights(own), snapshots, own.role, needsOf(own), nameTokens(own), own.planned)
    const top = scored[0]?.score || 1
    return new Map(scored.map(({ item, score }) => [item, score / top]))
  }
  const others = siblings.map(share)
  const scored = [...share(focus)].map(([item, score]) => {
    const elsewhere = others.map((map) => map.get(item) ?? 0)
    const taken = elsewhere.some((other) => other > score * SIBLING_MARGIN) || elsewhere.filter((other) => other > score).length >= SIBLING_HOMES
    return { item, score: taken ? score * SIBLING_SHARE : score }
  }).sort((a, b) => b.score - a.score)
  const top = scored[0]?.score ?? 0
  // Plan bez pročitanog izvora: svi su ostali ravnopravni. Kad je pročitana manjina planiranih, prag za ostale je niži.
  const read = readPlanned(scored.map(({ item }) => item), planned)
  const equal = !read || poorlyRead(read, planned)
  const strongScored = scored.filter(({ item, score }) => score >= top * (planned.has(item.sourceId) || equal ? PLANNED_FLOOR : OTHER_FLOOR))
  const ranked = (strongScored.length >= PART_MIN_PASSAGES ? strongScored : scored.slice(0, PART_MIN_PASSAGES)).map(({ item }) => item)
  // Vodeći odlomak planiranog izvora ostaje i kad mu je ocjena slaba: plan ga dodjeljuje ovom dijelu.
  const leads = [...planned].filter((id) => !ranked.some((item) => item.sourceId === id)).flatMap((id) => scored.find(({ item }) => item.sourceId === id)?.item ?? snapshots.find((item) => item.sourceId === id) ?? [])
  const named = caseMaterial(focus, scored.filter(({ score }) => score >= top * CASE_FLOOR).map(({ item }) => item))
  const picked = capPerSource([...ranked, ...leads], planned, fallback)
  const out = withCompanions([...new Set(interleave(picked, [...mainFindings(planned, snapshots), ...named]))], snapshots, focus)
  if (!out.length) return { strong: [...snapshots], filler: [] }
  const chosen = new Set(out)
  const next = scored.filter(({ item, score }) => score >= top * FILL_FLOOR && (planned.has(item.sourceId) || equal)).map(({ item }) => item)
  const filler = capPerSource([...out, ...next.filter((item) => !chosen.has(item))], planned, fallback, FILL_PER_SOURCE).filter((item) => !chosen.has(item)).slice(0, FILL_MAX)
  return { strong: out, filler }
}

/** Samo odlomci koji dio nose (bez dopune). */
export const orderForFocus = (...input: Parameters<typeof passagesForFocus>): EvidenceSnapshot[] => passagesForFocus(...input).strong

/** Ime po kojem rečenica citira izvor: prezime prvog autora, a kod presude prva riječ naslova (stranka). */
export function citingNames(sources: ReadonlyArray<LegalSourceLike & { id: string }>): Map<string, string> {
  return new Map(sources.map((source) => [source.id, familyNames(source.authors)[0] ?? (isJudgment(source) ? source.title.trim().split(/\s+/)[0] : '')]))
}

/** Najviše rečenica po izvoru koje zasebno biraju svoje odlomke. */
const CITING_SENTENCES_MAX = 40

/** Najviše znakova prezimena u ključu citata (citation-keys.ts). */
const CITATION_KEY_NAME_CHARS = 14

/** Rečenice teksta koje citiraju izvor po imenu (prezime prvog autora ili stranka), i ključem [@prezime...]. */
export function claimSentences(text: string, citingName: string): string[] {
  const name = foldDiacritics(citingName).trim()
  if (name.length < 3) return []
  // Ključ [@prezime2024-...] nosi prezime bez razmaka i crtica, skraćeno ("Đapić-Kolak" je "dapickolak", "Šimunović Gašpar" "simunovicgaspa").
  const key = `@${name.replace(/[^a-z0-9]/g, '').slice(0, CITATION_KEY_NAME_CHARS)}`
  return text.split(/(?<=[.!?…\]])\s+(?=[\p{Lu}„"“])|\n+/u).filter((sentence) => { const folded = foldDiacritics(sentence); return folded.includes(name) || (key.length > 3 && folded.includes(key)) })
}

/** Brojevi kao vrijednosti: "206,60" i "206.6" su isti broj. */
export const numbersIn = (text: string): number[] => extractNumbers(text).map(Number).filter(Number.isFinite)
/** Brojke tvrdnje bez godina i stranica citata. Jedna znamenka ("4 sata") je preopćenita da sama traži odlomak. */
export function claimNumbers(sentence: string): number[] {
  const plain = stripCitations(sentence).replace(/\((?:[^()]*?,\s*)?(?:1[89]|20)\d{2}[a-z]?(?:[:,][^()]*)?\)/g, ' ')
  return [...new Set(numbersIn(plain))].filter((value) => value >= 10 || !Number.isInteger(value))
}

/**
 * Odlomci za provjeru citata: svaka rečenica koja izvor citira (prezime prvog autora) bira svoj najbliži odlomak,
 * naizmjence, pa jedan primjer iz jedne rečenice ne nestane među općim riječima poglavlja; rečenica s brojkom najprije
 * uzima odlomak u kojem ta brojka stoji. Izvor bez prepoznatog imena mjeri se prema cijelom tekstu. Ništa se ne izostavlja.
 */
export function orderForClaims(text: string, snapshots: readonly EvidenceSnapshot[], names: ReadonlyMap<string, string>): EvidenceSnapshot[] {
  const out: EvidenceSnapshot[] = []
  for (const id of new Set(snapshots.map((item) => item.sourceId))) {
    const own = snapshots.filter((item) => item.sourceId === id)
    const numbers = new Map(own.map((item) => [item, new Set(numbersIn(item.text))]))
    const citing = claimSentences(text, names.get(id) ?? '').map((claim) => ({ claim, wanted: claimNumbers(claim) }))
      .sort((a, b) => Number(b.wanted.length > 0) - Number(a.wanted.length > 0)).slice(0, CITING_SENTENCES_MAX)
    const rankings = (citing.length ? citing : [{ claim: text, wanted: [] }]).map(({ claim, wanted }) => {
      const ranked = rankSnapshots(focusWeights({ text: claim }), own)
      if (!wanted.length) return ranked
      const hits = (item: EvidenceSnapshot) => wanted.filter((value) => numbers.get(item)?.has(value)).length
      return [...ranked].sort((a, b) => hits(b) - hits(a))
    })
    const chosen = new Set<EvidenceSnapshot>()
    for (let round = 0; round < own.length && chosen.size < own.length; round += 1) for (const ranking of rankings) if (ranking[round]) chosen.add(ranking[round])
    out.push(...chosen)
  }
  return out
}

/** Najmanji skup odlomaka koji pokriva brojke tvrdnji: u uputi provjere imaju prednost pred ostalim odlomcima svih izvora. */
export function numberCover(text: string, snapshots: readonly EvidenceSnapshot[], names: ReadonlyMap<string, string>): Set<EvidenceSnapshot> {
  const out = new Set<EvidenceSnapshot>()
  for (const id of new Set(snapshots.map((item) => item.sourceId))) {
    const own = snapshots.filter((item) => item.sourceId === id).map((item) => ({ item, numbers: new Set(numbersIn(item.text)) }))
    for (const claim of claimSentences(text, names.get(id) ?? '')) {
      const left = new Set(claimNumbers(claim))
      for (const { item, numbers } of own) if (out.has(item)) for (const value of numbers) left.delete(value)
      while (left.size) {
        const best = own.map((entry) => ({ ...entry, hits: [...left].filter((value) => entry.numbers.has(value)).length })).sort((a, b) => b.hits - a.hits)[0]
        if (!best?.hits) break
        out.add(best.item)
        for (const value of best.numbers) left.delete(value)
      }
    }
  }
  return out
}

/** Vlastita imena iz naslova kad građa ne spominje nijedno od njih; inače prazno (dio ima o čemu pisati). */
export function focusMissing(title: string, material: readonly string[]): string[] {
  const names = properNames(title)
  if (!names.length) return []
  const known = new Set(material.flatMap(focusTokens))
  return names.some((name) => focusTokens(name).some((token) => known.has(token))) ? [] : names
}
