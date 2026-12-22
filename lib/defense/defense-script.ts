// Govor za obranu i odgovori na vjerojatna pitanja (katedra-pkg references/obrana.md §2 i §3). Nacrt piše model postojećim
// zadatkom `question` (isti put, autentikacija i proračun kao vježba obrane); ovdje je samo priprema građe i deterministička
// provjera onoga što se vrati: postoje li brojke u radu, postoji li navedeno mjesto i koja je rečenica rada najbliža odgovoru.
// Provjera ne potvrđuje da je nacrt točan.
import type { DefenseQuestion } from './defense-pack'
import { sectionRole } from '../academic/section-roles'
import { extractNumbers, tokenize } from '../evidence/text'
import type { ManuscriptMaterialContext } from '../manuscript/context'
import { documentText } from '../manuscript/model'
import type { ManuscriptV1 } from '../manuscript/types'
import { stemOverlap } from '../quality/review/text'
import { sentences, words } from '../quality/style/text'

/** obrana.md §2: tempo govora. */
export const WORDS_PER_MINUTE = 110
export const SPEECH_MINUTES = [5, 6, 7, 8, 9, 10] as const
/** Građa rada uz zahtjev: ostaje mjesta za upute unutar granice ulaza jednog zadatka. */
const BODY_CHARS = 30_000
const MAX_MATERIALS = 10
const MAX_QUESTIONS = 12

type Paper = Pick<ManuscriptV1, 'sections'>

const body = (paper: Paper) => [...paper.sections]
  .sort((a, b) => a.order - b.order)
  .filter((section) => !['literatura', 'prilozi', 'summary', 'sazetak_strani'].includes(sectionRole(section.title, section.kind)))
  .map((section) => ({ id: section.id, title: section.title, role: sectionRole(section.title, section.kind), text: documentText(section.content).trim() }))
  .filter((section) => section.text)

/** Početak i kraj dijela do zadanog broja znakova, po cijelim odlomcima. */
function excerpt(text: string, max: number): string {
  if (text.length <= max) return text
  const parts = text.split(/\n+/)
  const head: string[] = []
  const tail: string[] = []
  let room = max - 10
  while (parts.length) {
    const fromHead = head.length <= tail.length
    const next = fromHead ? parts[0] : parts[parts.length - 1]
    if (next.length + 1 > room) break
    room -= next.length + 1
    if (fromHead) { head.push(next); parts.shift() } else { tail.unshift(next); parts.pop() }
  }
  if (!head.length) return text.slice(0, max)
  return [...head, '[…]', ...tail].join('\n')
}

/** Poglavlja kao materijali zadatka; `trimmed` su ona koja nisu poslana cijela, da student to zna. */
function material(paper: Paper) {
  const sections = body(paper)
  const total = sections.reduce((sum, section) => sum + section.text.length, 0)
  const trimmed: string[] = []
  const parts = sections.map((section) => {
    const share = total <= BODY_CHARS ? section.text.length : Math.floor((BODY_CHARS * section.text.length) / total)
    const text = excerpt(section.text, share)
    if (text !== section.text) trimmed.push(section.title)
    return { id: section.id, title: section.title, role: section.role, text }
  })
  // Zadatak radi nad jednim dijelom (zaključkom); ostali idu kao materijali, najviše deset.
  const own = parts.find((part) => part.role === 'zakljucak') ?? parts[parts.length - 1]
  const rest = parts.filter((part) => part !== own)
  const materials: ManuscriptMaterialContext[] = rest.slice(0, MAX_MATERIALS - 1).map((part) => ({ name: `Rad: ${part.title}`, text: part.text }))
  const overflow = rest.slice(MAX_MATERIALS - 1)
  if (overflow.length) materials.push({ name: `Rad: ${overflow.map((part) => part.title).join(', ')}`, text: overflow.map((part) => `${part.title}\n${part.text}`).join('\n\n') })
  return { sectionId: own?.id, materials, trimmed }
}

export interface DefenseRequest {
  task: { kind: 'question'; sectionId?: string; instruction: string }
  materials: ManuscriptMaterialContext[]
  trimmed: string[]
}

function request(paper: Paper, lines: string[]): DefenseRequest {
  const { sectionId, materials, trimmed } = material(paper)
  return { task: { kind: 'question', sectionId, instruction: lines.join('\n') }, materials, trimmed }
}

const RULE = 'Koristi samo ono što piše u mom radu (aktivna sekcija i materijali "Rad: …"). Ne dodaji činjenice, brojke ni izvore kojih ondje nema. Ne predviđaj ocjenu.'
const titles = (paper: Paper) => body(paper).map((section) => section.title).join(' | ')

export function speechRequest(paper: Paper, minutes: number): DefenseRequest {
  const length = Math.round(Math.min(10, Math.max(5, minutes)))
  return request(paper, [
    `Napiši govor za obranu rada od ${length} minuta, oko ${length * WORDS_PER_MINUTE} riječi, kratkim rečenicama koje se mogu izgovoriti.`,
    'Redom: tema i zašto je važna, istraživačko pitanje, okvir i metoda, glavni nalazi, odgovor na pitanje, doprinos i ograničenja. Zadnju rečenicu napiši doslovno.',
    'Iza svakog odlomka napiši [mjesto: naslov poglavlja] iz kojeg je sadržaj.',
    `Naslovi poglavlja: ${titles(paper)}`.slice(0, 1_200),
    RULE,
  ])
}

