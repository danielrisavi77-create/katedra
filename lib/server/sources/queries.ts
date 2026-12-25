// Deterministicki graditelj upita za registre: iz teme (i istrazivackog pitanja) nastaje nekoliko KRATKIH
// kljucnih upita (2 do 5 pojmova), hrvatskih i engleskih. Cijela recenica teme nikad nije jedini upit:
// registri su trazilice po pojmovima, a duge recenice daju 0 pogodaka ili odbijanje zahtjeva.
// Model (ExpandFn) samo dopunjuje ovaj popis; bez modela graditelj je jedini izvor upita.
import { foldDiacritics } from '../../evidence/text'

const HR_STOP = new Set((
  'i a ili te ni da li je su sam smo ste bio bila bilo bili biti nije nisu ali jer kao ovaj ova ovo ove ovi taj ta to te ti sve svi svih svaki ' +
  'koji koja koje kojih kojem kojoj kojeg kojim kako sto što gdje kad kada ako pri pod nad iza iz od do na za po uz u s sa o kroz prema među ' +
  'izmedu između protiv bez radi oko preko ima nema samo vec već jos još tako vrlo cak čak ono ona oni one se si mi vi nas nam vas vam ' +
  'tijekom unutar nakon prije za vrijeme tj npr itd koliko kako zasto zašto kakav kakva kakvi kakve sto što ' +
  // opce akademske rijeci koje same ne govore o temi
  'prisutnost intenzitet analiza analize utjecaj uloga odnos pitanje problem slucaj slučaj primjer primjeru razdoblje razdoblju ' +
  'komparativna usporedba usporedna istrazivanje istraživanje studija pristup perspektiva aspekti aspekt ' +
  'vodecih vodeći vodeće vodeca vodećih ' +
  // glagoli i okviri iz istrazivackih pitanja (ne nose temu): "koliko teorije ... objasnjavaju nacin na koji se oblikuje"
  'teorija teorije teoriji teorijom teorijama objasnjava objašnjava objasnjavaju objašnjavaju nacin način nacina načina oblikuje oblikuju ' +
  'imaju ulogu ulozi uloge djeluje djeluju podrucju području podrucje područje ponajprije okvir okviru akter akterom odlucuju odlučuju ' +
  'mjeri mjera kojoj kojem kojim kakvu kakvoj njoj njemu njima njih ' +
  // opce rijeci tema koje same nikad nisu upit ("granice nadzora", "primjena alata")
  'granice granica granici granicu granicama granicom primjena primjene primjeni primjenu primjenom alat alata alate alati alatima alatom praksa prakse praksi praksu ' +
  // mjere, prilozi i glagoli iz pitanja ("najcesce koriste", "s kojim ucinkom") koji sami nikad nisu pojam teme
  'ucestalost ucestalosti zastupljenost najcesce najcesci najcesca koriste koristi koristiti koristenje ucinkom ucinak ucinka ucinci ' +
  'povezano povezan povezana povezani povezanost stupanja stupanje snagu snazi'
).split(/\s+/).map((w) => foldDiacritics(w)))

/** Zaustavna ili opća akademska riječ ("odnos", "utjecaj", "primjena"): nikad nije pojam teme. */
export const isStopTerm = (word: string): boolean => { const f = foldDiacritics(word); return HR_STOP.has(f) || GENERIC_HR.test(f) }
/** Isto u drugim padežima. */
const GENERIC_HR = /^(?:odnos(?:a|u|om|i|e|ima)?|utjecaj(?:a|u|em|i|ima)?|ulog(?:a|e|i|u|om)|vaznost(?:i)?|znacaj(?:a|u|em)?|pregled(?:a|u|om)?|povezanost(?:i)?|cimbeni(?:k|ka|ci|cima)|obiljezj(?:a|e|ima)|stavov(?:i|a|ima))$/

const EN_STOP = new Set('the of in on and or for to a an by with from at as is are was were between during after before'.split(' '))

