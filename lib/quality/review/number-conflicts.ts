// Sukob brojki među poglavljima. katedra-pkg katedra-lite/scripts/consistency_check.py uspoređuje tvrdnje iz ručno vođene evidencije s
// istim sidrom (tekst bez brojke); aplikacija nema takvu evidenciju, pa se rečenice uspoređuju izravno: ista jedinica, ista
// godina ako je obje navode, ista osnova rečenice, a različita vrijednost u dva poglavlja. Zato je u paketu nalaz "blocking", a ovdje SIGNAL:
// izvod iz proze nije potvrđena evidencija tvrdnji. Rečenica s citatom pripisuje brojku izvoru, pa se uspoređuje samo s istim izvorom.
import { citationsIn } from '../style/citation-refs'
import { stems } from '../summary/summary'
import { canonicalNumber } from '../numbers/ledger-consistency'
import type { QualityFinding } from '../numbers/common'
import { clip, stemJaccard, type ReviewSentence } from './text'

const VALUE = /(?<![\p{L}\p{N}.,])(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(%|posto|postotn\p{L}* bod\p{L}*|milijun\p{L}*|milijard\p{L}*|tisuć\p{L}*|eura?|kuna|ispitani\p{L}*|sudioni\p{L}*|anketiran\p{L}*|studen\p{L}*|učeni\p{L}*|godin\p{L}*|mjesec\p{L}*|dana|sati|država\p{L}*|bodova|kg|km|MPa|mm|cm)(?![\p{L}\p{N}])/giu
const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/g
/** Najmanji Jaccard korijena dviju rečenica bez brojke: manje od toga nije ista tvrdnja. */
const SAME_CLAIM = 0.6
const MIN_STEMS = 4

const unitOf = (raw: string): string => {
  const unit = raw.toLowerCase()
  if (unit === '%' || unit === 'posto') return '%'
  return Array.from(unit).slice(0, 6).join('')
}

export interface NumberConflict extends QualityFinding {
  places: Array<{ section: string; text: string; value: string }>
}

interface Claim { sentence: ReviewSentence; value: string; unit: string; raw: string; stems: Set<string>; years: string; source: string }

/** Samo rečenica s jednom brojkom uz jedinicu: kod više njih nije jasno koja se s kojom uspoređuje. */
function claimOf(sentence: ReviewSentence): Claim | null {
  const values = [...sentence.text.matchAll(VALUE)]
  if (values.length !== 1) return null
  const rest = sentence.text.replace(VALUE, ' ').replace(/\d[\d.,]*/g, ' ')
  const own = stems(rest)
  if (own.size < MIN_STEMS) return null
  const years = [...new Set(sentence.text.match(YEAR) ?? [])].sort().join(',')
  const source = citationsIn(sentence.text).map((ref) => `${ref.author ?? ''}${ref.year ?? ''}`).sort().join('|')
  return { sentence, value: canonicalNumber(values[0][1]), unit: unitOf(values[0][2]), raw: values[0][0].trim(), stems: own, years, source }
}

export function checkNumberConflicts(all: readonly ReviewSentence[]): NumberConflict[] {
  const claims = all.map(claimOf).filter((claim): claim is Claim => claim !== null)
  const out: NumberConflict[] = []
  const used = new Set<number>()
  for (let i = 0; i < claims.length; i += 1) {
    if (used.has(i)) continue
    for (let j = i + 1; j < claims.length; j += 1) {
      const a = claims[i]
      const b = claims[j]
      if (a.unit !== b.unit || a.value === b.value || a.sentence.section === b.sentence.section) continue
      if (a.source !== b.source || (a.years && b.years && a.years !== b.years)) continue
      if (stemJaccard(a.stems, b.stems) < SAME_CLAIM) continue
      used.add(j)
      out.push({
        id: 'brojka-razlicita-po-poglavljima', check: 'consistency_check', level: 'SIGNAL', severity: 'greska',
        message: `Ista tvrdnja nosi ${a.raw} (${a.sentence.section}) i ${b.raw} (${b.sentence.section}).`,
        advice: 'Provjeri koja je vrijednost točna u izvoru ili izračunu i ispravi drugu; ako je razlika stvarna (drugo razdoblje ili skupina), napiši to u rečenici.',
        excerpt: clip(a.sentence.text),
        places: [a, b].map((claim) => ({ section: claim.sentence.section, text: clip(claim.sentence.text), value: claim.raw })),
      })
      break
    }
  }
  return out
}
