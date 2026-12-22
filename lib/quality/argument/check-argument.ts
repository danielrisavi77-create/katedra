// Port `katedra-lite/scripts/check_argument.py` (+ `argument_methodology.py`): razina argumenta, ne forma. Mjeri sedam dimenzija:
// teza, zakljucak zatvara krug, istrazivacko pitanje, proporcije, vlastiti doprinos, deskriptivnost, citatna gustoca.
// SVE JE HEURISTIKA: kandidati i brojke, ne presuda. Zato je svaki nalaz SIGNAL (rubrika/napredak je SIGNAL po `prioriteti.md`).
//
// Ulaz je markdown rukopis (naslov razine 1 `# ` = Heading 1, `## ` i dublje = nizi naslovi), ne .docx: parsiranje .docx-a je
// posao Lekte. Izlaz ima oblik `arg.json` iz paketa (`dimenzije`, `doprinos`, `deskriptivnost`...), plus `redci` uz svaku
// dimenziju i normalizirane `findings`. Citatna gustoca broji citate dijalekta rada: autor-godina, brojcane ([3], (3), kljucevi
// [@...]) i fusnote.

import { sectionRole } from '../../academic/section-roles'
import { keyGroups, parenthesizedNumbers } from '../../manuscript/citation-keys'
import { footnotePieces, inlineFootnotes } from '../../manuscript/footnote-citations'
import { escapeRegex, IZVOR, NASLOV_LIT, NATPIS, py, pyRound, sentences, withoutFootnoteBodies, words } from '../style/text'
import { bezDijakritika, fixed, plen, STATE_SEVERITY, type QualityFinding, type QualityState } from '../numbers/common'
import { type CitationRef, parseAuthorYear, resolveDialect } from './citations'
import { ADAPTIRANI, ANALITICKI_SIGNALI, NAJAVNI, PITANJE, STOP, TVRDNJSKE, VLASTITI } from './lexicon'
import { resolveMethodology, type MethodologyPolicy } from './methodology'

export const PRE_CHAPTER_TITLE = '(prije prvog poglavlja)'

export interface ArgChapter {
  naslov: string
  odlomci: string[]
  podnaslovi: string[]
  citatiRefs: CitationRef[]
  /** Citati u fusnotama (^[...]); ulaze u `citati`. */
  fusnote?: number
  tekst: string
  rijeci: number
  citati: number
  tipovi_izvora: Record<string, number>
}

export interface ParsedPaper {
  poglavlja: ArgChapter[]
  izvori: string[]
  /** (razina, naslov) za sve naslove ispod razine 1. */
  nizi_naslovi: Array<[number, string]>
}

export interface ArgDimension {
  dimenzija: string
  stanje: QualityState
  brojka: string
  redci: string[]
  nalaz: string
}

export interface ArgumentReport {
  alat: 'check_argument'
  metodologija: { type: string; source: string }
  citiranje: { stil: string; dialect: string; source: string }
  rijeci: number
  poglavlja: Array<{ naslov: string; rijeci: number; citati: number }>
  dimenzije: ArgDimension[]
  kandidati_za_tezu: string[]
  zakljucak: { udio: number; pojmovi: string[]; nedostaju: string[] } | Record<string, never> | null
  proporcije: { medijan?: number; odstupanja?: string[]; metodologija?: string; teorija_udio?: number }
  doprinos: { ukupno: number; vlastiti: number; adaptirani: number; display_expectation: string }
  deskriptivnost: { udio_opisnih?: number; udio_bez_analitickog_signala?: number; odlomaka?: number; signal: string }
  citati: { ukupno?: number; bez_citata?: string[]; tipovi_izvora?: Record<string, number> }
  broj_nalaza: number
  /** Dijelovi izvornika koji se nisu mogli provesti (npr. numericki citatni dijalekt). Preskoceno nikad nije proslo. */
  preskoceno: string[]
  findings: QualityFinding[]
}

export interface ArgumentOptions {
  /** Metodoloski policy; nadjacava `profile.metodologija.type`. */
  methodology?: string
  /** Citatni stil; nadjacava `profile.citiranje.stil`. */
  citationStyle?: string
  profile?: { metodologija?: { type?: string }; citiranje?: { stil?: string } }
}

// ---------------------------------------------------------------- pomocno

function norm(s: unknown): string {
  let t = bezDijakritika(String(s ?? '')).toLowerCase()
  t = t.replace(/^\s*(?:[ivxlc]+|\d+)(?:\.\d+)*\.?\s+/u, ' ')
  return t.replace(/[^a-z0-9]+/gu, ' ').replace(/\s+/gu, ' ').trim()
}

