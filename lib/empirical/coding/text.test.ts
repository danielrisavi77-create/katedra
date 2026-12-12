import { describe, expect, it } from 'vitest'

import { isVerbatim, locateVerbatim, normalizeQuote } from './text'

const SOURCE = 'Narod je\r\nizdan.  Elita   nas je izdala, rekao je vođa.'

describe('verbatim quotes', () => {
  it('matches across CR, CRLF and whitespace runs and maps back to the archived text', () => {
    const found = locateVerbatim(SOURCE, 'je izdan. Elita nas')
    expect(found.ok).toBe(true)
    if (found.ok === false) return
    expect(SOURCE.slice(found.span.offset, found.span.offset + found.span.length)).toBe('je\r\nizdan.  Elita   nas')
  })

  it('treats NFC and decomposed diacritics and zero-width characters as the same visible text', () => {
    const decomposed = 'rekao je voća'.normalize('NFD')
    expect(isVerbatim(SOURCE.normalize('NFD'), 'rekao je vođa')).toBe(true)
    expect(isVerbatim(SOURCE, decomposed.replace('ć', 'đ'))).toBe(true)
    expect(isVerbatim(SOURCE, 'Elita​ nas je')).toBe(true)
  })

  it('negative control: paraphrase, changed case, changed punctuation and ellipsis are not verbatim', () => {
    expect(locateVerbatim(SOURCE, 'Elita nas je prevarila')).toEqual({ ok: false, reason: 'quote_not_verbatim' })
    expect(isVerbatim(SOURCE, 'elita nas je izdala')).toBe(false)
    expect(isVerbatim(SOURCE, 'Elita nas je izdala.')).toBe(false)
    expect(isVerbatim(SOURCE, 'Elita ... izdala')).toBe(false)
  })

  it('rejects missing and too short quotes', () => {
    expect(locateVerbatim(SOURCE, null)).toEqual({ ok: false, reason: 'quote_missing' })
    expect(locateVerbatim(SOURCE, '   ')).toEqual({ ok: false, reason: 'quote_missing' })
    expect(locateVerbatim(SOURCE, 'je')).toEqual({ ok: false, reason: 'quote_too_short' })
  })

  it('uses the model offset only when the quote really starts there', () => {
    const text = 'abc def abc def'
    const right = locateVerbatim(text, 'abc def', 8)
    const wrong = locateVerbatim(text, 'abc def', 3)
    expect(right.ok && right.span.offset).toBe(8)
    expect(wrong.ok && wrong.span.offset).toBe(0)
  })

  it('normalizes the quote without trimming meaning', () => {
    expect(normalizeQuote('  a\r\n\tb  ')).toBe('a b')
  })
})

describe('verbatim quotes respect word boundaries (partial overlaps)', () => {
  it('rejects a quote that starts or ends inside a word, even though it is a substring', () => {
    const unit = 'Postupak je bio nepošteno vođen, a elita šuti.'
    expect(locateVerbatim(unit, 'pošteno vođen')).toEqual({ ok: false, reason: 'quote_partial_word' })
    expect(locateVerbatim(unit, 'a elit')).toEqual({ ok: false, reason: 'quote_partial_word' })
    expect(locateVerbatim(unit, 'ostupak je')).toEqual({ ok: false, reason: 'quote_partial_word' })
    // Kombinirajući znak iza zadnjeg slova je dio iste riječi.
    expect(locateVerbatim('ba̲d vijest', 'ba')).toEqual({ ok: false, reason: 'quote_too_short' })
    expect(locateVerbatim('bab̲ vijest danas', 'bab')).toEqual({ ok: false, reason: 'quote_partial_word' })
  })

  it('accepts whole words and quotes bounded by punctuation, and finds a later whole-word occurrence', () => {
    const unit = 'Postupak je bio nepošteno vođen, a elita šuti.'
    expect(isVerbatim(unit, 'nepošteno vođen,')).toBe(true)
    expect(isVerbatim(unit, 'elita šuti.')).toBe(true)
    const repeated = 'nepošteno i pošteno'
    const found = locateVerbatim(repeated, 'pošteno')
    expect(found.ok && found.span.offset).toBe(12)
    // Nagovještaj modela usred riječi ne vrijedi; uzima se cijela riječ.
    const hinted = locateVerbatim(repeated, 'pošteno', 2)
    expect(hinted.ok && hinted.span.offset).toBe(12)
  })
})
