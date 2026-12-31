import { isFpzgPolitics } from './political-science'
/**
 * Brief pisanja za jedan dio rada (F5 korak 1 u docs/product/KAKO_NASTAJE_RAD.md).
 * Čista funkcija: iz rukopisa, profila i struke sastavlja kratak hrvatski blok koji se stavlja
 * ispred zadatka. Ne izmišlja tezu: citira ono što u uvodu stvarno piše ili kaže da toga nema.
 * Server-only (doktrina pisanja): uvozi ga samo lib/server/writing-engine; vidi bundle-guard.test.ts.
 */

import { DEFAULT_LEVEL, levelBlock, MARKERS, type DoctrineProfileHint } from '../agents/doctrine'
import { disciplineRulesFor, isLanguageStudy, studyBranchOf } from '../server/writing-engine/discipline-rules'
import { citationDirective, resolveCitationChoice } from '../server/writing-engine/citation-choice'
import { isLegalReading, LEGAL_PROTOCOL } from '../server/writing-engine/legal-reading'
import { DATA_MARKER, methodologyProtocol, protocolForData } from '../server/writing-engine/no-data'
import { researchDesignOf } from '../server/writing-engine/paper-spec/research-kind'
import { foreignAbstractLanguage } from '../server/writing-engine/foreign-abstract'
import { buildWritingDoctrine } from '../server/writing-engine/writing-doctrine'
import { ENGLISH_DOCTRINE } from '../server/writing-engine/english-work'
import { workLanguage } from './work-language'
import type { StudyLanguage } from '../server/sources/study-language'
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
  sazetak_strani: 'sažetak na jeziku studija',
  literatura: 'literatura',
  prilozi: 'prilozi',
  razrada: 'razrada',
}

const PROTOCOL: Record<SectionRole, string> = {
  uvod: 'Šest elemenata, svi moraju biti tu: kontekst i relevantnost, istraživačko pitanje, cilj, teza, metoda, pregled strukture.',
  cilj: 'Cilj izvedi iz istraživačkog pitanja uvoda, istim riječima; hipoteze samo ako ih rad stvarno provjerava.',
  teorija: 'Samo pojmovi i mjerila koja se kasnije koriste u analizi; svaki pojam završava vezom na analizu (što njime mjeriš ili tumačiš), pa teorija ne stoji kao samostalan prikaz.',
  pregled_literature: 'Grupiraj po pitanju, ne po autoru; za svaku skupinu što se slaže, što ne i što ostaje otvoreno; kraj vodi na istraživačku prazninu rada.',
  metodologija: methodologyProtocol(true),
  rezultati: 'Nalaz s brojkom i mjestom; vlastiti prikazi s oznakom izvora; brojka u prozu mora odgovarati prikazu.',
  analiza: 'Nalazi s brojkom i mjestom, vezani uz teorijske pojmove; vlastiti prikaz nosi "Izvor: autorov izračun prema ...".',
  rasprava: 'Četiri poteza po nalazu: nalaz jednom rečenicom s brojkom, smještanje u literaturu (slaže se, ne slaže se, nadopunjuje), mehanizam, implikacija s ogradom. Jedno najjače kontratumačenje s odgovorom iz podataka. Rasprava ne zaključuje.',
  zakljucak: 'Odgovor na istraživačko pitanje iz uvoda istim riječima; zatim doprinos, ograničenja, što dalje. Bez novih tvrdnji i novih izvora.',
  sazetak: 'Piše se zadnji, iz gotovog rada; broj poglavlja jednak broju naslova prve razine; nijedna tvrdnja ne smije biti opovrgnuta u tijelu.',
  summary: 'Prevodi se iz gotovog hrvatskog sažetka, ne paralelno; isti sadržaj i ključne riječi.',
  sazetak_strani: 'Prevodi se iz gotovog hrvatskog sažetka na jezik studija, ne paralelno; isti sadržaj i ključne riječi; tekst nije na hrvatskom.',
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
    analiza: 'Evaluacija: postav mjerenja, metrika, rezultati s jedinicama, usporedba s postojećim rješenjem, ograničenja. Odvoji mjerenje od simulacije. Provjeri fizičke granice i usporedivost uzoraka. Proturječan redak izdvoji uz lokator, bez prepravljanja.',
    razrada: 'Opis rješenja ili implementacije: zahtjevi, odluke i zašto ne alternativa, shema ili slika s natpisom i izvorom.',
  },
  ekonomija: {
    analiza: 'Analiza s vlastitim izračunom: izvor podataka i razdoblje, postupak izračuna, vlastita tablica ili grafikon s oznakom "Izvor: autorov izračun prema ...", tumačenje s ogradom. Veži pojam uz seriju, jedinicu, nazivnik i učestalost. Praznina nije nula. Ponavljane rezultate sažmi u tablicu i protumači iznimke.',
  },
  humanistika: {
    razrada: 'Argument iz izvorne građe: primarni tekst citiran doslovno s lokatorom, pa tumačenje, pa sekundarna literatura; uz fusnotni dijalekt fusnote prvo puni pa skraćeni oblik.',
  },
  umjetnost: {
    razrada: 'Dokumentiraj rad i proces: odluke, materijali i postupci, veza sa kontekstom; slike s autorom, godinom i izvorom.',
  },
}

