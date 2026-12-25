// Provjere po struci (Val 4, prilagodba području): deterministička provjera da tekst poglavlja poštuje
// pravila struke koja model već dobiva u uputi (lib/server/writing-engine/discipline-rules.ts). Bez modela
// i mreže. Svaki nalaz je SIGNAL (RUČNO PROVJERI): pravila hvataju oblik, a ne znaju je li iznimka opravdana.
// Statistiku (test, p, veličina uzorka) već provjerava lib/quality/numbers, pa je ovdje nema.
import type { DisciplineId } from '../../academic/disciplines'
import type { SectionRole } from '../../academic/section-roles'

export interface FieldFinding {
  id: string
  level: 'SIGNAL'
  message: string
  advice: string
  excerpt?: string
}

export interface FieldCheckInput {
  text: string
  discipline: DisciplineId
  /** Uloga dijela rada (metodologija, rezultati...); null kad nije poznata. */
  role: SectionRole | null
  sectionTitle: string
  /** Tekst ranijih poglavlja: jednadžba se smije pozvati i iz poglavlja u kojem nije ispisana. */
  priorText?: string
}

const clip = (value: string) => {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length <= 120 ? text : `${text.slice(0, 119)}…`
}

const around = (text: string, index: number, length: number) => clip(text.slice(Math.max(0, index - 40), index + length + 40))

/** Oznake [PROVJERI ...] su već poznata otvorena mjesta; pravila ih ne broje kao kršenje. */
const withoutMarkers = (text: string) => text.replace(/\[(?:PROVJERI|TREBA IZVOR)[^\]\n]*\]/g, ' ')

// ---------------------------------------------------------------- pravo

/** Oblici navođenja Narodnih novina; mješavina oblika u istom radu je nedosljednost. */
const NN_FORMS: ReadonlyArray<[string, RegExp]> = [
  ['NN 93/14', /(?<![\p{L}])NN\s+\d{1,3}\/\d{2,4}/gu],
  ['NN, br. 93/14', /(?<![\p{L}])NN,?\s+br\.\s*\d{1,3}\/\d{2,4}/gu],
  ['Narodne novine, br. 93/14', /Narodne\s+novine,?\s+(?:br\.|broj)\s*\d{1,3}\/\d{2,4}/gu],
]

function legalFindings(input: FieldCheckInput): FieldFinding[] {
  const text = withoutMarkers(input.text)
  const out: FieldFinding[] = []

  const used = NN_FORMS.map(([label, pattern]) => ({ label, hits: [...text.matchAll(pattern)] })).filter((form) => form.hits.length)
  if (used.length > 1) {
    out.push({ id: 'struka-pravo-nn-oblik', level: 'SIGNAL',
      message: `Narodne novine navedene su na ${used.length} načina (${used.map((form) => `"${form.label}"`).join(', ')}).`,
      advice: 'Odaberi jedan oblik navođenja i drži ga se u cijelom radu.' })
  }

  // Redni broj članka i stavka nosi točku: "čl. 7.", "st. 2." (ne "čl. 7 Zakona").
  const ordinal = [...text.matchAll(/(?<![\p{L}])(?:čl\.|članka?|članku|st\.|stavka?|stavku)\s*\d{1,4}(?![\d.)\]a-z])/giu)]
  if (ordinal.length) {
    const first = ordinal[0]
    out.push({ id: 'struka-pravo-redni-broj', level: 'SIGNAL',
      message: `Broj članka ili stavka bez redničke točke (${ordinal.length} ${ordinal.length === 1 ? 'mjesto' : 'mjesta'}).`,
      advice: 'Redni broj piše se s točkom: čl. 7., st. 2.', excerpt: around(text, first.index ?? 0, first[0].length) })
  }

  // Propis spomenut imenom, a poglavlje nigdje ne daje oznaku NN ni oznaku za provjeru.
  const law = /(?<![\p{L}])(?:Zakon[auie]?|Pravilnik[auie]?|Uredb[aeiu]|Ustav[auie]?)\s+(?:o|Republike)\s+\p{L}/u.exec(text)
  const hasGazette = /(?<![\p{L}])NN(?![\p{L}])|Narodne\s+novine|Službeni\s+list|\[PROVJERI\s+NN/iu.test(input.text)
  if (law && !hasGazette) {
    out.push({ id: 'struka-pravo-propis-bez-nn', level: 'SIGNAL',
      message: 'Propis je spomenut bez oznake službenog glasila (NN broj/godina).',
      advice: 'Uz prvo navođenje propisa dodaj NN broj i godinu, ili označi [PROVJERI NN BR.] ako ih još nemaš.', excerpt: around(text, law.index, law[0].length) })
  }

  // Sudska odluka bez poslovnog broja (Rev 123/2019, U-III-456/2020, Gž-12/2021, Kž 3/2018, Us-...).
  const ruling = /(?<![\p{L}])(?:presud[aeiu]|rješenj[aeiu]|odluk[aeiu])\s+(?:Vrhovnog|Ustavnog|Visokog|Županijskog|Općinskog|Upravnog|Europskog)\s+suda/iu.exec(text)
  const caseNumber = /(?<![\p{L}])(?:Rev|Revt|Gž|Kž|Kžm|Us|Usž|U-III|U-I|U-II|P|Pž|Ž|Gzz|Kzz|C-)\s?-?\d{1,6}\/\d{2,4}/u.test(text) || /(?<![\p{L}])C-\d{1,4}\/\d{2}/u.test(text)
  if (ruling && !caseNumber) {
    out.push({ id: 'struka-pravo-odluka-bez-broja', level: 'SIGNAL',
      message: 'Sudska odluka je spomenuta bez poslovnog broja.',
      advice: 'Sudska odluka navodi se s oznakom suda, poslovnim brojem i datumom (npr. VSRH, Rev 1234/2019 od 12. 3. 2020.).', excerpt: around(text, ruling.index, ruling[0].length) })
  }
  return out
}