/** Pojmovi politologije i srodnih znanosti: korijen (bez dijakritika) -> engleski pojam. Samo opci rjecnik, ne naslovi. */
const GLOSSARY: Array<[string, string]> = [
  ['populi', 'populism'], ['politicar', 'politicians'], ['politick', 'political'], ['politik', 'politics'], ['komunikac', 'communication'],
  ['kampanj', 'campaign'], ['izbor', 'elections'], ['parlamentar', 'parliamentary'], ['stranak', 'party'], ['stranac', 'parties'],
  ['demokrac', 'democracy'], ['demokrat', 'democratic'], ['vlada', 'government'], ['vlast', 'power'], ['javn', 'public'],
  ['medij', 'media'], ['novinar', 'journalism'], ['mrez', 'networks'], ['twitter', 'twitter'], ['facebook', 'facebook'],
  ['gradjan', 'citizens'], ['gradjans', 'civic'], ['glasac', 'voters'], ['glasan', 'voting'], ['stav', 'attitudes'],
  ['europs', 'european'], ['europ', 'Europe'], ['socijal', 'social'], ['drzav', 'state'], ['nacional', 'national'],
  ['ideolog', 'ideology'], ['retorik', 'rhetoric'], ['diskurs', 'discourse'], ['polariz', 'polarization'], ['migrac', 'migration'],
  ['sigurnos', 'security'], ['obran', 'defence'], ['gospodar', 'economy'], ['ekonom', 'economic'], ['pravo', 'law'],
  ['ustav', 'constitution'], ['reforma', 'reform'], ['korupcij', 'corruption'], ['sudstv', 'judiciary'], ['regional', 'regional'],
  ['lokaln', 'local'], ['mladi', 'youth'], ['obrazov', 'education'], ['okolis', 'environment'], ['klimat', 'climate'],
  ['rodn', 'gender'], ['zensk', 'women'], ['vodstv', 'leadership'], ['lider', 'leader'], ['populac', 'population'],
  ['latinsk', 'Latin American'], ['amerik', 'America'], ['integrac', 'integration'], ['legitim', 'legitimacy'], ['povjerenj', 'trust'],
  ['hrvatsk', 'Croatia'], ['skol', 'school'], ['euroskept', 'Euroscepticism'], ['intergovern', 'intergovernmentalism'], ['nadnacional', 'supranational'], ['supranacional', 'supranational'],
  // Ekonomija (rjecnik struke, ne naslovi): pojmovni oblik za englesku literaturu.
  ['angaz', 'engagement'], ['participac', 'participation'], ['izlaznos', 'voter turnout'], ['birac', 'voters'],
  ['marketing', 'marketing'], ['anglicizm', 'anglicisms'], ['anglicizam', 'anglicisms'], ['prilagod', 'adaptation'], ['novin', 'newspapers'], ['francusk', 'French'], ['jezik', 'language'], ['jezicn', 'linguistic'],
  ['inflac', 'inflation'], ['potros', 'consumption'], ['kucanst', 'households'], ['cijen', 'prices'], ['nezaposlen', 'unemployment'],
  ['zaposlenic', 'employees'], ['zaposlenik', 'employees'], ['poslodav', 'employer'], ['nadzor', 'monitoring'], ['videonadzor', 'video surveillance'], ['gdpr', 'GDPR'], ['zaposlen', 'employment'], ['placeb', 'placebo'], ['placent', 'placenta'], ['place', 'wages'], ['trzist', 'market'], ['poduzec', 'firms'], ['poduzetni', 'entrepreneurship'],
  ['investic', 'investment'], ['porez', 'tax'], ['fiskal', 'fiscal'], ['monetar', 'monetary'], ['bankars', 'banking'], ['turiz', 'tourism'],
  ['izvoz', 'exports'], ['uvoz', 'imports'], ['produktivn', 'productivity'], ['dohod', 'income'], ['siromas', 'poverty'], ['nejednak', 'inequality'],
  // Pravo.
  ['zaborav', 'forgotten'], ['privatnost', 'privacy'], ['podat', 'data'], ['osobn', 'personal'], ['presud', 'judgment'], ['sudsk', 'judicial'],
  ['kazneno', 'criminal'], ['kaznen', 'criminal'], ['ugovorn', 'contractual'], ['odgovornost', 'liability'], ['vlasnist', 'property'], ['nasljed', 'inheritance'],
  ['diskrimin', 'discrimination'], ['arbitra', 'arbitration'], ['izrazavanj', 'expression'], ['sloboda', 'freedom'], ['slobod', 'freedom'],
  // Medicina.
  ['telemedic', 'telemedicine'], ['telekonzult', 'teleconsultation'], ['zdravstv', 'health'], ['bolest', 'disease'], ['pacijent', 'patients'],
  ['lijecnik', 'physicians'], ['ambulant', 'outpatient'], ['dijabet', 'diabetes'], ['hipertenz', 'hypertension'], ['terapij', 'therapy'],
  ['cijeplj', 'vaccination'], ['prevenc', 'prevention'], ['depresi', 'depression'], ['pretil', 'obesity'], ['karcinom', 'cancer'], ['onkolo', 'oncology'],
  // "kontrolni" sam je kontrola (kontrolna skupina); "follow-up" vrijedi samo za kontrolni posjet ili pregled (BIGRAMS).
  ['kontroln', 'control'], ['posjet', 'visits'],
  // Tehnika i racunarstvo.
  ['detekc', 'detection'], ['anomal', 'anomaly'], ['autoenkoder', 'autoencoder'], ['algorit', 'algorithm'], ['senzor', 'sensor'], ['energij', 'energy'],
  ['obnovljiv', 'renewable'], ['optimiz', 'optimization'], ['klasifikac', 'classification'], ['predikc', 'prediction'], ['robot', 'robotics'],
  ['racunal', 'computing'], ['softver', 'software'], ['kibernet', 'cybersecurity'], ['promet', 'traffic'], ['odziv', 'recall'], ['sintetick', 'synthetic'],
]
const BIGRAMS: Array<[RegExp, string]> = [
  // Pojmovi EU: inace se raspadnu na opce rijeci ("security politics state") koje vracaju radove izvan teme.
  [/\b(?:zajednick\w*\s+)?vanjsk\w*\s+i\s+sigurnosn\w*\s+politik\w*/, 'common foreign and security policy'],
  [/\bdrzav\w*\s+clanic\w*/, 'member states'],
  [/\blisabonsk\w*\s+ugovor\w*/, 'Lisbon Treaty'],
  [/\beuropsk\w*\s+unij\w*/, 'European Union'],
  [/\bdrustven\w*\s+mrez\w*/, 'social media'],
  [/\bsocijaln\w*\s+mrez\w*/, 'social media'],
  [/\bjavn\w*\s+mnijenj\w*/, 'public opinion'],
  [/\bjavn\w*\s+politik\w*/, 'public policy'],
  [/\bmedjunarodn\w*\s+odnos\w*/, 'international relations'],
  // Visecrijecni pojmovi drugih struka (rjecnik struke): inace se raspadnu na opce rijeci.
  [/\bpravo\w*\s+na\s+zaborav\w*/, 'right to be forgotten'],
  [/\bopc\w*\s+uredb\w*\s+o\s+zastit\w*\s+(?:osobnih\s+)?podat\w*/, 'General Data Protection Regulation'],
  [/\belektronick\w*\s+post\w*/, 'electronic mail'], [/\belektronick\w*\s+komunikacij\w*/, 'electronic communications'],
  [/\bnadzor\w*(?:\s+\w+){0,2}\s+(?:zaposleni[ck]|radni[ck])\w*/, 'employee monitoring'],
  [/\b(?:zastit\w*\s+)?osobn\w*\s+podat\w*/, 'personal data protection'],
  [/\bslobod\w*\s+izrazavanj\w*/, 'freedom of expression'],
  [/\bsud\w*\s+(?:europske\s+unije|eu)\b/, 'Court of Justice of the European Union'],
  [/\bprimarn\w*\s+zdravstven\w*\s+zastit\w*/, 'primary health care'],
  [/\bobiteljsk\w*\s+medicin\w*/, 'family medicine'],
  [/\bstrojn\w*\s+ucenj\w*/, 'machine learning'],
  [/\bdubok\w*\s+ucenj\w*/, 'deep learning'],
  [/\bneuronsk\w*\s+mrez\w*/, 'neural networks'],
  [/\bmrezn\w*\s+promet\w*/, 'network traffic'],
  [/\bizolacijsk\w*\s+sum\w*/, 'isolation forest'],
  [/\bpotrosnj\w*\s+kucanstav\w*/, 'household consumption'],
  [/\brast\w*\s+cijen\w*/, 'price increases'],
  [/\bminimaln\w*\s+plac\w*/, 'minimum wage'],
  [/\bkontroln\w*\s+(?:posjet|pregled)\w*/, 'follow-up visits'],
  [/\bstop\w*\s+odziv\w*/, 'response rate'],
]

