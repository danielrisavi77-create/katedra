// Upute modelu za sadržajnu provjeru potpore citata u jednom poglavlju (ili dijelu dugog poglavlja,
// lib/manuscript/citation-chunks.ts). Parser odgovora (CITATI:JSON) ostaje na klijentu.
//
// RP8 (katedra-pkg rad-audit faza D, katedra-lite pisanje_dokazi.md §2.1): model dobiva građu izvora koje
// ovaj dio citira (izvadak sažetka i odlomke punog teksta, redom citiranja, u proračunu) umjesto samog popisa,
// pa može razlikovati potporu (supports), kontekstualizaciju (contextualizes) i proturječje (contradicts).
// Prvi živi test: shema je za nalaze nudila samo contextualizes|contradicts|unknown, pa je nalaz "samo stranica nije
// potvrđena" uz izvor koji tvrdnju nosi završavao kao unknown. supports je sada dopušten uz provjeri_stranicu.
// Ostali izvori s popisa ostaju kratki popis bez sažetaka i režu se prvi. Brojke deterministički provjerava
// lokalna provjera (lib/quality/claims/number-in-source.ts) nad istom građom.
import type { DoctrineProfileHint } from '../../academic/profile-hint'
import { DOCTRINE_BY_AGENT } from '../../agents/doctrine'
import { disciplineFor } from '../../manuscript/autopilot'
import { citationDirective, resolveCitationChoice } from './citation-choice'
import type { EvidenceSnapshot } from '../../manuscript/ai-task-contract'
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, citedSourceOrder } from '../../manuscript/citation-check'
import type { ManuscriptV1 } from '../../manuscript/types'
import type { FacultyOverlay } from './faculties/types'
import { citingNames, numberCover } from '../../evidence/focus'
import { FULL_LIMITS } from './budget'
import { QUOTE_ONLY_STYLES } from '../../academic/page-locator'
import { DATA_RULE, fenceData } from './fence'
import { buildCitedSourceBlock, buildSourceBlock, FIRST_PAGE_TAG, firstPagesOf, NO_PAGES_TAG, usesAbstractFirstPage } from './source-context'

/**
 * Isto pravilo o stranici koje dobiva pisac (source-context.ts, PAGE_RULE): bez njega provjera prijavljuje ispravne citate sažetka.
 * Fakultet koji stranicu traži uz svaki citat ostaje bez iznimke.
 */
function pageNote(choice: ReturnType<typeof resolveCitationChoice>, unitId: string | undefined): string[] {
  const marked = 'Kad uz citat već stoji [PROVJERI STR.], samu nepotvrđenu stranicu ne prijavljuj ponovno: nju Katedra već bilježi.'
  if (choice.pages === 'navod') return ['Stil ovog rada stranicu traži samo uz doslovni navod: parafraza bez stranice je ispravna i ne prijavljuje se kao provjeri_stranicu.', marked]
  if (QUOTE_ONLY_STYLES.has(choice.key) || usesAbstractFirstPage(unitId)) return [marked]
  return ['provjeri_stranicu nije nalaz kad citat nema stranicu, a tvrdnju nosi izvadak sažetka: takva se tvrdnja citira bez stranice i bez oznake, i kad je članak tiskan. Iznimka je doslovni navod ili stranica koju tekst navodi, a građa je ne potvrđuje.', marked]
}

