// Port `katedra-lite/scripts/provjeri_sazetak.py` (kvar 30): sazetak protiv rada, stoji li jos ono sto pise na prvoj stranici.
// Strojno se provjeravaju CINJENICE O RADU koje sazetak iznosi: koliko rad ima poglavlja ("u sest poglavlja" naspram osam
// naslova), pojavljuju li se u tijelu pojmovi i brojke iz sazetka, ima li svaka tvrdnja parnjaka u zakljucku, je li sazetak
// deskriptivan ili je niz brojki. Proturjecje se strojno NE moze utvrditi: uz nalaze ide paritetna tablica "za oko".
// Svi nalazi su SIGNAL (zaseban dokaz ili sluzbeno pravilo mora ih podici u HARD).
//
// Ulaz je markdown (`# ` = naslov razine 1) ili redovi sekcija rukopisa; .docx cita Lekta.

import { py, pyRound, sentences, words } from '../style/text'
import { asciiFold, cut, fixed, plen, sortedStrings, type QualityFinding } from '../numbers/common'

// Uz "Sažetak" i "Sažetak i ključne riječi" i "Sažetci na francuskome, hrvatskome i engleskome jeziku" (UNIZD, profil unizd-francuski-diplomski).
export const NASLOV_SAZETAK = py(String.raw`^sa[žz]et(?:ak|ci)(?:\s+na\s+[\p{L}, ]{3,90})?(\s+i\s+klju[čc]ne\s+rije[čc]i)?\s*:?\s*$`, 'i')
export const KLJUCNE = py(String.raw`^klju[čc]ne\s+rije[čc]i\s*:?`, 'i')
const ZAVRSNI_APARAT = py(
  String.raw`^(literatura|popis\s+(literature|tablica|grafikona|slika|prikaza|ilustracija)|prilog|prilozi|summary|abstract|životopis|sadr[žz]aj|izjava|sa[žz]et(?:ak|ci))`,
  'i',
)
const ZAKLJUCAK = py(String.raw`^\d*\.?\s*zaklju[čc]`, 'i')

const BROJEVI: Record<string, number> = {
  jedan: 1, jedno: 1, jednu: 1, dva: 2, dvije: 2, tri: 3, 'četiri': 4, pet: 5, 'šest': 6, sedam: 7, osam: 8, devet: 9, deset: 10, jedanaest: 11, dvanaest: 12,
  trinaest: 13, 'četrnaest': 14, petnaest: 15, 'šesnaest': 16, sedamnaest: 17, osamnaest: 18, devetnaest: 19, dvadeset: 20,
}
const CJELINA = String.raw`(poglavlj\w*|cjelin\w*|dijel\w*|dio|odjelj\w*|potpoglavlj\w*)`

export const STOP = new Set(
  `i ili te pa ali no nego već da se je su bio bila bilo biti nije nisu kao koji koja koje
kojih kojim kojoj kojega što tko gdje kada dok jer zbog radi prema preko kroz uz bez
od do na za po pri sa s u o iz nad pod među ovaj ova ovo taj ta to onaj ona ono svaki
svaka svako sve svi sva neki neka neko ovdje ondje tako takva takvo više manje vrlo
samo tek još ipak dakle time ovim tim njihov njezin njegov ovoga toga rada radu
analizira analiza polazi zaključuje izlaže prikazuje razmatra pokazuje
esej eseja eseju članak članka rad`.split(/\s+/u),
)
export const META_SAZETKA = new Set(['argument', 'argumenta', 'argumentu', 'pravilu', 'pravilom', 'sažetak', 'sažetku', 'zaključuje', 'polazi'])
export const KORIJEN = 5

/** Redak dokumenta: tekst, je li naslov razine 1 i je li naslov bilo koje razine. */
export interface DocRow {
  t: string
  h1: boolean
  naslov: boolean
}