/**
 * Visecrijecni pojmovi samo za ENGLESKE UPITE (englishTerms). Nisu u BIGRAMS: ondje ih koristi i provjera pojmova modela
 * (concepts.ts), a engleski oblik koji nije u temi ni rjecniku mora tamo i dalje ostati nepotvrden (nalaz 2026-12-20).
 */
const QUERY_BIGRAMS: Array<[RegExp, string]> = [
  [/\bdigitaln\w*\s+marketing\w*/, 'digital marketing'],
  [/\bmal\w*\s+(?:i\s+)?srednj\w*\s+poduzec\w*/, 'small and medium-sized enterprises'],
  [/\bzakon\w*\s+o\s+rad\w*/, 'Labour Act'],
]

/** Visecrijecni pojmovi rjecnika (svedeni tekst): za pojmovne skupine bez rjecnika struke (concepts.ts). */
export function glossaryPhrases(text: string): Array<{ at: number; end: number; en: string; match: string }> {
  const folded = foldDiacritics(text)
  const out: Array<{ at: number; end: number; en: string; match: string }> = []
  for (const [re, en] of BIGRAMS) {
    const m = new RegExp(re.source, 'g')
    for (let hit = m.exec(folded); hit; hit = m.exec(folded)) out.push({ at: hit.index, end: hit.index + hit[0].length, en, match: hit[0] })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Engleski pojam iz rjecnika za jednu (svedenu) hrvatsku rijec, ili null. */
export function glossaryEnglish(word: string): string | null {
  const f = foldDiacritics(word)
  return GLOSSARY.find(([root]) => f.startsWith(root))?.[1] ?? null
}

/** Grubo svodenje na osnovni oblik za imenice na -izam (populizma, populizmu) koje trazilice slabo prepoznaju. */
export function lemmaGuess(word: string): string {
  return word.replace(/(izm)(a|u|om|e|ima|om)$/i, '$1').replace(/izm$/i, 'izam')
}

const HR_PHRASES: RegExp[] = [/(?:zajedni[cč]k\p{L}*\s+)?vanjsk\p{L}*\s+i\s+sigurnosn\p{L}*\s+politik\p{L}*/iu, /dr[zž]av\p{L}*\s+[cč]lanic\p{L}*/iu, /lisabonsk\p{L}*\s+ugovor\p{L}*/iu, /europsk\p{L}*\s+unij\p{L}*/iu, /(?:dru[sš]tven|socijaln)\p{L}*\s+mre[zž]\p{L}*/iu, /javn\p{L}*\s+mnijenj\p{L}*/iu, /javn\p{L}*\s+politik\p{L}*/iu, /me[dđ]unarodn\p{L}*\s+odnos\p{L}*/iu, /zakon\p{L}*\s+o\s+rad\p{L}*/iu, /op[cć]\p{L}*\s+uredb\p{L}*\s+o\s+za[sš]tit\p{L}*\s+(?:osobnih\s+)?podata\p{L}*/iu]

function words(text: string): string[] {
  return text.replace(/[^\p{L}\p{N}\s_-]+/gu, ' ').split(/\s+/).map((w) => w.replace(/^-+|-+$/g, '')).filter(Boolean)
}

/** Dvorijecni pojmovi ostaju zajedno ("drustvenim mrezama"), inace bi se razdvojili u beznacajne jednorijecne upite. */
function mergePhrases(text: string): string {
  let out = text
  for (const re of HR_PHRASES) out = out.replace(re, (m) => m.replace(/\s+/g, '_'))
  return out
}

/** Pojmovi teme redom pojavljivanja: bez veznika, opcih akademskih rijeci i brojeva. */
export function contentTerms(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const w of words(mergePhrases(text))) {
    const f = foldDiacritics(w)
    if (f.length < 4 || /^\d+$/.test(f) || HR_STOP.has(f) || EN_STOP.has(f)) continue
    if (seen.has(f)) continue
    seen.add(f)
    out.push(w.toLowerCase().replace(/_/g, ' '))
  }
  return out
}

/** Veznici koji spajaju pojmove u istoj skupini ("malim i srednjim poduzecima"); sve ostale zaustavne rijeci prekidaju skupinu. */
const JOINERS = new Set(['i', 'te', 'ili'])
/**
 * Pridjevski oblik zavisnih padeza (digitalnog, malim, srednjih, hrvatskoj): sam nikad nije pojam ni upit, a na kraju skupine
 * je ostatak recenice ("granice dopustenog"). Samo nastavci koji nisu imenicki (-ima, -om i -em ostaju: zaposlenicima, zakonom).
 */
const isAdjectiveForm = (folded: string) => folded.length >= 5 && folded !== 'hrvatskoj' && /(?:og|eg|oga|ega|im|ih|oj|ej|ome|emu|omu)$/.test(folded)

/**
 * Imenicke skupine teme: uzastopni sadrzajni pojmovi izmedu zaustavnih rijeci ("digitalnog marketinga", "malim srednjim poduzecima",
 * "istocnoj Hrvatskoj"). Skupina je jedinica upita, pa upit nikad ne spoji pridjev jedne skupine s imenicom druge
 * ("digitalnog malim"). Pridjevski oblik na kraju skupine otpada, a skupina samo od pridjevskih oblika nije pojam.
 */
export function topicPhrases(text: string): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  const close = () => {
    while (current.length && isAdjectiveForm(foldDiacritics(current[current.length - 1]))) current.pop()
    if (current.length && !current.every((t) => isAdjectiveForm(foldDiacritics(t)))) chunks.push(current)
    current = []
  }
  for (const w of words(mergePhrases(text))) {
    const f = foldDiacritics(w)
    if (JOINERS.has(f)) continue
    if (f.length < 4 || /^\d+$/.test(f) || HR_STOP.has(f) || EN_STOP.has(f)) { close(); continue }
    // Kratica s hrvatskim nastavkom (GDPR-a, GDPR-u) je kratica: nastavak otpada.
    current.push(w.replace(/^(\p{Lu}{2,6})-\p{L}{1,3}$/u, '$1').toLowerCase().replace(/_/g, ' '))
  }
  close()
  // Isti pojam u dvije skupine ostaje samo u prvoj.
  const seen = new Set<string>()
  return chunks.map((chunk) => chunk.filter((t) => { const f = foldDiacritics(t); if (seen.has(f)) return false; seen.add(f); return true })).filter((chunk) => chunk.length)
}

