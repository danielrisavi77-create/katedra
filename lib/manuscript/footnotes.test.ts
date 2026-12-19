import { describe, expect, it } from 'vitest'

import { collectFootnotes, inlineFootnote, inlineNodesWithFootnotes, MAX_FOOTNOTE_CHARS, splitInlineFootnotes } from './footnotes'
import { countDocumentWords, documentText, plainTextDocument } from './model'
import type { TiptapNode } from './types'

const withNote: TiptapNode = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [
      { type: 'text', text: 'Zakon to ' },
      { type: 'text', text: 'izričito', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' propisuje.' },
      { type: 'footnote', attrs: { text: 'Zakon o radu, NN 93/14, čl. 7.' } },
    ] },
  ],
}

describe('fusnote u tekstu rukopisa', () => {
  it('^[...] postaje čvor fusnote, a tekst oko njega ostaje s istim oznakama', () => {
    expect(inlineNodesWithFootnotes('Tvrdnja.^[Ivić 2020, 12.] Dalje.')).toEqual([
      { type: 'text', text: 'Tvrdnja.' },
      { type: 'footnote', attrs: { text: 'Ivić 2020, 12.' } },
      { type: 'text', text: ' Dalje.' },
    ])
    expect(inlineNodesWithFootnotes('a^[b]', [{ type: 'italic' }])[0]).toEqual({ type: 'text', text: 'a', marks: [{ type: 'italic' }] })
  })

  it('negativna kontrola: obična uglata zagrada, prazna bilješka i ^ bez zagrade ostaju tekst', () => {
    for (const text of ['Vidi [1] i [TREBA IZVOR].', 'x^[ ] y', '2^3 = 8']) {
      expect(inlineNodesWithFootnotes(text).every((node) => node.type === 'text'), text).toBe(true)
      expect(inlineNodesWithFootnotes(text).map((node) => node.text).join('')).toBe(text)
    }
  })

  it('tekst > rukopis > tekst ne gubi bilješke ni redoslijed', () => {
    const text = documentText(withNote)
    expect(text).toBe('Zakon to izričito propisuje.^[Zakon o radu, NN 93/14, čl. 7.]')
    expect(collectFootnotes(plainTextDocument(text))).toEqual(['Zakon o radu, NN 93/14, čl. 7.'])
    expect(documentText(plainTextDocument(text))).toBe(text)
  })

  it('opseg broji samo glavni tekst, bez fusnota', () => {
    expect(countDocumentWords(withNote)).toBe(4)
  })

  it('zapis fusnote ne može zatvoriti zagradu prerano, a predugačka bilješka se reže na granicu', () => {
    expect(inlineFootnote('vidi [str. 3]\nniže')).toBe('^[vidi  str. 3  niže]')
    const long = inlineNodesWithFootnotes(`a^[${'x'.repeat(MAX_FOOTNOTE_CHARS + 50)}]`)[1]
    expect(String(long.attrs?.text).length).toBe(MAX_FOOTNOTE_CHARS)
  })

  it('prikaz teksta koji nastaje dijeli tekst i bilješke', () => {
    expect(splitInlineFootnotes('A.^[b] C')).toEqual([{ text: 'A.' }, { note: 'b' }, { text: ' C' }])
  })
})
