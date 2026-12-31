import type { FindingLevel, FindingSeverity, LintOptions } from './types'
import type { QuoteAnalysis } from './protect'

export interface RawHit {
  start: number
  end: number
  fix?: string | null
  message?: string
}

export interface RuleContext {
  quotes: QuoteAnalysis
  options: LintOptions
  /** Pada li raspon u zaštićeno područje (citat, URL, literatura, navodnici); isto mjerilo koje lintCroatian primjenjuje na nalaze. */
  isProtected?: (start: number, end: number) => boolean
}

export interface RuleDef {
  id: string
  severity: FindingSeverity
  /** Razina po `prioriteti.md`; zadano SIGNAL (lektor je savjetodavni sloj). */
  level?: FindingLevel
  /** Samo pravila označena sigurnima smiju mijenjati tekst u applySafeFixes. */
  safe: boolean
  message: string
  /** Pravilo smije dirati navodnike (samo njihove graničnike). */
  quoteRule?: boolean
  /** Pravilo o navodnicima koje ipak ne smije dirati tvrda zaštićena područja (URL, citati, literatura, engleski dijelovi). */
  hardGuard?: boolean
  /** Leksičko pravilo: isključuje se u `tolerant` narječju. */
  lexical?: boolean
  run(text: string, ctx: RuleContext): RawHit[]
  /** Dodatna provjera da je popravak doista siguran (npr. sadržaj navodnika nepromijenjen). */
  validate?(quote: string, fix: string): boolean
}

export const NBSP = ' '
const LET = 'A-Za-z\\u00C0-\\u024F'
const UP = 'A-ZČĆŽŠĐ'
const LOW = 'a-zčćžšđ'
const NOT_WORD_BEFORE = `(?<![${LET}\\d])`
const NOT_WORD_AFTER = `(?![${LET}\\d])`

function scan(text: string, re: RegExp, map: (m: RegExpExecArray) => RawHit | null): RawHit[] {
  const out: RawHit[] = []
  re.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m[0].length === 0) { re.lastIndex++; continue }
    const hit = map(m)
    if (hit) out.push(hit)
  }
  return out
}

function rx(source: string, flags = 'g'): RegExp {
  return new RegExp(source, flags)
}

function matchCase(original: string, replacement: string): string {
  if (original.length > 1 && original === original.toUpperCase() && original !== original.toLowerCase()) return replacement.toUpperCase()
  const first = original[0]
  if (first !== first.toLowerCase()) return replacement[0].toUpperCase() + replacement.slice(1)
  return replacement
}

// ---------- navodnici ----------

// Odluka vlasnika (2026-12-11): navodnici u izlazu Katedre su točno kako se tipkaju na hrvatskoj tipkovnici,
// ravni " (i ' za unutarnje). Tipografski navodnici se vraćaju u ravne; ravni se nikad ne mijenjaju.
const TIPOGRAFSKI_DVOSTRUKI = new Set(['„', '“', '”', '″', '«', '»'])
const TIPOGRAFSKI_JEDNOSTRUKI = new Set(['‚', '‘', '’'])

const quoteTipografski: RuleDef = {
  id: 'navodnici-tipografski',
  severity: 'upozorenje',
  safe: true,
  quoteRule: true,
  hardGuard: true,
  message: 'Navodnici su ravni kao na hrvatskoj tipkovnici: " (a unutarnji \'), ne niski ni zakrivljeni.',
  run(text) {
    const out: RawHit[] = []
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (TIPOGRAFSKI_DVOSTRUKI.has(ch)) out.push({ start: i, end: i + 1, fix: '"' })
      else if (TIPOGRAFSKI_JEDNOSTRUKI.has(ch)) out.push({ start: i, end: i + 1, fix: "'" })
    }
    return out
  },
  validate: (quote, fix) => (fix === '"' && TIPOGRAFSKI_DVOSTRUKI.has(quote)) || (fix === "'" && TIPOGRAFSKI_JEDNOSTRUKI.has(quote)),
}

// ---------- brojevi ----------

