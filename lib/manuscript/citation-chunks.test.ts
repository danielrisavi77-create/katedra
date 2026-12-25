import { describe, expect, it, vi } from 'vitest'

import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, parseCitationCheckResponse } from './citation-check'
import { CITATION_CHUNK_CHARS, CITATION_SINGLE_MAX_CHARS, checkCitationsInParts, citationCheckParts, mergeCitationCheckOutputs } from './citation-chunks'
import { citationCheckOutput } from './source-repair/record'

/** Poglavlje od oko `chars` znakova: odlomci od nekoliko rečenica s citatima autor-godina. */
function longChapter(chars: number, paragraphChars = 900): string {
  const paragraphs: string[] = []
  let total = 0
  let n = 0
  while (total < chars) {
    n += 1
    const sentences: string[] = []
    let length = 0
    let s = 0
    while (length < paragraphChars) {
      s += 1
      const sentence = `Rečenica ${n}.${s} tvrdi da populizam na mrežama mijenja javnu raspravu (Horvat, 2020, str. ${s}).`
      sentences.push(sentence)
      length += sentence.length + 1
    }
    const paragraph = sentences.join(' ')
    paragraphs.push(paragraph)
    total += paragraph.length + 2
  }
  return paragraphs.join('\n\n')
}

/** Dugo poglavlje: trostruka granica jednog poziva (CITATION_SINGLE_MAX_CHARS), pa ide u najmanje tri dijela. */
const LONG_CHARS = 3 * CITATION_SINGLE_MAX_CHARS

const block = (findings: unknown[]) => `${CITATION_JSON_OPEN}${JSON.stringify({ findings })}${CITATION_JSON_CLOSE}`
const squash = (value: string) => value.replace(/\s+/g, '')

/** Svaki odlomak teksta nalazi se cijeli u točno jednom dijelu. */
function paragraphsIntact(text: string, parts: readonly string[]): boolean {
  return text.split(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/).filter((p) => p.trim()).every((paragraph) => parts.filter((part) => part.includes(paragraph.trim())).length === 1)
}

describe('dijelovi poglavlja za provjeru citata', () => {
  it('kratko poglavlje ostaje jedan dio, doslovno isti tekst kao prije dijeljenja', () => {
    const text = longChapter(CITATION_SINGLE_MAX_CHARS - 2_000)
    expect(text.length).toBeLessThanOrEqual(CITATION_SINGLE_MAX_CHARS)
    expect(citationCheckParts(text)).toEqual([text])
    const edge = 'a '.repeat(CITATION_SINGLE_MAX_CHARS / 2)
    expect(edge.length).toBe(CITATION_SINGLE_MAX_CHARS)
    expect(citationCheckParts(edge)).toEqual([edge])
  })

  it('dugo poglavlje (trostruka granica jednog poziva): dijelovi do granice, na granicama odlomaka, doslovni podnizovi, bez gubitka teksta', () => {
    const text = longChapter(LONG_CHARS)
    const parts = citationCheckParts(text)
    expect(parts.length).toBeGreaterThanOrEqual(3)
    let cursor = 0
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(CITATION_CHUNK_CHARS)
      const at = text.indexOf(part, cursor)
      expect(at).toBeGreaterThanOrEqual(cursor)
      // Dio počinje na početku teksta ili odmah iza praznog retka.
      expect(at === 0 || text.slice(0, at).endsWith('\n\n')).toBe(true)
      cursor = at + part.length
    }
    expect(squash(parts.join(''))).toBe(squash(text))
    expect(paragraphsIntact(text, parts)).toBe(true)
    // Deterministički: isti tekst daje iste dijelove (oporavak na serveru računa na to).
    expect(citationCheckParts(text)).toEqual(parts)
  })

  it('negativna kontrola: rezanje na fiksnu širinu bi presjeklo odlomak, provjera to hvata', () => {
    const text = longChapter(LONG_CHARS)
    const naive: string[] = []
    for (let i = 0; i < text.length; i += CITATION_CHUNK_CHARS) naive.push(text.slice(i, i + CITATION_CHUNK_CHARS))
    expect(paragraphsIntact(text, naive)).toBe(false)
  })

  it('CRLF prijelomi su granice odlomaka kao i LF', () => {
    const text = longChapter(LONG_CHARS).replace(/\n/g, '\r\n')
    const parts = citationCheckParts(text)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => text.includes(part) && part.length <= CITATION_CHUNK_CHARS)).toBe(true)
    expect(paragraphsIntact(text, parts)).toBe(true)
  })

  it('predug odlomak se dijeli na rečenice, a preduga rečenica na riječi, nikad usred riječi', () => {
    const oneParagraph = longChapter(20_000, 25_000)
    expect(oneParagraph.includes('\n')).toBe(false)
    const parts = citationCheckParts(oneParagraph, { single: 1_000, chunk: 5_000 })
    expect(parts.length).toBeGreaterThanOrEqual(4)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(5_000)
      expect(part).toMatch(/^Rečenica /)
      expect(part).toMatch(/\)\.$/)
    }
    const words = Array.from({ length: 3_000 }, (_, i) => `riječ${i}`).join(' ')
    const wordParts = citationCheckParts(words, { single: 100, chunk: 1_000 })
    expect(wordParts.every((part) => part.length <= 1_000)).toBe(true)
    expect(wordParts.join(' ')).toBe(words)
    const blob = 'x'.repeat(2_500)
    expect(citationCheckParts(blob, { single: 100, chunk: 1_000 })).toEqual(['x'.repeat(1_000), 'x'.repeat(1_000), 'x'.repeat(500)])
    expect(() => citationCheckParts(blob, { single: 100, chunk: 0 })).toThrow(/neispravna/)
  })
})