const STOP_N = new Set(STOP.map(norm))
STOP_N.delete('')

const PADEZNI_NASTAVCI = ['ovima', 'evima', 'ima', 'ama', 'ova', 'eva', 'om', 'em', 'a', 'e', 'i', 'u']
const MIN_KORIJEN = 4
const MIN_OSNOVA = 5

function korijen(rijec: string, n = 6): string {
  let r = bezDijakritika(rijec).toLowerCase()
  for (const nastavak of PADEZNI_NASTAVCI) {
    if (r.endsWith(nastavak) && r.length - nastavak.length >= MIN_KORIJEN) {
      r = r.slice(0, -nastavak.length)
      break
    }
  }
  return Array.from(r).slice(0, n).join('')
}

function uzorakSignala(izraz: string): RegExp | null {
  const n = norm(izraz)
  if (!n) return null
  const zadnja = n.split(/\s+/u).filter(Boolean).pop()!
  const rep = plen(zadnja) >= MIN_OSNOVA ? String.raw`\w*` : String.raw`\b`
  return py(String.raw`\b${escapeRegex(n)}${rep}`)
}

const ANALITICKI_UZORCI = ANALITICKI_SIGNALI.map(uzorakSignala).filter((u): u is RegExp => u !== null)

const VLASTITI_KORIJEN = py(String.raw`\bautor\w*\b`, 'i')
const TUDJE_IMENICE = py(
  String.raw`\bautor\w*\s+(?:tim\w*|skupin\w*|kolektiv\w*|grup\w*|projekt\w*|studij\w*|istraživanj\w*|istrazivanj\w*|publikacij\w*)\b`,
  'i',
)
// `(?i:\bautor\w*)\s+[A-ZČĆŽŠĐ]`: korijen neosjetljiv na velicinu slova, vlastito ime iza njega MORA biti veliko slovo.
const TUDJE_IME = py(String.raw`\b[Aa][Uu][Tt][Oo][Rr]\w*\s+[A-ZČĆŽŠĐ]`)

export function isOwnDisplay(red: string): boolean {
  const t = String(red ?? '')
  if (TUDJE_IMENICE.test(t) || TUDJE_IME.test(t)) return false
  if (VLASTITI_KORIJEN.test(t)) return true
  const n = norm(t)
  return VLASTITI.some((v) => n.includes(norm(v)))
}

function isCaption(t: string): boolean {
  const m = NATPIS.exec(t ?? '')
  if (!m) return false
  const ostatak = t.slice(m.index + m[0].length).trim()
  if (!ostatak) return true
  const c = Array.from(ostatak)[0]
  return c !== c.toLowerCase() || /\d/u.test(c) || '„"\''.includes(c)
}

const pogl = (n: number): string => (n % 10 === 1 && n % 100 !== 11 ? `${n} poglavlje` : `${n} poglavlja`)

const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - plen(s)))
const lpad = (s: string, n: number): string => ' '.repeat(Math.max(0, n - plen(s))) + s
const head = (s: string, n: number): string => Array.from(s).slice(0, n).join('')

function median(xs: number[]): number {
  const a = [...xs].sort((x, y) => x - y)
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

function isLiterature(naslov: string): boolean {
  return (
    NASLOV_LIT.test(naslov) ||
    norm(naslov).startsWith('popis izvora') ||
    ['popis izvora', 'popis literature', 'literatura', 'bibliografija', 'popis tablica', 'popis slika', 'popis grafikona', 'prilog', 'prilozi', 'sazetak', 'summary', 'abstract', 'zivotopis', 'sadrzaj'].some((p) => norm(naslov).startsWith(p))
  )
}

// ------------------------------------------------------------- citanje rada

const SQUARE_CITATION = /\[(\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*)(?:,\s*(?:str|p|pp)\.[^\]]*)?\]/g

/** Citati odlomka u brojčanom ili pravnom dijalektu. Ključ izvora ([@...]) je citat prije izvoza u svakom dijalektu. */
function dialectCitations(t: string, dialect: string): number {
  const keys = keyGroups(t, []).length
  const square = Array.from(t.matchAll(SQUARE_CITATION)).filter((m) => !/(?:^|\D)0(?:\D|$)/.test(m[1])).length
  if (dialect === 'ieee') return keys + square
  if (dialect === 'vancouver') return keys + square + parenthesizedNumbers(t).length
  return keys + (t.match(/\^\[/g) ?? []).length + (t.match(/\[\^[^\]\n]+\](?!:)/g) ?? []).length + parseAuthorYear(withoutFootnoteBodies(t)).length
}