const decimalnaTocka: RuleDef = {
  id: 'decimalna-tocka',
  severity: 'upozorenje',
  safe: false,
  message: 'Decimalni zarez, ne točka (3,14); točka je za tisućice (1.234,56). Ako je ovo broj poglavlja ili tablice, zanemari.',
  run(text) {
    const ref = /(?:Tablic\w*|Slik\w*|Grafikon\w*|Prilog\w*|poglavlj\w*|odjeljk\w*|točk\w*|članak\w*|čl\.|str\.|Sl\.|Tbl\.|usp\.|vidi|Table|Figure|Section|§)\s*$/i
    return scan(text, rx(`(?<![\\w.,])\\d{1,3}\\.\\d{1,3}(?![\\d.,])`), (m) => {
      const before = text.slice(Math.max(0, m.index - 24), m.index)
      if (ref.test(before)) return null
      // "1.000 riječi": točka s točno tri znamenke iza nje razdvaja tisućice ("0.125" ostaje decimala).
      if (/^[1-9]\d{0,2}\.\d{3}$/.test(m[0])) return null
      const lineStart = text.lastIndexOf('\n', m.index - 1) + 1
      if (/^[ \t]*(?:#{1,6}[ \t]+)?$/.test(text.slice(lineStart, m.index))) return null
      return { start: m.index, end: m.index + m[0].length, fix: null }
    })
  },
}

const tisuciceEngleske: RuleDef = {
  id: 'tisucice-engleske',
  severity: 'greska',
  safe: true,
  message: 'Hrvatski zapis: točka za tisućice, zarez za decimale (1.234,56).',
  run(text) {
    return scan(text, rx('(?<![\\d.,])\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?(?![\\d,]|\\.\\d)'), (m) => {
      const s = m[0]
      const groups = s.split(',').length - 1
      if (groups < 2 && !s.includes('.')) return null
      const fix = s.replace(/[.,]/g, (c) => (c === ',' ? '.' : ','))
      return { start: m.index, end: m.index + s.length, fix }
    })
  },
}

const YEAR_RE = '(?:1[5-9]|20)\\d{2}'

const rasponSpojnica: RuleDef = {
  id: 'raspon-spojnica',
  severity: 'greska',
  safe: true,
  message: 'U rasponu brojeva ide en crtica bez razmaka (12–15), ne spojnica.',
  run(text) {
    return scan(text, rx('(?<![\\w/.,\\-–])([1-9]\\d{0,3})[ \\t]*-[ \\t]*([1-9]\\d{0,3})(?![\\w/\\-–])'), (m) => {
      const a = Number(m[1])
      const b = Number(m[2])
      if (m[1].length === 4 && m[2].length === 4) return null
      const end = m.index + m[0].length
      return { start: m.index, end, fix: a < b ? `${m[1]}–${m[2]}` : null }
    })
  },
}

const rasponGodine: RuleDef = {
  id: 'raspon-godine',
  severity: 'upozorenje',
  safe: true,
  message: 'Raspon godina piše se s redničkim točkama i en crticom: 2019.–2023.',
  run(text) {
    const re = rx(`(?<![\\w/.,\\-–])(${YEAR_RE})\\.?[ \\t]*[-–][ \\t]*(${YEAR_RE})\\.?(?![\\w/\\-–]|\\.\\d)`)
    return scan(text, re, (m) => {
      const fix = `${m[1]}.–${m[2]}.`
      if (m[0] === fix) return null
      // završna točka rečenice: ako je točka bila dio zapisa nalaz je već obuhvaćen
      return { start: m.index, end: m.index + m[0].length, fix: Number(m[1]) < Number(m[2]) ? fix : null }
    })
  },
}

const godineBezTocke: RuleDef = {
  id: 'rednicka-tocka',
  severity: 'greska',
  safe: true,
  message: 'Godina i redni broj pišu se s točkom: "2019. godine", "u 21. stoljeću".',
  run(text) {
    const a = scan(text, rx(`(?<![\\d.,/\\-–])(${YEAR_RE}) (godine|godini|godinu|godinom)(?![${LET}\\d])`), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: `${m[1]}. ${m[2]}`,
    }))
    const b = scan(text, rx(`(?<![${LET}\\d])u (\\d{1,2}) (stoljeću|tisućljeću)(?![${LET}\\d])`), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: `u ${m[1]}. ${m[2]}`,
    }))
    return [...a, ...b]
  },
}

const datumRazmaci: RuleDef = {
  id: 'datum-razmaci',
  severity: 'greska',
  safe: true,
  message: 'U datumu iza točke ide razmak: 12. 9. 2026.',
  run(text) {
    return scan(text, rx('(?<![\\d.])(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})(\\.?)(?!\\d)'), (m) => {
      const day = Number(m[1])
      const month = Number(m[2])
      if (day < 1 || day > 31 || month < 1 || month > 12) return null
      return { start: m.index, end: m.index + m[0].length, fix: `${m[1]}. ${m[2]}. ${m[3]}${m[4]}` }
    })
  },
}

// ---------- crtice ----------

/** Kućni stil FPZG-a (`glas_fpzg.md` §7, odluka vlasnika 2026-12-12): najviše dvije umetnute crtice u cijelom radu. */
export const ASIDE_DASH_MAX = 2