/**
 * Imenice za nominativ upita: [nominativ, rod (m/f/n), broj (s/p), oblici bez dijakritika]. Upit je pojam u nominativu
 * ("nadzor poslodavca", ne "nadzora poslodavca"): trazilice registara ne svode genitiv na osnovni oblik. Samo rjecnik struke;
 * nepoznata imenica ostavlja skupinu netaknutom (bolje odrezan genitiv nego izmisljen oblik).
 */
const NOUN_FORMS: Array<[string, 'm' | 'f' | 'n', 's' | 'p', string[]]> = [
  ['mreže', 'f', 'p', ['mreze', 'mreza', 'mrezama', 'mrezi']], ['nadzor', 'm', 's', ['nadzor', 'nadzora', 'nadzoru', 'nadzorom']],
  ['poslodavac', 'm', 's', ['poslodavac', 'poslodavca', 'poslodavcu', 'poslodavcem']], ['zaposlenici', 'm', 'p', ['zaposlenici', 'zaposlenika', 'zaposlenicima']],
  ['marketing', 'm', 's', ['marketing', 'marketinga', 'marketingu', 'marketingom']], ['poduzeća', 'n', 'p', ['poduzeca', 'poduzecima', 'poduzece']],
  ['sadržaj', 'm', 's', ['sadrzaj', 'sadrzaja', 'sadrzaju', 'sadrzajem']], ['birači', 'm', 'p', ['biraca', 'biracima']],
  ['pravo', 'n', 's', ['pravo', 'prava', 'pravu', 'pravom']], ['županija', 'f', 's', ['zupanija', 'zupanije', 'zupaniji', 'zupaniju', 'zupanijom']],
  ['angažman', 'm', 's', ['angazman', 'angazmana', 'angazmanu', 'angazmanom']], ['izbori', 'm', 'p', ['izbori', 'izbora', 'izborima']],
  ['participacija', 'f', 's', ['participacija', 'participacije', 'participaciji', 'participacijom', 'participaciju']], ['mnijenje', 'n', 's', ['mnijenje', 'mnijenja', 'mnijenju']],
  ['politika', 'f', 's', ['politika', 'politike', 'politici', 'politikom', 'politiku']], ['komunikacija', 'f', 's', ['komunikacija', 'komunikacije', 'komunikaciji', 'komunikacijom', 'komunikaciju']],
  ['kampanja', 'f', 's', ['kampanja', 'kampanje', 'kampanji', 'kampanjom', 'kampanju']], ['zaštita', 'f', 's', ['zastita', 'zastite', 'zastiti', 'zastitom', 'zastitu']],
  ['podaci', 'm', 'p', ['podaci', 'podataka', 'podacima']], ['obrada', 'f', 's', ['obrada', 'obrade', 'obradi', 'obradom', 'obradu']],
  ['privatnost', 'f', 's', ['privatnost', 'privatnosti', 'privatnoscu']], ['odgovornost', 'f', 's', ['odgovornost', 'odgovornosti', 'odgovornoscu']],
  ['inflacija', 'f', 's', ['inflacija', 'inflacije', 'inflaciji', 'inflacijom', 'inflaciju']], ['potrošnja', 'f', 's', ['potrosnja', 'potrosnje', 'potrosnji', 'potrosnjom', 'potrosnju']],
  ['kućanstva', 'n', 'p', ['kucanstva', 'kucanstvima', 'kucanstvo']], ['tržište', 'n', 's', ['trziste', 'trzista', 'trzistu', 'trzistem']],
  ['mladi', 'm', 'p', ['mladi', 'mladih', 'mladima']], ['građani', 'm', 'p', ['gradjani', 'gradjana', 'gradjanima']],
  ['stranke', 'f', 'p', ['stranke', 'stranaka', 'strankama']], ['mediji', 'm', 'p', ['mediji', 'medija', 'medijima']],
  ['sustav', 'm', 's', ['sustav', 'sustava', 'sustavu', 'sustavom']], ['zakon', 'm', 's', ['zakon', 'zakona', 'zakonu', 'zakonom']],
  ['izlaznost', 'f', 's', ['izlaznost', 'izlaznosti', 'izlaznoscu']], ['hrvatska', 'f', 's', ['hrvatskoj']], ['uredba', 'f', 's', ['uredba', 'uredbe', 'uredbi', 'uredbom', 'uredbu']], ['alati', 'm', 'p', ['alati', 'alata', 'alatima']], ['novine', 'f', 'p', ['novine', 'novina', 'novinama']],
]
/** Nastavci pridjevskih oblika zavisnih padeza (svedeno): odrezuju se do osnove pridjeva. */
const ADJ_ENDING = /(?:oga|ega|ome|emu|omu|og|eg|om|em|oj|ej|ih|ima|im)$/
const ADJ_NOM: Record<string, string> = { 'm-s': 'i', 'f-s': 'a', 'n-s': 'o', 'm-p': 'i', 'f-p': 'e', 'n-p': 'a' }
const nounIndex = (() => {
  const m = new Map<string, [string, 'm' | 'f' | 'n', 's' | 'p']>()
  for (const [nom, g, n, forms] of NOUN_FORMS) { m.set(foldDiacritics(nom), [nom, g, n]); for (const f of forms) m.set(f, [nom, g, n]) }
  return m
})()

