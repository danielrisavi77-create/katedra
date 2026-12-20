/**
 * Brief pisanja za jedan dio rada (F5 korak 1 u docs/product/KAKO_NASTAJE_RAD.md).
 * Čista funkcija: iz rukopisa, profila i struke sastavlja kratak hrvatski blok koji se stavlja
 * ispred zadatka. Ne izmišlja tezu: citira ono što u uvodu stvarno piše ili kaže da toga nema.
 * Server-only (doktrina pisanja): uvozi ga samo lib/server/writing-engine; vidi bundle-guard.test.ts.
 */

import { citationDialectText, citationLine, DEFAULT_LEVEL, levelBlock, MARKERS, type DoctrineProfileHint } from '../agents/doctrine'
import { DISCIPLINE_RULES } from '../server/writing-engine/discipline-rules'
import { buildWritingDoctrine } from '../server/writing-engine/writing-doctrine'
import { splitSentences } from '../language/segment'
import type { FacultyOverlay } from '../server/writing-engine/faculties/types'
import { documentText } from '../manuscript/model'
import type { ManuscriptV1 } from '../manuscript/types'
import { DISCIPLINES, detectDiscipline, type DisciplineId } from './disciplines'
import { hasStudentData } from './level-registry'
import { sectionRole, type SectionRole } from './section-roles'

export type WritingBriefMode = 'write' | 'review'

const ROLE_LABEL: Record<SectionRole, string> = {
  uvod: 'uvod',
  cilj: 'cilj rada',
  teorija: 'teorijski okvir',
  pregled_literature: 'pregled literature',
  metodologija: 'metodologija',
  rezultati: 'rezultati',
  analiza: 'analiza',
  rasprava: 'rasprava',
  zakljucak: 'zaključak',
  sazetak: 'sažetak',
  summary: 'summary',
  literatura: 'literatura',
  prilozi: 'prilozi',
  razrada: 'razrada',
}

const PROTOCOL: Record<SectionRole, string> = {
  uvod: 'Šest elemenata, svi moraju biti tu: kontekst i relevantnost, istraživačko pitanje, cilj, teza, metoda, pregled strukture.',
  cilj: 'Cilj izvedi iz istraživačkog pitanja uvoda, istim riječima; hipoteze samo ako ih rad stvarno provjerava.',
  teorija: 'Samo pojmovi i mjerila koja se kasnije koriste u analizi; teorija vezana uz analizu, ne zaseban blok.',
  pregled_literature: 'Grupiraj po pitanju, ne po autoru; za svaku skupinu što se slaže, što ne i što ostaje otvoreno; kraj vodi na istraživačku prazninu rada.',
  metodologija: 'Osam odjeljaka: pitanje i očekivanja, dizajn i zašto ne drugi, uzorak ili građa s tri broja (prikupljeno, vraćeno, upotrebljivo), instrument, operacionalizacija, postupak, etika, ograničenja. Dizajn se obrazlaže, ne opisuje.',
  rezultati: 'Nalaz s brojkom i mjestom; vlastiti prikazi s oznakom izvora; brojka u prozu mora odgovarati prikazu.',
  analiza: 'Nalazi s brojkom i mjestom, vezani uz teorijske pojmove; vlastiti prikaz nosi "Izvor: autorov izračun prema ...".',
  rasprava: 'Četiri poteza po nalazu: nalaz jednom rečenicom s brojkom, smještanje u literaturu (slaže se, ne slaže se, nadopunjuje), mehanizam, implikacija s ogradom. Jedno najjače kontratumačenje s odgovorom iz podataka. Rasprava ne zaključuje.',
  zakljucak: 'Odgovor na istraživačko pitanje iz uvoda istim riječima; zatim doprinos, ograničenja, što dalje. Bez novih tvrdnji i novih izvora.',
  sazetak: 'Piše se zadnji, iz gotovog rada; broj poglavlja jednak broju naslova prve razine; nijedna tvrdnja ne smije biti opovrgnuta u tijelu.',
  summary: 'Prevodi se iz gotovog hrvatskog sažetka, ne paralelno; isti sadržaj i ključne riječi.',
  literatura: 'Popis se ne piše tekstom: svaka jedinica mora biti citirana u radu i obratno; ne dodaji izvor kojeg nema u kontekstu.',
  prilozi: 'Prilog je građa, ne argument; svaki je spomenut u tekstu i ima izvor.',
  razrada: 'Razrađuj korak po korak prema planu: svaka cjelina nosi dio teze, izvore iz konteksta i prijelaz na sljedeću.',
}