/** Dio s vlastitim nalazima ili zaključkom ne mora citirati: tvrdnje su autorove (isto kao PLAN GATE i pokrivenost). */
const OWN_FINDINGS: ReadonlySet<string> = new Set(['rezultati', 'zakljucak'])
const citesNothingByRole = (naslov: string): boolean => norm(naslov).includes('zakljuc') || OWN_FINDINGS.has(sectionRole(naslov))


/** `poglavlja(put, stil)`: Heading 1 = poglavlje; proza, izvori prikaza i nizi naslovi iz markdowna. */
export function parseArgumentPaper(markdown: string, citationStyle = 'autor-godina'): ParsedPaper {
  const dialect = resolveDialect(citationStyle)
  const pog: ArgChapter[] = [{ naslov: PRE_CHAPTER_TITLE, odlomci: [], podnaslovi: [], citatiRefs: [], tekst: '', rijeci: 0, citati: 0, tipovi_izvora: {} }]
  const izvori: string[] = []
  const nizi: Array<[number, string]> = []
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const t = raw.trim()
    if (!t) continue
    if (t.startsWith('|')) {
      if (!/^\|[\s:|-]+\|$/u.test(t)) for (const c of t.replace(/^\|+|\|+$/gu, '').split('|')) if (IZVOR.test(c.trim())) izvori.push(c.trim())
      continue
    }
    const h = /^(#{1,6})\s+(\S.*)$/u.exec(t)
    if (h) {
      const razina = h[1].length
      const naslov = h[2].trim()
      if (razina === 1) pog.push({ naslov, odlomci: [], podnaslovi: [], citatiRefs: [], tekst: '', rijeci: 0, citati: 0, tipovi_izvora: {} })
      else {
        pog[pog.length - 1].podnaslovi.push(naslov)
        nizi.push([razina, naslov])
      }
      continue
    }
    if (IZVOR.test(t)) {
      izvori.push(t)
      continue
    }
    if (isCaption(t)) continue
    if (plen(t) < 40 && !/[.!?]$/u.test(t)) continue
    const cur = pog[pog.length - 1]
    cur.odlomci.push(t)
    if (dialect === 'author-year') {
      // Fusnotni citat ^[Prezime, Naslov, godina] je citat kao i zagradni; tijelo bilješke ne broji se dvaput.
      cur.citatiRefs.push(...parseAuthorYear(withoutFootnoteBodies(t)))
      cur.fusnote = (cur.fusnote ?? 0) + inlineFootnotes(t).flatMap(footnotePieces).filter((piece) => piece.legalLike || piece.years.length > 0).length + keyGroups(t, []).length
    } else cur.fusnote = (cur.fusnote ?? 0) + dialectCitations(t, dialect)
  }
  if (pog.length > 1 && !pog[0].odlomci.length) pog.shift()
  for (const p of pog) {
    p.tekst = p.odlomci.join(' ')
    p.rijeci = words(p.tekst).length
    p.citati = p.citatiRefs.length + (p.fusnote ?? 0)
    for (const r of p.citatiRefs) if (r.source_type !== 'unknown') p.tipovi_izvora[r.source_type] = (p.tipovi_izvora[r.source_type] ?? 0) + 1
  }
  return { poglavlja: pog, izvori, nizi_naslovi: nizi }
}

// ------------------------------------------------------------------ mjerenja

class Ocjena {
  dim: ArgDimension[] = []
  dodaj(dimenzija: string, stanje: QualityState, brojka: string, redci: string[] = [], nalaz = ''): void {
    this.dim.push({ dimenzija, stanje, brojka, redci, nalaz })
  }
  get nalazi(): ArgDimension[] {
    return this.dim.filter((d) => d.stanje !== 'ok')
  }
}

function uvodNaKrivojRazini(nizi: Array<[number, string]>): [number, string] | null {
  for (const [razina, t] of nizi) if (/\buvod/u.test(norm(t))) return [razina, t]
  return null
}

