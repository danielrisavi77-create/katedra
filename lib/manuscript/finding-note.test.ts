import { describe, expect, it } from 'vitest'
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, parseCitationCheckResponse, scanChapterCitations } from './citation-check'
import { describeOnly } from './finding-note'
import type { ManuscriptSourceV1 } from './types'

const HORVAT: ManuscriptSourceV1 = { id: 'h', title: 'Socijalna Europa', authors: 'Horvat, Ana', year: '2020', verified: true, abstract: 'Potpora iznosi 41,5 %.' }
const KOVAC: ManuscriptSourceV1 = { id: 'k', title: 'Mladi i politika', authors: 'Kovač, Ivan', year: '2021', verified: true, abstract: 'Odaziv iznosi 72,4 %.' }

describe('bilješka nalaza opisuje, ne naređuje', () => {
  it.each([
    ['Stranica nije potvrđena. Stranicu 41 potvrdi u izvoru.', 'Stranica nije potvrđena.'],
    ['Brojke 12 nema u sažetku; puni tekst nije pročitan, pa je provjeri u izvoru.', 'Brojke 12 nema u sažetku; puni tekst nije pročitan.'],
    ['Izvadak tvrdnju ne nosi, tvrdnju treba provjeriti u punom tekstu.', ''],
    ['Izvor govori o drugoj skupini. Student treba dodati izvor.', 'Izvor govori o drugoj skupini.'],
    ['Dodaj izvor ili je ublaži.', ''],
  ])('%s', (note, expected) => expect(describeOnly(note)).toBe(expected))

  it.each(['Izvor to ne potvrdi ni na jednom mjestu.', 'Horvat (2020) govori o studentima, a tvrdnja o zaposlenicima.', 'Autor koji navedi brojku nije na popisu.'])('negativna kontrola: opis ostaje znak po znak: %s', (note) => expect(describeOnly(note)).toBe(note))

  it('svaki lokalni nalaz o izvoru, stranici i brojci izlazi bez naloga', () => {
    const text = [
      'Tvrdnja čeka potporu [TREBA IZVOR].', 'Navod stoji ovdje (Horvat, 2020) [PROVJERI STR.].', 'Propis to uređuje [PROVJERI ČL.].', 'Objava je poznata [PROVJERI NN BR.].',
      'Sud to izričito kaže (Horvat, 2020, odl. 374).', 'Ovo nema na popisu (Perić, 2018).', 'Godina je druga (Horvat, 2015).', 'Ključ je pogrešan [@nepoznat2019].',
      'Odaziv iznosi 72,4 % (Horvat, 2020).', 'Udio iznosi 63,8 % (Horvat, 2020).',
    ].join('\n\n')
    const alone = scanChapterCitations('Udio poduzeća narastao je na 40 %.', [])
    const findings = [...scanChapterCitations(text, [HORVAT, KOVAC], [{ sourceId: 'h', text: 'Potpora iznosi 41,5 %.' }]).findings, ...scanChapterCitations(text, [HORVAT, KOVAC]).findings, ...alone.findings]
    expect(new Set(findings.map((item) => item.problem))).toEqual(new Set(['oznaka', 'provjeri_stranicu', 'izvor_nije_na_popisu', 'brojka_iz_drugog_izvora', 'brojka_nije_u_gradi', 'brojka_bez_izvora']))
    for (const item of findings) expect(describeOnly(item.note), item.note).toBe(item.note)
  })

  it('nalog iz odgovora modela ne ulazi u nalaz; kad je cijela bilješka nalog, ostaje opis problema', () => {
    const quote = 'Navod stoji ovdje (Horvat, 2020, str. 41).'
    const parse = (note: string) => parseCitationCheckResponse(`${CITATION_JSON_OPEN}${JSON.stringify({ findings: [{ quote, problem: 'provjeri_stranicu', note, severity: 'sitno' }] })}${CITATION_JSON_CLOSE}`, quote)
    expect(parse('Odlomak nema oznaku stranice. Stranicu 41 potvrdi u izvoru.')).toMatchObject({ ok: true, findings: [{ note: 'Odlomak nema oznaku stranice.' }] })
    expect(parse('Potvrdi stranicu u izvoru.')).toMatchObject({ ok: true, findings: [{ note: 'Stranica nije potvrđena.' }] })
  })
})