/**
 * Prva imenicka skupina (pridjevi + imenica) u nominativu: "digitalnog marketinga" -> "digitalni marketing",
 * "društvenih mreža" -> "društvene mreže", "hrvatskom pravu" -> "hrvatsko pravo". Zavisni genitiv iza glavne imenice ostaje
 * ("nadzor poslodavca"), kratica (GDPR) i "zakon o radu" ostaju. Skupina bez poznate imenice ostaje netaknuta.
 */
export function nominativeGroup(tokens: string[]): string[] {
  const out: string[] = []
  let i = 0
  while (i < tokens.length) {
    let j = i
    while (j < tokens.length && !nounIndex.has(foldDiacritics(tokens[j]))) j += 1
    if (j >= tokens.length) { out.push(...tokens.slice(i)); break }
    const [nom, gender, number] = nounIndex.get(foldDiacritics(tokens[j]))!
    // Pridjevi su rijeci izmedu pocetka skupine i imenice (ne kratice).
    for (let k = i; k < j; k += 1) {
      const t = tokens[k]
      const f = foldDiacritics(t)
      // Akuzativ zenskog roda ("drustvenu participaciju") slijedi imenicu.
      if (gender === 'f' && number === 's' && f.length >= 5 && f.endsWith('u') && /^[\p{L}-]+$/u.test(t)) { out.push(`${t.slice(0, -1)}a`); continue }
      if (!/^[\p{L}-]+$/u.test(t) || !ADJ_ENDING.test(f) || f.length < 5) { out.push(t); continue }
      const stem = t.replace(new RegExp(ADJ_ENDING.source, 'u'), '')
      out.push(`${stem}${ADJ_NOM[`${gender}-${number}`]}`)
    }
    out.push(nom)
    // Ostatak (zavisni genitiv) ostaje. Sljedeca skupina u instrumentalu ili lokativu ("... politickim angazmanom mladih")
    // je usporedni pojam, ne dopuna imenice, pa i ona ide u nominativ.
    const rest = tokens.slice(j + 1)
    out.push(...(rest.length && /(?:im|om|oj)$/.test(foldDiacritics(rest[0])) ? nominativeGroup(rest) : rest))
    break
  }
  return out
}