function dimTeza(oc: Ocjena, uvod: ArgChapter | undefined, nizi: Array<[number, string]>): string[] {
  if (!uvod) {
    const krivi = uvodNaKrivojRazini(nizi)
    if (krivi) {
      const [razina, t] = krivi
      oc.dodaj(
        'teza',
        'greska',
        `„${t}” je na razini ${razina}, ne 1`,
        [`Naslov „${t}” postoji, ali kao Heading ${razina}; poglavljem se broji samo Heading 1.`, 'Ovo NIJE nalaz o tezi — dok je razina naslova kriva, teza se ne mjeri. Postavi naslov na Heading 1 i pokreni ponovno.'],
        'razina naslova, ne argument',
      )
      return []
    }
    oc.dodaj('teza', 'greska', 'nema uvoda', ['Uvod nije prepoznat (nema Heading 1 čiji naslov sadrži „uvod").'], 'bez uvoda se teza ne može ni tražiti')
    return []
  }
  const kandidati: Array<[string, string[]]> = []
  for (const r of sentences(uvod.tekst)) {
    const n = ` ${norm(r)} `
    const imaTvrdnju = TVRDNJSKE.some((v) => n.includes(` ${norm(v)} `))
    const najava = NAJAVNI.some((v) => n.includes(norm(v)))
    if (imaTvrdnju && !najava && words(r).length >= 8) kandidati.push([r, TVRDNJSKE.filter((v) => n.includes(` ${norm(v)} `))])
  }
  if (!kandidati.length) {
    oc.dodaj(
      'teza',
      'greska',
      '0 kandidata',
      [
        'U uvodu nema nijedne rečenice koja iznosi tvrdnju s obrazloženjem.',
        'Sve prepoznate rečenice ili najavljuju sadržaj rada („u ovom radu se analizira") ili ne nose vezno sredstvo tvrdnje.',
        'Provjeri ručno: teza mora biti rečenica s kojom se netko može ne složiti.',
      ],
      'nema kandidata za tezu u uvodu',
    )
  } else {
    const redci = ['KANDIDATI za tezu (nisu presuda — potvrdi ili odbaci ručno):']
    for (const [r, veze] of kandidati.slice(0, 3)) {
      redci.push(`  „${head(r, 150)}${plen(r) > 150 ? '…' : ''}"`)
      redci.push(`     veza: ${veze.slice(0, 3).join(', ')}`)
    }
    if (kandidati.length > 3) redci.push(`  … i još ${kandidati.length - 3} kandidata`)
    oc.dodaj('teza', 'ok', `${kandidati.length} kandidata`, redci)
  }
  return kandidati.map((k) => k[0])
}

type ClosingCircle = { udio: number; pojmovi: string[]; nedostaju: string[] }

function dimZakljucak(oc: Ocjena, uvod: ArgChapter | undefined, zakljucak: ArgChapter | undefined, nizi: Array<[number, string]>): ClosingCircle | Record<string, never> | null {
  const krivi = uvodNaKrivojRazini(nizi)
  if (!uvod && krivi) {
    const [razina, t] = krivi
    oc.dodaj(
      'zaključak zatvara krug',
      'greska',
      `„${t}” je na razini ${razina}, ne 1`,
      [`Isti uzrok kao gore: naslov „${t}” je Heading ${razina}.`, 'Preklapanje uvod↔zaključak ne mjeri se dok se uvod ne prepozna.'],
      'razina naslova, ne argument',
    )
    return null
  }
  if (!uvod || !zakljucak) {
    const koji = !uvod ? 'uvod' : 'zaključak'
    oc.dodaj('zaključak zatvara krug', 'greska', `nema: ${koji}`, [`Poglavlje „${koji}" nije prepoznato po naslovu (Heading 1).`, 'Bez oba dijela preklapanje pojmova se ne može izračunati.'], `${koji} nije pronađen`)
    return {}
  }
  const rij = (uvod.tekst.match(/\p{L}{4,}/gu) ?? ([] as string[])).filter((w) => !STOP_N.has(norm(w)) && norm(w))
  const brojac = new Map<string, number>()
  const prikaz = new Map<string, string>()
  for (const w of rij) {
    const k = korijen(w)
    brojac.set(k, (brojac.get(k) ?? 0) + 1)
    if (!prikaz.has(k)) prikaz.set(k, w.toLowerCase())
  }
  const top = Array.from(brojac.entries())
    .map(([k, c], i) => [k, c, i] as const)
    .sort((a, b) => b[1] - a[1] || a[2] - b[2])
    .slice(0, 10)
    .map(([k]) => k)
  if (!top.length) {
    oc.dodaj('zaključak zatvara krug', 'upozorenje', 'uvod prekratak', ['Uvod nema dovoljno sadržajnih riječi za usporedbu.'])
    return {}
  }
  const zKorijeni = new Set((zakljucak.tekst.match(/\p{L}{4,}/gu) ?? ([] as string[])).map((w) => korijen(w)))
  const nadjeni = top.filter((k) => zKorijeni.has(k))
  const udio = (nadjeni.length / top.length) * 100
  const fale = top.filter((k) => !zKorijeni.has(k)).map((k) => prikaz.get(k)!)
  const stanje: QualityState = udio >= 60 ? 'ok' : udio >= 30 ? 'upozorenje' : 'greska'
  const redci = [`top pojmovi uvoda: ${top.map((k) => prikaz.get(k)!).join(', ')}`, `vraćaju se u zaključak: ${nadjeni.length}/${top.length} (${fixed(udio, 0)} %)`]
  if (fale.length) {
    redci.push(`ne pojavljuju se u zaključku: ${fale.join(', ')}`)
    redci.push('Provjeri: pojam koji je uvod najavio, a zaključak ne spominje, znak je da rad nije zatvorio krug — ili da uvod obećava previše.')
  }
  oc.dodaj('zaključak zatvara krug', stanje, `${fixed(udio, 0)} % preklapanja`, redci, stanje === 'ok' ? '' : 'zaključak se slabo vraća na pojmove iz uvoda')
  return { udio: pyRound(udio, 1), pojmovi: top.map((k) => prikaz.get(k)!), nedostaju: fale }
}