export function answersRequest(paper: Paper, questions: readonly DefenseQuestion[]): DefenseRequest {
  return request(paper, [
    'Za svako pitanje napiši odgovor od 3 do 4 rečenice: tvrdnja, potpora iz rada i ograda ako treba.',
    'Oblik svakog odgovora: redak "### " i pitanje, odgovor, pa redak "Mjesto: naslov poglavlja". Ako rad ne odgovara na pitanje, to reci i napiši "Mjesto: nema".',
    `Naslovi poglavlja: ${titles(paper)}`.slice(0, 900),
    RULE,
    ...questions.slice(0, MAX_QUESTIONS).map((item, index) => `${index + 1}. ${item.question.slice(0, 180)}`),
  ])
}

const placeKey = (title: string) => title.replace(/^\s*(?:\d+(?:\.\d+)*|[ivxlc]+)[.)]?\s+/i, '').replace(/[\s."'„“”*]+$/g, '').replace(/^[\s"'„“”*]+/, '').toLocaleLowerCase('hr-HR')

export interface DraftCheck {
  words: number
  minutes: number
  /** Brojke iz nacrta kojih u radu nema. */
  unknownNumbers: string[]
  /** Navedena mjesta koja nisu poglavlje ni potpoglavlje rada. */
  unknownPlaces: string[]
  /** Po odgovoru ili odlomku: navedeno mjesto i najbliža rečenica rada iz tog poglavlja. */
  places: Array<{ about: string; place: string; quote?: string }>
  /** Odlomci i odgovori bez navedenog mjesta. */
  withoutPlace: number
}

const PLACE = /\[\s*mjesto:\s*([^\]]+)\]|^\s*\**Mjesto\**\s*:\s*(.+?)\s*$/gim
/** Ispod ove sličnosti rečenica se ne nudi kao potpora. */
const MIN_SUPPORT = 0.25

export function checkDefenseDraft(paper: Paper, draft: string): DraftCheck {
  // Naslov i potpoglavlja vode na poglavlje u kojem stoje.
  const known = new Map<string, string>()
  const texts = new Map<string, string>()
  for (const section of paper.sections) {
    texts.set(section.id, documentText(section.content))
    known.set(placeKey(section.title), section.id)
    for (const node of section.content.content ?? []) {
      if (node.type === 'heading') known.set(placeKey(documentText({ type: 'doc', content: [node] })), section.id)
    }
  }
  const inPaper = new Set(extractNumbers([...paper.sections.map((section) => section.title), ...texts.values()].join('\n')))
  const spoken = draft.replace(PLACE, ' ').replace(/^\s*(?:#+\s*)?\d{1,2}[.)]\s+/gm, '')
  // Pitanja (naslovi "###") nisu dio nacrta koji se provjerava.
  const claims = spoken.replace(/^\s*#+.*$/gm, ' ')

  const unknownPlaces = new Set<string>()
  const places: DraftCheck['places'] = []
  let withoutPlace = 0
  const blocks = /^\s*###\s/m.test(draft) ? draft.split(/^(?=\s*###\s)/m) : draft.split(/\n\s*\n/)
  for (const block of blocks.map((item) => item.trim()).filter(Boolean)) {
    const found = [...block.matchAll(PLACE)].map((match) => (match[1] ?? match[2]).trim())
    const text = block.replace(PLACE, ' ').replace(/^\s*#+.*$/gm, ' ').trim()
    if (!found.length) { if (text) withoutPlace += 1; continue }
    const about = (/^\s*###\s*(.+)$/m.exec(block)?.[1] ?? text).replace(/\s+/g, ' ').slice(0, 120)
    for (const place of found) {
      if (placeKey(place) === 'nema') continue
      const id = known.get(placeKey(place))
      if (!id) { unknownPlaces.add(place); continue }
      const wanted = new Set(tokenize(text))
      const best = (texts.get(id) ?? '').split(/\n+/).flatMap((line) => sentences(line))
        .map((sentence) => ({ sentence: sentence.replace(/\s+/g, ' ').trim(), score: stemOverlap(wanted, new Set(tokenize(sentence))) }))
        .filter((item) => item.sentence.length >= 25)
        .sort((a, b) => b.score - a.score)[0]
      places.push({ about, place, ...(best && best.score >= MIN_SUPPORT ? { quote: best.sentence } : {}) })
    }
  }

  const count = words(claims).length
  return {
    words: count,
    minutes: Math.round((count / WORDS_PER_MINUTE) * 10) / 10,
    unknownNumbers: [...new Set(extractNumbers(claims))].filter((value) => !inPaper.has(value)),
    unknownPlaces: [...unknownPlaces],
    places,
    withoutPlace,
  }
}