/** Atom upita u nominativu (osnovni oblik imenice i pridjeva), uz svodenje na -izam. */
function lemmatizeAtom(atom: string): string {
  return nominativeGroup(atom.split(' ')).map(lemmaGuess).join(' ')
}

/** Skupine kao nizovi (rijeci razmaknute), redom pojavljivanja: atomi upita. */
function phraseAtoms(text: string): string[] {
  return topicPhrases(text).map((chunk) => chunk.join(' '))
}

/** Engleski pojmovi iz rjecnika: samo ono sto se pouzdano prepoznaje, redom pojavljivanja. */
export function englishTerms(text: string): string[] {
  const folded = foldDiacritics(text)
  const found: Array<{ at: number; en: string }> = []
  const covered: Array<[number, number]> = []
  for (const [re, en] of [...BIGRAMS, ...QUERY_BIGRAMS]) {
    // Svako pojavljivanje (tema i pitanje): drugo pojavljivanje istog pojma inace padne na opcu rijecnicku rijec ("firms").
    const all = new RegExp(re.source, 'g')
    for (let m = all.exec(folded); m; m = all.exec(folded)) { found.push({ at: m.index, en }); covered.push([m.index, m.index + m[0].length]) }
  }
  const re = /[a-z0-9]+/g
  for (let m = re.exec(folded); m; m = re.exec(folded)) {
    const f = m[0]
    if (f.length < 4 || HR_STOP.has(f) || covered.some(([a, b]) => m!.index >= a && m!.index < b)) continue
    const hit = GLOSSARY.find(([root]) => f.startsWith(root))
    // Rijec koju vec nosi pronadeni visecrijecni pojam ("marketing" uz "digital marketing") ne ide kao zaseban pojam.
    if (hit && !found.some((x) => x.en.includes(' ') && x.en.toLowerCase().split(/\s+/).includes(hit[1].toLowerCase()))) found.push({ at: m.index, en: hit[1] })
  }
  const out: string[] = []
  for (const { en } of found.sort((a, b) => a.at - b.at)) if (!out.includes(en)) out.push(en)
  return out
}

