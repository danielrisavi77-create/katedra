// Izvadak sažetka: nalaz, zaključak i podaci o istraživanju prije uvoda. Neutralno (bez uputa modelu): koriste ga upute na serveru i
// zapis izvora u pregledniku, jer je dug strukturiran sažetak ondje ostajao bez zaključka. Čisto.
import { clipAtWord } from '../evidence/text'

/** Sažetak do ovoliko iznad granice prikazuje se cijel: bolje 20% duži izvadak nego izgubljena zadnja rečenica. */
export const ABSTRACT_GRACE = 1.2

/** Rečenica koja nosi nalaz ili zaključak: oznaka strukturiranog sažetka ("Findings ...") ili glagol nalaza (hr, en, fr). */
const FINDING_SENTENCE = /^(?:findings?|results?|conclusions?|rezultati|nalazi|zaključ(?:ak|ci)|résultats|conclusion)(?=[\s:.])|(?<!\p{L})(?:(?:findings?|results?|analysis|study|data|we|authors?)\s+(?:\p{L}+\s+){0,3}?(?:indicates?|shows?|showed|suggests?|reveals?|revealed|demonstrates?|confirms?|confirmed|finds?|found|conclude[sd]?)|(?:rezultati|nalazi|analiza|istraživanje|podaci|rad)\s+(?:\p{L}+\s+){0,3}?(?:pokazuj[eu]|pokazal[aoi]|pokazao|upućuj[eu]|potvrđuj[eu]|potvrdil[aoi]|otkrivaj[u]?|sugerira(?:ju)?)|(?:utvrđeno|pokazalo se|zaključeno|zaključuje se)|(?:résultats|étude|analyse)\s+(?:\p{L}+\s+){0,3}?(?:montre(?:nt)?|révèle(?:nt)?|indique(?:nt)?|suggère(?:nt)?)|statistički\s+značaj\p{L}*|značaj\p{L}*\s+(?:\p{L}+\s+)?(?:predikt|povezan|razlik|korelac|doprin)\p{L}*|significant(?:ly)?\s+(?:\p{L}+\s+)?(?:predict|associat|correlat|relat|differ|effect)\p{L}*|(?:was|were|is|are)\s+(?:not\s+)?(?:always\s+)?(?:more |less |most )?effective|remains? (?:unclear|uncertain)|no (?:clear )?(?:difference|evidence|effect)|(?:improved|increased|decreased|reduced) (?:in|by|the|from))(?!\p{L})/iu
/** Nalaz da veze ili učinka nema: mijenja smisao rada, pa u izvadak ide prije ostalih nalaza (test engina 2026-12-22, prokrastinacija kao prediktor). */
const NULL_FINDING = /(?<!\p{L})(?:nije|nisu|nema|not|no)\s+(?:\p{L}+\s+){0,3}?(?:značaj|significant|predikt|predict|povezan|associat|correlat)\p{L}*/iu
/** Zaključak s vlastitom oznakom u strukturiranom sažetku. */
const CONCLUSION_LABEL = /^(?:authors['’]? )?(?:conclusions?|zaključ(?:ak|ci))(?=[\s:.])/iu
/** Rečenica o istraživanju: broj ispitanika ili uključenih radova, mjesto i razdoblje. Bez nje nalaz nema opseg. */
const STUDY_FACT = /(?<![\d.,])\d{2,}(?:[.,]\d{3})?\)?\s+(?:\p{L}+[\s-]+){0,4}?(?:students?|undergraduates|participants|patients|respondents|nurses|residents|articles|studies|trials|publications|employees|firms|studena\p{L}*|ispitani\p{L}*|sudioni\p{L}*|bolesni\p{L}*|pacijen\p{L}*|učeni\p{L}*|sest\p{L}+|radova|poduzeća|zaposleni\p{L}*)|\b[Nn]\s?=\s?\d{2,}|(?<!\p{L})(?:uzork\p{L}+ od|sample of|included \d+)/u
/** Pouka za praksu, ključne riječi i autorsko pravo na kraju sažetka: ne govore što je istraživanje našlo. */
const CLOSING_REMARK = /^(?:key ?words|ključne riječi)|(?<!\p{L})(?:should be (?:considered|developed|aware)|(?:practical |policy )?implications (?:were|are|for)|these results provide an overview|the article concludes with|doprinos (?:rada|istraživanja)|contribution of (?:the|te|this))|©|all rights reserved/iu
/** Cilj rada: bez njega nalaz nema na što se odnosi. */
const PURPOSE_SENTENCE = /(?<!\p{L})(?:purpose|aims?|objective|cilj|svrha|objectif)(?!\p{L})/iu

/**
 * Izvadak sažetka: cijel ako je tek malo iznad granice. Dulji sažetak s prepoznatim nalazom daje nalaze i zaključak, zatim cilj, a
 * uvodne rečenice tek ako ostane mjesta (test engina out10: rez od početka je završio prije nalaza). Izostavljeno stoji kao "…",
 * a rečenice su doslovne i u izvornom redoslijedu. Bez prepoznatog nalaza: rez na kraju rečenice ili riječi.
 */
export function abstractExcerpt(text: string, max: number, grace = ABSTRACT_GRACE): string {
  if (text.length <= Math.round(max * grace)) return text
  const key = `${max}|${text}`
  const known = recent.get(key)
  if (known !== undefined) return known
  if (recent.size >= RECENT_MAX) recent.clear()
  const excerpt = pickExcerpt(text, max)
  recent.set(key, excerpt)
  return excerpt
}

/** Uputa se sastavlja desetak puta dok ne stane u proračun, svaki put s istim sažecima: isti izvadak računa se jednom. */
const RECENT_MAX = 400
const recent = new Map<string, string>()

function pickExcerpt(text: string, max: number): string {
  const sentences = text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d("„«])/u)
  // Izrazi su skupi, a rang se traži pri svakoj usporedbi u sortiranju: računa se jednom po rečenici.
  const nullFinding = sentences.map((sentence) => NULL_FINDING.test(sentence))
  const finding = sentences.map((sentence, index) => nullFinding[index] || FINDING_SENTENCE.test(sentence))
  const last = sentences.length - 1
  // Zaključak stoji na kraju i kad ga ništa ne najavljuje ("Multiple programmes were more effective ..."); ključne riječi i pouka za praksu nisu zaključak.
  let end = last
  while (end > 0 && CLOSING_REMARK.test(sentences[end])) end -= 1
  const first = finding.indexOf(true)
  const join = (picked: ReadonlySet<number>): string => {
    let out = ''
    let before = -1
    for (const index of [...picked].sort((x, y) => x - y)) {
      out += `${index > before + 1 ? `${out ? ' ' : ''}… ` : out ? ' ' : ''}${sentences[index]}`
      before = index
    }
    return before < last ? `${out} …` : out
  }
  // Jedna ili dvije rečenice bez nalaza: nema se što birati.
  if (first < 0 && sentences.length < 3) return clipAtWord(text, max)
  const from = first < 0 ? Math.max(1, end - 2) : first
  const rankOf = (index: number): number => {
    const sentence = sentences[index]
    if (nullFinding[index]) return -1
    if (CONCLUSION_LABEL.test(sentence)) return 0
    if (finding[index]) return 1
    if (index === end && index > 0) return first < 0 ? 1 : 2
    if (STUDY_FACT.test(sentence)) return 2
    // Bez prepoznatog nalaza zaključak je najvjerojatnije među zadnjim rečenicama.
    if (first < 0 && index >= Math.max(1, end - 2) && index < end) return 3
    if (PURPOSE_SENTENCE.test(sentence)) return 4
    return index > from && index <= end ? 5 : 6
  }
  const ranks = sentences.map((_, index) => rankOf(index))
  const picked = new Set<number>()
  for (const index of sentences.map((_, i) => i).sort((x, y) => ranks[x] - ranks[y] || (ranks[x] === 3 ? y - x : x - y))) {
    picked.add(index)
    if (join(picked).length > max) picked.delete(index)
  }
  // Nalaz dulji od cijelog izvatka: počinje njime i reže se na riječi.
  return [...picked].some((index) => ranks[index] <= 1) ? join(picked) : `… ${clipAtWord(sentences.slice(from).join(' '), max - 2)}`
}
