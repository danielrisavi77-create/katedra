// Doslovnost navoda (docs/product/EMPIRIJSKI_MODUL.md, E3 i E5): navod je doslovni podniz arhivirane kopije nakon
// normalizacije razmaka i CR. Izjednačava se samo ono što ne mijenja vidljiv tekst: CR i CRLF, nizovi razmaka (uključujući
// NBSP i prijelome reda) u jedan razmak, Unicode NFC (ć kao jedan znak ili c i kvačica) i nevidljivi znakovi (meka crtica,
// zero-width). Navodnici, crtice, velika i mala slova, interpunkcija i redoslijed riječi ostaju kakvi jesu: navod je
// doslovan ili nije, nikad "dovoljno sličan". Navod koji presijeca riječ (počinje ili završava usred riječi) nije navod.
//
// Čisto: bez mreže, modela i stanja; isto u pregledniku i na serveru.

const INVISIBLE = /[­​-‍⁠﻿]/
const SPACE = /\s/
const MARK = /\p{M}/u

/** Najkraći navod (znakova nakon normalizacije) koji smije opravdati kod. Kraći navod ne nosi sadržaj jedinice. */
export const MIN_QUOTE_CHARS = 3

export interface NormalizedText {
  text: string
  /** Za svaki znak normaliziranog teksta: početak i kraj (isključivo) odsječka izvornika iz kojeg je nastao. */
  starts: number[]
  ends: number[]
}

/**
 * Normalizira tekst i pamti preslikavanje na izvornik. Rubni razmaci se ne režu (pomak u izvorniku ostaje točan); navod se
 * reže u `normalizeQuote`.
 */
export function normalizeWithMap(raw: string): NormalizedText {
  const chars: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let i = 0
  while (i < raw.length) {
    const cp = raw.codePointAt(i) as number
    const ch = String.fromCodePoint(cp)
    if (INVISIBLE.test(ch)) { i += ch.length; continue }
    if (SPACE.test(ch)) {
      const start = i
      while (i < raw.length && (SPACE.test(raw[i]) || INVISIBLE.test(raw[i]))) i++
      chars.push(' ')
      starts.push(start)
      ends.push(i)
      continue
    }
    // Odsječak: osnovni znak i kombinirajući znakovi iza njega; NFC se primjenjuje na odsječak.
    const start = i
    i += ch.length
    while (i < raw.length) {
      const next = String.fromCodePoint(raw.codePointAt(i) as number)
      if (!MARK.test(next)) break
      i += next.length
    }
    for (const out of raw.slice(start, i).normalize('NFC')) {
      for (let k = 0; k < out.length; k++) { chars.push(out[k]); starts.push(start); ends.push(i) }
    }
  }
  return { text: chars.join(''), starts, ends }
}

/** Navod u obliku za usporedbu: ista normalizacija, bez rubnih razmaka. */
export function normalizeQuote(quote: string): string {
  return normalizeWithMap(quote).text.trim()
}

export interface VerbatimSpan {
  /** Pomak i duljina u izvorniku (UTF-16 jedinice, kao `String.prototype.slice`). */
  offset: number
  length: number
}

export type VerbatimFailure = 'quote_missing' | 'quote_too_short' | 'quote_not_verbatim' | 'quote_partial_word'

const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u

function charAt(text: string, index: number): string {
  return String.fromCodePoint(text.codePointAt(index) as number)
}

function charBefore(text: string, index: number): string {
  const low = text.charCodeAt(index - 1)
  if (index >= 2 && low >= 0xdc00 && low <= 0xdfff) {
    const high = text.charCodeAt(index - 2)
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index)
  }
  return text[index - 1]
}

/**
 * Navod počinje i završava na granici riječi: ako je prvi (zadnji) znak navoda slovo, znamenka ili kombinirajući znak,
 * znak teksta ispred (iza) njega to ne smije biti. Tako "pošteno" nije navod iz "nepošteno", a "elit" nije navod iz
 * "elita": doslovan podniz koji presijeca riječ mijenja značenje i ne opravdava kod.
 */
function onWordBoundary(hay: string, at: number, needle: string): boolean {
  const end = at + needle.length
  if (at > 0 && WORD_CHAR.test(charAt(needle, 0)) && WORD_CHAR.test(charBefore(hay, at))) return false
  if (end < hay.length && WORD_CHAR.test(charBefore(needle, needle.length)) && WORD_CHAR.test(charAt(hay, end))) return false
  return true
}

/**
 * Gdje je navod doslovni podniz teksta, na granici riječi. `hint` je pomak koji je predložio model: koristi se samo ako navod stvarno počinje
 * tamo, inače se uzima prvo pojavljivanje. Kod nikad ne vjeruje pomaku modela bez provjere.
 */
export function locateVerbatim(haystack: string | NormalizedText, quote: unknown, hint?: number | null): { ok: true; span: VerbatimSpan } | { ok: false; reason: VerbatimFailure } {
  if (typeof quote !== 'string') return { ok: false, reason: 'quote_missing' }
  const needle = normalizeQuote(quote)
  if (!needle) return { ok: false, reason: 'quote_missing' }
  if (needle.length < MIN_QUOTE_CHARS) return { ok: false, reason: 'quote_too_short' }
  const hay = typeof haystack === 'string' ? normalizeWithMap(haystack) : haystack
  let at = -1
  if (typeof hint === 'number' && Number.isInteger(hint) && hint >= 0) {
    const k = hay.starts.findIndex((start, index) => start >= hint && hay.text[index] !== ' ')
    if (k >= 0 && hay.starts[k] === hint && hay.text.startsWith(needle, k) && onWordBoundary(hay.text, k, needle)) at = k
  }
  let partialWord = false
  for (let from = 0; at < 0;) {
    const next = hay.text.indexOf(needle, from)
    if (next < 0) break
    if (onWordBoundary(hay.text, next, needle)) at = next
    else { partialWord = true; from = next + 1 }
  }
  if (at < 0) return { ok: false, reason: partialWord ? 'quote_partial_word' : 'quote_not_verbatim' }
  const offset = hay.starts[at]
  const end = hay.ends[at + needle.length - 1]
  return { ok: true, span: { offset, length: end - offset } }
}

/** Je li navod doslovni podniz teksta (kratki oblik za provjere). */
export function isVerbatim(haystack: string, quote: unknown): boolean {
  return locateVerbatim(haystack, quote).ok
}
