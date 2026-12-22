// Građa za provjeru citata jednog poglavlja. Pisac u kasnijem poglavlju ponavlja primjer iz ranijeg (test engina
// 2026-12-22, francuski: "héliport" i "brunchs" u analizi), a odlomak s primjerom poslan je samo uz ranije poglavlje, pa
// ga je provjera prijavila kao nepotkrijepljen. Zato uz odlomke poglavlja idu i odlomci istih izvora iz ostalih poglavlja.
// Čisto; koriste ga preglednik, server i benchmark.
import type { EvidenceSnapshot } from '../manuscript/ai-task-contract'
import { WRITING_TASK_LIMITS } from '../manuscript/ai-task-contract'
import { citedSourceOrder } from '../manuscript/citation-check'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { citingNames, orderForClaims } from './focus'

const keyOf = (item: EvidenceSnapshot): string => `${item.sourceId}\n${item.pageLabel ?? ''}\n${item.passage}`

/**
 * Odlomci izvora koje tekst citira: iz ovog poglavlja (`own`) i iz ostalih poglavlja rada (`other`), svaki izvor redom
 * rečenica koje ga citiraju, naizmjence po izvoru, unutar granica zahtjeva. Bez prepoznatog citata ostaju odlomci poglavlja.
 */
export function citationEvidence(text: string, own: readonly EvidenceSnapshot[], other: readonly EvidenceSnapshot[], sources: readonly ManuscriptSourceV1[]): EvidenceSnapshot[] {
  const cited = citedSourceOrder(text, sources).map((index) => sources[index].id)
  const wanted = new Set(cited)
  const pool = new Map<string, EvidenceSnapshot>()
  for (const item of [...own, ...other]) if (wanted.has(item.sourceId) && !pool.has(keyOf(item))) pool.set(keyOf(item), item)
  if (!pool.size) return [...own]
  const ordered = orderForClaims(text, [...pool.values()], citingNames(sources))
  const queues = cited.map((id) => ordered.filter((item) => item.sourceId === id))
  const out: EvidenceSnapshot[] = []
  let used = 0
  for (let round = 0; queues.some((queue) => round < queue.length); round += 1) {
    for (const queue of queues) {
      const item = queue[round]
      if (!item || out.length >= WRITING_TASK_LIMITS.evidencePassages || used + item.text.length > WRITING_TASK_LIMITS.evidenceChars) continue
      used += item.text.length
      out.push(item)
    }
  }
  return out
}