// Umetak je spojnica, dvije spojnice, duga ili en crtica s razmacima oko nje. En crtica bez razmaka (raspon 2019–2024)
// nije umetak. Oznake na početku rečenice ("H1 – povezanost postoji") i tablični retci ne broje se.
const ASIDE_RE = `(?<=[${LET}.,;:)”“"»\u0027])[ \t]+(?:-|--|—|–)[ \t]+(?=[${LET}\d„“"(»])`

/** Umetnute crtice u tekstu (bez zaštićenih područja ako je `isProtected` zadan). Isto brojilo koristi i pravilo i lintReport. */
export function asideDashHits(text: string, isProtected?: (start: number, end: number) => boolean): RawHit[] {
  const lineIsTable = (idx: number) => text[text.lastIndexOf('\n', idx - 1) + 1] === '|'
  const startsWithLabel = (idx: number) => {
    const before = text.slice(0, idx)
    const segStart = Math.max(before.lastIndexOf('\n') + 1, before.lastIndexOf(';') + 1, before.lastIndexOf('. ') >= 0 ? before.lastIndexOf('. ') + 2 : 0)
    return /^\s*\S{1,12}(?:\s\d{1,3})?$/.test(before.slice(segStart))
  }
  return scan(text, rx(ASIDE_RE), (m) => {
    if (lineIsTable(m.index) || (/[–—]/.test(m[0]) && startsWithLabel(m.index))) return null
    const end = m.index + m[0].length
    if (isProtected?.(m.index, end)) return null
    return { start: m.index, end, fix: null }
  })
}

const crticaRazmak: RuleDef = {
  id: 'crtica-umetnuta',
  severity: 'upozorenje',
  safe: false,
  message: 'Umetnuta crtica: najviše dvije u cijelom radu; umetak stavi u zagrade ili zareze.',
  run(text, ctx) {
    const hits = asideDashHits(text, ctx.isProtected)
    const total = hits.length + (ctx.options.profile?.asideDashesElsewhere ?? 0)
    if (total <= ASIDE_DASH_MAX) return []
    return hits.map((h) => ({
      ...h,
      message: `Umetnuta crtica: ${total} u radu, najviše ${ASIDE_DASH_MAX} (en crtica u rasponima nije ograničena). Umetak stavi u zagrade ili zareze ili preoblikuj rečenicu.`,
    }))
  },
}

const crticaDuga: RuleDef = {
  id: 'crtica-duga',
  severity: 'stil',
  safe: false,
  message: 'Duga crtica (—) nije u hrvatskom pravopisu; koristi en crticu s razmacima ( – ) ili preoblikuj rečenicu.',
  run: (text) => scan(text, rx(`(?<=\\S)—(?=\\S)`), (m) => ({ start: m.index, end: m.index + 1, fix: null })),
}

// ---------- razmaci i interpunkcija ----------

const dvostrukiRazmak: RuleDef = {
  id: 'dvostruki-razmak',
  severity: 'greska',
  safe: true,
  message: 'Dvostruki razmak.',
  run(text) {
    const two = scan(text, rx('(?<=\\S) {2}(?=[^\\s,;:!?.…])'), (m) => ({ start: m.index, end: m.index + 2, fix: ' ' }))
    const many = scan(text, rx('(?<=\\S) {3,}(?=[^\\s,;:!?.…])'), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: null, message: 'Više uzastopnih razmaka; moguće namjerno poravnanje, provjeri ručno.',
    }))
    return [...two, ...many]
  },
}

const razmakPredInterpunkcijom: RuleDef = {
  id: 'razmak-ispred-interpunkcije',
  severity: 'greska',
  safe: true,
  message: 'Razmak ne stoji ispred zareza, točke, točke sa zarezom, dvotočke, uskličnika ni upitnika.',
  run(text) {
    return scan(text, rx(`(?<=[${LET}\\)\\]“”"»…])[ \\t]+([,;:!?]|\\.(?!\\.))(?=\\s|$)`), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: m[1],
    }))
  },
}

const razmakIzaZareza: RuleDef = {
  id: 'razmak-iza-zareza',
  severity: 'greska',
  safe: true,
  message: 'Iza zareza ide razmak.',
  run(text) {
    return scan(text, rx(`(?<=[${LOW}${UP}]{2}),(?=[${LOW}${UP}]{2})`), (m) => ({ start: m.index, end: m.index + 1, fix: ', ' }))
  },
}

const trotocka: RuleDef = {
  id: 'trotocka',
  severity: 'stil',
  safe: true,
  message: 'Tri točke zamijeni jednim znakom trotočja (…).',
  run: (text) => scan(text, rx('(?<!\\.)\\.{3}(?!\\.)'), (m) => ({ start: m.index, end: m.index + 3, fix: '…' })),
}

// ---------- nerazdvojni razmak ----------