/** Poruke za AI provjeru sadrzajne potpore citata u jednom poglavlju (capability contextual_ai). */
export function buildCitationCheckMessages({ manuscript, sectionId, chapterText, profile, overlay, passages = [], priority = numberCover(chapterText, passages, citingNames(manuscript.sources)), fullTextIds = new Set(), legalNote = '', sourcesChars = FULL_LIMITS.sourcesChars, listChars = FULL_LIMITS.metadataOnlyChars }: {
  manuscript: ManuscriptV1
  sectionId: string
  chapterText: string
  profile?: DoctrineProfileHint | null
  overlay?: FacultyOverlay | null
  /** Odlomci punog teksta izvora (kontekst zadatka); ulaze samo odlomci citiranih izvora. */
  passages?: readonly EvidenceSnapshot[]
  /** Odlomci s brojkama iz teksta (numberCover); računa se jednom, a uputa se slaže više puta dok ne stane. */
  priority?: ReadonlySet<EvidenceSnapshot>
  /** Izvori s pročitanim punim tekstom (i kad im odlomci nisu u zahtjevu). */
  fullTextIds?: ReadonlySet<string>
  /** Bilješka o citiranim člancima koji nisu u snimci službenog teksta (legalMissingNote). */
  legalNote?: string
  /** Proračun za građu citiranih izvora. */
  sourcesChars?: number
  /** Proračun za kratki popis ostalih izvora (reže se prvi). */
  listChars?: number
}) {
  const section = manuscript.sections.find((item) => item.id === sectionId)
  if (!section) throw new Error('Aktivna sekcija ne postoji.')
  const unitId = overlay?.unitId || manuscript.meta.unitId
  const choice = resolveCitationChoice({ profile, student: manuscript.meta.citationStyle, overlay: overlay?.citation, discipline: disciplineFor(manuscript, profile), unitId })
  const { footnotes, numeric } = choice
  const cited = citedSourceOrder(chapterText, manuscript.sources)
  const citedBlock = buildCitedSourceBlock({ sources: manuscript.sources, cited, passages, priority, budget: sourcesChars, unitId, firstPages: firstPagesOf(manuscript.sources), fullTextIds, footnotes, numeric })
  const others = manuscript.sources.length - cited.length
  const otherList = others > 0 && listChars > 0
    ? buildSourceBlock({ sources: manuscript.sources, focus: { title: section.title }, budget: listChars, compact: true, fullTextIds: new Set([...fullTextIds, ...passages.map((item) => item.sourceId)]), exclude: new Set(cited), footnotes, numeric })
    : ''
  const prompt = [
    DOCTRINE_BY_AGENT.citation,
    '',
    `RAD: ${manuscript.title || 'rad bez konačnog naslova'}`,
    `POGLAVLJE: ${section.title}`,
    citationDirective(choice),
    ...(usesAbstractFirstPage(unitId) && citedBlock.includes(FIRST_PAGE_TAG) ? ['Tvrdnja iz izvatka sažetka članka s oznakom "prva str. N" smije citirati stranicu N (sažetak je na prvoj stranici članka).'] : []),
    '',
    DATA_RULE,
    'CITIRANI IZVORI (redom citiranja; izvadak sažetka i odlomci jedina su građa izvora koju vidiš):',
    citedBlock ? fenceData('citirani izvori', citedBlock) : '- Tekst ne citira nijedan izvor s popisa.',
    ...(legalNote ? [legalNote] : []),
    ...(manuscript.sources.length === 0
      ? ['', 'POPIS IZVORA:', '- Nema dodanih izvora.']
      : others > 0
        ? ['', 'OSTALI IZVORI S POPISA (ovdje nisu citirani, pa im građa nije prikazana; oznaka kaže što postoji; za citat čiji izvor zbog ograničenja konteksta nije prikazan ne prijavljuj izvor_nije_na_popisu):', otherList ? fenceData('popis izvora', otherList) : `- (${others} izvora nije prikazano zbog ograničenja konteksta)`]
        : []),
    '',
    'TEKST POGLAVLJA:',
    fenceData('tekst poglavlja', chapterText),
    '',
    'ZADATAK:',
    'Prođi tekst rečenicu po rečenicu i izdvoji samo rečenice koje imaju problem s potporom: činjenična tvrdnja bez izvora, izvor koji tvrdnju ne podupire, brojka koje nema u građi citiranog izvora, stranica koju treba provjeriti, citat čiji izvor nije na popisu. Rečenice bez problema ne navodi. Ne dodaješ nove izvore i ne ispravljaš tekst.',
    'Odnos (relation) građe citiranog izvora prema tvrdnji: supports (građa nosi tvrdnju: bez drugog problema rečenicu ne navodi; uz provjeri_stranicu kad je nepotvrđena samo stranica), contextualizes (ista tema, ali građa ne nosi baš ovu tvrdnju: izvor_ne_podupire), contradicts (građa kaže suprotno: izvor_ne_podupire, kriticno; ne prešućuj), unknown (izvor bez prikazane građe: potporu ne procjenjuj, ni iz naslova). Ali kad rečenica takvom izvoru pripisuje određen sadržaj (što autor tvrdi, pokazuje, nalazi ili kritizira), prijavi izvor_ne_podupire s relation unknown, a u note napiši da sadržaj izvora nije provjeren; samo spominjanje izvora kao postojeće literature ili pristupa kojem pripada nije nalaz.',
    'Lokator oblika "odl. N" je interni broj odlomka, ne oznaka u izvoru: prijavi provjeri_stranicu (vazno). Točku sudske odluke usporedi s oznakom "t. N" uz odlomak.',
    ...(/, web stranica/.test(citedBlock) ? ['Odlomak s oznakom "web stranica" nema stranicu: navod bez stranice tu je ispravan i ne prijavljuje se kao provjeri_stranicu; prijavi ga samo kad tekst uz takav izvor navodi broj stranice.'] : []),
    // Pisanje takav izvor po uputi citira bez stranice (NO_PAGES_RULE), pa bi provjera bez ovoga prijavila vlastito pravilo.
    ...(citedBlock.includes(`, ${NO_PAGES_TAG}]`) ? [`Odlomak s oznakom "${NO_PAGES_TAG}" nema stranicu: navod bez stranice i bez oznake tu je ispravan, i uz doslovni navod, i ne prijavljuje se kao provjeri_stranicu; prijavi ga samo kad tekst uz takav izvor navodi broj stranice.`] : []),
    ...(pageNote(choice, unitId)),
    'Izvadak nije cijeli izvor: kad tvrdnje u njemu nema, note kaže da je prikazani izvadak ne potvrđuje. brojka_nije_u_izvoru samo za izvor s prikazanom građom.',
    'Nisu nalaz: zamišljeni primjer i račun iz njegovih brojki, objašnjenje riječi u umetku ("kvintil, petina kućanstava"), vlastiti račun iz brojki koje tekst navodi uz izvor, cilj, pitanje, teza, ograničenje i najava rada, rečenica koja tumači prethodnu citiranu tvrdnju bez nove činjenice, te sekundarni navod "(autor, godina, prema nositelj, godina)" čiji je nositelj na popisu. Rečenicu s oznakom [TREBA IZVOR] ne ponavljaj, nju Katedra već bilježi. Stvarna brojka, definicija ili nalaz bez izvora jest nalaz i uz riječ "primjerice".',
    '"oslonac" navedi samo uz bez_izvora, kad neki prikazani odlomak izravno kaže ono što kaže cijela rečenica: oznaka tog odlomka kako stoji u građi. Inače ga izostavi.',
    'Ovo je sadržajna provjera potpore tvrdnje. Ne tvrdi ništa o ispravnosti bibliografske mehanike, oblika citata ni formata dokumenta; to provjerava Lekta.',
    '',
    `Vrati ISKLJUČIVO JSON blok između ${CITATION_JSON_OPEN} i ${CITATION_JSON_CLOSE}, bez ikakva drugog teksta, u obliku:`,
    CITATION_JSON_OPEN,
    '{"findings":[{"quote":"točna rečenica iz teksta, najviše 200 znakova","problem":"bez_izvora|izvor_ne_podupire|brojka_nije_u_izvoru|provjeri_stranicu|izvor_nije_na_popisu","relation":"supports|contextualizes|contradicts|unknown","source":"I3","oslonac":"I3.2","note":"jedna kratka rečenica: što u rečenici nema potporu i zašto, bez uputa studentu","severity":"kriticno|vazno|sitno"}]}',
    CITATION_JSON_CLOSE,
    'Ako nema nalaza, vrati {"findings":[]}. "quote" mora biti doslovno kopirana rečenica iz teksta poglavlja; "relation" i "source" samo za nalaz o citiranom izvoru; "supports" samo uz provjeri_stranicu.',
  ].join('\n')
  return [{ role: 'user' as const, content: prompt }]
}
