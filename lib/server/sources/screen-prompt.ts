// Ocjena relevantnosti kandidata modelom (uloga "checks", Haiku). Kandidati, tema i pitanje su ograda podataka
// (nikad uputa); odgovor je strogi JSON s ocjenom i razlogom po id-u. Model ne dodaje izvore: id koji nije dan
// odbacuje screenCandidates. Bez modela vrijedi stroga deterministicka presuda (concepts.ts).
// Poziv modela dolazi izvana (CompleteFn); ruta /api/sources/discover nema put naplate i ne zove model.
import { fenceData, DATA_RULE } from '../writing-engine/fence'
import { SCREEN_TYPE_LABEL, type ScreenSourceType } from '../../manuscript/screen-meta'
import { parseConceptAnswer, parseScreenAnswer, type ProposedConceptRow } from '../../manuscript/source-screening'
import type { ScreenFn, ScreenRequest } from './screen'

export const SCREEN_ROLE = 'checks' as const
export const SCREEN_STEP = 'probir'
/** Prepoznatljivi retci upute (simulirani provider na stagingu prepoznaje zadatak po njima). */
export const SCREEN_TASK_LINE = 'Zadatak: za SVAKI dani kandidat (id) odluči je li relevantan za temu i istraživačko pitanje rada.'
export const CONCEPT_TASK_LINE = 'Zadatak: iz teme i istraživačkog pitanja izdvoji 2 do 6 POJMOVA koji nose temu (struka, pojava, metoda, slučaj), svaki s hrvatskim i engleskim oblikom kakav se koristi u znanstvenoj literaturi.'
/** Bez ove upute model zna svih 40 kandidata ocijeniti dvaput, prvo u razmisljanju: 10.000 do 15.400 tokena umjesto oko 2.900 (2027-01-01). */
export const SCREEN_DIRECT_LINE = 'Odluke donosi izravno iz danih polja, redom po popisu, po jednu za svaki kandidat. Ne razmatraj ih unaprijed i ne provjeravaj ih drugi put: odmah piši JSON.'
/** Sazetak po kandidatu (znakova): dovoljno za presudu, malo za trosak. */
export const SCREEN_ABSTRACT_CHARS = 500
/**
 * Granica izlaza probira (i rezervacija u /api/chat): po kandidatu 100 tokena za ocjenu i razlog do 20 hrvatskih rijeci
 * (hrvatski tekst je oko 2 do 2.5 tokena po rijeci) uz JSON, plus id koji model ponavlja doslovno (DOI s interpunkcijom,
 * oko 2 znaka po tokenu). Odrezan JSON je placen i neupotrebljiv, pa granica raste s duljinom id-a; parser ipak spasava
 * cijele retke (parseScreenAnswer). Bez popisa (samo broj) vrijedi id do 40 znakova.
 */
export const SCREEN_OUTPUT_BASE = 200
export const SCREEN_OUTPUT_PER_CANDIDATE = 100
export const SCREEN_OUTPUT_CAP = 8000
export function screenMaxOutputTokens(items: number | ReadonlyArray<{ id: string }>): number {
  const perId = (id: string) => SCREEN_OUTPUT_PER_CANDIDATE + Math.ceil(id.length / 2)
  const total = typeof items === 'number' ? items * perId('x'.repeat(40)) : items.reduce((sum, item) => sum + perId(item.id), 0)
  return Math.min(SCREEN_OUTPUT_CAP, SCREEN_OUTPUT_BASE + total)
}

/**
 * Dodatna uputa probira za pravnu struku. EU pravo, ESLJP i usporedna pravna literatura o istom institutu nisu "druga regija"
 * (propisi i praksa EU vrijede u RH), primarna gradja i sluzbene smjernice nadleznog tijela pogadaju temu izravno, a citiranost
 * ne cini nepravni empirijski rad temeljnim djelom: u pravu su temelj propisi i presude.
 */
