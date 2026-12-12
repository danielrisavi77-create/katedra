// Primarni i sluzbeni izvori za teme o EU: katalog osnivackih ugovora po CELEX broju i rucni prijedlozi
// sluzbenih dokumenata (Vijece, ESVD, Komisija).
//
// Zasto katalog, a ne pretraga: EUR-Lex na automatski zahtjev vraca WAF izazov (HTTP 202 bez tijela, provjereno
// 2026-12-12) koji Katedra nikad ne rjesava, a web servis, dump i Cellar SPARQL u registru politika izvora
// (lib/empirical/source-policy.ts, redak `eurlex`) jos nisu dopusteni. Zato se ovdje nista ne dohvaca: CELEX broj je
// sluzbeni stabilni identifikator akta, poveznica se gradi iz njega, a clanci su lokatori u retku izvora (izvor je
// jedan akt, clanci su mjesta u njemu). Katalog nosi samo ugovore i pravne osnove po podrucju politike, nikad radove.
// Identitet akta potvrden je rucno na EUR-Lexu (naslov i datum objave); student ga svejedno otvara i citira.
//
// Dokumenti Vijeca, ESVD-a i Komisije (priopcenja o paketima sankcija, Strateski kompas) nemaju redak u registru
// politika izvora s provjerenim uvjetima, pa su samo rucni prijedlozi (poveznica, bez kandidata).
import type { TopicConcepts } from './concepts'
import type { SourceCandidate } from './types'

export interface TreatyEntry {
  celex: string
  title: { hr: string; en: string }
  year: number
  /** Sluzbeni list (izvor za bibliografiju). */
  oj: string
  /** Podrucje politike -> clanci i glava (lokatori), samo kad tema pogada podrucje. */
  areas: Record<string, { articles: number[]; part: string }>
}

export const EU_TREATIES: readonly TreatyEntry[] = [
  {
    celex: '12016M/TXT',
    title: { hr: 'Ugovor o Europskoj uniji (pročišćena verzija)', en: 'Consolidated version of the Treaty on European Union' },
    year: 2016,
    oj: 'SL C 202, 7. 6. 2016.',
    areas: {
      cfsp: { articles: [18, 21, 22, 24, 26, 27, 31, 36, 42], part: 'Glava V: Opće odredbe o vanjskom djelovanju Unije i posebne odredbe o zajedničkoj vanjskoj i sigurnosnoj politici' },
      lisbon: { articles: [13, 15, 16, 17, 18], part: 'Glava III: Odredbe o institucijama' },
    },
  },
  {
    celex: '12016E/TXT',
    title: { hr: 'Ugovor o funkcioniranju Europske unije (pročišćena verzija)', en: 'Consolidated version of the Treaty on the Functioning of the European Union' },
    year: 2016,
    oj: 'SL C 202, 7. 6. 2016.',
    areas: {
      cfsp: { articles: [215, 218, 221], part: 'Peti dio: Vanjsko djelovanje Unije' },
    },
  },
]

export function eurlexUrl(celex: string, lang: 'HR' | 'EN' = 'HR'): string {
  return `https://eur-lex.europa.eu/legal-content/${lang}/TXT/?uri=CELEX:${encodeURIComponent(celex).replace(/%2F/g, '/')}`
}

export interface PrimaryHit { candidate: SourceCandidate; reason: string }

/** Ugovori EU za temu: samo kad tema pogada EU, a clanci samo za prepoznata podrucja politike. */
export function treatyCandidates(concepts: TopicConcepts, now: Date): PrimaryHit[] {
  if (!concepts.eu) return []
  const out: PrimaryHit[] = []
  for (const t of EU_TREATIES) {
    const areas = concepts.euAreas.filter((a) => t.areas[a])
    // Samo za prepoznato podrucje politike: opca tema o EU (npr. stavovi gradana) ne dobiva ugovor kao "relevantan" izvor.
    if (!areas.length) continue
    const parts = areas.map((a) => t.areas[a])
    const articles = [...new Set(parts.flatMap((p) => p.articles))].sort((a, b) => a - b)
    const locator = articles.length ? `čl. ${articles.join(', ')}` : ''
    const abstract = `${parts.map((p) => p.part).join('; ')}. Relevantni članci za temu: ${articles.join(', ')}. ${t.oj}`
    out.push({
      candidate: {
        id: `eurlex:${t.celex}`,
        title: t.title.hr,
        authors: [],
        year: t.year,
        venue: t.oj,
        type: 'legal',
        doi: null,
        url: eurlexUrl(t.celex),
        oaPdfUrl: null,
        abstract,
        language: 'hr',
        citedBy: null,
        provider: ['eurlex'],
        peerReviewed: false,
        retrievedAt: now.toISOString(),
      },
      reason: `Primarni izvor: pravna osnova teme u ugovorima EU (CELEX ${t.celex}${locator ? `, ${locator}` : ''}).`,
    })
  }
  return out
}

export interface ManualOfficial { database: string; manualLink: string; note: string }

/** Sluzbeni dokumenti bez provjerenih uvjeta automatskog dohvata: samo poveznica za rucnu pretragu. */
export function officialSuggestions(concepts: TopicConcepts): ManualOfficial[] {
  if (!concepts.eu || !concepts.euAreas.length) return []
  const out: ManualOfficial[] = []
  if (concepts.euAreas.includes('cfsp')) {
    out.push({
      database: 'Vijeće EU (priopćenja)', manualLink: 'https://www.consilium.europa.eu/hr/press/press-releases/',
      note: 'Priopćenja Vijeća (npr. paketi sankcija, odluke ZVSP-a): pretraži ručno i citiraj s datumom. Katedra ih ne dohvaća jer uvjeti automatskog dohvata nisu provjereni.',
    })
    out.push({
      database: 'ESVD (Strateški kompas i dokumenti)', manualLink: 'https://www.eeas.europa.eu/',
      note: 'Strateški kompas i dokumenti ESVD-a: otvori ručno. Odluke Vijeća (ZVSP) po CELEX broju nalaze se i na EUR-Lexu.',
    })
  }
  out.push({
    database: 'EUR-Lex (pravni akti)', manualLink: 'https://eur-lex.europa.eu/homepage.html',
    note: 'Ostali akti (odluke, uredbe) po CELEX broju; EUR-Lex automatskom klijentu vraća WAF izazov, pa pretraga ide ručno.',
  })
  return out
}
