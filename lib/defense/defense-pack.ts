import { sectionRole, type SectionRole } from '../academic/section-roles'
import { documentText } from '../manuscript/model'
import type { ManuscriptV1 } from '../manuscript/types'
import { citationsIn } from '../quality/style/citation-refs'
import { sentences } from '../quality/style/text'

/**
 * Priprema obrane iz gotovog rada (Val 10), bez modela. Sve što paket sadrži doslovno je izvučeno iz rada i nosi
 * poglavlje iz kojeg dolazi: kostur prezentacije, ključne brojke (s oznakom imaju li u rečenici izvor) i vjerojatna
 * pitanja povjerenstva s mjestom u radu gdje je odgovor ili napomenom da ga rad izravno ne daje. Katedra ne
 * predviđa ishod obrane i ne dopisuje tvrdnje kojih u radu nema.
 */

export interface DefensePoint {
  text: string
  sectionTitle: string
}

export interface DefenseSlide {
  title: string
  points: DefensePoint[]
  /** Kad rad nema građu za slajd: što student treba dopisati sam. */
  missing?: string
}

export interface KeyNumber {
  sentence: string
  sectionTitle: string
  /** Rečenica navodi izvor (autor, godina); bez izvora je to vjerojatno studentov rezultat ili tvrdnja bez izvora. */
  cited: boolean
}

export interface DefenseQuestion {
  question: string
  /** Poglavlje u kojem rad odgovara; bez njega rad nema izravan odgovor. */
  answerIn?: string
}

export interface DefensePack {
  title: string
  slides: DefenseSlide[]
  numbers: KeyNumber[]
  questions: DefenseQuestion[]
}

interface PaperSentence { text: string; sectionTitle: string; role: SectionRole }

const MAX_POINT_CHARS = 220
const MAX_NUMBERS = 12
const short = (text: string): string => (text.length > MAX_POINT_CHARS ? `${text.slice(0, MAX_POINT_CHARS - 1).replace(/\s+\S*$/, '')}…` : text)

