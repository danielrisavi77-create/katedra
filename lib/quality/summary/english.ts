// Port `katedra-lite/scripts/provjeri_engleski.py`: engleski sloj rada (summary/abstract i key words) protiv hrvatskog
// izvornika. Mjeri se SUGLASJE s hrvatskim: brojke, broj kljucnih rijeci, odnos duljina, brojevi ispisani rijecima ("pet
// cjelina" naspram "eight chapters"), je li tekst uopce preveden, hrvatski ostaci. Kvaliteta prijevoda se NE ocjenjuje.
// "greska" je rezervirana za ono sto se ne moze drukcije protumaciti; sve sto ovisi o stilu prevoditelja je upozorenje.
// Svi nalazi su SIGNAL.

import { py } from '../style/text'
import { asciiFold, fixed, STATE_SEVERITY, sortedStrings, type QualityFinding, type QualityState } from '../numbers/common'
import { type DocRow, numbersIn, readPaper, rowsFromMarkdown } from './summary'

const NASLOV_EN = py(String.raw`^(summary|abstract)(\s+and\s+key\s*words?)?\s*:?\s*$`, 'i')
const KLJUCNE_EN = py(String.raw`^key\s*words?\s*:?`, 'i')
const DIJAKRITIK = /[čćžšđČĆŽŠĐ]/u
const VELIKO = /^[A-ZČĆŽŠĐ]/u

const BROJ_RIJECIMA: Record<'hr' | 'en', Record<string, number>> = {
  hr: {
    dva: 2, dvije: 2, tri: 3, cetiri: 4, pet: 5, sest: 6, sedam: 7, osam: 8, devet: 9, deset: 10, jedanaest: 11, dvanaest: 12, trinaest: 13, cetrnaest: 14,
    petnaest: 15, sesnaest: 16, sedamnaest: 17, osamnaest: 18, devetnaest: 19, dvadeset: 20,
  },
  en: { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 },
}

const LETTERS = /\p{L}+/gu
const strip = (k: string): string => k.replace(/^[ .;]+|[ .;]+$/gu, '')

function numberWords(tekst: string, jezik: 'hr' | 'en'): number[] {
  const tablica = BROJ_RIJECIMA[jezik]
  const out: number[] = []
  for (const w of tekst.match(LETTERS) ?? []) {
    const kljuc = asciiFold(w).toLowerCase()
    if (Object.hasOwn(tablica, kljuc)) out.push(tablica[kljuc])
  }
  return out.sort((a, b) => a - b)
}

function extract(redci: DocRow[], naslovRe: RegExp, kljucneRe: RegExp): [string, string[]] {
  const tekst: string[] = []
  let kljucne: string[] = []
  for (let i = 0; i < redci.length; i++) {
    if (!naslovRe.test(redci[i].t)) continue
    for (const r2 of redci.slice(i + 1)) {
      if (kljucneRe.test(r2.t)) {
        kljucne = r2.t.replace(kljucneRe, '').split(',').map(strip).filter(Boolean)
        break
      }
      if (r2.naslov || naslovRe.test(r2.t)) break
      tekst.push(r2.t)
    }
    break
  }
  return [tekst.join(' ').trim(), kljucne]
}

const letterWords = (t: string): string[] => t.match(LETTERS) ?? []

export interface EnglishFinding {
  provjera: string
  stanje: QualityState
  poruka: string
  detalji: string[]
}

export interface EnglishProfile {
  struktura?: { obavezni_dijelovi?: readonly string[] }
}

export interface EnglishReport {
  hr_rijeci: number
  en_rijeci: number
  hr_kljucne: number
  en_kljucne: number
  hr_kljucne_popis?: string[]
  en_kljucne_popis?: string[]
  nalazi: EnglishFinding[]
  findings: QualityFinding[]
}

function requiresSummary(profil: EnglishProfile): boolean {
  return (profil.struktura?.obavezni_dijelovi ?? []).some((d) => {
    const n = asciiFold(String(d)).toLowerCase()
    return n.includes('summary') || n.includes('abstract') || n.includes('engles')
  })
}