// ---------------------------------------------------------------- medicina i prirodne znanosti

interface Design { name: string; guideline: string; detect: RegExp; items: ReadonlyArray<[string, RegExp]> }

/** Nacrt istraživanja i stavke smjernica koje se u metodama moraju vidjeti (CONSORT, STROBE, PRISMA). */
const DESIGNS: readonly Design[] = [
  {
    name: 'randomizirano kontrolirano ispitivanje', guideline: 'CONSORT', detect: /randomiz/iu,
    items: [
      ['način randomizacije', /randomiz\p{L}*\s+(?:je\s+)?(?:provedena|izvršena|blok|računal|tablic|stratific|pomoću|uz)|slučajn\p{L}*\s+(?:raspodjel|dodjel)/iu],
      ['zasljepljivanje', /zaslijep|zasljep|slijep\p{L}*\s+(?:pokus|studij|ispitiv)|dvostruko\s+slijep/iu],
      ['izračun veličine uzorka', /veličin\p{L}*\s+uzork\p{L}*|snag\p{L}*\s+(?:testa|studije)/iu],
    ],
  },
  {
    name: 'opservacijsko istraživanje', guideline: 'STROBE', detect: /kohort|presječn|slučaj\p{L}*[-\s]+kontrol|case[-\s]control|retrospektivn|prospektivn/iu,
    items: [
      ['kriteriji uključivanja i isključivanja', /kriterij\p{L}*\s+(?:za\s+)?(?:uključ|isključ)/iu],
      ['izvor podataka i razdoblje prikupljanja', /(?:podac\p{L}*|podatk\p{L}*)\s+(?:su\s+)?(?:prikupljen|preuzet|dobiven)|razdobl\p{L}*\s+od/iu],
      ['ograničenja istraživanja', /ograničenj/iu],
    ],
  },
  {
    name: 'sustavni pregled', guideline: 'PRISMA', detect: /sustavn\p{L}*\s+pregled|systematic\s+review|metaanaliz|meta-analiz/iu,
    items: [
      ['pretražene baze i datum pretraživanja', /(?:PubMed|MEDLINE|Scopus|Web\s+of\s+Science|Cochrane|Embase)/iu],
      ['kriteriji uključivanja', /kriterij\p{L}*\s+(?:za\s+)?uključ/iu],
      ['dijagram tijeka odabira radova', /dijagram|PRISMA/iu],
    ],
  },
]

