// Jačina zaključka prema rezultatima. Leksikon i ljestvica (oprezno 1, povezanost 2, uzročnost ili dokaz 3; navod i negacija ne
// broje se) su iz katedra-pkg katedra-lite/scripts/claim_inference.py (_strength, epistemic_signals), a pravila iz references/claim_inference.md
// ("Association does not establish causation", "Conclusion extends beyond the declared evidence scope") i rasprava.md §6.
// Paket uspoređuje dvije verzije iste rečenice; ovdje se rečenica zaključka uspoređuje s najsličnijom rečenicom nalaza.
// Sve su to KANDIDATI za pregled (paket: "review_required"), nikad presuda da je tvrdnja netočna: svaki nalaz je SIGNAL.
import { citationsIn } from '../style/citation-refs'
import { py } from '../style/text'
import { stems } from '../summary/summary'
import type { QualityFinding } from '../numbers/common'
import { clip, stemOverlap, type ReviewSentence } from './text'

const QUOTED = /„[^”"“]*[”"“]|“[^”]*”|"[^"\n]*"/gu
const TENTATIVE = py(String.raw`\b(?:može|mogu|mogl\w*|moguć\w*|možda|up[ućc]\w*|vjerojatn\w*|uvjetn\w*|čini\s+se|bi|bismo|sugerira\w*|may|might|could|suggest\w*)\b`, 'i')
const ASSOCIATION = py(String.raw`\b(?:povezan\w*|korelaci\w*|korelira\w*|associat\w*|correlat\w*)\b`, 'i')
const STRONG = py(String.raw`\b(?:uzroku\w*|uzrokova\w*|dokaz(?:uje|uju|ano|ana|an|ali|alo|ala)|cause[sd]?|prove[sdn]?)\b|\bdovod[ei] do\b`, 'gi')
const NEGATION_BEFORE = py(String.raw`\b(?:ne|nije|nisu|ni|cannot|not)\b(?:\s+\w+){0,3}\s*$`, 'i')
const LIMITED = py(String.raw`\bu (?:analiziran\w+|promatran\w+|odabran\w+|ovom|ovome|našem|provedenom)\b|\buzork\w*|\bispitan\w+|\banketiran\w+|\bsudioni\w+|\bin (?:the )?sample\b`, 'i')
/** Poopćenje: univerzalna oznaka uz skupinu ljudi ili ustanova. Paket hvata svako "svi" i "u Hrvatskoj"; u punom radu bi to označilo i popis svih izvora. */
const UNIVERSAL = py(String.raw`\b(?:svi|sve|svaki|svaka|općenito|uvijek|nikad)\s+(?:\w+\s+){0,2}(?:studen|građan|ispitani|učeni|nastavni|birač|poduzeć|bolnic|bolesni|pacijent|mlad|žen|muškar|zaposleni|roditelj|potrošač|korisni|škol|držav)\w*|\b(?:hrvatsk\w+|europsk\w+)\s+(?:studen|građan|učeni|nastavni|birač|poduzeć|mlad|potrošač)\w*`, 'i')
const SAMPLE = py(String.raw`\bN\s*=\s*\d+|\b\d+\s+(?:ispitani|sudioni|anketiran|studen|učeni|građan)\w*`, 'i')
const NOT_SIGNIFICANT = py(String.raw`\b(?:nije|nisu|nema|bez)\s+(?:\w+\s+){0,3}(?:statistički\s+)?(?:značajn|znacajn)\w*`, 'i')
const AFFIRMS = py(String.raw`\b(?:utječ\w+|poveća\w+|smanj\w+|razlik\w+|povezan\w*|poboljša\w+|značajn\w+|doprinos\w+)\b`, 'i')
const NEGATED = py(String.raw`\b(?:ne|nije|nisu|nema|bez|ni|niti)\b`, 'i')

/** Prepričana hipoteza ("Druga je hipoteza bila da će ...") i nalaz koji sam navodi ogradu nisu potvrda bez ograde. */
const RESTATED = py(String.raw`\bće\b|\bdjelomi[čc]n\w*|\bpri\s+(?:blaž|strož)\w*\s+kriterij\w*`, 'i')

const H_LABEL = py(String.raw`\bH\s?(\d{1,2})\b`, 'g')
const REJECTED = py(String.raw`\b(?:nije|nisu)\s+(?:\w+\s+){0,2}(?:potvrđ|potvrd|prihvać|prihvac|podržan)\w*|\b(?:odbač|odbac|odbij|opovrg)\w+`, 'i')
const PARTIAL = py(String.raw`\bdjelomi[čc]n\w*`, 'i')
const CONFIRMED = py(String.raw`\b(?:potvrđ|potvrd|prihvać|prihvac|podržan)\w*`, 'i')

/** claim_inference._strength: 0 bez signala, 1 oprezno, 2 povezanost, 3 uzročnost ili dokaz. */
export function claimStrength(text: string): 0 | 1 | 2 | 3 {
  const s = text.replace(QUOTED, '')
  if (TENTATIVE.test(s)) return 1
  for (const match of s.matchAll(STRONG)) if (!NEGATION_BEFORE.test(s.slice(Math.max(0, match.index - 60), match.index))) return 3
  return ASSOCIATION.test(s) ? 2 : 0
}

type Verdict = 'potvrđena' | 'odbačena' | 'djelomično potvrđena'