function dimPitanje(oc: Ocjena, uvod: ArgChapter | undefined): void {
  if (!uvod) return
  const t = norm(uvod.tekst)
  const nadjeno = PITANJE.filter((f) => t.includes(norm(f)))
  const upitnik = uvod.tekst.includes('?')
  const redci: string[] = []
  if (nadjeno.length) redci.push(`formulacije u uvodu: ${Array.from(new Set(nadjeno)).sort().join(', ')}`)
  if (upitnik) {
    const pit = sentences(uvod.tekst).filter((r) => r.trimEnd().endsWith('?'))
    for (const r of pit.slice(0, 2)) redci.push(`izravno pitanje: „${head(r, 140)}"`)
  }
  if (nadjeno.length || upitnik) oc.dodaj('istraživačko pitanje', 'ok', nadjeno.length ? 'izrečeno' : 'izravno pitanje', redci)
  else {
    oc.dodaj(
      'istraživačko pitanje',
      'upozorenje',
      'nije nađeno',
      ['Uvod ne sadrži ni izravno pitanje ni formulaciju „istraživačko pitanje", „cilj rada", „svrha rada" ili „hipoteza".', 'Provjeri: komisija to traži u prve dvije stranice.'],
      'istraživačko pitanje nije izrečeno izrijekom',
    )
  }
}

function dimProporcije(oc: Ocjena, sadrzajna: ArgChapter[], policy: MethodologyPolicy): ArgumentReport['proporcije'] {
  if (sadrzajna.length < 2) {
    oc.dodaj('proporcije poglavlja', 'upozorenje', pogl(sadrzajna.length), ['Premalo poglavlja za usporedbu duljina.'])
    return {}
  }
  const duljine = sadrzajna.map((p) => p.rijeci)
  const ukupno = duljine.reduce((a, b) => a + b, 0) || 1
  const medijan = median(duljine)
  const redci = [`metodologija: ${policy.label}`, `medijan poglavlja: ${fixed(medijan, 0)} riječi · ukupno ${ukupno} riječi`]
  const odstupanja: string[] = []
  for (const p of sadrzajna) {
    const udio = (p.rijeci / ukupno) * 100
    let oznaka = ''
    if (medijan && p.rijeci > 2 * medijan) {
      oznaka = '  ← više od 2× medijana'
      odstupanja.push(p.naslov)
    } else if (medijan && p.rijeci < 0.4 * medijan) {
      oznaka = '  ← manje od 0,4× medijana'
      odstupanja.push(p.naslov)
    }
    redci.push(`  ${pad(head(p.naslov, 46), 46)} ${lpad(String(p.rijeci), 6)} rij. ${lpad(fixed(udio, 1), 5)} %${oznaka}`)
  }
  const mjere: ArgumentReport['proporcije'] = { medijan, odstupanja, metodologija: policy.type }
  const metodoloskiNalazi: string[] = []
  let prviAnaliticki: number | null = null
  const markers = policy.analyticalTitleMarkers
  if (markers.length) {
    for (let i = 0; i < sadrzajna.length; i++) {
      const n = norm(sadrzajna[i].naslov)
      if (markers.some((a) => n.includes(norm(a)))) {
        prviAnaliticki = i
        break
      }
    }
  }
  if (policy.requiresAnalyticalSection && prviAnaliticki === null) {
    redci.push(`Za metodologiju „${policy.label}” nije prepoznato poglavlje čiji naslov upućuje na analizu/nalaze/rezultate. To je signal za ručnu provjeru, ne presuda.`)
    metodoloskiNalazi.push('nije prepoznat metodološki očekivan analitički dio')
  }
  if (policy.theoryShareMax !== null && prviAnaliticki) {
    const teorija = sadrzajna.slice(0, prviAnaliticki).reduce((a, p) => a + p.rijeci, 0)
    const analiza = sadrzajna.slice(prviAnaliticki).reduce((a, p) => a + p.rijeci, 0)
    const uk = teorija + analiza || 1
    const udioTeorije = teorija / uk
    mjere.teorija_udio = pyRound(udioTeorije * 100, 1)
    redci.push(`teorija (do „${head(sadrzajna[prviAnaliticki].naslov, 30)}”): ${teorija} rij. (${fixed(udioTeorije * 100, 0)} %) · analiza: ${analiza} rij. (${fixed((analiza / uk) * 100, 0)} %)`)
    if (udioTeorije > policy.theoryShareMax) {
      const limit = policy.theoryShareMax * 100
      redci.push(`Teorijski dio prelazi metodološki heuristički prag ${fixed(limit, 0)} % — provjeri je li empirijska/analitička komponenta dovoljno razvijena.`)
      metodoloskiNalazi.push(`teorija >${fixed(limit, 0)} %`)
    }
  } else if (policy.theoryShareMax !== null) {
    redci.push(
      'Udio teorije nije izračunljiv: ispred prvog poglavlja koje se po naslovu čita kao analitičko nema teksta (analitički dio nije prepoznat ili je ' +
        `prvo poglavlje). Prag od ${fixed(policy.theoryShareMax * 100, 0)} % zato nije provjeren.`,
    )
    redci.push('Što napraviti: prebroji ručno koliko rada otpada na teoriju, a koliko na analizu, ili preimenuj poglavlja tako da se teorijski dio razlikuje od analize.')
    metodoloskiNalazi.push('udio teorije nije izračunljiv')
  }
  if (odstupanja.length) redci.push('Provjeri poglavlja s oznakom ← : neujednačena duljina obično znači da je jedno poglavlje progutalo dva, ili da je jedno ostalo skica.')
  const stanje: QualityState = odstupanja.length && metodoloskiNalazi.length ? 'greska' : odstupanja.length || metodoloskiNalazi.length ? 'upozorenje' : 'ok'
  const nalazDijelovi: string[] = []
  if (odstupanja.length) nalazDijelovi.push('neujednačena poglavlja')
  nalazDijelovi.push(...metodoloskiNalazi)
  oc.dodaj('proporcije poglavlja', stanje, `${pogl(sadrzajna.length)}, medijan ${fixed(medijan, 0)} rij.`, redci, nalazDijelovi.join(' · '))
  return mjere
}