const UNITS = ['mlrd\\.', 'mil\\.', 'tis\\.', 'km', 'cm', 'mm', 'kg', 'mg', 'ml', 'ha', 'min', 'kn', 'EUR', 'USD', 'GB', 'MB', 'kB', 'Hz', 'kW', 'MW', '€', '£', '°C', 'm', 'g', 't', 'l', 'h']
const UNIT_ALT = UNITS.join('|')
const NUM = '\\d+(?:[.,]\\d+)*'
const NUM_BEFORE = `(?<![${LET}\\d.,/\\-–])`

const nbspJedinica: RuleDef = {
  id: 'nbsp-broj-jedinica',
  severity: 'stil',
  safe: true,
  message: 'Između broja i jedinice (ili znaka %) ide nerazdvojni razmak.',
  run(text, ctx) {
    const hits = scan(text, rx(`${NUM_BEFORE}(${NUM}) (${UNIT_ALT})(?![${LET}\\d])`), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: `${m[1]}${NBSP}${m[2]}`,
    }))
    if (ctx.options.profile?.percentSpacing !== 'bez') {
      hits.push(...scan(text, rx(`${NUM_BEFORE}(${NUM}) ([%‰])`), (m) => ({ start: m.index, end: m.index + m[0].length, fix: `${m[1]}${NBSP}${m[2]}` })))
    }
    return hits
  },
}

const postotakBezRazmaka: RuleDef = {
  id: 'postotak-bez-razmaka',
  severity: 'upozorenje',
  safe: true,
  message: 'Između broja i znaka % ide nerazdvojni razmak (12 %).',
  run(text, ctx) {
    if (ctx.options.profile?.percentSpacing === 'bez') return []
    return scan(text, rx(`${NUM_BEFORE}(${NUM})([%‰])`), (m) => ({ start: m.index, end: m.index + m[0].length, fix: `${m[1]}${NBSP}${m[2]}` }))
  },
}

const jedinicaBezRazmaka: RuleDef = {
  id: 'jedinica-bez-razmaka',
  severity: 'upozorenje',
  safe: true,
  message: 'Između broja i jedinice ide nerazdvojni razmak (5 km).',
  run(text) {
    return scan(text, rx(`${NUM_BEFORE}(${NUM})(km|cm|mm|kg|mg|ml|ha|min|kn|EUR|USD|€|°C)(?![${LET}\\d])`), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: `${m[1]}${NBSP}${m[2]}`,
    }))
  },
}

// ---------- pravopis ----------

const SAFE_SPELLING: Array<[string, string]> = [
  ['uvjek', 'uvijek'],
  ['izmedju', 'između'],
  ['medju', 'među'],
  ['medjutim', 'međutim'],
  ['medjunarodn([a-zčćžšđ]*)', 'međunarodn$1'],
  ['medjusobn([a-zčćžšđ]*)', 'međusobn$1'],
  ['gradjan([a-zčćžšđ]*)', 'građan$1'],
  ['dogadjaj([a-zčćžšđ]*)', 'događaj$1'],
  ['sudelov([a-zčćžšđ]*)', 'sudjelov$1'],
  ['predpostav([a-zčćžšđ]*)', 'pretpostav$1'],
  ['podpis([a-zčćžšđ]*)', 'potpis$1'],
  ['podpor([a-zčćžšđ]*)', 'potpor$1'],
  ['svijesn([a-zčćžšđ]*)', 'svjesn$1'],
  ['svijestan', 'svjestan'],
  ['doslijedn([a-zčćžšđ]*)', 'dosljedn$1'],
  ['rješiti', 'riješiti'],
  ['riješenj([a-zčćžšđ]*)', 'rješenj$1'],
  ['primjeti(ti|o|la|li|le|lo|m|š|mo|te)', 'primijeti$1'],
  ['cijelovit([a-zčćžšđ]*)', 'cjelovit$1'],
  ['čemo', 'ćemo'],
  ['uopče', 'uopće'],
  ['opčenit([a-zčćžšđ]*)', 'općenit$1'],
  ['uspijeh([a-zčćžšđ]*)', 'uspjeh$1'],
]

const pravopisSigurno: RuleDef = {
  id: 'pravopis-sigurno',
  severity: 'greska',
  safe: true,
  message: 'Pravopisna pogreška.',
  run(text) {
    const out: RawHit[] = []
    for (const [bad, good] of SAFE_SPELLING) {
      out.push(...scan(text, rx(`${NOT_WORD_BEFORE}(?:${bad})${NOT_WORD_AFTER}`, 'gi'), (m) => {
        const word = m[0]
        const replaced = word.replace(new RegExp(`^(?:${bad})$`, 'i'), (...args: unknown[]) => {
          const groups = args.slice(1, -2) as string[]
          return good.replace(/\$(\d)/g, (_x, n: string) => groups[Number(n) - 1] ?? '')
        })
        const fix = matchCase(word, replaced)
        if (fix === word) return null
        return { start: m.index, end: m.index + word.length, fix, message: `Pravopisna pogreška: "${word}" piše se "${fix}".` }
      }))
    }
    return out
  },
}