export function rowsFromMarkdown(text: string): DocRow[] {
  const rows: DocRow[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim()
    if (!t) continue
    rows.push({ t: t.replace(/^#+\s*/u, ''), h1: t.startsWith('# '), naslov: t.startsWith('#') })
  }
  return rows
}

/** Sekcije rukopisa (naslov + tekst odlomaka odvojenih praznim retkom) u redove dokumenta. */
export function rowsFromSections(sections: ReadonlyArray<{ title: string; text: string }>): DocRow[] {
  const rows: DocRow[] = []
  for (const s of sections) {
    rows.push({ t: s.title.trim(), h1: true, naslov: true })
    for (const p of s.text.split(/\n+/u)) if (p.trim()) rows.push({ t: p.trim(), h1: false, naslov: false })
  }
  return rows
}

export interface ReadPaper {
  redci: DocRow[]
  sazetak: string[]
  kljucne: string[]
  naslovi: string[]
  tijelo: Array<[string, string]>
  zakljucak: string[]
}

const stripKeyword = (k: string): string => k.replace(/^[ .;]+|[ .;]+$/gu, '')

/** `procitaj`: sazetak i kljucne rijeci, naslovi razine 1 tijela, tijelo i zakljucak. */
export function readPaper(redci: DocRow[]): ReadPaper {
  let sazetak: string[] = []
  let kljucne: string[] = []
  for (let i = 0; i < redci.length; i++) {
    if (!NASLOV_SAZETAK.test(redci[i].t)) continue
    sazetak = []
    for (const r2 of redci.slice(i + 1)) {
      if (KLJUCNE.test(r2.t)) {
        kljucne = r2.t.replace(KLJUCNE, '').split(',').map(stripKeyword).filter(Boolean)
        break
      }
      if (r2.naslov || NASLOV_SAZETAK.test(r2.t)) break
      sazetak.push(r2.t)
    }
    break
  }
  const naslovi = redci.filter((r) => r.h1 && !ZAVRSNI_APARAT.test(r.t)).map((r) => r.t)
  const tijelo: Array<[string, string]> = []
  const zakljucak: string[] = []
  let uTijelu = false
  let uZakljucku = false
  let tekuce = ''
  for (const r of redci) {
    if (r.h1) {
      if (ZAVRSNI_APARAT.test(r.t)) {
        uTijelu = false
        uZakljucku = false
        tekuce = ''
        continue
      }
      uTijelu = true
      tekuce = r.t
      uZakljucku = ZAKLJUCAK.test(r.t)
      continue
    }
    if (uTijelu) {
      tijelo.push([r.t, tekuce])
      if (uZakljucku) zakljucak.push(r.t)
    }
  }
  return { redci, sazetak, kljucne, naslovi, tijelo, zakljucak }
}

const TOKENS = /[0-9A-Za-zČĆŽŠĐčćžšđ]+/gu

/** Grubo korjenovanje: hrvatski nastavci se mijenjaju, pocetak rijeci ne. */
export function stems(tekst: string, minDuljina = 5): Set<string> {
  const out = new Set<string>()
  for (const w of tekst.toLowerCase().match(TOKENS) ?? []) {
    if (STOP.has(w) || plen(w) < minDuljina) continue
    out.add(Array.from(asciiFold(w)).slice(0, KORIJEN).join(''))
  }
  return out
}

/** Je li pojam (i viserijecni) prisutan u tijelu rada; kratke rijeci traze doslovan pogodak s najvise tri znaka nastavka. */
export function mentioned(pojam: string, tijeloTekst: string, tijeloKorijeni: Set<string>): boolean {
  const znacajne = (pojam.match(TOKENS) ?? ([] as string[])).filter((w) => !STOP.has(w.toLowerCase()))
  if (!znacajne.length) return true
  for (const w of znacajne) {
    if (plen(w) >= 5) {
      if (tijeloKorijeni.has(Array.from(asciiFold(w.toLowerCase())).slice(0, KORIJEN).join(''))) continue
      return false
    }
    if (py(String.raw`\b${w}\w{0,3}\b`, 'i').test(tijeloTekst)) continue
    return false
  }
  return true
}

/** Brojke iz teksta, bez godina i rednih brojeva poglavlja. */
export function numbersIn(tekst: string): Set<string> {
  const out = new Set<string>()
  for (const m of tekst.matchAll(py(String.raw`\b\d[\d.,]*\s*(?:%|posto|milijun\w*|milijard\w*|tisuć\w*)?`, 'g'))) {
    const s = m[0].trim()
    const gol = s.replace(/[^\d.,]/gu, '').replace(/^[.,]+|[.,]+$/gu, '')
    if (!gol) continue
    if (/^(1[89]|20)\d{2}$/u.test(gol)) continue
    if (plen(gol) <= 1) continue
    out.add(gol)
  }
  return out
}

const SPOJNICA = py(String.raw`,\s+(?=(?:uz|a|ali|premda|dok|iako|no|pri\s+čemu|te)\b)`, 'i')
const nonSpace = (s: string): number => (s.match(/\S+/gu) ?? []).length

/** Duga recenica sazetka nosi vise tvrdnji; svaka trazi svoje mjesto u radu. */
export function claimsOf(recenica: string, pragRijeci = 22): string[] {
  const out = [recenica]
  if (nonSpace(recenica) < pragRijeci) return out
  const dijelovi = recenica.split(SPOJNICA).map((d) => d.trim()).filter(Boolean)
  if (dijelovi.length > 1) for (const d of dijelovi) if (nonSpace(d) >= 5) out.push(d)
  return out
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n / a.size
}

export interface SummaryFinding {
  vrsta: string
  poruka: string
  detalj?: string
}

export interface SummaryPair {
  sazetak: string
  tijelo: Array<{ tekst: string; poglavlje: string; poklapanje: number }>
}

export interface SummaryReport {
  /** Postavljeno kad sazetak nije nadjen: provjera NIJE izvedena (nije zeleno). */
  greska?: string
  poglavlja: number
  naslovi: string[]
  rijeci_sazetka: number
  kljucne_rijeci: string[]
  nalazi: SummaryFinding[]
  obavijesti: string[]
  parovi: SummaryPair[]
  findings: QualityFinding[]
}

export function checkSummary(input: string | DocRow[]): SummaryReport {
  const paper = readPaper(typeof input === 'string' ? rowsFromMarkdown(input) : input)
  const { sazetak, kljucne, naslovi, tijelo, zakljucak } = paper
  const nalazi: SummaryFinding[] = []
  const obavijesti: string[] = []
  if (!sazetak.length) {
    const greska = 'ne nalazim sažetak — traži se odlomak pod naslovom „Sažetak” ili „Sažetak i ključne riječi”'
    return {
      greska,
      poglavlja: 0,
      naslovi: [],
      rijeci_sazetka: 0,
      kljucne_rijeci: [],
      nalazi,
      obavijesti,
      parovi: [],
      findings: [{ id: 'sazetak-nije-nadjen', check: 'provjeri_sazetak', level: 'SIGNAL', severity: 'upozorenje', message: greska }],
    }
  }
  const sTekst = sazetak.join(' ')
  const tokeni = sTekst.match(/\S+/gu) ?? []
  const brojcani = tokeni.filter((t) => /\d/u.test(t) && !/^\(?\d{4}\.?\)?[,.;]?$/u.test(t))
  const udioBroj = tokeni.length ? pyRound(brojcani.length / tokeni.length, 3) : 0
  if (udioBroj > 0.06) {
    nalazi.push({
      vrsta: 'vrsta sažetka',
      poruka:
        `sažetak je STRUKTURIRAN, ne deskriptivan: ${fixed(udioBroj * 100, 0)} % tokena nosi brojku (${brojcani.length} od ${tokeni.length}). ` +
        'Sažetak diplomskog opisuje o čemu je rad; rezultati idu u JEDNU rečenicu na kraju, ne kroz cijeli odlomak. Ako fakultet traži strukturirani sažetak (IMRAD), zanemari.',
    })
  } else if (udioBroj > 0.03) {
    obavijesti.push(`udio brojčanih tokena u sažetku: ${fixed(udioBroj * 100, 0)} % — na granici deskriptivnog i strukturiranog`)
  }
  const tTekst = [...tijelo.map((x) => x[0]), ...naslovi].join(' ')
  const tKor = stems(tTekst)

  // 1. STRUKTURA
  const stvarno = naslovi.length
  for (const m of sTekst.matchAll(py(String.raw`\b(\d{1,2}|[a-zšđčćž]+)\s+${CJELINA}`, 'gi'))) {
    const rijec = m[1].toLowerCase()
    const n = /^\d+$/u.test(rijec) ? Number(rijec) : BROJEVI[rijec]
    if (n === undefined) continue
    const pojam = m[2].toLowerCase()
    if (!pojam.startsWith('poglavlj') && !pojam.startsWith('potpoglavlj')) continue
    if (n !== stvarno) {
      nalazi.push({ vrsta: 'struktura', poruka: `sažetak tvrdi „${m[0]}”, a rad ima ${stvarno} naslova prve razine`, detalj: naslovi.join(' · ') })
    }
  }

  // 2. POJMOVI iz sazetka kojih u tijelu nema (prag duljine sedam znakova)
  const primjeri: string[] = []
  for (const w of sTekst.match(/[A-Za-zČĆŽŠĐčćžšđ]{7,}/gu) ?? []) {
    if (STOP.has(w.toLowerCase()) || META_SAZETKA.has(w.toLowerCase())) continue
    if (!mentioned(w, tTekst, tKor)) primjeri.push(w)
  }
  if (primjeri.length) {
    nalazi.push({
      vrsta: 'pojam',
      poruka: `${new Set(primjeri).size} pojmova iz sažetka ne pojavljuje se u tijelu`,
      detalj: sortedStrings(new Set(primjeri)).slice(0, 12).join(', '),
    })
  }

  // 3. BROJKE iz sazetka kojih u tijelu nema
  const sBr = numbersIn(sTekst)
  const tBr = numbersIn(tTekst)
  const visak = sortedStrings(Array.from(sBr).filter((b) => !tBr.has(b)))
  if (visak.length) nalazi.push({ vrsta: 'brojka', poruka: 'brojka iz sažetka ne pojavljuje se u tijelu rada', detalj: visak.join(', ') })

  // 4. KLJUCNE RIJECI kojih u tijelu nema
  const bezPotvrde = kljucne.filter((k) => !mentioned(k, tTekst, tKor))
  if (bezPotvrde.length) nalazi.push({ vrsta: 'ključne riječi', poruka: 'ključna riječ ne pojavljuje se u tijelu rada', detalj: bezPotvrde.join(', ') })

  // 5. SAZETAK <-> ZAKLJUCAK: nalaz bez parnjaka
  const zKor = stems(zakljucak.join(' '))
  const bezParnjaka: string[] = []
  if (zakljucak.length) {
    for (const r of sentences(sTekst)) {
      const k = stems(r)
      if (k.size < 4) continue
      if (overlap(k, zKor) < 0.3) bezParnjaka.push(r)
    }
  } else obavijesti.push('ne nalazim poglavlje zaključka — provjera parnjaka preskočena')
  if (bezParnjaka.length) {
    nalazi.push({ vrsta: 'zaključak', poruka: `${bezParnjaka.length} tvrdnji iz sažetka nema parnjaka u zaključku`, detalj: bezParnjaka.slice(0, 4).map((r) => cut(r, 110)).join(' || ') })
  }

  // 6. paritetna tablica za rucnu potvrdu: dva najbliza mjesta, ne jedno
  const tRecenice: Array<[string, string, Set<string>]> = []
  for (const [odl, pog] of tijelo) for (const rec of sentences(odl)) tRecenice.push([rec, pog, stems(rec)])
  const parovi: SummaryPair[] = []
  const vidjeno = new Set<string>()
  for (const recenica of sentences(sTekst)) {
    for (const r of claimsOf(recenica)) {
      if (vidjeno.has(r)) continue
      vidjeno.add(r)
      const k = stems(r)
      if (k.size < 4) continue
      const rangirano = tRecenice
        .map(([tr, pog, tk]) => [overlap(k, tk), tr, pog] as const)
        .sort((a, b) => b[0] - a[0])
        .slice(0, 2)
      parovi.push({ sazetak: r, tijelo: rangirano.map(([pk, tr, pog]) => ({ tekst: tr, poglavlje: pog, poklapanje: pyRound(pk, 2) })) })
    }
  }

  const findings: QualityFinding[] = nalazi.map((n) => ({
    id: `sazetak-${n.vrsta.replaceAll(' ', '-')}`,
    check: 'provjeri_sazetak',
    level: 'SIGNAL',
    severity: 'upozorenje',
    message: n.poruka,
    excerpt: n.detalj ? cut(n.detalj, 220) : undefined,
  }))
  return {
    poglavlja: stvarno,
    naslovi,
    rijeci_sazetka: words(sTekst).length,
    kljucne_rijeci: kljucne,
    nalazi,
    obavijesti,
    parovi,
    findings,
  }
}