function combine(terms: string[], max: number, maxWords = 8, phrases = false): string[] {
  const out: string[] = []
  const wordsIn = (q: string) => q.split(/\s+/).length
  const push = (parts: string[]) => {
    const q = parts.join(' ').trim()
    const n = wordsIn(q)
    // Vise rijeci samo kad su to visecrijecni pojmovi ("common foreign and security policy"), najvise tri pojma.
    if (n >= 2 && (n <= 5 || (parts.length <= 3 && n <= maxWords)) && !out.includes(q)) out.push(q)
  }
  if (terms.length < 2) return terms.length ? [terms[0]] : []
  // Visecrijecni glavni pojam (imenicka skupina) je i sam upit: najprije on, pa spojevi s drugim skupinama.
  const head = terms[0]
  if (phrases && wordsIn(head) >= 2) push([head])
  push(terms.slice(0, Math.min(4, terms.length)))
  for (let i = 1; i < terms.length && out.length < max; i += 1) push([head, terms[i]])
  if (terms.length > 3) push([terms[0], terms[1], terms[terms.length - 1]])
  if (terms.length > 4) push(terms.slice(1, 5))
  if (phrases) for (const t of terms.slice(1)) if (wordsIn(t) >= 2) push([t])
  return out.slice(0, max)
}