const kraticeBezTocke: RuleDef = {
  id: 'kratice-bez-tocke',
  severity: 'greska',
  safe: true,
  message: 'Kratica se piše s točkom.',
  run(text) {
    return scan(text, rx(`${NOT_WORD_BEFORE}(npr|tj|itd|tzv|usp|tzn)(?![${LET}\\d.])(?=[ \\t]+[${LOW}])`, 'gi'), (m) => {
      return { start: m.index, end: m.index + m[0].length, fix: `${m[1]}.`, message: `Kratica "${m[1]}" piše se s točkom: "${m[1]}."` }
    })
  },
}

const neSpojeno: RuleDef = {
  id: 'ne-spojeno',
  severity: 'greska',
  safe: true,
  message: 'Niječnica "ne" piše se odvojeno od glagola.',
  run(text) {
    return scan(text, rx(`${NOT_WORD_BEFORE}(ne)(znam|zna|radi|mogu|smije|treba|može|postoji|moraju)${NOT_WORD_AFTER}`, 'gi'), (m) => {
      const word = m[0]
      const fix = `${m[1]} ${m[2]}`
      return { start: m.index, end: m.index + word.length, fix, message: `Niječnica se piše odvojeno: "${fix}".` }
    })
  },
}

const pravopisProvjeri: RuleDef = {
  id: 'pravopis-provjeri',
  severity: 'upozorenje',
  safe: false,
  message: 'Moguća pravopisna pogreška; provjeri.',
  run(text) {
    const list: Array<[string, string]> = [
      ['slijedeć\\w*', 'Ako znači "idući", piše se "sljedeći" (slijedeći je participski oblik glagola slijediti).'],
    ]
    const out: RawHit[] = []
    for (const [pat, msg] of list) {
      out.push(...scan(text, rx(`${NOT_WORD_BEFORE}(?:${pat})`, 'gi'), (m) => ({ start: m.index, end: m.index + m[0].length, fix: null, message: msg })))
    }
    return out
  },
}

// ---------- gramatika (samo označavanje) ----------

const ENKLITIKE = new Set(['je', 'su', 'smo', 'ste', 'bi', 'bih', 'bismo', 'biste', 'ću', 'ćeš', 'će', 'ćemo', 'ćete', 'se', 'ga', 'mu', 'joj', 'ih', 'im'])
const MODALNI = 'mora|moraju|može|mogu|treba|trebaju|počinje|počinju|nastoji|nastoje'

function grammarRule(id: string, source: string, message: string, flags = 'g', severity: FindingSeverity = 'greska'): RuleDef {
  return { id, severity, safe: false, message, run: (text) => scan(text, rx(source, flags), (m) => ({ start: m.index, end: m.index + m[0].length, fix: null })) }
}

const gramatika: RuleDef[] = [
  grammarRule('da-li', `${NOT_WORD_BEFORE}da\\s+li${NOT_WORD_AFTER}`, 'U hrvatskom standardu upitna čestica je "je li", ne "da li".', 'gi'),
  grammarRule('obzirom-na', `(?<!s )${NOT_WORD_BEFORE}obzirom\\s+na${NOT_WORD_AFTER}`, 'Piše se "s obzirom na", ne "obzirom na".', 'gi'),
  grammarRule('u-vezi-toga', `${NOT_WORD_BEFORE}u\\s+vezi\\s+(?:toga|ovoga|njega|čega)${NOT_WORD_AFTER}`, 'Piše se "u vezi s tim" / "u vezi s time", ne "u vezi toga".', 'gi'),
  grammarRule('da-prezent', `${NOT_WORD_BEFORE}(?:${MODALNI})\\s+da\\s+(?!bi(?:h|smo|ste)?${NOT_WORD_AFTER})(?:se\\s+)?[${LET}]+`, 'Uz modalni glagol ide infinitiv, ne "da + prezent" ("treba napraviti", ne "treba da se napravi").', 'gi'),
  // Uz "željeti" subjekti mogu biti različiti ("radnik želi da se ocijeni otkaz"), a infinitiv tada nije moguć: bez raščlambe
  // rečenice to se ne razlikuje pouzdano, pa je nalaz upozorenje, a ne greška koja obara provjeru.
  grammarRule('da-prezent', `${NOT_WORD_BEFORE}(?:želi|žele)\\s+da\\s+(?!bi(?:h|smo|ste)?${NOT_WORD_AFTER})(?:se\\s+)?[${LET}]+`, 'Kad je subjekt isti, uz "željeti" ide infinitiv ("želi ocijeniti", ne "želi da ocijeni"); kad su subjekti različiti, "da" ostaje.', 'gi', 'upozorenje'),
  grammarRule('sa-umjesto-s', `${NOT_WORD_BEFORE}[Ss]a\\s+(?!ks|ps|mnom${NOT_WORD_AFTER}|[sšzžSŠZŽ])[${LOW}]{2,}`, 'Prijedlog "sa" piše se samo ispred riječi na s, š, z, ž, ks, ps i ispred "mnom"; inače "s".'),
  grammarRule('s-umjesto-sa', `(?<![${LET}.]|\\d\\s)s\\s+[sšzžSŠZŽ][${LOW}]{2,}`, 'Ispred riječi koja počinje na s, š, z ili ž ide "sa".'),
  grammarRule('postotaka', `${NOT_WORD_BEFORE}\\d+(?:[.,]\\d+)?\\s+postotaka${NOT_WORD_AFTER}`, 'Uz broj ide "posto" ili znak %; razlika dviju stopa izražava se u "postotnim bodovima".', 'gi'),
  {
    id: 'enklitika-na-pocetku',
    severity: 'greska',
    safe: false,
    message: 'Rečenica ne počinje enklitikom.',
    run: (text) => scan(text, rx(`(?:(?<![\\s\\S])|(?<=[.!?]\\s))([${UP}][${LOW}ć]*)\\s+(?!li${NOT_WORD_AFTER})[${LOW}]`), (m) => {
      const first = m[1]
      if (!ENKLITIKE.has(first.toLowerCase())) return null
      return { start: m.index, end: m.index + first.length, fix: null }
    }),
  },
]