/** Lingvistika i filologija: korpus, primjeri, analiza (umjesto povijesno-pravnog protokola izvornih tekstova). */
const LANGUAGE_PROTOCOL: Partial<Record<SectionRole, string>> = {
  razrada: 'Analiza jezične građe: korpus (izvor, razdoblje, kriterij odabira), primjeri navedeni doslovno s oznakom izvora, razvrstavanje po kategorijama, tumačenje u odnosu na literaturu; potpoglavlje je argument iz primjera, ne popis primjera.',
}

/** Psihologija: teoriju nosi uvod, a cilj, problemi i hipoteze zaseban dio (upute FFZG 2024., FFOS 2015., FFRI 2022.). */
const PSYCHOLOGY_PROTOCOL: Partial<Record<SectionRole, string>> = {
  uvod: 'Uvod je teorijski dio rada: određenje konstrukata i modela, kako se mjere, nalazi dosadašnjih istraživanja o njihovu odnosu (što se slaže, što ne) i praznina koja vodi na cilj. Ide od općeg prema problemu rada. Cilj, problemi i hipoteze stoje u svojem dijelu; bez teze, bez opisa metode i bez pregleda strukture rada.',
  cilj: 'Cilj jednom rečenicom; problemi kao pitanja koja se daju ispitati, a uz svaki problem hipoteza s kratkim obrazloženjem iz ranijih nalaza navedenih u uvodu. Dio nosi samo ono što njegov naslov kaže.',
  metodologija: 'Sudionici (tko, koliko, kako odabrani, dob i spol), Instrumenti (za svaki autor, godina, što mjeri, broj čestica, raspon odgovora, tvorba rezultata, pouzdanost) i Postupak (prikupljanje, uputa, trajanje, informirani pristanak i anonimnost, statistička obrada). Etika je dio postupka. Problemi i hipoteze se ne ponavljaju, a ograničenja i granica poopćavanja idu u raspravu, i kad ih opis plana ovdje spominje. Tuđi instrument se opisuje i citira, ne prilaže se bez pisanog dopuštenja autora. Bez podataka brojevi sudionika ostaju [PODATAK: opis].',
}

/** Uvod pisan po potpoglavljima: šest elemenata vrijedi za uvod u cjelini, ne za svaki poziv. */
const INTRO_PART_PROTOCOL = 'Uvod u cjelini nosi šest elemenata (kontekst i relevantnost, istraživačko pitanje, cilj, teza, metoda, pregled strukture); ovaj poziv piše samo jedan njegov dio i nosi samo elemente navedene u zadatku ispod, a ostale ne ponavlja.'

/** Protokol sažetka na jeziku studija: prijevod hrvatskog sažetka, ne paralelno pisanje i ne hrvatski tekst. */
const foreignAbstractProtocol = (language: StudyLanguage): string => `Prevodi se iz gotovog hrvatskog sažetka na ${language.adjective} jezik, ne paralelno; isti sadržaj, redoslijed i ključne riječi; jezik teksta je ${language.adjective} (cijeli tekst, ne hrvatski i ne engleski). Ako hrvatskog sažetka još nema, piše se iz gotovih poglavlja, na tom jeziku.`

const ROLES_NEEDING_CITATION: ReadonlySet<SectionRole> = new Set(['sazetak', 'summary', 'sazetak_strani', 'prilozi'])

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

export interface PlanThesis { thesis?: string; question?: string }