export function checkEnglish(input: string | DocRow[], profil: EnglishProfile = {}): EnglishReport {
  const redci = typeof input === 'string' ? rowsFromMarkdown(input) : input
  const { sazetak, kljucne: hrKljucne } = readPaper(redci)
  const hr = sazetak.join(' ').trim()
  const [en, enKljucne] = extract(redci, NASLOV_EN, KLJUCNE_EN)
  const trazi = requiresSummary(profil)
  const nalazi: EnglishFinding[] = []
  const dodaj = (provjera: string, stanje: QualityState, poruka: string, detalji: string[] = []) => nalazi.push({ provjera, stanje, poruka, detalji })
  const finish = (r: Omit<EnglishReport, 'findings'>): EnglishReport => ({
    ...r,
    findings: r.nalazi
      .filter((n) => n.stanje !== 'ok')
      .map((n) => ({
        id: `engleski-${n.provjera}`,
        check: 'provjeri_engleski',
        level: 'SIGNAL' as const,
        severity: STATE_SEVERITY[n.stanje],
        message: n.poruka,
        advice: n.detalji[n.detalji.length - 1],
      })),
  })

  if (!en) {
    if (trazi) dodaj('postoji', 'greska', 'profil traži engleski sažetak, a nijedan naslov „Summary"/„Abstract" nije nađen')
    else dodaj('postoji', 'upozorenje', 'engleski sažetak nije nađen; profil ga izrijekom ne traži — provjeri Upute prije nego zaključiš da nije potreban')
    return finish({ hr_rijeci: letterWords(hr).length, en_rijeci: 0, hr_kljucne: hrKljucne.length, en_kljucne: 0, nalazi })
  }
  if (!hr) dodaj('hrvatski', 'upozorenje', 'hrvatski sažetak nije nađen, pa se usporedba ne može napraviti; provjerava se samo engleski sam za sebe')

  // 1) nepreveden tekst
  const head200 = (s: string): string => Array.from(asciiFold(s).toLowerCase()).slice(0, 200).join('')
  if (hr && head200(hr) === head200(en)) dodaj('preveden', 'greska', 'engleski sažetak je isti tekst kao hrvatski — nije preveden')

  // 2) brojke se moraju poklapati
  if (hr) {
    const bHr = numbersIn(hr)
    const bEn = numbersIn(en)
    const samoHr = sortedStrings(Array.from(bHr).filter((b) => !bEn.has(b)))
    const samoEn = sortedStrings(Array.from(bEn).filter((b) => !bHr.has(b)))
    if (samoHr.length || samoEn.length) {
      const det: string[] = []
      if (samoHr.length) det.push(`u hrvatskom, nema u engleskom: ${samoHr.join(', ')}`)
      if (samoEn.length) det.push(`u engleskom, nema u hrvatskom: ${samoEn.join(', ')}`)
      dodaj('brojke', 'greska', 'brojke se razilaze između sažetaka', det)
    } else dodaj('brojke', 'ok', `${bHr.size} brojki, poklapaju se`)
  }

  // 3) brojevi ispisani rijecima (kvar 30)
  if (hr) {
    const rHr = numberWords(hr, 'hr')
    const rEn = numberWords(en, 'en')
    if (rHr.join(',') !== rEn.join(',')) {
      dodaj('brojevi_rijecima', 'upozorenje', 'brojevi ispisani riječima se razilaze', [
        `hrvatski: ${rHr.join(', ') || '—'}`,
        `engleski: ${rEn.join(', ') || '—'}`,
        'nije nužno pogreška (jezici drukčije slažu rečenicu), ali „pet cjelina" naspram „eight chapters" jest — pogledaj oba sažetka rečenicu po rečenicu',
      ])
    } else if (rHr.length) dodaj('brojevi_rijecima', 'ok', `${rHr.length} ispisanih brojeva, poklapaju se`)
  }

  // 4) broj kljucnih rijeci
  if (hrKljucne.length || enKljucne.length) {
    if (hrKljucne.length !== enKljucne.length) {
      dodaj('kljucne', 'greska', `različit broj ključnih riječi: hrvatski ${hrKljucne.length}, engleski ${enKljucne.length}`, [`hr: ${hrKljucne.join(', ') || '—'}`, `en: ${enKljucne.join(', ') || '—'}`])
    } else dodaj('kljucne', 'ok', `${hrKljucne.length} ključnih riječi na obje strane`)
  }

  // 5) odnos duljina: savjetodavno
  const nHr = letterWords(hr).length
  const nEn = letterWords(en).length
  if (nHr && nEn) {
    const odnos = nEn / nHr
    if (odnos < 0.7 || odnos > 1.5) {
      dodaj('duljina', 'upozorenje', `engleski sažetak je ${fixed(odnos, 2)}× duljine hrvatskog (${nEn} prema ${nHr} riječi)`, [
        'engleski je od hrvatskoga tipično 5–15 % dulji; veliko odstupanje znači da je tekst skraćen ili dopisan, a ne preveden',
      ])
    } else dodaj('duljina', 'ok', `${nEn} prema ${nHr} riječi (${fixed(odnos, 2)}×)`)
  }

  // 6) hrvatski ostaci u engleskom tekstu
  const ostaci = sortedStrings(new Set(letterWords(en).filter((w) => DIJAKRITIK.test(w) && !VELIKO.test(w))))
  if (ostaci.length) {
    dodaj('ostaci', 'upozorenje', `${ostaci.length} riječi s hrvatskim dijakritikom u engleskom tekstu`, [
      ostaci.slice(0, 12).join(', '),
      'riječi s velikim početnim slovom se ne prijavljuju (imena, ustanove, bibliografske jedinice)',
    ])
  }
  const ostaciK = sortedStrings(new Set(enKljucne.filter((k) => DIJAKRITIK.test(k))))
  if (ostaciK.length) dodaj('kljucne_ostaci', 'greska', 'engleske ključne riječi nose hrvatski dijakritik — nisu prevedene', [ostaciK.join(', ')])

  return finish({ hr_rijeci: nHr, en_rijeci: nEn, hr_kljucne: hrKljucne.length, en_kljucne: enKljucne.length, hr_kljucne_popis: hrKljucne, en_kljucne_popis: enKljucne, nalazi })
}