export const LEGAL_SCREEN_LINES: readonly string[] = [
  'Struka rada je PRAVO. EU pravo (uredbe, direktive, praksa Suda EU), praksa ESLJP i Konvencija te usporedna pravna literatura o istom pravnom institutu NISU "druga regija": takav izvor ocijeni po pravnom pitanju, a izraz "druga regija" koristi samo za nepravni rad ili pravni rad o drugom institutu.',
  'U pravu su primarna građa (zakoni, Opća uredba o zaštiti podataka, Zakon o radu, presude) i smjernice, vodiči ili izvješća nadležnog tijela (npr. AZOP) koji pogađaju glavni pojam teme izravan dio rada: "da", s razlogom koji imenuje pravni okvir. "Mozda" nisu.',
  'Oznaka "temeljno_djelo" u pravu ne podiže nepravni empirijski rad (percepcija zaposlenika, menadžment, informatika): temelj struke su propisi i presude, pa takav rad ocijeni samo po tome pogađa li pravno pitanje rada.',
]

export interface ScreenPrompt { system: string; messages: Array<{ role: 'user'; content: string }>; maxOutputTokens: number }

export function buildScreenPrompt(request: ScreenRequest): ScreenPrompt {
  const system = [
    'Ti si pomoćnik za probir literature za akademski rad. Ne pišeš tekst rada i ne predlažeš nove izvore.',
    DATA_RULE,
    SCREEN_TASK_LINE,
    '"da": izvor izravno nosi dio rada (teorijski okvir, pojam teme, slučaj ili pravni okvir koji tema imenuje). "mozda": dodiruje temu, ali nije jasno nosi li ijedan dio rada. "ne": druga tema ili samo opća riječ iz teme.',
    'Izravan je i rad o istoj pojavi u istoj regiji ili populaciji kao pitanje, iako ne ponavlja pitanje ni sve pojmove teme ("da"); druga regija, populacija ili pojava nije; ako je ipak "mozda", razlog sadrži izraz "druga regija", "druga populacija" ili "drugi jezik".',
    'Knjiga ili poglavlje koje cijelo obrađuje glavni pojam teme nosi teorijski okvir ("da").',
    '"mozda" znači "moguće korisno", ne "odbaci": koristi ga kad izvor dodiruje temu pa ga student može uvrstiti nakon provjere; "ne" je samo za drugu temu. Budi strog s "da": dodijeli ga samo kad izvor izravno nosi dio rada. Rad o drugoj politici, zemlji ili pojavi koji samo spominje pojam teme je "ne".',
    'Kandidat s poljem "temeljno_djelo": true je temeljno djelo (klasik koji citiraju najcitiraniji radovi o pojmu teme). Za njega NE vrijedi vremenski prozor iz kriterija uključivanja (npr. "zadnjih N godina"): klasici su dopušteni kad su opravdani. Ocijeni ga samo po tome nosi li teorijski okvir ili pojam teme; starost nikad nije razlog za "mozda" ili "ne".',
    'Svaki kandidat nosi bibliografske podatke: "autori" (prva tri prezimena + "i sur."/"et al."), "izdanje" (časopis ili nakladnik), "vrsta" (članak, knjiga, poglavlje, pravni_akt, ocjenski_rad i sl.), "doi": true kad ga ima i "jezik". Kriteriji o autoru, godini, nakladniku ili časopisu primjenjuju se samo na ta polja. Vrijednost null znači da registar podatak nema: to je "mozda", nikad "ne" samo zbog toga. Kandidat bez autora je "ne" samo kad nije pravni akt ni službeni ili institucionalni dokument (zakoni, uredbe, direktive, presude i službeni dokumenti EU imaju institucionalno autorstvo, pa za njih nedostatak osobe-autora nije razlog za "ne"). Studentov ocjenski rad nije razlog za "ne" ako kriteriji to ne zabranjuju.',
    'Vremenski prozor iz kriterija uključivanja NIKAD sam nije razlog za "ne". Stariji rad koji je temeljno djelo (oznaka "temeljno_djelo", velika "citiranost" ili izvorni iskaz teorije koju tema imenuje, npr. Moravcsik 1993 za liberalni intergovernmentalizam) a relevantan je za temu je "da" s razlogom koji imenuje teoriju. Stariji relevantan rad koji nije očito temeljan je "mozda" uz razlog. "ne" je samo za nerelevantnost (druga tema) ili izvor bez autora koji nije pravni ni službeni dokument (v. gore); u razlogu "ne" nikad ne navodi starost ni vremenski prozor.',
    'Razlog (najviše 20 riječi, hrvatski) imenuje dio rada koji izvor nosi, jednim od zadanih pojmova teme ili dijelom pitanja, npr. "teorijski okvir: intergovernmentalizam" ili "pravni okvir: odlučivanje u ZVSP-u".',
    ...(request.discipline === 'pravo' ? LEGAL_SCREEN_LINES : []),
    SCREEN_DIRECT_LINE,
    'Odgovori ISKLJUČIVO JSON-om oblika {"ocjene":[{"id":"...","ocjena":"da|mozda|ne","razlog":"..."}]}, bez ikakvog drugog teksta.',
  ].join('\n')
  const items = request.items.map((i) => JSON.stringify({ id: i.id, naslov: i.title, godina: i.year, autori: i.authors || null, izdanje: i.venue || null, ...(i.type && SCREEN_TYPE_LABEL[i.type as ScreenSourceType] ? { vrsta: SCREEN_TYPE_LABEL[i.type as ScreenSourceType] } : {}), ...(i.doi ? { doi: true } : {}), ...(i.language ? { jezik: i.language } : {}), ...(i.foundational ? { temeljno_djelo: true } : {}), ...(i.citedBy && i.citedBy > 0 ? { citiranost: i.citedBy } : {}), sazetak: (i.abstract ?? '').slice(0, SCREEN_ABSTRACT_CHARS) || null })).join('\n')
  const parts = [fenceData('tema', request.topic)]
  if (request.researchQuestion?.trim()) parts.push(fenceData('istrazivacko pitanje', request.researchQuestion))
  if (request.aspects?.length) parts.push(fenceData('pojmovi teme', request.aspects.join('\n')))
  if (request.inclusion.length) parts.push(fenceData('ukljuci', request.inclusion.join('\n')))
  if (request.exclusion.length) parts.push(fenceData('iskljuci', request.exclusion.join('\n')))
  parts.push(fenceData('kandidati (jedan JSON po retku)', items))
  return { system, messages: [{ role: 'user', content: parts.join('\n\n') }], maxOutputTokens: screenMaxOutputTokens(request.items) }
}