/** Redak o tezi: za sažetak i Summary teza stoji u poglavljima ili sažetku ispod, pa ih brief nikad ne proglašava nezapisanima. */
function thesisLine(role: SectionRole, thesis: string | null, thesisInTask: boolean, foreign: StudyLanguage | null = null, plan: PlanThesis | null = null): string {
  if (thesis) return `TEZA I PITANJE (iz uvoda rukopisa, ne mijenjaj ih): ${thesis}`
  if (thesisInTask) return 'TEZA I PITANJE: tekst rada ih još ne nosi; vrijede teza i istraživačko pitanje iz odobrenog plana navedeni u zadatku ispod, ne mijenjaj ih.'
  // Skraćivanje i dorada nose plan, a uputa ga ne ponavlja: prije je brief tvrdio da teza nije zapisana (test engina 2026-12-22).
  if (plan?.thesis || plan?.question) return `TEZA I PITANJE (iz odobrenog plana, ne mijenjaj ih): ${[plan.thesis?.replace(/\s*\[RADNA TEZA\]\s*/gi, ' ').trim(), plan.question?.trim()].filter(Boolean).join(' ')}`
  if (foreign) return `TEZA I PITANJE: stoje u hrvatskom sažetku ili poglavljima ispod; prevedi ih na ${foreign.adjective} jezik istim značenjem, ne mijenjaj ih i ne izmišljaj.`
  if (role === 'sazetak') return 'TEZA I PITANJE: stoje u poglavljima ispod; preuzmi ih istim riječima, ne mijenjaj ih i ne izmišljaj.'
  if (role === 'summary') return 'TEZA I PITANJE: stoje u hrvatskom sažetku ispod; prevedi ih istim riječima, ne mijenjaj ih i ne izmišljaj.'
  return 'TEZA I PITANJE: u rukopisu nisu zapisani. Ne izmišljaj ih; pitaj studenta ili to navedi u RUČNO PROVJERI.'
}

/**
 * Bez ovoga nacrt iznosi propisana pravila i uzroke bez citata, kao da su autorov zaključak. Mjereno 2026-12-25 na pet potpoglavlja
 * iz triju radova, u dva uzorka, istom provjerom i istom građom: 40 nalaza bez pravila, 13 s njim, a uz upola kraće pravilo 23.
 */
export const SUPPORT_RULE = [
  'POTPORA TVRDNJI (prođi svaku rečenicu prije predaje):',
  '- Rečenica koja kaže što propis, sud, struka ili praksa dopušta, zabranjuje, traži ili ne uređuje, ili tvrdi stanje, učestalost, uzrok, učinak ili ponašanje ljudi i ustanova, nosi svoj citat u istoj rečenici, i kad je napisana kao zaključak ("zato", "stoga") i kad prethodna rečenica već citira isti izvor. Vlastiti podaci, rezultati i nacrt ovog rada ne trebaju citat.',
  `- Kad građa takvu tvrdnju ne nosi, ne piši je kao pravilo ni činjenicu: suzi je na ono što odlomak kaže i citiraj, ili je izostavi. ${MARKERS.needsSource} ostaje samo za tvrdnju bez koje dio ne odgovara na svoje pitanje.`,
  '- Bez citata ostaju samo rečenice u kojima rad vidljivo primjenjuje, uspoređuje ili ocjenjuje ono što je u istom odlomku već citirano, i to imenujući na što se oslanja; ne dodaju nov uvjet, iznimku ni posljedicu.',
  '- Izvor se ne dodaje radi broja citata: citat stoji samo uz ono što njegov odlomak doista kaže.',
].join('\n')

