// Disciplina fusnota (Val 2): prijenos alata katedra-pkg/katedra-lite/scripts/provjeri_fusnote.py
// (references/fusnote.md) na fusnote rukopisa. Čista funkcija nad slijedom bilježaka, bez modela i mreže.
//
// Mjeri ono što se dade odlučiti iz slijeda: prvo puni pa skraćeni oblik, "ibid." samo uz neposredno
// prethodnu bilješku, i razrješava li se prezime iz fusnote u popisu izvora rada. Kontinuitet numeracije
// otpada: brojeve fusnota daje Word iz čvorova, pa rupe ne može biti.
// Ne mjeri je li fusnota TREBALA postojati: to traži razumijevanje teksta i ostaje autoru i profilu.
// Svi nalazi su SIGNAL (RUČNO PROVJERI): heuristika nad oblikom bilješke ne smije blokirati predaju.
import { institutionName } from '../../server/sources/normalize'

export interface FootnoteFinding {
  id: 'fusnota-ibid-prva' | 'fusnota-ibid-lanac' | 'fusnota-skraceno-prvo' | 'fusnota-puni-ponovljen' | 'fusnota-siroce'
  level: 'SIGNAL'
  message: string
  advice: string
  excerpt: string
}

export interface FootnoteReport {
  footnotes: number
  findings: FootnoteFinding[]
  /** Provjere koje nisu izvedene, s razlogom; nikad se ne broje kao "prošlo". */
  notRun: string[]
}

export interface FootnoteCheckOptions {
  /**
   * Bilješke iz ranijih poglavlja istog rada, redom. Bez njih "prvo puni pa skraćeni" i "puni ponovljen"
   * ne mogu znati što je već navedeno, pa se ne izvode (inače bi skraćeni oblik iza punog u ranijem
   * poglavlju izgledao kao kršenje).
   */
  prior?: readonly string[]
  /** Prezimena prvih autora izvora rada; bez njih razrješavanje u popisu izvora nije izvedeno. */
  sourceSurnames?: readonly string[]
  /**
   * Ključevi pravnih akata bez autora s popisa izvora (legalCitationKey: "OUZP", "ZR", "UEU"). Fusnota koja počinje
   * ključem akta ("OUZP (2016): čl. 88.", "ZR, čl. 5.") razrješava se u popisu, a ne kao prezime autora.
   */
  legalKeys?: readonly string[]
  /** Izvori rada uopće su predani provjeri (i kad nijedan nema autora). Bez toga se nalaz ne izvodi, ali razlog je drukčiji. */
  sourcesGiven?: boolean
}

const IBID = /^\s*(ibid\.?|ibidem|isto(?![\p{L}])|na\s+istom\s+mjestu)/iu
const SHORT = /(nav\.\s*dj\.|op\.\s*cit\.|cit\.\s*dj\.)/iu
// Puni oblik: prezime, ime ili inicijal, pa još barem jedna sastavnica i godina.
const FULL = /^[^\s,]{3,},\s*[\p{L}][^,]{0,40},.*\d{4}/iu
const SURNAME = /^\s*(?:\d{1,3}\s*[.)]\s+|\[\s*\d{1,3}\s*\]\s+)?([^\s,.]{3,})[,.]/u
const LAW = /^\s*(narodne novine|nn(?![\p{L}])|zakon|pravilnik|uredba|odluka|ustav|direktiva|čl\.|članak)/iu
const COAUTHOR = /\s+(?:i|and|&|te)\s+/i

/** Mala slova bez dijakritika, za usporedbu prezimena ("Šimonović" i "Simonovic" su isti ključ). */
export function foldSurname(value: string): string {
  return value.replace(/[đĐ]/g, 'd').normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase()
}

/** Prezime prvog autora: "Prezime, ..." ili Chicago "Ime Prezime i Ime Prezime, ...". */
export function footnoteSurname(text: string): string | null {
  const value = text.trim()
  const direct = SURNAME.exec(value)
  if (direct) return direct[1]
  const head = value.split(',', 1)[0]
  const words = head.split(COAUTHOR)[0].trim().split(/\s+/).filter(Boolean)
  const last = words[words.length - 1] ?? ''
  const capital = (word: string) => /^\p{Lu}/u.test(word)
  if (words.length >= 2 && words.length <= 5 && words.every(capital) && last.length >= 3 && !last.endsWith('.')) return last
  if (words.length === 1 && capital(last) && last.length >= 3 && !last.endsWith('.')) return last
  return null
}

const clip = (text: string) => (text.length <= 120 ? text : `${text.slice(0, 119)}…`)

