// Isti rad više puta, s neurednim odgovorima modela, i negativne kontrole koje dokazuju da provjera cijelog rada grize.
import { describe, expect, it } from 'vitest'

import { writeWholeWork, type WholeWorkInput } from './cijeli-rad'

const base: WholeWorkInput = { workType: 's', title: 'Utjecaj digitalnih alata na kvalitetu rada', meta: { unitId: 'fpzg' }, facts: { profileFound: false } }
const PROSE = new Set(['chapter_draft', 'summary', 'summary_en'])
const prose = (change: (text: string) => string): WholeWorkInput['tamper'] => (text, task) => (PROSE.has(task.kind) ? change(text) : text)

describe('cijeli rad: otpornost', () => {
  it('ponovljeno pisanje istog rada daje isti dokument', async () => {
    const [first, second] = [await writeWholeWork(base), await writeWholeWork(base)]
    expect(first.problems).toEqual([])
    expect(second.docxText).toBe(first.docxText)
  }, 60_000)

  it('neuredan odgovor modela ne ostavlja trag u Wordu', async () => {
    const result = await writeWholeWork({ ...base, tamper: prose((text) => `Evo teksta:\n\n## Naslov modela\n\n${text.replace('Važno je naglasiti', '**Važno je naglasiti**').replace('Usporedba', '*Usporedba*<br>')}\n\nRUČNO PROVJERI:\n- [PROVJERI STR.] uz Horvat (2015)`.replace(/\n/g, '\r\n')) })
    expect(result.problems).toEqual([])
    expect(result.docxText).toContain('Važno je naglasiti')
    expect(result.docxText).not.toMatch(/Evo teksta|RUČNO PROVJERI|\*\p{L}|<br>|## /u)
  }, 60_000)

  it.each<[string, Partial<WholeWorkInput>, RegExp]>([
    ['nečitljiv plan', { tamper: (text, task) => (task.kind === 'plan' ? 'Nemam plan.' : text) }, /^plan /],
    ['prazno poglavlje', { tamper: (text, task) => (task.kind === 'chapter_draft' ? '' : text) }, /nije napisano|staje/],
    ['citat izvora kojeg nema', { tamper: (text, task) => (task.kind === 'chapter_draft' ? `${text}\n\nTvrdnja iz nepostojećeg djela (Nepostojić, 1999, str. 3).` : text) }, /citira izvor kojeg nema/],
    ['prekratak rad', { tamper: (text, task) => (task.kind === 'chapter_draft' ? text.slice(0, 300) : text) }, /^opseg /],
    ['nečitljiv završni pregled', { tamper: (text, task) => (task.kind === 'final_review' ? 'ok' : text) }, /završni pregled/],
    ['tekst izgubljen u Wordu', { tamperDocx: (text) => text.replace(/Važno je naglasiti[^.]*\./, '') }, /u Wordu nedostaje/],
    ['trag alata u Wordu', { tamperDocx: (text) => `${text} [I1.1]` }, /ključ odlomka/],
  ])('negativna kontrola: %s', async (_name, change, expected) => {
    expect((await writeWholeWork({ ...base, ...change })).problems.join('\n')).toMatch(new RegExp(expected.source, 'm'))
  }, 60_000)
})