function medicalFindings(input: FieldCheckInput): FieldFinding[] {
  if (input.role !== 'metodologija') return []
  const text = withoutMarkers(input.text)
  const out: FieldFinding[] = []
  const humans = /ispitanik|pacijent|sudionik|bolesnik|anket/iu.test(text)
  if (humans && input.discipline === 'medicina') {
    const missing = [
      !/etičk\p{L}*\s+(?:povjerenstv|odbor)/iu.test(text) && 'odobrenje etičkog povjerenstva',
      !/privol|informiran\p{L}*\s+pristan/iu.test(text) && 'privola ispitanika',
    ].filter(Boolean)
    if (missing.length) {
      out.push({ id: 'struka-medicina-etika', level: 'SIGNAL',
        message: `Metode s ispitanicima ne navode: ${missing.join(' i ')}.`,
        advice: 'U metodama navedi etičko povjerenstvo (naziv, broj i datum odobrenja) i način dobivanja privole.' })
    }
  }
  const design = DESIGNS.find((item) => item.detect.test(text))
  if (design) {
    const missing = design.items.filter(([, pattern]) => !pattern.test(text)).map(([label]) => label)
    if (missing.length) {
      out.push({ id: `struka-smjernice-${design.guideline.toLowerCase()}`, level: 'SIGNAL',
        message: `Nacrt "${design.name}": metode ne opisuju ${missing.join(', ')} (smjernice ${design.guideline}).`,
        advice: `Provjeri metode prema kontrolnom popisu ${design.guideline} i dopuni što nedostaje ili zapiši zašto ne vrijedi.` })
    }
  }
  return out
}

// ---------------------------------------------------------------- tehnika

function technicalFindings(input: FieldCheckInput): FieldFinding[] {
  const evaluation = input.role === 'rezultati' || /evaluac|testiranj|mjerenj|rezultat/iu.test(input.sectionTitle)
  if (!evaluation) return []
  const text = withoutMarkers(input.text)
  // Mjerenje: broj s jedinicom ili postotkom, ili brojčana usporedba.
  const measured = /\d+(?:[.,]\d+)?\s?(?:%|ms|s\b|MB|GB|kB|Hz|MHz|GHz|fps|W|V|A|m|cm|mm|kg)(?![\p{L}])/u.test(text)
  if (!measured) {
    return [{ id: 'struka-tehnika-evaluacija-bez-mjerenja', level: 'SIGNAL',
      message: 'Dio s evaluacijom ili rezultatima nema nijedno mjerenje s jedinicom.',
      advice: 'Evaluacija se temelji na mjerenjima: postav, metrika s jedinicom, rezultat i usporedba s postojećim rješenjem.' }]
  }
  return []
}

// ---------------------------------------------------------------- humanistika

/**
 * Primarna građa citira se doslovno uz točan lokator (stranica, stih, folio, signatura). Doslovni navod od
 * barem osam riječi bez lokatora u istoj rečenici ili fusnoti je SIGNAL; kraći navodi su često sintagme.
 */
function humanitiesFindings(input: FieldCheckInput): FieldFinding[] {
  const text = withoutMarkers(input.text)
  const out: FieldFinding[] = []
  const quotes = [...text.matchAll(/"([^"\n]{20,600})"/g)]
  const missing = quotes.filter((match) => {
    if ((match[1].match(/\S+/g) ?? []).length < 8) return false
    const after = text.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 160)
    const tail = after.split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0]
    return !/(?:str\.|s\.|stih|st\.|f\.|fol\.|sign\.|\b\d{4}:\s*\d|:\s*\d+|\^\[)/iu.test(tail)
  })
  if (missing.length) {
    const first = missing[0]
    out.push({ id: 'struka-humanistika-navod-bez-lokatora', level: 'SIGNAL',
      message: `Doslovni navod bez lokatora (${missing.length} ${missing.length === 1 ? 'mjesto' : 'mjesta'}).`,
      advice: 'Uz doslovni navod primarne građe navedi točno mjesto: stranicu, stih, folio ili signaturu.', excerpt: around(text, first.index ?? 0, Math.min(first[0].length, 60)) })
  }
  return out
}

// ---------------------------------------------------------------- umjetnost

/**
 * Nastanak umjetničkog rada dokumentira se po koracima i ilustrira slikama s izvorom. Dio koji opisuje
 * vlastiti rad (skice, materijali, postav, izvedba) bez ijednog poziva na sliku je SIGNAL.
 */