export function checkFootnotes(notes: readonly string[], options: FootnoteCheckOptions = {}): FootnoteReport {
  const findings: FootnoteFinding[] = []
  const notRun: string[] = []
  const texts = notes.map((note) => note.trim()).filter(Boolean)
  if (!texts.length) return { footnotes: 0, findings, notRun }

  const prior = options.prior?.map((note) => note.trim()).filter(Boolean)
  const all = [...(prior ?? []), ...texts]
  const offset = prior?.length ?? 0

  all.forEach((text, index) => {
    if (index < offset || !IBID.test(text)) return
    if (index === 0) {
      findings.push({ id: 'fusnota-ibid-prva', level: 'SIGNAL', message: '"Ibid." u prvoj fusnoti rada nema na što upućivati.', advice: 'Navedi izvor u punom obliku.', excerpt: clip(text) })
    } else if (IBID.test(all[index - 1])) {
      findings.push({ id: 'fusnota-ibid-lanac', level: 'SIGNAL', message: '"Ibid." iza "ibid.": nakon dva koraka čitatelj gubi trag izvora.', advice: 'Ponovi skraćeni oblik (prezime, skraćeni naslov, stranica).', excerpt: clip(text) })
    }
  })

  if (prior === undefined) {
    notRun.push('fusnote: prvo puni pa skraćeni oblik nije provjeren jer bilješke ranijih poglavlja nisu dostupne')
  } else {
    const firstFull = new Map<string, boolean>()
    all.forEach((text, index) => {
      if (IBID.test(text) || LAW.test(text)) return
      const short = SHORT.test(text)
      const match = SURNAME.exec(text)
      if (!match) return
      const key = foldSurname(match[1])
      const full = FULL.test(text)
      const seen = firstFull.get(key)
      if (seen === undefined) {
        firstFull.set(key, full)
        if (index >= offset && short && !full) {
          findings.push({ id: 'fusnota-skraceno-prvo', level: 'SIGNAL', message: `Skraćeni oblik ("${match[1]}, nav. dj.") prije nego je izvor ijednom naveden u punom obliku.`, advice: 'Prvo navođenje izvora piše se u punom obliku, kasnija skraćeno.', excerpt: clip(text) })
        }
      } else if (index >= offset && full && seen) {
        findings.push({ id: 'fusnota-puni-ponovljen', level: 'SIGNAL', message: `Puni oblik za "${match[1]}" ponovljen; izvor je već naveden u cijelosti.`, advice: 'Dalje koristi skraćeni oblik.', excerpt: clip(text) })
      }
    })
  }

  const legalKeys = (options.legalKeys ?? []).map(foldSurname).filter(Boolean)
  const startsWithLegalKey = (text: string): boolean => {
    const head = foldSurname(text.trim())
    return legalKeys.some((key) => head.startsWith(key) && !/[\p{L}\p{N}]/u.test(head.charAt(key.length)))
  }
  if (!options.sourceSurnames?.length && !legalKeys.length) {
    notRun.push(options.sourcesGiven === false
      ? 'fusnote: razrješavanje u popisu izvora nije provjereno jer izvori rada nisu predani provjeri'
      : 'fusnote: razrješavanje u popisu izvora nije provjereno jer rad nema izvora s autorom')
  } else {
    const known = new Set((options.sourceSurnames ?? []).map(foldSurname))
    const orphans: string[] = []
    let read = 0
    for (const text of texts) {
      if (IBID.test(text) || LAW.test(text)) continue
      if (startsWithLegalKey(text)) { read += 1; continue }
      const surname = footnoteSurname(text)
      if (!surname) continue
      // Objašnjenje ("Primjerice, ...") nema godinu ni stranicu ni "nav. dj.": nije navod izvora, pa nema što razriješiti.
      if (!/\d/.test(text) && !SHORT.test(text)) continue
      read += 1
      const key = foldSurname(surname)
      if (key.length > 3 && !known.has(key)) orphans.push(text)
    }
    if (!read) notRun.push('fusnote: nijedna bilješka nema oblik "Prezime, ..." pa razrješavanje u popisu izvora nije provjereno')
    for (const text of orphans) {
      findings.push({ id: 'fusnota-siroce', level: 'SIGNAL', message: 'Fusnota upućuje na autora kojega nema u izvorima rada.', advice: 'Dodaj izvor u Literaturu ili ispravi prezime u fusnoti.', excerpt: clip(text) })
    }
  }

  return { footnotes: texts.length, findings, notRun }
}

/** Prezime prvog autora izvora rada ("Prezime, Ime; ..." ili "Ime Prezime"). */
export function sourceSurname(authors: string | undefined): string | null {
  const first = (authors ?? '').split(';')[0].trim()
  if (!first) return null
  const institution = institutionName(first)
  if (institution) return institution
  if (first.includes(',')) return first.split(',')[0].trim() || null
  const words = first.split(/\s+/).filter(Boolean)
  return words[words.length - 1] ?? null
}
