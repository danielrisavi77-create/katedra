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

  describe('popis podijeljen u skupine (proba pravim modelom 2026-12-25)', () => {
    it('odvaja skupine, uvodnu i završnu rečenicu; naslov skupine nije napomena', () => {
      const text = `${PROSE}\n\nRUČNO PROVJERI\n\nU tekstu nema oznaka izvora.\n\nOstalo za provjeru:\n\n- Marsh (1985): pročitaj članak.\n- Mjerila: potvrdi s mentorom.\n\nOblikovanje u DOCX-u provjerava Lekta.`
      expect(splitAnswerNotes(text)).toEqual({ body: PROSE, notes: ['U tekstu nema oznaka izvora.', 'Marsh (1985): pročitaj članak.', 'Mjerila: potvrdi s mentorom.', 'Oblikovanje u DOCX-u provjerava Lekta.'] })
      const groups = `${PROSE}\n\n**RUČNO PROVJERI**\n\nOznake u tekstu:\n\n- [TREBA IZVOR] uz kvintil\n\nOstalo za provjeru:\n\n- potvrdi stil`
      expect(splitAnswerNotes(groups)).toEqual({ body: PROSE, notes: ['[TREBA IZVOR] uz kvintil', 'potvrdi stil'] })
    })
    it('negativna kontrola: tekst rada iza popisa ostaje, kao i popis iza naslova malim slovima s prozom', () => {
      for (const after of [`2.2. Novo potpoglavlje`, `${'Riječ '.repeat(80)}.`, 'Prvi odlomak rada.\n\nDrugi odlomak rada.']) {
        const text = `${PROSE}\n\nRUČNO PROVJERI\n\n- stavka\n\n${after}`
        expect(splitAnswerNotes(text).notes, after).toEqual([])
      }
      const lower = `${PROSE}\n\nRučno provjeri\n\nUvod u nabrajanje:\n\n- prva dimenzija`
      expect(splitAnswerNotes(lower).notes).toEqual([])
    })
  })
  it('granica broja napomena', () => {
    const many = Array.from({ length: ANSWER_NOTES_MAX + 5 }, (_, index) => `- [PROVJERI STR.] stavka ${index}`).join('\n')
    expect(splitAnswerNotes(`${PROSE}\n\nRUČNO PROVJERI:\n${many}`).notes).toHaveLength(ANSWER_NOTES_MAX)
  })

  describe('napomena kao proza iza oznake (sažetak i summary, benchmark runda 3)', () => {
    const SAZETAK = 'Rad ispituje ulogu država članica.\n\nRad zaključuje da države zadržavaju ulogu.\n\nKljučne riječi: ZVSP, Lisabonski ugovor'
    const NOTE = 'sažetak ne nosi oznake; napisan je iz nacrta poglavlja, pa ga treba uskladiti s konačnim tekstom.'
    it('odvaja završni odlomak "RUČNO PROVJERI: ..." od sažetka', () => {
      expect(splitAnswerNotes(`${SAZETAK}\n\nRUČNO PROVJERI: ${NOTE}`)).toEqual({ body: SAZETAK, notes: [NOTE] })
    })
    it('odvaja i prijevod "MANUAL CHECK: ..." te naglasak **', () => {
      expect(splitAnswerNotes(`${SAZETAK}\n\nMANUAL CHECK: the summary carries no markers.`)).toEqual({ body: SAZETAK, notes: ['the summary carries no markers.'] })
      expect(splitAnswerNotes(`${SAZETAK}\n\n**RUČNO PROVJERI:** ${NOTE}`).notes).toEqual([NOTE])
    })
    it('nastavak napomene u idućem retku pripada napomeni', () => {
      expect(splitAnswerNotes(`${SAZETAK}\n\nRUČNO PROVJERI: prvi dio\ndrugi dio`)).toEqual({ body: SAZETAK, notes: ['prvi dio drugi dio'] })
    })
    it('negativna kontrola: oznaka usred retka ili mala slova ostaju u tekstu', () => {
      const inline = `${SAZETAK}\n\nStudent mora napraviti RUČNO PROVJERI: sve citate prije predaje.`
      expect(splitAnswerNotes(inline)).toEqual({ body: inline, notes: [] })
      const lower = `${SAZETAK}\n\nRučno provjeri: ovo je rečenica proze.`
      expect(splitAnswerNotes(lower)).toEqual({ body: lower, notes: [] })
    })
    it('negativna kontrola: oznaka praćena dugom prozom rada nije napomena', () => {
      const long = `${SAZETAK}\n\nRUČNO PROVJERI: ${'riječ '.repeat(400)}`
      expect(splitAnswerNotes(long).notes).toEqual([])
    })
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

describe('interne oznake i markdown ne ulaze u tekst rada', () => {
  it('uklanja oznaku odlomka i oznaku izvora iza citata', () => {
    expect(splitAnswerNotes('Nalaz je jasan (Horvat, 2015, str. 11) [I1.1]. Drugi [I2.3, str. 4] slijedi (Kovač, 2016) [I2].').body)
      .toBe('Nalaz je jasan (Horvat, 2015, str. 11). Drugi slijedi (Kovač, 2016).')
  })

  it('uklanja naslove, naglasak, ogradu koda, <br> i uvodnu rečenicu modela', () => {
    expect(splitAnswerNotes('Evo teksta potpoglavlja:\n\n## 2.1. Stavovi\n\n**Važno** je i *Usporedba*<br>drugi red.').body).toBe('2.1. Stavovi\n\nVažno je i Usporedba drugi red.')
    expect(splitAnswerNotes('```markdown\nProza rada.\n```').body).toBe('Proza rada.')
  })

  it('negativna kontrola: jod u kemiji, zvjezdice značajnosti, kod i obična rečenica ostaju', () => {
    for (const text of [
      'Brzina ovisi o [I2] i [KI] u otopini.',
      '| Dob | 0,45** | 0,30** |\n| Spol | 0,12* | 0,08 |\n\n* p < 0,05; ** p < 0,01',
      'Slijedi pregled pojmova:\n\nPrvi pojam je sloboda.',
      'Primjer:\n\n```\nx = 1\n```\n\nNastavak proze.',
    ]) expect(splitAnswerNotes(text).body).toBe(text)
  })
})

describe('napomena kao jedan dulji odlomak iza naslova (proba 2026-12-31)', () => {
  const note = `U tekstu nema oznaka izvora. Prije predaje provjeri vrijednosti izvedene iz objavljenih brojki: ${'zbroj udjela 66,8 % (43,0 + 23,8), '.repeat(11)}i omjer.`

  it('odvaja i kad je napomena dulja od kratkog retka', () => {
    expect(note.length).toBeGreaterThan(400)
    expect(splitAnswerNotes(`Proza rada.\n\n**RUČNO PROVJERI**\n\n${note}`)).toEqual({ body: 'Proza rada.', notes: [note] })
  })

  it('negativna kontrola: dulja proza rada iza istog naslova ostaje u tekstu', () => {
    const prose = `Udio hrane pada s dohotkom. ${'Kućanstva nižeg dohotka troše veći dio proračuna na hranu. '.repeat(8)}`.trim()
    expect(splitAnswerNotes(`Proza rada.\n\nRUČNO PROVJERI\n\n${prose}`).body).toContain(prose)
  })
})