/** Zamjene protokola po struci i ulozi dijela. */
const DISCIPLINE_PROTOCOL: Partial<Record<DisciplineId, Partial<Record<SectionRole, string>>>> = {
  medicina: {
    metodologija: 'IMRaD "Ispitanici i metode": ispitanici (uključni i isključni kriteriji, broj), dizajn studije, postupak i instrumenti, etičko povjerenstvo i privola, statistička obrada (test, razina značajnosti).',
    rezultati: 'IMRaD: samo iznesi nalaze redom pitanja, s brojem ispitanika, vrijednošću i p ili intervalom pouzdanosti; bez tumačenja i bez usporedbe s literaturom.',
    rasprava: 'Najprije glavni nalaz, pa usporedba s literaturom, mehanizam, ograničenja studije, klinička implikacija s ogradom.',
  },
  prirodne: {
    metodologija: 'IMRaD "Materijali i metode": toliko precizno da se pokus može ponoviti; uređaji, reagensi, uvjeti, broj ponavljanja, statistička obrada.',
    rezultati: 'IMRaD: samo izmjerene vrijednosti s jedinicom i nesigurnošću, uz prikaze; bez tumačenja.',
  },
  pravo: {
    razrada: 'Po institutima: pojam, pravni izvor (propis s NN brojem i godinom, članak, stavak), sudska praksa, stajališta teorije, kritička ocjena. Izvori u fusnotama.',
    teorija: 'Pojam i pravni okvir: definicije i propisi koji se kasnije primjenjuju; svaki propis s točnom oznakom, nepotvrđeno nosi [PROVJERI ČL.] ili [PROVJERI NN BR.].',
  },
  tehnika: {
    analiza: 'Evaluacija: postav mjerenja, metrika, rezultati s jedinicama, usporedba s postojećim rješenjem, ograničenja.',
    razrada: 'Opis rješenja ili implementacije: zahtjevi, odluke i zašto ne alternativa, shema ili slika s natpisom i izvorom.',
  },
  ekonomija: {
    analiza: 'Analiza s vlastitim izračunom: izvor podataka i razdoblje, postupak izračuna, vlastita tablica ili grafikon s oznakom "Izvor: autorov izračun prema ...", tumačenje s ogradom.',
  },
  humanistika: {
    razrada: 'Argument iz izvorne građe: primarni tekst citiran doslovno s lokatorom, pa tumačenje, pa sekundarna literatura; fusnote prvo puni pa skraćeni oblik.',
  },
  umjetnost: {
    razrada: 'Dokumentiraj rad i proces: odluke, materijali i postupci, veza sa kontekstom; slike s autorom, godinom i izvorom.',
  },
}

const ROLES_NEEDING_CITATION: ReadonlySet<SectionRole> = new Set(['sazetak', 'summary', 'prilozi'])

/**
 * Protokol koji izrijekom traži brojke bez priloženih podataka (vlastiti izračun ili tablica, "nalaz s brojkom",
 * uzorak "s tri broja") proturječio bi odluci vlasnika (vlastita tablica i brojke samo uz podatke) i retku PODACI
 * registra razine, pa brief dodaje isti uvjet. Kratko, jer je brief dio fiksnog proračuna uputa; protokoli koji
 * samo opisuju oznaku prikaza ("vlastiti prikaz nosi ...") ne traže prikaz ni brojku i ne dobivaju uvjet.
 */