function dimDoprinos(oc: Ocjena, izvori: string[], policy: MethodologyPolicy): ArgumentReport['doprinos'] {
  const expectation = policy.displayContribution
  if (!izvori.length) {
    if (expectation === 'expected') {
      oc.dodaj(
        'vlastiti doprinos',
        'upozorenje',
        'nema redaka „Izvor:”',
        [
          `Metodologija „${policy.label}” često ima podatkovne ili numeričke prikaze, ali njihovo odsustvo nije dokaz da vlastiti doprinos ne postoji.`,
          'Provjeri ručno jesu li vlastita obrada, model, izračun ili rezultati jasno vidljivi u tekstu ili drugim artefaktima.',
        ],
        `${policy.label}: vlastiti empirijski doprinos nije vidljiv kroz prikaze`,
      )
    } else {
      oc.dodaj(
        'vlastiti doprinos',
        'ok',
        'prikazi nisu obvezan signal',
        [
          `Za metodologiju „${policy.label}” odsustvo tablice/grafikona nije nalaz.`,
          'Vlastiti doprinos može biti konceptualan, interpretativan, pravni, povijesni ili tekstualno-analitički i mora se provjeriti u sadržaju.',
        ],
        '',
      )
    }
    return { ukupno: 0, vlastiti: 0, adaptirani: 0, display_expectation: expectation }
  }
  const vlastiti: string[] = []
  const adaptirani: string[] = []
  const preuzeti: string[] = []
  for (const red of izvori) {
    const n = norm(red)
    if (isOwnDisplay(red)) vlastiti.push(red)
    else if (ADAPTIRANI.some((v) => n.includes(norm(v)))) adaptirani.push(red)
    else preuzeti.push(red)
  }
  const svoji = vlastiti.length + adaptirani.length
  const redci = [
    `metodologija: ${policy.label}`,
    `prikaza s izvorom: ${izvori.length} · vlastitih: ${vlastiti.length} · prerađenih („prema…”): ${adaptirani.length} · preuzetih: ${preuzeti.length}`,
  ]
  for (const r of [...vlastiti, ...adaptirani].slice(0, 4)) redci.push(`  ${head(r, 90)}`)
  let stanje: QualityState
  let nalaz: string
  if (expectation === 'expected' && svoji === 0) {
    stanje = 'upozorenje'
    nalaz = `${policy.label}: nema vlastitog/prerađenog prikaza kao empirijskog signala`
    redci.push('Nijedan prikaz nije označen kao autorov/prerađen. To nije dokaz odsutnosti doprinosa; provjeri model, izračun, kod, rezultate i tekst.')
  } else if (expectation === 'expected' && svoji === 1) {
    stanje = 'upozorenje'
    nalaz = `${policy.label}: samo jedan vlastiti/prerađeni prikaz`
    redci.push('Samo jedan vlastiti/prerađeni prikaz — provjeri je li empirijski doprinos dovoljno vidljiv i izvan samog prikaza.')
  } else {
    stanje = 'ok'
    nalaz = ''
    if (expectation === 'optional' && svoji === 0) redci.push('Svi prikazi su preuzeti, ali ova metodologija ne zahtijeva vlastiti prikaz kao dokaz doprinosa; doprinos provjeri u argumentu/analizi.')
  }
  oc.dodaj('vlastiti doprinos', stanje, `${svoji}/${izvori.length} vlastitih`, redci, nalaz)
  return { ukupno: izvori.length, vlastiti: vlastiti.length, adaptirani: adaptirani.length, display_expectation: expectation }
}