export interface BuiltQueries { hr: string[]; en: string[] }

/** Kratki kljucni upiti iz teme i pitanja. Deterministicki; nikad cijela recenica. */
export function buildQueries(input: { topic: string; researchQuestion?: string; maxHr?: number; maxEn?: number }): BuiltQueries {
  const maxHr = input.maxHr ?? 4
  const maxEn = input.maxEn ?? 3
  // Atomi upita su imenicke skupine (topicPhrases), ne pojedinacne rijeci: upit ne spaja pridjev jedne skupine s imenicom druge.
  const hrTerms = phraseAtoms(input.topic)
  const topicTokens = new Set(hrTerms.flatMap((a) => a.split(' ').map((t) => foldDiacritics(t))))
  // Pitanje dodaje samo skupine kojih tema nema: skupina ciji su pojmovi (po korijenu, pridjevski oblici ne racunaju) vec u temi otpada.
  const inTopic = (t: string) => { const f = foldDiacritics(t); return topicTokens.has(f) || [...topicTokens].some((x) => x.slice(0, 5) === f.slice(0, 5) && Math.min(x.length, f.length) >= 5) }
  const rqTerms = phraseAtoms(input.researchQuestion ?? '').filter((a) => !a.split(' ').filter((t) => !isAdjectiveForm(foldDiacritics(t))).every(inTopic)).map(lemmatizeAtom)
  const lemma = hrTerms.map(lemmatizeAtom)
  const base = combine(lemma, maxHr, 6, true)
  const withQuestion = rqTerms.length ? combine([lemma[0] ?? '', ...rqTerms.slice(0, 3)].filter(Boolean), 2, 6, true) : []
  const hr: string[] = []
  for (const q of [...base.slice(0, 2), ...withQuestion, ...base.slice(2)]) {
    if (!hr.some((x) => foldDiacritics(x) === foldDiacritics(q))) hr.push(q)
    if (hr.length >= maxHr) break
  }
  const enTerms = englishTerms(`${input.topic} ${input.researchQuestion ?? ''}`)
  const en = combine(enTerms, maxEn)
  return { hr, en }
}

/** Temeljni pojam teme (prvi pojam, hrvatski i engleski par): za jamstvo mjesta temeljnim radovima o pojmu. */
export function coreConcept(topic: string): { hr: string | null; en: string | null } {
  const hr = contentTerms(topic)[0]
  const en = englishTerms(topic)[0]
  return { hr: hr ? lemmaGuess(hr) : null, en: en ?? null }
}
