// Studentovi podaci u uputama: model dobiva samo rezultate koje je izračunao kod i gotove prikaze, nikad retke tablice.
// Server-only (bundle-guard). Zapis je na ulazu već provjeren (parseStudentData), a tekst se uspoređuje s istom knjigom
// izračuna nakon pisanja (lib/empirical/data/check.ts).
import type { SectionRole } from '../../academic/section-roles'
import { usedDisplays } from '../../empirical/data/assign'
import { analysisLines, instrumentText, type StudentDataV1, type StudentDisplay, type StudentResults } from '../../empirical/data/student-data'
import { chartText } from '../../manuscript/charts'
import { tableText } from '../../manuscript/tables'
import { DATA_RULE, fenceData } from './fence'

/** Granica bloka u znakovima: cijele analize, bez rezanja usred brojke. */
export const STUDENT_DATA_BLOCK_CHARS = 16_000

const RULES = [
  'PRAVILA ZA PODATKE STUDENTA:',
  '- Svaka brojka o ovom istraživanju prepisuje se iz popisa ispod, istim zapisom (decimalni zarez). Ništa ne računaj, ne zbrajaj, ne procjenjuj i ne pretvaraj.',
  '- Vrijednost koje nema na popisu, a dio je traži (npr. odaziv, vrijeme prikupljanja, etičko odobrenje), piše se kao [PODATAK: opis]. Za vrijednost koja je na popisu ta se oznaka ne koristi.',
  '- Neznačajan rezultat (p iznad 0,05) navodi se jednako kao značajan i ne naziva se trendom. Iz povezanosti i usporedbe skupina ne tvrdi se uzrok.',
  '- Postupci su točno oni s popisa; ne spominji test, provjeru pretpostavki ni program koji ovdje ne pišu.',
].join('\n')

const PROCEDURE_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['metodologija', 'uvod', 'cilj'])
const RESULT_ROLES: ReadonlySet<SectionRole> = new Set<SectionRole>(['rezultati', 'analiza', 'rasprava', 'zakljucak', 'sazetak', 'summary', 'sazetak_strani'])

function sampleLines(results: StudentResults): string[] {
  return [
    `N = ${results.n} (jedan redak podataka je: ${results.unit})`,
    ...(results.origin ? [`Prikupljanje, prema studentu: ${results.origin}`] : []),
  ]
}

const KIND: Record<StudentResults['variables'][number]['kind'], string> = { broj: 'brojčana', redoslijed: 'ocjena na ljestvici', kategorija: 'skupina', ljestvica: 'ukupni rezultat ljestvice' }
const variableLines = (results: StudentResults) => results.variables.map((item) => `- ${item.label}: ${KIND[item.kind]}${item.unit ? `, jedinica ${item.unit}` : ''}, valjanih ${item.valid}, bez odgovora ${item.missing}${item.note ? `; ${item.note}` : ''}${item.instrument ? `; ${instrumentText(item.instrument)}` : ''}`)
/** Obilježja sudionika za metodologiju: raspodjela skupina i dob, bez ishoda istraživanja. */
const participantLines = (results: StudentResults) => results.analyses.filter((item) => item.title.startsWith('Raspodjela: ') || /^Opis: (?:dob|starost|godine života)(?!\p{L})/iu.test(item.title)).map((item) => `- ${item.title}: ${analysisLines(item, results).join('; ')}`)

const displayText = (display: StudentDisplay): string => display.kind === 'grafikon'
  ? chartText({ caption: display.caption, source: display.source, kind: display.chart ?? 'stupci', rows: display.rows })
  : tableText({ caption: display.caption, source: display.source, rows: display.rows })

function fit(blocks: readonly string[], room: number): string[] {
  const out: string[] = []
  let used = 0
  for (const block of blocks) {
    if (used + block.length > room) { out.push(`(još ${blocks.length - out.length} rezultata nije prikazano zbog duljine: ne spominji ih)`); break }
    used += block.length + 1
    out.push(block)
  }
  return out
}