const DEMANDS_OWN_CALCULATION = /vlastit\p{L}* (izračun|tablic)|tri broja|s brojkom/iu
export const NO_DATA_BRIEF_LINE = 'Nema priloženih podataka: piši nacrt istraživanja ili postupka i jasno označena mjesta za rezultate, bez ijedne brojke, uzorka ili nalaza koje student nema; vlastiti prikaz ili izračun samo nad priloženim podacima.'

const THESIS_RE = /(?:^|\b)(teza|hipotez\w*|istraživačk\w+ pitanj\w*|cilj\w* (?:ovog |ovoga )?(?:rada|istraživanja))/i

/** Gornja granica jedne citirane rečenice; istraživačko pitanje stane cijelo (fpzg-populizam-2024: oko 330 znakova). */
const THESIS_SENTENCE_MAX = 600
/** Gornja granica cijelog retka teze; druga rečenica se izostavlja prije nego što se prva reže. */
const THESIS_TOTAL_MAX = 800

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/**
 * Rečenice uvoda koje izrijekom spominju tezu, pitanje, cilj ili hipotezu; ništa se ne izvodi.
 * Rečenice dijeli prijenos hr_text.py (lib/language/segment.ts), pa redni broj iza godine
 * ("izbore 2024. sadržavale") ne reže pitanje.
 */
export function findThesisStatement(manuscript: Pick<ManuscriptV1, 'sections'>): string | null {
  const intro = manuscript.sections.find((s) => sectionRole(s.title, s.kind) === 'uvod')
  if (!intro) return null
  const text = documentText(intro.content).replace(/\s+/g, ' ').trim()
  if (!text) return null
  const hits = splitSentences(text).filter((s) => THESIS_RE.test(s)).slice(0, 2).map((s) => clip(s, THESIS_SENTENCE_MAX))
  if (!hits.length) return null
  const both = hits.join(' ')
  return both.length <= THESIS_TOTAL_MAX ? both : hits[0]
}

function citationBlock(manuscript: ManuscriptV1, profile: DoctrineProfileHint | null | undefined, discipline: DisciplineId, overlay?: FacultyOverlay | null): string {
  const candidates = [profile?.citation, manuscript.meta?.citationStyle, overlay?.citation]
  const known = candidates.find((c) => citationDialectText(c))
  if (known) return citationLine({ citation: known })
  const given = candidates.find((c) => String(c || '').trim())
  if (given) return citationLine({ citation: given })
  const key = DISCIPLINES[discipline].defaultCitation
  return `Citatni dijalekt nije zadan profilom ni rukopisom; zadano za struku: ${citationDialectText(key) ?? key} Student mora potvrditi stil u službenim uputama fakulteta.`
}