function artFindings(input: FieldCheckInput): FieldFinding[] {
  const text = withoutMarkers(input.text)
  const process = /(?<![\p{L}])(?:skic\p{L}*|materijal\p{L}*|postav\p{L}*|izvedb\p{L}*|instalacij\p{L}*|faz\p{L}*\s+rada|proces\p{L}*\s+(?:nastanka|rada|stvaranja))/giu
  const hits = text.match(process) ?? []
  const pictured = /(?<![\p{L}])(?:slik\p{L}*|fotografij\p{L}*|prikaz\p{L}*)\s+\d/iu.test(text)
  if (hits.length >= 2 && !pictured) {
    return [{ id: 'struka-umjetnost-rad-bez-slike', level: 'SIGNAL',
      message: 'Dio opisuje nastanak rada (skice, materijale, postav ili izvedbu), a ne poziva se ni na jednu sliku.',
      advice: 'Dokumentiraj korake slikama s natpisom i izvorom i pozovi ih u tekstu ("na slici 2").' }]
  }
  return []
}

// ---------------------------------------------------------------- tehnika: jednadžbe i kod

/**
 * Poziv na jednadžbu ili ispis koda brojem ("jednadžba (3)", "ispis 2") koji se u tekstu nigdje ne pojavljuje
 * kao oznaka. Katedra jednadžbe i kod ne crta; ovo samo hvata poziv koji nema na što upućivati.
 */
function technicalReferenceFindings(input: FieldCheckInput): FieldFinding[] {
  const text = withoutMarkers(input.text)
  const out: FieldFinding[] = []
  const equationRefs = [...text.matchAll(/(?<![\p{L}])(?:jednadžb\p{L}*|formul\p{L}*|izraz\p{L}*)\s+\((\d{1,3})\)/giu)].map((match) => match[1])
  const labelsOf = (value: string) => [...value.matchAll(/^.*\((\d{1,3})\)\s*$/gmu)].map((match) => match[1])
  const own = labelsOf(text)
  const equationLabels = new Set([...own, ...labelsOf(input.priorText ?? '')])
  // Bez teksta ranijih poglavlja broj manji od prve ovdašnje oznake pripada ranijem poglavlju (numeracija teče kroz rad).
  const first = own.length ? Math.min(...own.map(Number)) : Number.NEGATIVE_INFINITY
  const earlier = (number: string) => input.priorText === undefined && Number(number) < first
  const missing = [...new Set(equationRefs)].filter((number) => !equationLabels.has(number) && !earlier(number))
  if (missing.length) {
    out.push({ id: 'struka-tehnika-jednadzba-bez-oznake', level: 'SIGNAL',
      message: `Tekst se poziva na jednadžbu ${missing.map((number) => `(${number})`).join(', ')}, a ni ovdje ni u ranijim poglavljima nema retka s tom oznakom.`,
      advice: 'Jednadžbu napiši u zasebnom retku s brojem u zagradi na kraju, ili ispravi poziv.' })
  }
  const listingRefs = [...text.matchAll(/(?<![\p{L}])ispis\p{L}*\s+(\d{1,3})(?![\d])/giu)].map((match) => match[1])
  const listingLabels = new Set([...text.matchAll(/(?<![\p{L}])Ispis\s+(\d{1,3})\./gu)].map((match) => match[1]))
  const missingListings = [...new Set(listingRefs)].filter((number) => !listingLabels.has(number))
  if (missingListings.length) {
    out.push({ id: 'struka-tehnika-ispis-bez-natpisa', level: 'SIGNAL',
      message: `Tekst se poziva na ispis koda ${missingListings.join(', ')}, a natpisa "Ispis ${missingListings[0]}." nema.`,
      advice: 'Ispis koda dobiva natpis "Ispis N. ..." i izvor, kao i drugi prikazi.' })
  }
  return out
}

// ---------------------------------------------------------------- dosljednost pojmova (sve struke)

const fold = (value: string) => value.toLocaleLowerCase('hr').normalize('NFD').replace(/\p{Mn}/gu, '').replace(/đ/g, 'd')