// ---------- leksik (označavanje) ----------

function lexiconRule(id: string, severity: FindingSeverity, message: string, entries: Array<[string, string]>): RuleDef {
  return {
    id, severity, safe: false, lexical: true, message,
    run(text) {
      const out: RawHit[] = []
      for (const [pat, advice] of entries) {
        out.push(...scan(text, rx(`${NOT_WORD_BEFORE}(?:${pat})${NOT_WORD_AFTER}`, 'gi'), (m) => ({
          start: m.index, end: m.index + m[0].length, fix: null, message: `${message} "${m[0]}": ${advice}`,
        })))
      }
      return out
    },
  }
}

const srbizmi = lexiconRule('srbizam', 'upozorenje', 'Izraz izvan hrvatskog standarda.', [
  ['evrop[a-zčćžšđ]*', 'piše se "Europa", "europski".'],
  ['tačn[a-zčćžšđ]*', '"točan".'],
  ['tačk[a-zčćžšđ]*', '"točka".'],
  ['hiljad[a-zčćžšđ]*', '"tisuća".'],
  ['vazduh[a-zčćžšđ]*', '"zrak".'],
  ['univerzitet[a-zčćžšđ]*', '"sveučilište".'],
  ['istorij[a-zčćžšđ]*', '"povijest", "povijesni".'],
  ['sedmic[a-zčćžšđ]*', '"tjedan".'],
  ['neophodn[a-zčćžšđ]*', '"nužan", "potreban".'],
  ['saradnj[a-zčćžšđ]*', '"suradnja".'],
  ['sarađiv[a-zčćžšđ]*', '"surađivati".'],
  ['vjerovatn[a-zčćžšđ]*', '"vjerojatan".'],
  ['procenat[a-zčćžšđ]*|procent[a-zčćžšđ]*', '"postotak".'],
  ['uslov[a-zčćžšđ]*', '"uvjet".'],
  ['sistem[a-zčćžšđ]*', '"sustav".'],
])

const kalkovi = lexiconRule('kalk', 'stil', 'Anglizam ili kalk.', [
  ['bazira[a-zčćžšđ]*|baziran[a-zčćžšđ]*', 'koristi "temeljiti se", "utemeljen".'],
  ['adresira[a-zčćžšđ]*', 'koristi "obraditi", "baviti se", "riješiti".'],
  ['apliciraj[a-zčćžšđ]*|aplicira[a-zčćžšđ]*', 'koristi "primijeniti" ili "prijaviti se".'],
  ['po\\s+pitanju', 'koristi "u pogledu", "glede", "što se tiče".'],
  ['na\\s+(?:dnevnoj|tjednoj|mjesečnoj|godišnjoj)\\s+bazi', 'koristi prilog ("svakodnevno", "godišnje").'],
  ['na\\s+kraju\\s+dana', 'koristi "naposljetku", "u konačnici".'],
  ['kao\\s+rezultat\\s+(?:toga|čega)', 'koristi "stoga", "zbog toga".'],
  ['(?:je|su|sam|smo|ste|bi|bio|bila|bili)\\s+u\\s+mogućnosti', 'koristi "moći".'],
  ['ukoliko', 'koristi "ako".'],
])