function paperSentences(manuscript: Pick<ManuscriptV1, 'sections'>): PaperSentence[] {
  const result: PaperSentence[] = []
  for (const section of [...manuscript.sections].sort((a, b) => a.order - b.order)) {
    const role = sectionRole(section.title, section.kind)
    if (role === 'literatura' || role === 'prilozi' || role === 'summary') continue
    for (const block of documentText(section.content).replace(/\r\n?/g, '\n').split(/\n+/)) {
      const line = block.trim()
      if (!line || /^\|/.test(line) || /^(tablica|grafikon|slika|izvor)\s*\d*[.:]/i.test(line)) continue
      for (const sentence of sentences(line)) {
        const text = sentence.replace(/\^\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
        if (text.length >= 25 && /[.!?…]$/.test(text)) result.push({ text, sectionTitle: section.title, role })
      }
    }
  }
  return result
}

function pick(all: readonly PaperSentence[], roles: readonly SectionRole[], pattern: RegExp | null, limit: number, used: Set<string>): DefensePoint[] {
  const points: DefensePoint[] = []
  for (const sentence of all) {
    if (points.length >= limit) break
    if (!roles.includes(sentence.role) || used.has(sentence.text)) continue
    if (pattern && !pattern.test(sentence.text)) continue
    used.add(sentence.text)
    points.push({ text: short(sentence.text), sectionTitle: sentence.sectionTitle })
  }
  return points
}

const GOAL = /\b(cilj\w*|svrh\w*|istraživačk\w* pitanj\w*|istrazivack\w* pitanj\w*|hipotez\w*|H\d\b|nastoji|ispituje|istražuje|istrazuje)/i
const METHOD = /\b(metod\w*|uzor\w*|ispitanik\w*|anket\w*|upitnik\w*|intervju\w*|analiz\w* sadržaja|analiz\w* sadrzaja|studij\w* slučaja|podac\w*|N\s*=)/i
const FINDING = /\b(pokaz\w*|potvrđ\w*|potvrd\w*|utvrđ\w*|utvrd\w*|rezultat\w*|nalaz\w*|zaključ\w*|zakljuc\w*|prihvać\w*|odbač\w*|odbac\w*)/i
const LIMIT = /\b(ograničen\w*|ogranicen\w*|nedostat\w*|buduć\w* istraživanj\w*|buduc\w* istrazivanj\w*|preporu\w*)/i
const NUMBER = /(?<![\p{L}\d.])(?:\d+(?:[.,]\d+)?\s?%|N\s*=\s*\d+|\d{1,3}(?:\.\d{3})+|\d+,\d+|p\s*[<=>]\s*0?[.,]\d+|\d+\s+(?:ispitanik|sudionik|student|osob|građan|gradan|ispitanic))/iu

/** Kostur prezentacije, ključne brojke i vjerojatna pitanja iz teksta rada. */
export function buildDefensePack(manuscript: Pick<ManuscriptV1, 'sections' | 'title' | 'meta'> & Partial<Pick<ManuscriptV1, 'workType'>>): DefensePack {
  const all = paperSentences(manuscript)
  const used = new Set<string>()
  const titleOf = (roles: readonly SectionRole[]) => manuscript.sections.find((section) => roles.includes(sectionRole(section.title, section.kind)))?.title

  const goal = pick(all, ['uvod', 'cilj', 'metodologija'], GOAL, 3, used)
  const theory = manuscript.sections
    .filter((section) => ['teorija', 'pregled_literature'].includes(sectionRole(section.title, section.kind)))
    .flatMap((section) => {
      const headings = (section.content.content || []).filter((node) => node.type === 'heading').map((node) => (node.content || []).map((child) => child.text || '').join('').trim()).filter(Boolean)
      return (headings.length ? headings : documentText(section.content).trim() ? [section.title] : []).map((text) => ({ text, sectionTitle: section.title }))
    })
    .slice(0, 5)
  const method = pick(all, ['metodologija', 'uvod', 'cilj', 'analiza', 'rezultati'], METHOD, 3, used)
  const results = pick(all, ['rezultati', 'analiza', 'rasprava'], FINDING, 4, used)
  const conclusion = pick(all, ['zakljucak'], FINDING, 3, used)
  const conclusionFallback = conclusion.length ? conclusion : pick(all, ['zakljucak'], null, 3, used)
  const limits = pick(all, ['zakljucak', 'rasprava', 'metodologija', 'rezultati', 'analiza'], LIMIT, 3, used)

  const slides: DefenseSlide[] = [
    { title: manuscript.title || 'Naslov rada', points: [manuscript.meta.mentor ? { text: `Mentor: ${manuscript.meta.mentor}`, sectionTitle: 'Podaci o radu' } : null, manuscript.meta.institution ? { text: manuscript.meta.institution, sectionTitle: 'Podaci o radu' } : null].filter((point): point is DefensePoint => point !== null) },
    { title: 'Problem, cilj i istraživačko pitanje', points: goal, ...(goal.length ? {} : { missing: 'U uvodu nema rečenice s ciljem ili istraživačkim pitanjem. Napiši ga sam u jednoj rečenici.' }) },
    { title: 'Teorijski okvir', points: theory, ...(theory.length ? {} : { missing: 'Rad nema poglavlje teorijskog okvira ili pregleda literature.' }) },
    { title: 'Metodologija', points: method, ...(method.length ? {} : { missing: 'Rad ne opisuje metodu ni podatke. Povjerenstvo će pitati kako si došao do zaključaka.' }) },
    { title: 'Glavni rezultati', points: results, ...(results.length ? {} : { missing: 'Nema rečenica s rezultatima ili nalazima. Izdvoji dva do tri najvažnija sam.' }) },
    { title: 'Zaključak i doprinos', points: conclusionFallback, ...(conclusionFallback.length ? {} : { missing: 'Rad nema zaključak.' }) },
    { title: 'Ograničenja i daljnja istraživanja', points: limits, ...(limits.length ? {} : { missing: 'Rad ne spominje ograničenja. Pripremi ih sam: to je gotovo sigurno pitanje.' }) },
  ]

  const numbers: KeyNumber[] = []
  const seenNumbers = new Set<string>()
  for (const sentence of all) {
    if (numbers.length >= MAX_NUMBERS) break
    if (!NUMBER.test(sentence.text) || seenNumbers.has(sentence.text)) continue
    seenNumbers.add(sentence.text)
    numbers.push({ sentence: short(sentence.text), sectionTitle: sentence.sectionTitle, cited: citationsIn(sentence.text).length > 0 })
  }

  const hypotheses = Array.from(new Set(all.flatMap((sentence) => Array.from(sentence.text.matchAll(/\bH\s?(\d{1,2})\b/g), (match) => Number(match[1]))))).sort((a, b) => a - b)
  const authors = new Map<string, { label: string; count: number }>()
  for (const sentence of all) {
    for (const ref of citationsIn(sentence.text)) {
      if (!ref.author) continue
      const label = ref.raw.replace(/^\(/, '').split(/[,(]|\s\d/)[0].trim() || ref.author
      const entry = authors.get(ref.author)
      authors.set(ref.author, { label: entry?.label ?? label, count: (entry?.count ?? 0) + 1 })
    }
  }
  const top = [...authors.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'hr'))[0]
  const topAuthor = top ? [top.label, top.count] as const : undefined

  const questions: DefenseQuestion[] = []
  const add = (question: string, answerIn: string | undefined) => questions.push({ question, ...(answerIn ? { answerIn } : {}) })
  add('Koje je vaše istraživačko pitanje i zašto je važno?', goal[0]?.sectionTitle)
  for (const number of hypotheses.slice(0, 4)) {
    const verdict = all.find((sentence) => new RegExp(`\\bH\\s?${number}\\b`).test(sentence.text) && /\b(prihvać|prihvac|odbač|odbac|potvrđ|potvrd|nije potvrđ|djelomi)/i.test(sentence.text))
    add(`Je li hipoteza H${number} potvrđena i na temelju kojih podataka?`, verdict?.sectionTitle)
  }
  add('Zašto ste odabrali baš ovu metodu i kako ste došli do podataka?', method[0]?.sectionTitle)
  if (method.some((point) => /\b(uzor|ispitanik|N\s*=)/i.test(point.text))) add('Koliko je uzorak reprezentativan i smijete li rezultate poopćiti?', method.find((point) => /\b(uzor|ispitanik|N\s*=)/i.test(point.text))?.sectionTitle)
  if (topAuthor && topAuthor[1] >= 2) add(`Najčešće se oslanjate na autora ${topAuthor[0]}. Zašto baš na njega i postoje li drugačija stajališta?`, titleOf(['teorija', 'pregled_literature']))
  // Povjerenstvo doprinos pita prema vrsti rada (lib/academic/work-type-expectations.ts); odgovor je mjesto koje ga stvarno imenuje.
  const stated = (pattern: RegExp) => all.find((sentence) => ['uvod', 'rasprava', 'analiza', 'rezultati', 'zakljucak'].includes(sentence.role) && pattern.test(sentence.text))?.sectionTitle
  if (manuscript.workType === 'r') add('Koji je izvorni znanstveni doprinos vašeg rada i kako bi se mogao osporiti?', stated(/doprinos|prvi put/i))
  else if (manuscript.workType === 'p') add('Što iz vašeg rada slijedi za praksu struke?', stated(/preporu|u praksi|primjen/i))
  else add('Koji je vaš doprinos u odnosu na dosadašnja istraživanja?', conclusion[0]?.sectionTitle ?? results.find((point) => /\b(doprinos|novo|prvi put)/i.test(point.text))?.sectionTitle)
  add('Kako bi iste nalaze protumačio netko tko se ne slaže s vašom tezom?', stated(/(?<!\p{L})(?:kontratumačenj|suprotno tumačenj|drukčije tumačenj|drugačije tumačenj|moglo bi se prigovoriti|moglo bi se tvrditi)/iu))
  add('Koja su ograničenja vašeg rada?', limits[0]?.sectionTitle)
  add('Što biste istražili dalje ili napravili drugačije?', limits.find((point) => /\b(buduć|buduc|preporu|dalj)/i.test(point.text))?.sectionTitle)
  if (numbers.some((number) => !number.cited)) add('Odakle su brojke koje navodite bez izvora?', numbers.find((number) => !number.cited)?.sectionTitle)

  return { title: manuscript.title, slides, numbers, questions }
}

/** Paket kao Markdown za preuzimanje ili lijepljenje u alat za prezentacije. */
export function defensePackMarkdown(pack: DefensePack): string {
  const lines: string[] = [`# Obrana: ${pack.title || 'rad'}`, '', '## Kostur prezentacije', '']
  pack.slides.forEach((slide, index) => {
    lines.push(`### ${index + 1}. ${slide.title}`)
    for (const point of slide.points) lines.push(`- ${point.text} (${point.sectionTitle})`)
    if (slide.missing) lines.push(`- [dopiši sam] ${slide.missing}`)
    lines.push('')
  })
  lines.push('## Ključne brojke', '')
  if (!pack.numbers.length) lines.push('- Rad nema istaknutih brojki.')
  for (const number of pack.numbers) lines.push(`- ${number.sentence} (${number.sectionTitle}; ${number.cited ? 's izvorom' : 'bez izvora u rečenici'})`)
  lines.push('', '## Vjerojatna pitanja povjerenstva', '')
  for (const question of pack.questions) lines.push(`- ${question.question} ${question.answerIn ? `Odgovor u radu: ${question.answerIn}.` : 'Rad nema izravan odgovor; pripremi ga.'}`)
  lines.push('', 'Sve izvučeno iz teksta rada; Katedra ne procjenjuje ishod obrane.')
  return `${lines.join('\n')}\n`
}