function dimDeskriptivnost(oc: Ocjena, sadrzajna: ArgChapter[]): ArgumentReport['deskriptivnost'] {
  const odl = sadrzajna.flatMap((p) => p.odlomci)
  if (!odl.length) {
    oc.dodaj('deskriptivnost', 'upozorenje', 'nema proze', ['Nije pronađen prozni tekst.'])
    return { signal: 'unknown' }
  }
  const bez = odl.filter((o) => {
    const n = ` ${norm(o)} `
    return !ANALITICKI_UZORCI.some((u) => u.test(n))
  })
  const udio = (bez.length / odl.length) * 100
  const signal = udio < 35 ? 'low' : udio < 50 ? 'medium' : 'high'
  const stanje: QualityState = signal === 'low' ? 'ok' : 'upozorenje'
  const redci = [
    `odlomaka bez prepoznatog analitičkog signala: ${bez.length}/${odl.length} (${fixed(udio, 0)} %)`,
    'Ovo je leksički SIGNAL, ne dokaz deskriptivnosti: uzročnost, kontrast, konceptualno razlikovanje i inferencija mogu biti izraženi na više načina.',
  ]
  for (const o of bez.slice(0, 3)) redci.push(`  primjer za ručnu provjeru: ${head(o, 110)}…`)
  oc.dodaj('deskriptivnost', stanje, `${fixed(udio, 0)} % bez analitičkog signala`, redci, stanje === 'ok' ? '' : 'visok udio odlomaka bez prepoznatog analitičkog signala')
  return { udio_opisnih: pyRound(udio, 1), udio_bez_analitickog_signala: pyRound(udio, 1), odlomaka: odl.length, signal }
}

function dimCitati(oc: Ocjena, tijelo: ArgChapter[], stil: string): ArgumentReport['citati'] {
  if (!tijelo.length) return {}
  const prazna = tijelo.filter((p) => p.citati === 0 && p.rijeci >= 60)
  const ukupno = tijelo.reduce((a, p) => a + p.citati, 0)
  const tipovi: Record<string, number> = {}
  for (const p of tijelo) for (const [k, v] of Object.entries(p.tipovi_izvora)) tipovi[k] = (tipovi[k] ?? 0) + v
  const rij = tijelo.reduce((a, p) => a + p.rijeci, 0) || 1
  const redci = [`citata u tijelu rada (uvod uključen, bez popisa literature i priloga): ${ukupno} · gustoća ${fixed((ukupno / rij) * 1000, 1)} na 1000 riječi`]
  for (const p of tijelo) {
    const g = p.rijeci ? (p.citati / p.rijeci) * 1000 : 0
    redci.push(`  ${pad(head(p.naslov, 46), 46)} ${lpad(String(p.citati), 3)} cit. (${lpad(fixed(g, 1), 5)}/1000)${p.citati === 0 && p.rijeci >= 60 ? '  ← nijedan citat' : ''}`)
  }
  const tvrdi = prazna.filter((p) => !citesNothingByRole(p.naslov))
  let stanje: QualityState = tvrdi.length ? 'greska' : 'ok'
  if (ukupno === 0 && !tijelo.every((p) => citesNothingByRole(p.naslov))) {
    stanje = 'greska'
    redci.push(`U cijelom radu nije prepoznat nijedan citat za deklarirani stil „${stil}”. Provjeri je li stil točno deklariran i postoje li reference u dokumentu.`)
  }
  const kratka = tijelo.filter((p) => p.citati === 0 && p.rijeci > 0 && p.rijeci < 60)
  if (kratka.length) redci.push(`Poglavlja kraća od 60 riječi ne ulaze u nalaz o citatima: ${kratka.map((p) => head(p.naslov, 40)).join('; ')}`)
  if (tvrdi.length) redci.push('Poglavlje bez ijednog citata: svaka tvrdnja u njemu stoji na autorovu autoritetu. Provjeri je li to namjerno (vlastita analiza) ili je izostala potpora.')
  oc.dodaj('citatna gustoća', stanje, `${ukupno} citata, ${pogl(prazna.length)} bez citata`, redci, tvrdi.length ? `bez citata: ${tvrdi.map((p) => head(p.naslov, 40)).join('; ')}` : '')
  return { ukupno, bez_citata: tvrdi.map((p) => p.naslov), tipovi_izvora: tipovi }
}