export function buildWritingBrief({
  manuscript,
  sectionId,
  profile,
  discipline,
  mode = 'write',
  overlay,
  thesisInTask = false,
  scopeInTask = false,
}: {
  manuscript: ManuscriptV1
  sectionId: string
  profile?: DoctrineProfileHint | null
  discipline?: DisciplineId
  mode?: WritingBriefMode
  /** Sloj fakulteta: zamjene protokola, kućni stil i očekivanja mentora. */
  overlay?: FacultyOverlay | null
  /** Zadatak ispod briefa navodi tezu i pitanje iz odobrenog plana (nacrt poglavlja); vrijede kad ih tekst rada još ne nosi. */
  thesisInTask?: boolean
  /**
   * Zadatak ispod briefa sam navodi opseg dijela (specifikacija, plan ili sažetak). Opseg je tada u zadatku jedini put:
   * redak ULOGA ga ne ponavlja iz `targetWords` (zaokruženo iz stranica), da dvije brojke ne proturječe.
   */
  scopeInTask?: boolean
}): string {
  const index = manuscript.sections.findIndex((s) => s.id === sectionId)
  if (index < 0) throw new Error('Aktivna sekcija ne postoji.')
  const section = manuscript.sections[index]
  const meta = manuscript.meta ?? {}
  const disc: DisciplineId = discipline ?? detectDiscipline({
    profileLabel: profile?.label,
    unitId: meta.unitId,
    institution: meta.institution,
    program: meta.program,
  })
  const pack = DISCIPLINES[disc]
  const role = sectionRole(section.title, section.kind, disc)
  const write = mode === 'write'

  const lines: string[] = [write
    ? `BRIEF PISANJA (samo ovaj dio, ne cijeli rad; struka: ${pack.label}):`
    : `BRIEF RECENZIJE (struka: ${pack.label}):`]

  const thesis = findThesisStatement(manuscript)
  lines.push(thesis
    ? `TEZA I PITANJE (iz uvoda rukopisa, ne mijenjaj ih): ${thesis}`
    : thesisInTask
      ? 'TEZA I PITANJE: tekst rada ih još ne nosi; vrijede teza i istraživačko pitanje iz odobrenog plana navedeni u zadatku ispod, ne mijenjaj ih.'
      : 'TEZA I PITANJE: u rukopisu nisu zapisani. Ne izmišljaj ih; pitaj studenta ili to navedi u RUČNO PROVJERI.')

  const prev = manuscript.sections[index - 1]
  const next = manuscript.sections[index + 1]
  lines.push(`ULOGA: dio ${index + 1}/${manuscript.sections.length} "${section.title}" (${ROLE_LABEL[role]})${prev ? `; prije njega "${prev.title}"` : ''}${next ? `; poslije "${next.title}"` : ''}.${section.targetWords && !scopeInTask ? ` Opseg oko ${section.targetWords} riječi.` : ''}`)

  const protocol = overlay?.sectionProtocol?.[role] ?? DISCIPLINE_PROTOCOL[disc]?.[role] ?? PROTOCOL[role]
  const noData = DEMANDS_OWN_CALCULATION.test(protocol) && !hasStudentData(manuscript) ? ` ${NO_DATA_BRIEF_LINE}` : ''
  lines.push(`PROTOKOL DIJELA: ${protocol}${noData}`)

  lines.push(levelBlock(DEFAULT_LEVEL[manuscript.workType], undefined, { compact: true }))
  if (!ROLES_NEEDING_CITATION.has(role)) lines.push(citationBlock(manuscript, profile, disc, overlay))
  lines.push(`STRUKA: ${DISCIPLINE_RULES[disc].join(' ')}`)
  if (overlay?.houseStyle?.length) lines.push(`KUĆNI STIL (${overlay.label}; ${overlay.source}): ${overlay.houseStyle.join(' ')}`)
  if (!write && overlay?.mentorExpectations?.length) lines.push(`OČEKIVANJA MENTORA (${overlay.label}): ${overlay.mentorExpectations.join(' ')}`)

  if (write) {
    lines.push(buildWritingDoctrine(overlay))
    lines.push('ODLOMAK: jedna ideja: tematska rečenica, objašnjenje, primjer, citat uz tvrdnju, prijelaz; ne staj na definiciji. Citati samo iz priloženog konteksta.')
    lines.push(`OZNAKE: što nema potporu u kontekstu nosi ${MARKERS.needsSource}; stranica koja nije potvrđena nosi ${MARKERS.checkPage}. Nikad ne izmišljaj izvor, stranicu ni brojku.`)
    lines.push('NAKON TEKSTA (RUČNO PROVJERI): popis oznaka koje si ostavio, s razlogom.')
  } else {
    lines.push('RECENZIJA: ocijeni dio prema protokolu i tezi; za svaki nalaz navedi mjesto i je li popravak mehanički ili treba autora.')
  }
  return lines.join('\n')
}
