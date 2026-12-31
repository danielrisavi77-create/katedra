import { cleanAbstract } from '../../academic/source-names'
import { plannedSourceIds } from '../../evidence/snapshot'
import type { EvidenceSnapshot, WritingTask } from '../../manuscript/ai-task-contract'
import { documentText } from '../../manuscript/model'
import { sourceProvenance } from '../../manuscript/source-provenance'
import { authenticPassage, sourceRef } from '../sources/material-proof'
import { sourceQualityClass } from '../sources/screen'
import type { EngineContext } from './index'

/** Called on the server, after the independent signed relevance check. Never
 * accept a browser's verified/fullTextIds as evidence that text was read. */
export function materialProblem(task: WritingTask, ctx: EngineContext, planned: readonly string[], legal: readonly EvidenceSnapshot[]): string | null {
  const { manuscript, evidence } = ctx
  const refs = new Map<string, string>()
  const readable = new Set<string>()
  const ids = manuscript.sources.map(s => s.id)
  const refresh = 'U Literaturi ponovi pretragu i odabir izvora pa ponovno dohvati tekst. Za vlastite bilješke upotrijebi materijale.'
  for (const [index, source] of manuscript.sources.entries()) {
    const label = '[I' + (index + 1) + ']'
    if (!source.id.trim() || !source.title.trim() || ids.indexOf(source.id) !== index) {
      return label + ' nema jedinstvenu oznaku ili naslov. Uredi popis literature.'
    }
    const quality = sourceQualityClass({ title: source.title, authors: source.authors, urls: [source.urlOrDoi], type: source.type, verified: false })
    if (quality === 'X' || quality === 'E') return label + ' nije dopušten kao izvor. Zamijeni ga izvornim radom ili službenim dokumentom.'
    const ref = sourceRef(source)
    if (!ref) {
      // A student's bibliographic entry may stay metadata-only. It cannot
      // confer an official provenance label or supply evidence for a claim.
      if (source.origin === 'registry' || source.abstract || source.sourceProof || source.type === 'legal') {
        return label + ' nema valjan dokaz podrijetla izvora ili sažetka. ' + refresh
      }
      continue
    }
    refs.set(source.id, ref)
    if (cleanAbstract(source.abstract) && sourceProvenance(source) !== 'web') readable.add(source.id)
  }
  for (const p of evidence) {
    const ref = refs.get(p.sourceId)
    if (!ref || !p.text.trim() || !authenticPassage(ref, p)) {
      const index = ids.indexOf(p.sourceId)
      return (index < 0 ? 'Odlomak nema izvor na popisu.' : 'Odlomak ili lokator ne odgovara pročitanom tekstu izvora [I' + (index+1) + '].') + ' ' + refresh
    }
    readable.add(p.sourceId)
  }
  for (const p of legal) if (refs.has(p.sourceId) && p.text.trim()) readable.add(p.sourceId)
  const requested = plannedSourceIds(planned, ids)
  const section = manuscript.sections.find(s => s.id === task.sectionId)
  if (task.kind === 'improve' && (task.selection?.trim() || documentText(section?.content).trim())) return null
  if (task.kind === 'summary' || task.kind === 'summary_en') return null
  if (requested.some(id => !ids.includes(id))) return 'Plan upućuje na izvor kojeg nema na popisu. Uskladi plan poglavlja s popisom literature.'
  const unread = requested.filter(id => !readable.has(id))
  if (unread.length) {
    const keys = unread.map(id => '[I' + (ids.indexOf(id)+1) + ']').join(', ')
    return 'Nedostaje građa za planirane izvore ' + keys + '. Dohvati puni tekst ili promijeni izvore u planu poglavlja.'
  }
  if (readable.size) return null
  if (!requested.length && task.kind !== 'source_repair') {
    // An original analysis, interpretation or conclusion can draw on the
    // student's existing material, without inventing external sources.
    if (ctx.materials.some(m => m.text?.trim()) || manuscript.meta.studentData?.results
        || task.selection?.trim() || documentText(section?.content).trim()
        || (section?.kind === 'conclusion' && manuscript.sections.some(s => s.kind === 'chapter' && documentText(s.content).trim()))) return null
  }
  return 'Za ovaj dio nema provjerljive građe. U Literaturi odaberi izvor sa sažetkom ili dohvati puni tekst, a za vlastitu analizu priloži svoje podatke ili materijal.'
}