// ------------------------------------------------------------------- ulaz

export function checkArgument(input: string | ParsedPaper, options: ArgumentOptions = {}): ArgumentReport {
  const profileStyle = options.profile?.citiranje?.stil || null
  const style = options.citationStyle || profileStyle || 'autor-godina'
  const styleSource = options.citationStyle ? 'cli' : profileStyle ? 'profile' : 'default'
  const dialect = resolveDialect(style)
  const { policy, source: methodSource } = resolveMethodology(options.methodology, options.profile?.metodologija?.type ?? null)
  const paper = typeof input === 'string' ? parseArgumentPaper(input, style) : input
  const pog = paper.poglavlja
  if (!pog.length || pog.every((p) => !p.rijeci)) throw new Error('nije pronađen prozni tekst')

  const uvod = pog.find((p) => /\buvod/u.test(norm(p.naslov)))
  const zakljucak = pog.find((p) => norm(p.naslov).includes('zakljuc'))
  let sadrzajna = pog.filter((p) => !isLiterature(p.naslov) && p !== uvod && p.rijeci >= 1 && p.naslov !== PRE_CHAPTER_TITLE)
  if (!sadrzajna.length) sadrzajna = pog.filter((p) => p.rijeci >= 1)
  let tijelo = pog.filter((p) => !isLiterature(p.naslov) && p.rijeci >= 1 && p.naslov !== PRE_CHAPTER_TITLE)
  if (!tijelo.length) tijelo = sadrzajna

  const oc = new Ocjena()
  if (pog.length === 1 && pog[0].naslov === PRE_CHAPTER_TITLE) {
    oc.dodaj('struktura', 'upozorenje', 'nema Heading 1', ['Dokument nema nijedan naslov u stilu Heading 1.', 'Poglavlja se ne mogu razdvojiti pa proporcije i citatna gustoća po poglavlju nisu mjerodavne.'], 'nema strukture naslova')
  }
  const teze = dimTeza(oc, uvod, paper.nizi_naslovi)
  const krug = dimZakljucak(oc, uvod, zakljucak, paper.nizi_naslovi)
  dimPitanje(oc, uvod)
  const prop = dimProporcije(oc, sadrzajna.filter((p) => p !== zakljucak).length ? sadrzajna.filter((p) => p !== zakljucak) : sadrzajna, policy)
  const dopr = dimDoprinos(oc, paper.izvori, policy)
  const desk = dimDeskriptivnost(oc, sadrzajna)
  const preskoceno: string[] = []
  const cit: ArgumentReport['citati'] = dimCitati(oc, tijelo, style)

  const findings: QualityFinding[] = oc.nalazi.map((d) => ({
    id: `argument-${norm(d.dimenzija).replaceAll(' ', '-')}`,
    check: 'check_argument',
    level: 'SIGNAL',
    severity: STATE_SEVERITY[d.stanje],
    message: d.nalaz || d.brojka,
    advice: d.redci[d.redci.length - 1],
  }))
  for (const p of preskoceno) findings.push({ id: 'argument-preskoceno', check: 'check_argument', level: 'SIGNAL', severity: 'info', message: p })
  return {
    alat: 'check_argument',
    metodologija: { type: policy.type, source: methodSource },
    citiranje: { stil: style.toLowerCase(), dialect, source: styleSource },
    rijeci: pog.reduce((a, p) => a + p.rijeci, 0),
    poglavlja: pog.map((p) => ({ naslov: p.naslov, rijeci: p.rijeci, citati: p.citati })),
    dimenzije: oc.dim,
    kandidati_za_tezu: teze.slice(0, 5),
    zakljucak: krug,
    proporcije: prop,
    doprinos: dopr,
    deskriptivnost: desk,
    citati: cit,
    broj_nalaza: oc.nalazi.length,
    preskoceno,
    findings,
  }
}
