// Upute modelu za sadržajnu provjeru potpore citata u jednom poglavlju. Preseljeno iz
// lib/manuscript/citation-check.ts; parser odgovora (CITATI:JSON) ostaje na klijentu.
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { citationLine, DOCTRINE_BY_AGENT } from '../../agents/doctrine'
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN } from '../../manuscript/citation-check'
import type { ManuscriptV1 } from '../../manuscript/types'
import type { FacultyOverlay } from './faculties/types'
import { FULL_LIMITS, fitLines } from './budget'
import { DATA_RULE, fenceData } from './fence'

/** Poruke za AI provjeru sadrzajne potpore citata u jednom poglavlju (capability contextual_ai). */
export function buildCitationCheckMessages({ manuscript, sectionId, chapterText, profile, overlay, sourcesChars = FULL_LIMITS.sourcesChars }: { manuscript: ManuscriptV1; sectionId: string; chapterText: string; profile?: DoctrineProfileHint | null; overlay?: FacultyOverlay | null; sourcesChars?: number }) {
  const section = manuscript.sections.find((item) => item.id === sectionId)
  if (!section) throw new Error('Aktivna sekcija ne postoji.')
  const sourceList = manuscript.sources.length
    ? fitLines(
      manuscript.sources.map((source, index) => `${index + 1}. ${[source.authors, source.year && `(${source.year})`, source.title].filter(Boolean).join(' ')}${source.verified ? ' [korisnik provjerio]' : ' [neprovjereno]'}`),
      sourcesChars,
      (count) => `(još ${count} izvora nije prikazano zbog ograničenja konteksta; zato za citat čiji izvor ne vidiš ne prijavljuj izvor_nije_na_popisu)`,
    )
    : '- Nema dodanih izvora.'
  const prompt = [
    DOCTRINE_BY_AGENT.citation,
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `POGLAVLJE: ${section.title}`,
    citationLine(profile?.citation ? profile : { citation: manuscript.meta.citationStyle || overlay?.citation }),
    '',
    'POPIS IZVORA (jedini dopušteni izvori; nemaš pristup njihovu sadržaju, pa potporu procjenjuješ po onome što je u popisu i u tekstu):',
    sourceList,
    '',
    DATA_RULE,
    'TEKST POGLAVLJA:',
    fenceData('tekst poglavlja', chapterText),
    '',
    'ZADATAK:',
    'Prođi tekst rečenicu po rečenicu i izdvoji samo rečenice koje imaju problem s potporom: činjenična tvrdnja bez izvora, izvor koji tvrdnju ne podupire, brojka za koju ne možeš utvrditi da stoji u citiranom izvoru, stranica koju treba provjeriti, citat čiji izvor nije na popisu. Rečenice bez problema ne navodi. Ne dodaješ nove izvore i ne ispravljaš tekst.',
    'Ovo je sadržajna provjera potpore tvrdnje. Ne tvrdi ništa o ispravnosti bibliografske mehanike, oblika citata ni formata dokumenta; to provjerava Lekta.',
    '',
    `Vrati ISKLJUČIVO JSON blok između ${CITATION_JSON_OPEN} i ${CITATION_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    CITATION_JSON_OPEN,
    '{"findings":[{"quote":"točna rečenica iz teksta, najviše 200 znakova","problem":"bez_izvora|izvor_ne_podupire|brojka_nije_u_izvoru|provjeri_stranicu|izvor_nije_na_popisu","note":"jedna kratka rečenica zašto i što student treba napraviti","severity":"kriticno|vazno|sitno"}]}',
    CITATION_JSON_CLOSE,
    'Ako nema nalaza, vrati {"findings":[]}. "quote" mora biti doslovno kopirana rečenica iz teksta poglavlja.',
  ].join('\n')
  return [{ role: 'user' as const, content: prompt }]
}