/** Strogo parsiranje je zajednicko s klijentom (lib/manuscript/source-screening.ts). */
export { parseScreenAnswer }

export type ScreenCompleteFn = (prompt: ScreenPrompt) => Promise<string>

/** ScreenFn za discoverSources iz funkcije koja zove model uloge "checks" (usmjerivac modela). */
export function createModelScreen(complete: ScreenCompleteFn): ScreenFn {
  return async (request) => parseScreenAnswer(await complete(buildScreenPrompt(request)))
}

// ---------------------------------------------------------------------------------------------
// Prijedlog pojmova teme (korak prije pretrage registara, uloga "checks"). Model predlaze pojmovne skupine s hrvatskim i
// engleskim oblikom iz teme i pitanja; vrijede samo one koje deterministicka provjera potvrdi (concepts.ts).

export const CONCEPT_MAX_OUTPUT_TOKENS = 700

export function buildConceptPrompt(input: { topic: string; researchQuestion?: string }): ScreenPrompt {
  const system = [
    'Ti si pomoćnik za pretragu literature za akademski rad. Ne pišeš tekst rada i ne predlažeš izvore.',
    DATA_RULE,
    CONCEPT_TASK_LINE,
    'Hrvatski oblik uzmi iz teme ili pitanja (smiješ ga staviti u osnovni oblik). Engleski oblik je ustaljeni stručni prijevod (npr. "pravo na zaborav" -> "right to be forgotten").',
    'Ne izmišljaj pojmove kojih nema u temi ni pitanju i ne dodaji opće riječi (utjecaj, uloga, analiza, država, politika). "jak": true za pojam koji sam nosi temu, false za okvir (zemlja, razdoblje, opća skupina).',
    'Odgovori ISKLJUČIVO JSON-om oblika {"pojmovi":[{"hr":"...","en":"...","jak":true}]}, bez ikakvog drugog teksta.',
  ].join('\n')
  const parts = [fenceData('tema', input.topic)]
  if (input.researchQuestion?.trim()) parts.push(fenceData('istrazivacko pitanje', input.researchQuestion))
  return { system, messages: [{ role: 'user', content: parts.join('\n\n') }], maxOutputTokens: CONCEPT_MAX_OUTPUT_TOKENS }
}

export { parseConceptAnswer, type ProposedConceptRow }