export function buildWritingBrief({
  manuscript,
  sectionId,
  profile,
  discipline,
  mode = 'write',
  overlay,
  thesisInTask = false,
  planThesis = null,
  scopeInTask = false,
  partOfSection = false,
  drafting = false,
  writingWords,
  legal,
  theoretical = false,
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
  /** Teza i pitanje iz odobrenog plana za zadatke čija ih uputa ne navodi (skraćivanje, dorada). */
  planThesis?: PlanThesis | null
  /**
   * Zadatak ispod briefa sam navodi opseg dijela (specifikacija, plan ili sažetak). Opseg je tada u zadatku jedini put:
   * redak ULOGA ga ne ponavlja iz `targetWords` (zaokruženo iz stranica), da dvije brojke ne proturječe.
   */
  scopeInTask?: boolean
  /** Poziv piše samo jedno potpoglavlje dijela (uvod tada ne nosi sve elemente u jednom pozivu). */
  partOfSection?: boolean
  /** Piše se nov tekst (nacrt), a ne dorađuje postojeći. */
  drafting?: boolean
  /** Duljina dijela koji se piše u ovom pozivu; doktrina kohezije skalira pragove s njom. */
  writingWords?: number
  /** Pravni dogmatski rad (isLegalReading); bez vrijednosti odlučuju struka i naslov rada. */
  legal?: boolean
  /** Teorijski rad (specifikacija): bez podataka nije nacrt istraživanja, pa vrijedi protokol čitanja građe. */
  theoretical?: boolean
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

  const foreign = role === 'sazetak_strani' ? foreignAbstractLanguage(section.title) : null
  // Rad na engleskom: hrvatska stilska doktrina i kućni stil ne vrijede za njegov tekst; hrvatski sažetak ih zadržava.
  const english = workLanguage(profile?.writing) === 'en' && role !== 'sazetak'
  const lines: string[] = [write
    ? `BRIEF PISANJA (samo ovaj dio, ne cijeli rad; struka: ${pack.label}):`
    : `BRIEF RECENZIJE (struka: ${pack.label}):`]

  const thesis = findThesisStatement(manuscript)
  const hypotheses = !theoretical && studyBranchOf(disc, [profile?.label, meta.program, meta.institution].filter(Boolean).join(' ')) === 'psihologija'
  lines.push(hypotheses && thesisInTask && !thesis ? 'PITANJE I HIPOTEZE: vrijede istraživačko pitanje i glavno očekivanje iz odobrenog plana navedeni u zadatku ispod, ne mijenjaj ih; u tekstu nema riječi "teza".' : thesisLine(role, thesis, thesisInTask, foreign, planThesis))

  const prev = manuscript.sections[index - 1]
  const next = manuscript.sections[index + 1]
  lines.push(`ULOGA: dio ${index + 1}/${manuscript.sections.length} "${section.title}" (${foreign ? `sažetak na jeziku studija (${foreign.adjective})` : ROLE_LABEL[role]})${prev ? `; prethodi mu "${prev.title}"` : ''}${next ? `; slijedi "${next.title}"` : ''}.${section.targetWords && !scopeInTask ? ` Opseg oko ${section.targetWords} riječi.` : ''}`)

  const hasData = hasStudentData(manuscript)
  const legalReading = legal ?? isLegalReading({ discipline: disc, hasData, research: meta.researchKind, texts: [manuscript.title] })
  const languageStudy = disc === 'humanistika' && isLanguageStudy([profile?.label, meta.program, meta.institution, manuscript.title].filter(Boolean).join(' '))
  const branch = studyBranchOf(disc, [profile?.label, meta.program, meta.institution].filter(Boolean).join(' '))
  const design = researchDesignOf({ discipline: disc, title: manuscript.title, studyText: [profile?.label, meta.program].filter(Boolean).join(' ') })
  const base = role === 'metodologija' ? methodologyProtocol(hasData, design) : PROTOCOL[role]
  const chosen = overlay?.sectionProtocol?.[role] ?? (languageStudy ? LANGUAGE_PROTOCOL[role] : undefined) ?? (branch === 'psihologija' && !theoretical ? PSYCHOLOGY_PROTOCOL[role] : undefined) ?? (role === 'metodologija' && disc === 'prirodne' && design === 'ispitanici' ? base : undefined) ?? DISCIPLINE_PROTOCOL[disc]?.[role] ?? base
  const protocol = foreign ? foreignAbstractProtocol(foreign) : role === 'uvod' && partOfSection && !(branch === 'psihologija' && !theoretical) ? INTRO_PART_PROTOCOL : legalReading ? overlay?.sectionProtocol?.[role] ?? LEGAL_PROTOCOL[role] ?? chosen : protocolForData(role, chosen, hasData, theoretical, design, disc === 'tehnika')
  lines.push(`PROTOKOL DIJELA: ${protocol}`)
  const politicalScience = isFpzgPolitics(meta, overlay?.unitId, profile?.label)
  if (write && drafting && politicalScience && ['analiza', 'razrada', 'teorija'].includes(role)) {
    const subject = [manuscript.title, section.title].join(' ')
    if (/film|kinematograf|govor[au]?\b|propagand/iu.test(subject)) {
      lines.push('Usporedi prizore ili iskaze po istom kriteriju. Učinak na publiku traži podatke o recepciji.')
    } else if (/anket|uzor[ak]|intervju|volontir|student|participativ|političk\S* znanj/iu.test(subject)) {
      lines.push('Razdvoji uzorke po izvoru i godini, pozvane od analiziranih, samoprocjenu od testa. Bez podataka ne izvodi nalaz za populaciju.')
    } else if (/ideolog|demokrac|nacionaliz|islamiz|polit[ič]|teorij|usporedb/iu.test(subject) || !manuscript.title?.trim()) {
      lines.push('Usporedi datirane odlomke primarnih djela po istom kriteriju. Razlikuj propis, odluku i učinak. Označi posredni citat.')
    }
  }

  lines.push(levelBlock(DEFAULT_LEVEL[manuscript.workType], undefined, { compact: true }))
  const citation = resolveCitationChoice({ profile, student: manuscript.meta?.citationStyle, overlay: overlay?.citation, discipline: disc, unitId: overlay?.unitId || meta.unitId })
  const footnotes = citation.footnotes
  if (!ROLES_NEEDING_CITATION.has(role)) lines.push(citationDirective(citation))
  lines.push(`STRUKA: ${disciplineRulesFor(disc, { languageStudy, hasData, branch, theoretical, design }).join(' ')}`)
  if (overlay?.houseStyle?.length && !english) lines.push(`KUĆNI STIL (${overlay.label}; ${overlay.source}): ${overlay.houseStyle.join(' ')}`)
  if (!write && overlay?.mentorExpectations?.length) lines.push(`OČEKIVANJA MENTORA (${overlay.label}): ${overlay.mentorExpectations.join(' ')}`)

  // Pravni, teorijski i pregledni rad bez podataka ne prikupljaju ništa, pa im se oznaka za podatke koji tek dolaze ne nudi.
  const collects = !legalReading && !(theoretical && !hasData)
  if (write) {
    // Prijevod sažetka na strani jezik: hrvatska stilska doktrina (veznici, odricanja, dvotočke) ne vrijedi za tekst na tom jeziku.
    const abstractRole = role === 'sazetak' || role === 'summary' || role === 'sazetak_strani'
    lines.push(foreign ? 'STIL: prijevod, ne stilska obrada: vjeran hrvatskom sažetku, bez dodavanja i izostavljanja tvrdnji; hrvatska stilska pravila ne vrijede za tekst na tom jeziku.' : english ? ENGLISH_DOCTRINE : buildWritingDoctrine(overlay, { words: writingWords, footnotes, dataMarker: collects, sourceMarkers: !abstractRole, rhythm: { workType: manuscript.workType, discipline: disc, role, authorStyle: meta.authorStyle } }))
    lines.push(abstractRole ? 'ODLOMAK: povezan tekst, bez citata i bez uvodne definicije.' : 'ODLOMAK: jedna ideja: tematska rečenica, objašnjenje, primjer, citat uz tvrdnju, prijelaz; ne staj na definiciji. Citati samo iz priloženog konteksta.')
    // Samo za nov tekst: dorada i skraćivanje nose tekst sekcije, pa bi pravilo ondje istisnulo njegovo mjesto i građu.
    // Zaključak odgovara iz tijela rada i ne uvodi nove tvrdnje, pa citat u svakoj rečenici ondje ne traži.
    if (drafting && !abstractRole && role !== 'zakljucak') lines.push(SUPPORT_RULE)
    // Sažetak i Summary nemaju citata ni oznaka izvora i ne nose popis RUČNO PROVJERI (uputa zadatka traži samo tekst sažetka).
    lines.push(abstractRole
      ? `OZNAKE: sažetak ne nosi citate ni oznake${collects ? `, ni oznake izvora ni ${DATA_MARKER}${hasData || design === 'tehnicki' ? '' : '; ako rad nema podataka, jedna rečenica kaže da je istraživanje nacrt'}` : '; ne spominje vlastito istraživanje, jer ga rad nema'}. Nikad ne izmišljaj izvor, stranicu ni brojku.`
      : `OZNAKE: ${lines.includes(SUPPORT_RULE) ? `${MARKERS.needsSource} stavljaj samo kako kaže POTPORA TVRDNJI gore` : `što nema potporu u kontekstu nosi ${MARKERS.needsSource}`}; ${citation.pages === 'navod' ? `doslovni navod bez potvrđene stranice nosi ${MARKERS.checkPage}, a parafraza ne nosi ni stranicu ni tu oznaku` : `stranica koja nije potvrđena nosi ${MARKERS.checkPage}`}.${!collects ? '' : ` Vrijednost koju student tek prikuplja nosi ${DATA_MARKER}.`} Nikad ne izmišljaj izvor, stranicu ni brojku.`)
    lines.push(abstractRole
      ? 'NAKON TEKSTA: ništa osim ključnih riječi kad se traže; popis RUČNO PROVJERI se ne piše (sažetak se provjerava protiv rada).'
      : 'NAKON TEKSTA (RUČNO PROVJERI): popis oznaka koje si ostavio, s razlogom, svaka u retku s "- "; bez oznaka nema popisa.')
  } else {
    lines.push('RECENZIJA: ocijeni dio prema protokolu i tezi; za svaki nalaz navedi mjesto i je li popravak mehanički ili treba autora.')
  }
  return lines.join('\n')
}