const administrativni = lexiconRule('administrativni-stil', 'stil', 'Administrativni stil.', [
  ['od\\s+strane\\s+[a-zčćžšđA-ZČĆŽŠĐ]+', 'napiši aktivnom rečenicom.'],
  ['vrši(?:ti|m|š|mo|te)?\\s+[a-zčćžšđ]+|vrše\\s+[a-zčćžšđ]+|vršen[a-zčćžšđ]*\\s+[a-zčćžšđ]+', 'glagol umjesto perifraze ("analizirati", ne "vršiti analizu").'],
  ['putem\\s+[a-zčćžšđ]+', 'provjeri može li stajati instrumental ili "preko".'],
  ['radi\\s+toga\\s+što', 'uzrok je "zbog", namjera je "radi".'],
  ['u\\s+cilju', 'koristi "radi" ili "s ciljem".'],
])

// ---------- AI tikovi ----------

const AI_PHRASES: Array<[string, string]> = [
  ['Važno je (?:napomenuti|istaknuti|spomenuti|naglasiti)', 'Važno je napomenuti'],
  ['U današnj(?:em svijetu|e vrijeme|em društvu)', 'U današnjem svijetu'],
  ['U suvremenom svijetu', 'U suvremenom svijetu'],
  ['(?:Zaključno|Ukratko|Sve u svemu|Na kraju),?\\s+(?:se\\s+)?(?:može|moglo)\\s+(?:se\\s+)?(?:reći|zaključiti)', 'Zaključno, može se reći'],
  ['Riječ je o', 'Riječ je o'],
  ['Iz toga (?:proizlazi|slijedi)', 'Iz toga proizlazi'],
  ['što upućuje na to da', 'što upućuje na to da'],
  ['čime se objašnjava', 'čime se objašnjava'],
  ['se očituje u', 'se očituje u'],
  ['od iznimne je važnosti', 'od iznimne je važnosti'],
  ['igra(?:ju)?\\s+(?:ključnu|važnu|bitnu|značajnu|presudnu)\\s+ulogu', 'igra ključnu ulogu'],
  ['kroz povijest', 'kroz povijest'],
  ['od davnina', 'od davnina'],
]

const aiFraze: RuleDef = {
  id: 'ai-fraza',
  severity: 'stil',
  safe: false,
  message: 'Generička fraza koja prazni tekst.',
  run(text) {
    const out: RawHit[] = []
    for (const [pat, label] of AI_PHRASES) {
      out.push(...scan(text, rx(`${NOT_WORD_BEFORE}(?:${pat})${NOT_WORD_AFTER}`, 'gi'), (m) => ({
        start: m.index, end: m.index + m[0].length, fix: null,
        message: `Generička fraza "${label}": izbaci je ili zamijeni konkretnom tvrdnjom.`,
      })))
    }
    out.push(...scan(text, rx(`(?:(?<![\\s\\S])|(?<=[.!?]\\s))Time se(?![${LET}\\d])`), (m) => ({
      start: m.index, end: m.index + m[0].length, fix: null, message: 'Generička fraza "Time se": izbaci je ili zamijeni konkretnom tvrdnjom.',
    })))
    return out
  },
}

// ---------- uredski stil, redni brojevi, šablone (provjeri_jezik.py, glas_fpzg.md §6) ----------

const istiKaoZamjenica: RuleDef = {
  id: 'isti-kao-zamjenica',
  severity: 'stil',
  safe: false,
  message: '"Isti" kao zamjenica je uredski stil; ponovi imenicu.',
  run: (text) => scan(text, rx(`(?:(?<![\\s\\S])|(?<=[.!?]\\s))(?:Isti|Ista|Isto|Iste)(?=\\s+(?:je|su|se)${NOT_WORD_AFTER})`), (m) => ({ start: m.index, end: m.index + m[0].length, fix: null })),
}

const redniBrojRazredPoglavlje: RuleDef = {
  id: 'redni-broj-bez-tocke',
  severity: 'greska',
  safe: false,
  message: 'Redni broj piše se s točkom ("u 3. razredu", "u 2. poglavlju").',
  run: (text) => scan(text, rx(`(?<![${LET}\\d])u (\\d{1,2}) (razred[${LOW}]*|poglavlj[${LOW}]*)(?![${LET}\\d])`, 'gi'), (m) => ({ start: m.index, end: m.index + m[0].length, fix: null })),
}