describe('spajanje nalaza po dijelovima', () => {
  const text = longChapter(LONG_CHARS)
  const parts = citationCheckParts(text)
  const firstSentence = (part: string) => part.split(/(?<=\.\)\.)\s/)[0]

  it('spaja redom dijelova, uklanja duplikat istog citata i problema, citat ostaje doslovan i pronađen u poglavlju', () => {
    const outputs = parts.map((part, index) => block([
      { quote: firstSentence(part), problem: 'provjeri_stranicu', note: `Dio ${index + 1}.`, severity: 'sitno' },
      { quote: firstSentence(parts[0]), problem: 'provjeri_stranicu', note: 'Duplikat.', severity: 'vazno' },
    ]))
    const merged = mergeCitationCheckOutputs(outputs)
    if (merged.ok === false) throw new Error(merged.reason)
    expect(merged.findings).toBe(parts.length)
    const rows = (JSON.parse(merged.raw.slice(CITATION_JSON_OPEN.length, -CITATION_JSON_CLOSE.length)) as { findings: Array<{ quote: string; note: string }> }).findings
    expect(rows.map((row) => row.quote)).toEqual(parts.map(firstSentence))
    expect(rows[0].note).toBe('Dio 1.')
    for (const row of rows) expect(text.includes(row.quote)).toBe(true)
    // Studio čita spojeni blok istim parserom: svi nalazi su pronađeni u cijelom poglavlju.
    const parsed = parseCitationCheckResponse(merged.raw, text)
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings).toHaveLength(parts.length)
    expect(parsed.findings.every((finding) => finding.located && finding.origin === 'ai')).toBe(true)
  })

  it('citat se ne prepisuje: unutarnji razmaci i duljina ostaju kakve je model vratio', () => {
    const quote = 'Tvrdnja  s   dvostrukim razmacima koja je dulja od dvjesto znakova '.repeat(4)
    const merged = mergeCitationCheckOutputs([block([{ quote, problem: 'bez_izvora' }]), block([])])
    if (merged.ok === false) throw new Error(merged.reason)
    expect(merged.raw).toContain(JSON.stringify(quote))
  })

  it('oslonac tvrdnje bez izvora prolazi spajanje i ponovni zapis provjere', () => {
    const text = 'Planiranje smanjuje odgađanje obveza.'
    const merged = mergeCitationCheckOutputs([block([{ quote: text, problem: 'bez_izvora', severity: 'vazno', oslonac: 'I14.2' }]), block([])])
    if (merged.ok === false) throw new Error(merged.reason)
    const read = (raw: string) => { const out = parseCitationCheckResponse(raw, text); return out.ok ? out.findings : [] }
    expect(read(merged.raw)[0].supportKey).toBe('I14')
    expect(read(citationCheckOutput(read(merged.raw)))[0].supportKey).toBe('I14')
  })

  it('isti citat s drugim problemom nije duplikat; nepoznati problemi se odbacuju kao u parseru', () => {
    const merged = mergeCitationCheckOutputs([
      block([{ quote: 'A.', problem: 'bez_izvora' }, { quote: 'A.', problem: 'oznaka' }]),
      block([{ quote: 'A.', problem: 'provjeri_stranicu' }, { quote: ' a. ', problem: 'bez_izvora' }]),
    ])
    expect(merged).toMatchObject({ ok: true, findings: 2 })
  })

  it('nečitljiv ili neočekivan odgovor bilo kojeg dijela obara spajanje s brojem dijela (negativne kontrole)', () => {
    const ok = block([])
    expect(mergeCitationCheckOutputs([ok, 'bez bloka', ok])).toMatchObject({ ok: false, part: 2 })
    expect(mergeCitationCheckOutputs([ok, ok, `${CITATION_JSON_OPEN}{"nalazi":[]}${CITATION_JSON_CLOSE}`])).toMatchObject({ ok: false, part: 3, reason: 'JSON nema popis nalaza.' })
    expect(mergeCitationCheckOutputs([block([{ quote: 'A.', problem: 'izmisljeno' }]), ok])).toMatchObject({ ok: false, part: 1 })
    expect(mergeCitationCheckOutputs([ok, ok])).toMatchObject({ ok: true, findings: 0 })
  })
})

