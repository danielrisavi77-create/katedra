import { describe, expect, it } from 'vitest'
import { topicConcepts } from './concepts'
import { eurlexUrl, officialSuggestions, treatyCandidates } from './primary'

const NOW = new Date('2026-12-12T10:00:00Z')
const CFSP = topicConcepts('Intergovernmentalizam i zajednička vanjska i sigurnosna politika EU nakon Lisabonskog ugovora')

describe('primarni izvori EU', () => {
  it('tema o ZVSP-u dobiva UEU (Glava V, čl. 24 i 31) i UFEU (čl. 215) s CELEX poveznicom na EUR-Lex, kao pravni izvor', () => {
    const hits = treatyCandidates(CFSP, NOW)
    const teu = hits.find((h) => h.candidate.id === 'eurlex:12016M/TXT')!
    expect(teu.candidate).toMatchObject({ type: 'legal', provider: ['eurlex'], year: 2016, url: 'https://eur-lex.europa.eu/legal-content/HR/TXT/?uri=CELEX:12016M/TXT' })
    expect(teu.candidate.abstract).toContain('Glava V')
    expect(teu.reason).toMatch(/čl\. .*24.*31/)
    expect(hits.find((h) => h.candidate.id === 'eurlex:12016E/TXT')?.reason).toContain('215')
  })
  it('negativna kontrola: opca tema o EU (stavovi gradana) i tema izvan EU ne dobivaju ugovor ni rucne prijedloge', () => {
    expect(treatyCandidates(topicConcepts('Euroskepticizam u Hrvatskoj nakon pristupanja Europskoj uniji'), NOW)).toEqual([])
    expect(treatyCandidates(topicConcepts('Populizam na društvenim mrežama'), NOW)).toEqual([])
    expect(officialSuggestions(topicConcepts('Populizam na društvenim mrežama'))).toEqual([])
  })
  it('dokumenti Vijeca i ESVD-a su samo rucne poveznice (uvjeti dohvata nisu provjereni), nikad kandidati', () => {
    const manual = officialSuggestions(CFSP)
    expect(manual.map((m) => new URL(m.manualLink).host)).toEqual(['www.consilium.europa.eu', 'www.eeas.europa.eu', 'eur-lex.europa.eu'])
    expect(eurlexUrl('12016M/TXT', 'EN')).toBe('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:12016M/TXT')
  })
})