export function studentDataBlock({ results, role, displays, write }: { results: StudentResults | null; role: SectionRole | null; displays: readonly StudentDisplay[]; write: boolean }): string | null {
  if (!results || !role || !(PROCEDURE_ROLES.has(role) || RESULT_ROLES.has(role))) return null
  const questions = results.analyses.filter((item) => /^A\d/.test(item.id))
  const values = fit(results.analyses.filter((item) => item.id !== 'uzorak').map((item) => `* ${item.title}: ${analysisLines(item, results).join('; ')}`), STUDENT_DATA_BLOCK_CHARS)
  const body = PROCEDURE_ROLES.has(role)
    ? [...sampleLines(results), ...(role === 'metodologija' ? [...(participantLines(results).length ? ['Obilježja sudionika (opis sudionika navodi brojeve i postotke po spolu i drugim obilježjima):', ...participantLines(results)] : []), 'Varijable:', ...variableLines(results), ...results.analyses.flatMap((item) => analysisLines(item, results).filter((line) => line.startsWith('Cronbachova')).map((line) => `- ${item.title}: ${line}`))] : []), ...(questions.length ? ['Postupci:', ...questions.map((item) => `- ${item.title}. ${item.reason}`)] : [])]
    : [...sampleLines(results), 'Rezultati:', ...values, ...(role === 'rasprava' || role === 'zakljucak' ? ['Ograničenja postupaka:', ...questions.map((item) => `- ${item.title}: ${item.reason}`)] : [])]
  const shown = write && displays.length ? [
    'GOTOVI PRIKAZI ZA OVAJ DIO: umetni svaki točno jednom, doslovno i kao zaseban odlomak, ondje gdje ga tekst tumači. U rečenici ga pozovi s "tablica u nastavku" ili "grafikon u nastavku", bez broja (numeracija nastaje u izvozu). Druge tablice i grafikone ne dodaj.',
    fenceData('gotovi prikazi', displays.map(displayText).join('\n\n')),
  ] : role !== 'rezultati' && role !== 'analiza' ? [] : write
    ? ['Prikazi podataka stoje u drugom dijelu rada: ovdje ne dodaj tablicu ni grafikon s ovim rezultatima.']
    : ['Tablice i grafikone koji već stoje u tekstu zadrži neizmijenjene; nove ne dodaj.']
  return ['PROVJERENI REZULTATI IZ PODATAKA STUDENTA (izračunao ih je program, ne model):', DATA_RULE, fenceData('provjereni rezultati', body.join('\n')), RULES, ...shown].join('\n')
}

/** Retci plana: što podaci nose, bez ishoda, da se teza i hipoteze ne pišu prema rezultatu. */
export function studentDataPlanLines(data: StudentDataV1 | undefined): string[] {
  if (data?.status === 'nemam' && data.alternative === 'prikaz_slucaja') return [
    'PRIKAZ SLUČAJA (odabrao student): plan ima uvod s pregledom literature, prikaz slučaja, raspravu i zaključak. Podatke o slučaju daje samo student iz stvarnog, anonimiziranog slučaja; svaki koji nedostaje je [PODATAK: opis]. Slučaj, osoba, nalaz i tijek se ne izmišljaju. U metodologiji stoje pristanak i odobrenje etičkog povjerenstva kao obveza studenta.',
  ]
  const results = data?.status === 'imam' ? data.results : undefined
  if (!results) return []
  const questions = results.analyses.filter((item) => /^A\d/.test(item.id))
  return [
    'PODACI STUDENTA: podaci su prikupljeni i obrađeni, pa rad ima stvarne rezultate i nije nacrt.',
    DATA_RULE,
    fenceData('podaci studenta', [...sampleLines(results), 'Varijable:', ...variableLines(results), ...(questions.length ? ['Provedeni postupci:', ...questions.map((item) => `- ${item.title}`)] : ['Provedena je samo deskriptivna obrada.'])].join('\n')),
    '- Istraživačko pitanje i hipoteze moraju se moći odgovoriti baš ovim varijablama i postupcima; ne planiraj podatke, testove ni skupine kojih nema. Hipoteze izvedi iz literature. Ishod obrade ovdje namjerno nije naveden: ne pretpostavljaj ga ni u tezi ni u opisu poglavlja.',
    '- Metodologija opisuje uzorak, varijable i postupke; poglavlje s rezultatima ima potpoglavlje o uzorku i po jedno za svako pitanje, naslovljeno nazivom varijabli.',
    `- Prikazi su već izrađeni (${usedDisplays(results).length}); u "visuals" poglavlja s rezultatima navedi samo ove natpise:`,
    fenceData('natpisi prikaza', usedDisplays(results).map((item) => `${item.kind}: ${item.caption}`).join('\n') || '(nema)'),
  ]
}
