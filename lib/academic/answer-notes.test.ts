// Popis napomena nakon teksta ne smije u rukopis, opseg ni provjere (živi test kvalitete: 16448 riječi s napomenama,
// ponovljeni počeci "- [provjeri" u stilu, dio provjere citata sa samim napomenama).
import { describe, expect, it } from 'vitest'

import { ANSWER_NOTES_MAX, isAnswerNotes, mergeAnswerNotes, splitAnswerNotes } from './answer-notes'

const PROSE = 'Domaća literatura populizam je pratila kroz retoriku kandidata (Mustapić i Hrstić, 2016) [PROVJERI STR.].\n\nOstaje otvoreno pitanje kampanje 2024.'
const NOTES = [
  '[PROVJERI STR.] uz Mustapić i Hrstić (2016): tvrdnja je iz sažetka.',
  '[TREBA IZVOR] za izbore 2024.: službeni izvještaj DIP-a.',
  'Mašić i Jovev (2022) navedeni su bez stranice.',
]

describe('splitAnswerNotes', () => {
  for (const heading of ['RUČNO PROVJERI:', 'RUČNO PROVJERI', '**RUČNO PROVJERI**', '## Ručno provjeri', 'NAKON TEKSTA (RUČNO PROVJERI):', 'Nakon teksta:']) {
    it(`odvaja popis iza naslova "${heading}"`, () => {
      const parts = splitAnswerNotes(`${PROSE}\n\n${heading}\n${NOTES.map((note) => `- ${note}`).join('\n')}\n`)
      expect(parts).toEqual({ body: PROSE, notes: NOTES })
    })
  }

  it('oznake unutar proze ostaju u tijelu', () => {
    expect(splitAnswerNotes(`${PROSE}\n\nRUČNO PROVJERI:\n- ${NOTES[0]}`).body).toContain('[PROVJERI STR.].')
  })

  it('odvaja tablicu napomena bez zaglavlja i crte', () => {
    const table = '| Oznaka | Razlog |\n|---|---|\n| [PROVJERI STR.] | stranica nije poznata |\n| [TREBA IZVOR] | DIP |'
    expect(splitAnswerNotes(`${PROSE}\n\n---\nRUČNO PROVJERI\n${table}`)).toEqual({ body: PROSE, notes: ['[PROVJERI STR.] | stranica nije poznata', '[TREBA IZVOR] | DIP'] })
  })

  it('odvaja završni blok stavki s fiksnim oznakama i bez naslova', () => {
    expect(splitAnswerNotes(`${PROSE}\n\n- ${NOTES[0]}\n- ${NOTES[1]}`)).toEqual({ body: PROSE, notes: NOTES.slice(0, 2) })
  })

  it('CR se normalizira, a uvučeni nastavak pripada stavci', () => {
    expect(splitAnswerNotes(`${PROSE}\r\n\r\nRUČNO PROVJERI:\r\n- ${NOTES[0]}\r\n  i drugi navod.`).notes).toEqual([`${NOTES[0]} i drugi navod.`])
  })

  it('granica broja napomena', () => {
    const many = Array.from({ length: ANSWER_NOTES_MAX + 5 }, (_, index) => `- [PROVJERI STR.] stavka ${index}`).join('\n')
    expect(splitAnswerNotes(`${PROSE}\n\nRUČNO PROVJERI:\n${many}`).notes).toHaveLength(ANSWER_NOTES_MAX)
  })

  describe('negativne kontrole: proza ostaje netaknuta', () => {
    it('naslov iza kojeg dolazi proza nije popis napomena', () => {
      const text = `${PROSE}\n\nRučno provjeri\nOvo je odlomak proze koji nije popis.`
      expect(splitAnswerNotes(text)).toEqual({ body: text, notes: [] })
    })
    it('rečenica koja počinje istim riječima nije naslov', () => {
      const text = `${PROSE}\n\nNakon teksta zakona iz 2019. godine Sabor je donio niz izmjena koje su promijenile položaj stranaka u kampanji i način na koji se financira oglašavanje.`
      expect(splitAnswerNotes(text)).toEqual({ body: text, notes: [] })
    })
    it('obično nabrajanje na kraju poglavlja ostaje u tekstu', () => {
      const text = `${PROSE}\n\n- prva dimenzija: narod\n- druga dimenzija: elite`
      expect(splitAnswerNotes(text)).toEqual({ body: text, notes: [] })
    })
    it('tekst bez popisa', () => {
      expect(splitAnswerNotes(PROSE)).toEqual({ body: PROSE, notes: [] })
    })
  })
})

describe('pohrana napomena', () => {
  it('isAnswerNotes prihvaća samo ograničen popis nepraznih nizova', () => {
    expect(isAnswerNotes(NOTES)).toBe(true)
    expect(isAnswerNotes(['', 'x'])).toBe(false)
    expect(isAnswerNotes([1])).toBe(false)
    expect(isAnswerNotes('x')).toBe(false)
  })
  it('mergeAnswerNotes spaja redom bez ponavljanja', () => {
    expect(mergeAnswerNotes(['a', 'b'], undefined, ['b', 'c'])).toEqual(['a', 'b', 'c'])
  })
})