/** Do četiri riječi u navodnicima. */
const QUOTED_TERM = /["„“«]\s*[^\s"„“”«»]+(?:[ \t]+[^\s"„“”«»]+){0,3}\s*["“”»]/g

const joined = (value: string) => fold(value).replace(/[\s-]/g, '')
/** Rečenica koja o oblicima govori kao o primjeru. */
const EXAMPLE_SENTENCE = /primjerice|na primjer|poput|, kao |zapis|grafij|inačic|varijant|parov/iu
/** Dvije inačice navedene jedna uz drugu ("chris-craft i chriscraft", "crash test i crash-test") u takvoj rečenici ne broje se. */
function withoutPairs(sentence: string): string {
  const words = sentence.split(/\s+/)
  const bare = (from: number, to: number) => joined(words.slice(from, to).join('').replace(/[^\p{L}-]/gu, ''))
  for (let at = 1; at < words.length - 1; at += 1) {
    if (!/^(?:i|ili|odnosno)$/i.test(words[at])) continue
    for (const left of [1, 2]) for (const right of [1, 2]) {
      if (at - left < 0 || at + right >= words.length) continue
      const form = bare(at - left, at)
      if (form.length >= 4 && form === bare(at + 1, at + 1 + right)) for (let index = at - left; index <= at + right; index += 1) words[index] = '|'
    }
  }
  return words.join(' ')
}

/**
 * Isti pojam napisan na više načina u istom tekstu: sa spojnicom, odvojeno i sastavljeno ("e-učenje", "e učenje",
 * "eučenje"; "socio-ekonomski" i "socioekonomski"). Bez rječnika: uspoređuju se samo oblici koji se razlikuju
 * spojnicom ili razmakom, pa nalaz ne ovisi o terminološkoj bazi. Pravopisnu odluku donosi student.
 */
export function termVariants(text: string): Array<{ forms: string[]; count: number }> {
  // Kratak izraz u navodnicima je navođenje oblika ("crash test" i "crash-test" u radu o inačicama), ne autorova uporaba.
  const clean = withoutMarkers(text).replace(/\^\[[^\]\n]*\]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(QUOTED_TERM, ' | ').replace(/[^.!?\n]+/g, (sentence) => (EXAMPLE_SENTENCE.test(sentence) ? withoutPairs(sentence) : sentence))
  const hyphenated = [...clean.matchAll(/(?<![\p{L}\d-])(\p{L}{1,12})-(\p{L}{2,20})(?![\p{L}\d-])/gu)]
  const groups = new Map<string, Map<string, number>>()
  for (const match of hyphenated) {
    const [whole, left, right] = match
    if (/^\p{Lu}{2,}$/u.test(left)) continue // kratice: "EU-a", "COVID-19" nije pojam s varijantama
    const key = fold(left + right)
    const forms = groups.get(key) ?? new Map<string, number>()
    // Veliko slovo na početku rečenice nije drugi oblik pojma.
    const form = whole.toLocaleLowerCase('hr')
    forms.set(form, (forms.get(form) ?? 0) + 1)
    groups.set(key, forms)
  }
  const out: Array<{ forms: string[]; count: number }> = []
  for (const [key, forms] of groups) {
    const [sample] = forms.keys()
    const [left, right] = sample.split('-')
    for (const variant of [`${left} ${right}`, `${left}${right}`]) {
      const pattern = new RegExp(`(?<![\\p{L}\\d-])${variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d-])`, 'giu')
      const hits = clean.match(pattern)
      if (hits?.length && fold(variant.replace(' ', '')) === key) for (const hit of hits) { const form = hit.toLocaleLowerCase('hr'); forms.set(form, (forms.get(form) ?? 0) + 1) }
    }
    if (forms.size > 1) out.push({ forms: [...forms.keys()], count: [...forms.values()].reduce((a, b) => a + b, 0) })
  }
  return out
}

function consistencyFindings(input: FieldCheckInput): FieldFinding[] {
  return termVariants(input.text).slice(0, 5).map((variant) => ({
    id: 'struka-pojam-vise-oblika', level: 'SIGNAL' as const,
    message: `Isti pojam napisan je na ${variant.forms.length} načina: ${variant.forms.map((form) => `"${form}"`).join(', ')}.`,
    advice: 'Odaberi jedan oblik (provjeri ga u Hrvatskom pravopisu ili terminološkoj bazi Struna) i drži ga se u cijelom radu.',
    excerpt: variant.forms.join(' / '),
  }))
}

/** Provjere za struku rada i dosljednost pojmova (sve struke). */
export function checkField(input: FieldCheckInput): FieldFinding[] {
  if (!input.text.trim()) return []
  const byField = input.discipline === 'pravo' ? legalFindings(input)
    : input.discipline === 'medicina' || input.discipline === 'prirodne' ? medicalFindings(input)
      : input.discipline === 'tehnika' ? [...technicalFindings(input), ...technicalReferenceFindings(input)]
        : input.discipline === 'humanistika' ? humanitiesFindings(input)
          : input.discipline === 'umjetnost' ? artFindings(input)
          : []
  return [...byField, ...consistencyFindings(input)]
}