/** Presuda o hipotezi iz rečenice koja imenuje točno jednu hipotezu; dvije u istoj rečenici se ne razdvajaju. */
function verdictIn(text: string): { h: number; verdict: Verdict } | null {
  const labels = new Set(Array.from(text.matchAll(H_LABEL), (m) => Number(m[1])))
  if (labels.size !== 1) return null
  const verdict = PARTIAL.test(text) ? 'djelomično potvrđena' : REJECTED.test(text) ? 'odbačena' : CONFIRMED.test(text) ? 'potvrđena' : null
  // Uvjetna rečenica ("H1 će biti potvrđena ako ...") je plan, ne presuda.
  if (!verdict || py(String.raw`\b(?:ako|ukoliko|će|bi|bude)\b`, 'i').test(text)) return null
  return { h: [...labels][0], verdict }
}

export interface ConclusionFinding extends QualityFinding {
  /** Mjesta u radu: zaključak pa nalaz s kojim je uspoređen. */
  places: Array<{ section: string; text: string }>
}

const RESULT_ROLES = new Set(['rezultati', 'analiza', 'rasprava', 'razrada'])
const CONCLUSION_ROLES = new Set(['zakljucak', 'sazetak'])
/** Koliko se rečenica zaključka i nalaza moraju preklapati da govore o istome (udio korijena manje rečenice). */
const SAME_TOPIC = 0.5

export function checkConclusionStrength(all: readonly ReviewSentence[]): { applicable: boolean; findings: ConclusionFinding[] } {
  const conclusion = all.filter((s) => CONCLUSION_ROLES.has(s.role))
  const results = all.filter((s) => RESULT_ROLES.has(s.role))
  if (!conclusion.length || !results.length) return { applicable: false, findings: [] }
  const findings: ConclusionFinding[] = []
  const add = (id: string, message: string, advice: string, places: ConclusionFinding['places'], severity: 'upozorenje' | 'greska' = 'upozorenje') =>
    findings.push({ id, check: 'claim_inference', level: 'SIGNAL', severity, message, advice, places, excerpt: places[0]?.text })
  const place = (s: ReviewSentence) => ({ section: s.section, text: clip(s.text) })

  // 1. Presuda o hipotezi različita u nalazima i u zaključku.
  const verdicts = new Map<number, Array<{ verdict: Verdict; sentence: ReviewSentence }>>()
  for (const sentence of all) {
    const hit = verdictIn(sentence.text)
    if (hit) verdicts.set(hit.h, [...(verdicts.get(hit.h) ?? []), { verdict: hit.verdict, sentence }])
  }
  for (const [h, items] of [...verdicts].sort(([a], [b]) => a - b)) {
    const other = items.find((item) => item.verdict !== items[0].verdict)
    if (!other) continue
    add('zakljucak-presuda-hipoteze', `Hipoteza H${h} ima dvije presude: ${items[0].verdict} (${items[0].sentence.section}) i ${other.verdict} (${other.sentence.section}).`, 'Uskladi presudu s rezultatima; ista presuda stoji u rezultatima, raspravi, zaključku i sažetku.', [place(items[0].sentence), place(other.sentence)], 'greska')
  }

  // 2. i 3. Rečenica zaključka naspram najsličnije rečenice nalaza.
  const pool = results.map((sentence) => ({ sentence, stems: stems(sentence.text) })).filter((item) => item.stems.size >= 4)
  const seen = new Set<string>()
  for (const sentence of conclusion) {
    if (citationsIn(sentence.text).length || seen.has(sentence.text)) continue
    seen.add(sentence.text)
    const own = stems(sentence.text)
    if (own.size < 4) continue
    const near = pool.map((item) => ({ ...item, overlap: stemOverlap(own, item.stems) })).filter((item) => item.overlap >= SAME_TOPIC).sort((a, b) => b.overlap - a.overlap || a.sentence.index - b.sentence.index)
    const best = near[0]
    const insignificant = near.find((item) => NOT_SIGNIFICANT.test(item.sentence.text))
    if (insignificant && AFFIRMS.test(sentence.text) && !NEGATED.test(sentence.text) && !TENTATIVE.test(sentence.text) && !RESTATED.test(sentence.text)) {
      add('zakljucak-neznacajan-nalaz', 'Zaključak potvrđuje razliku ili učinak za koji rezultati kažu da nije značajan.', 'Napiši nalaz kakav jest: nije utvrđena značajna razlika ili povezanost. Izostanak nalaza je također nalaz.', [place(sentence), place(insignificant.sentence)], 'greska')
      continue
    }
    if (best && claimStrength(sentence.text) === 3) {
      const found = claimStrength(best.sentence.text)
      if (found === 1 || found === 2) add('zakljucak-jaci-od-nalaza', found === 2 ? 'Zaključak tvrdi uzročnost, a nalaz pokazuje povezanost.' : 'Zaključak tvrdi sigurnije nego nalaz na koji se oslanja.', 'Vrati ogradu iz nalaza ("povezano je", "upućuje na") ili obrazloži zašto nacrt istraživanja dopušta jaču tvrdnju.', [place(sentence), place(best.sentence)])
    }
  }

  // 4. Poopćenje s uzorka na cijelu populaciju.
  const sample = all.find((s) => !CONCLUSION_ROLES.has(s.role) && !citationsIn(s.text).length && SAMPLE.test(s.text) && s.role !== 'teorija' && s.role !== 'pregled_literature')
  const wide = conclusion.find((s) => s.role === 'zakljucak' && UNIVERSAL.test(s.text.replace(QUOTED, '')) && !LIMITED.test(s.text) && !TENTATIVE.test(s.text) && !citationsIn(s.text).length && !NEGATED.test(s.text))
  if (sample && wide) add('zakljucak-siri-od-uzorka', 'Zaključak govori o cijeloj skupini, a rad je ispitao uzorak.', 'Ograniči tvrdnju na ispitanu skupinu ili obrazloži reprezentativnost uzorka.', [place(wide), place(sample)])
  return { applicable: true, findings }
}