// Konstrukcije koje se prepisuju iz rada u rad i koje mentor prepoznaje na prvi pogled (`glas_fpzg.md` §6). Iz starijeg rada
// se preuzimaju samo formalna pravila, nikad rečenični obrasci; svaki obvezni sadržaj gradi se svaki put drukčijom rečenicom.
const FPZG_SABLONE: Array<[string, string]> = [
  ['Predmet\\s+ovog(?:a)?\\s+rada\\s+(?:čin(?:i|e)|jest)', 'Predmet ovoga rada čine/jest…'],
  ['Cilj\\s+rada\\s+je\\s+sistematizirati', 'Cilj rada je sistematizirati…'],
  ['Pri\\s+izradi\\s+rada\\s+primijenjeno\\s+je\\s+nekoliko\\s+komplementarnih\\s+znanstvenih\\s+metoda', 'Pri izradi rada primijenjeno je nekoliko komplementarnih znanstvenih metoda…'],
  ['Rad\\s+je\\s+strukturiran\\s+u\\s+\\S+\\s+poglavlj\\w*', 'Rad je strukturiran u X poglavlja…'],
  ['U\\s+odgovoru\\s+na\\s+istraživačko\\s+pitanje\\s+postavljeno\\s+u\\s+uvodnom\\s+poglavlju\\s+može\\s+se\\s+zaključiti', 'U odgovoru na istraživačko pitanje postavljeno u uvodnom poglavlju može se zaključiti…'],
]

const fpzgSablone: RuleDef = {
  id: 'fpzg-sablona',
  severity: 'stil',
  safe: false,
  message: 'Šablonska konstrukcija koja se prepisuje iz rada u rad.',
  run(text) {
    const out: RawHit[] = []
    for (const [pat, label] of FPZG_SABLONE) {
      out.push(...scan(text, rx(`${NOT_WORD_BEFORE}(?:${pat})`, 'gi'), (m) => ({
        start: m.index, end: m.index + m[0].length, fix: null,
        message: `Šablona "${label}": napiši rečenicu koja imenuje pojavu, građu ili tvrdnju umjesto formule.`,
      })))
    }
    return out
  },
}

// ---------- ponovljeni počeci rečenica ----------

const ABBREV = new Set(['npr', 'tj', 'itd', 'tzv', 'usp', 'str', 'god', 'sl', 'br', 'dr', 'prof', 'mr', 'sv', 'vs', 'ur', 'tzn', 'čl', 'bl', 'ok'])

const ponovljeniPocetci: RuleDef = {
  id: 'ponovljeni-pocetci',
  severity: 'stil',
  safe: false,
  message: 'Tri uzastopne rečenice počinju istom riječju; varijaj početke.',
  run(text) {
    const out: RawHit[] = []
    let pos = 0
    for (const line of text.split('\n')) {
      const lineStart = pos
      pos += line.length + 1
      if (!line.trim() || /^\s*(?:#|\||[-*]\s|\d+\.\s)/.test(line)) continue
      const starts: Array<{ index: number; word: string }> = []
      const first = line.match(new RegExp(`^(\\s*)([${UP}][${LOW}]{2,})`))
      if (first) starts.push({ index: lineStart + first[1].length, word: first[2].toLowerCase() })
      const re = rx(`([.!?…])\\s+([${UP}][${LOW}]{2,})`)
      let m: RegExpExecArray | null
      while ((m = re.exec(line))) {
        const before = line.slice(0, m.index).match(new RegExp(`([${LET}\\d]+)$`))?.[1] ?? ''
        if (m[1] === '.' && (/^\d+$/.test(before) || ABBREV.has(before.toLowerCase()))) continue
        starts.push({ index: lineStart + m.index + m[0].length - m[2].length, word: m[2].toLowerCase() })
      }
      let run = 1
      for (let i = 1; i < starts.length; i++) {
        run = starts[i].word === starts[i - 1].word ? run + 1 : 1
        if (run >= 3) out.push({ start: starts[i].index, end: starts[i].index + starts[i].word.length, fix: null })
      }
    }
    return out
  },
}

export const RULES: readonly RuleDef[] = [
  quoteTipografski,
  decimalnaTocka, tisuciceEngleske, rasponSpojnica, rasponGodine, godineBezTocke, datumRazmaci,
  crticaRazmak, crticaDuga,
  dvostrukiRazmak, razmakPredInterpunkcijom, razmakIzaZareza, trotocka,
  nbspJedinica, postotakBezRazmaka, jedinicaBezRazmaka,
  pravopisSigurno, kraticeBezTocke, neSpojeno, pravopisProvjeri,
  ...gramatika, redniBrojRazredPoglavlje, srbizmi, kalkovi, administrativni, istiKaoZamjenica, aiFraze, fpzgSablone, ponovljeniPocetci,
]

export const SAFE_RULE_IDS: ReadonlySet<string> = new Set(RULES.filter((r) => r.safe).map((r) => r.id))
export const RULE_IDS: readonly string[] = RULES.map((r) => r.id)
