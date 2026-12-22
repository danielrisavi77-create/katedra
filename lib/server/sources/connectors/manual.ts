// Registri bez (provjerenog) API-ja: konektor vraca samo poveznicu za rucnu pretragu, nikad kandidate.
// Nista se ne scrapea; student sam otvara registar i dodaje izvor kroz DOI ili citatni unos.
import { plainQuery } from '../normalize'
import type { ProviderId, SourceConnector } from '../types'

function manual(id: ProviderId, label: string, link: (q: string) => string, note: string): SourceConnector {
  return { id, label, manual: true, async search(query) { return { candidates: [], manualLink: link(plainQuery(query)), note } } }
}

export const eurlex = manual('eurlex', 'EUR-Lex', (q) => `https://eur-lex.europa.eu/search.html?scope=EURLEX&text=${encodeURIComponent(q)}&type=quick`,
  'EUR-Lex: pretraga ručno; akt se citira po CELEX broju (vidi eurlexCelexUrl). SPARQL/REST pretraga nije uključena.')

export const dataLink = manual('data-link', 'Statistika (Eurostat, DZS)', (q) => `https://ec.europa.eu/eurostat/search?text=${encodeURIComponent(q)}`,
  'Statistički izvori su podaci, ne radovi: otvori skup podataka i citiraj ga s datumom preuzimanja. DZS: https://podaci.dzs.hr/')

export const narodneNovine = manual('narodne-novine', 'Narodne novine', () => 'https://narodne-novine.nn.hr/',
  'Narodne novine se pri radu ne pretražuju: tekst najčešćih propisa Katedra ima iz vlastite snimke, a za ostale student unosi NN broj i godinu.')

/** CELEX poveznica, npr. 32016R0679. Vraca null za neispravan broj. */
export function eurlexCelexUrl(celex: string, lang: 'HR' | 'EN' = 'HR'): string | null {
  return /^[0-9A-Z]{6,14}$/.test(celex.trim()) ? `https://eur-lex.europa.eu/legal-content/${lang}/TXT/?uri=CELEX:${celex.trim()}` : null
}