describe('provjera po dijelovima (preglednik)', () => {
  it('kratko poglavlje: jedan poziv, izvorni odgovor nepromijenjen', async () => {
    const check = vi.fn(async () => 'izvorni odgovor')
    await expect(checkCitationsInParts('Kratko poglavlje.', check)).resolves.toEqual({ ok: true, raw: 'izvorni odgovor' })
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith('Kratko poglavlje.', 0, 1)
  })

  it('dugo poglavlje: poziv po dijelu redom, spojeni blok; greška poziva prekida bez ostalih poziva', async () => {
    const text = longChapter(LONG_CHARS)
    const parts = citationCheckParts(text)
    const seen: string[] = []
    const result = await checkCitationsInParts(text, async (part, index, total) => {
      expect(total).toBe(parts.length)
      seen.push(part)
      return block(index === 0 ? [{ quote: part.slice(0, 40), problem: 'bez_izvora' }] : [])
    })
    expect(seen).toEqual(parts)
    expect(result).toMatchObject({ ok: true })
    const failing = vi.fn(async (_part: string, index: number) => { if (index === 1) throw new Error('402'); return block([]) })
    await expect(checkCitationsInParts(text, failing)).rejects.toThrow('402')
    expect(failing).toHaveBeenCalledTimes(2)
  })
})

describe('spajanje dijelova čuva odnos izvora (RP8)', () => {
  it('relation i source prolaze spajanje i parser ih čita', () => {
    const part = (quote: string, relation: string) => `${CITATION_JSON_OPEN}${JSON.stringify({ findings: [{ quote, problem: 'izvor_ne_podupire', relation, source: 'I1', note: 'n', severity: 'vazno' }] })}${CITATION_JSON_CLOSE}`
    const merged = mergeCitationCheckOutputs([part('Prva tvrdnja (Horvat, 2020).', 'contextualizes'), part('Druga tvrdnja (Horvat, 2020).', 'contradicts')])
    if (merged.ok === false) throw new Error(merged.reason)
    const parsed = parseCitationCheckResponse(merged.raw, 'Prva tvrdnja (Horvat, 2020). Druga tvrdnja (Horvat, 2020).')
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings.map((finding) => finding.relation)).toEqual(['contextualizes', 'contradicts'])
  })

  it('supports uz provjeri_stranicu prolazi spajanje dijelova; uz drugi problem se ne prenosi (negativna kontrola)', () => {
    const row = (quote: string, problem: string) => `${CITATION_JSON_OPEN}${JSON.stringify({ findings: [{ quote, problem, relation: 'supports', source: 'I1', note: 'n', severity: 'sitno' }] })}${CITATION_JSON_CLOSE}`
    const merged = mergeCitationCheckOutputs([row('Prva tvrdnja (Horvat, 2020).', 'provjeri_stranicu'), row('Druga tvrdnja (Horvat, 2020).', 'bez_izvora')])
    if (merged.ok === false) throw new Error(merged.reason)
    const rows = (JSON.parse(merged.raw.slice(CITATION_JSON_OPEN.length, -CITATION_JSON_CLOSE.length)) as { findings: Array<{ relation?: string }> }).findings
    expect(rows.map((item) => item.relation)).toEqual(['supports', undefined])
  })
})
