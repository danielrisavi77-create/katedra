import type { ProviderId, RegistryProviderId, SourceConnector } from '../types'
import { core } from './core'
import { crossref } from './crossref'
import { doaj } from './doaj'
import { europepmc } from './europepmc'
import { hrcak } from './hrcak'
import { dataLink, eurlex, narodneNovine } from './manual'
import { openalex } from './openalex'
import { pubmed } from './pubmed'
import { semanticscholar } from './semanticscholar'

export const CONNECTORS: Record<RegistryProviderId, SourceConnector> = {
  openalex, crossref, semanticscholar, pubmed, europepmc, core, doaj,
  hrcak, eurlex, 'narodne-novine': narodneNovine, 'data-link': dataLink,
}

const fold = (s: string) => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Ime baze iz plana istrazivanja (slobodan tekst, moze nabrajati vise baza) -> konektori, bez duplikata. */
export function connectorsForDatabase(name: string): ProviderId[] {
  const n = fold(name)
  const out: ProviderId[] = []
  const add = (id: ProviderId) => { if (!out.includes(id)) out.push(id) }
  if (/crossref/.test(n)) add('crossref')
  if (/openalex/.test(n)) add('openalex')
  if (/semantic scholar/.test(n)) add('semanticscholar')
  if (/doaj/.test(n)) add('doaj')
  if (/pubmed central|\bpmc\b/.test(n)) add('europepmc')
  else if (/pubmed|medline/.test(n)) add('pubmed')
  if (/europe pmc/.test(n)) add('europepmc')
  if (/\bcore\b/.test(n)) add('core')
  if (/hrcak/.test(n)) add('hrcak')
  if (/eur-?lex/.test(n)) add('eurlex')
  if (/narodne novine/.test(n)) add('narodne-novine')
  if (/eurostat|\bdzs\b|\bhnb\b|eurobarometar/.test(n)) add('data-link')
  return out
}
