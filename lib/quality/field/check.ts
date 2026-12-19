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

/** Provjere za struku rada; struka bez posebnih provjera vraća prazan popis. */
export function checkField(input: FieldCheckInput): FieldFinding[] {
  if (!input.text.trim()) return []
  if (input.discipline === 'pravo') return legalFindings(input)
  if (input.discipline === 'medicina' || input.discipline === 'prirodne') return medicalFindings(input)
  if (input.discipline === 'tehnika') return technicalFindings(input)
  return []
}
