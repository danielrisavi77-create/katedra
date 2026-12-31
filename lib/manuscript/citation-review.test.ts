// Drugi pogled na tvrdnje bez izvora: miče se samo ono što odgovor izričito oslobodi, a kod čuva nove podatke.
import { describe, expect, it, vi } from 'vitest'
import { extractCitationJson } from './citation-check'
import { CITATION_REVIEW_LIMITS, parseCitationReview, reviewCitationCheck, type CitationReviewRequest } from './citation-review'

const CITED = 'Zakon traži suglasnost stanara za postavljanje kamera (Horvat, 2020).'
const CONCLUSION = 'Kamera postavljena bez suglasnosti zato nije zakonita.'
const FACT = 'Zato većina stambenih zgrada u gradu kamere uopće nema.'
const NUMBERED = 'Zato je broj takvih kamera pao za 37 posto u jednoj godini.'
const TEXT = `Uvodni odlomak bez ikakvih nalaza stoji ovdje.\n\n${CITED} ${CONCLUSION} ${FACT} ${NUMBERED}`
const row = (quote: string, extra: object = {}) => ({ quote, problem: 'bez_izvora', note: 'Nema izvora.', severity: 'vazno', ...extra })
const check = (...findings: object[]) => `<!-- CITATI:JSON -->${JSON.stringify({ findings })}<!-- /CITATI:JSON -->`
const quotes = (raw: string) => (extractCitationJson(raw) as { findings: Array<{ quote: string }> }).findings.map((item) => item.quote)
const verdicts = (...values: string[]) => JSON.stringify({ ocjene: values.map((izvor, index) => ({ n: index + 1, razlog: 'x', izvor })) })

describe('drugi pogled na tvrdnje bez izvora', () => {
  it('miče autorov zaključak, a tvrdnja ostaje; šalje samo odlomak s rečenicama', async () => {
    const ask = vi.fn(async (_request: CitationReviewRequest) => verdicts('nije_potreban', 'potreban'))
    const out = await reviewCitationCheck(check(row(CONCLUSION), row(FACT)), TEXT, ask)
    expect(quotes(out)).toEqual([FACT])
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toEqual({ chapterText: TEXT.split('\n\n')[1], reviewSentences: [CONCLUSION, FACT] })
  })

  it('negativna kontrola: brojka koje drugdje u poglavlju nema ostaje nalaz i uz odgovor da izvor nije potreban', async () => {
    const out = await reviewCitationCheck(check(row(CONCLUSION), row(NUMBERED)), TEXT, async () => verdicts('nije_potreban', 'nije_potreban'))
    expect(quotes(out)).toEqual([NUMBERED])
  })

  it('nečitljiv, prazan ili proturječan odgovor i neuspio poziv ne diraju provjeru', async () => {
    const raw = check(row(CONCLUSION), row(FACT))
    for (const answer of ['', 'nije JSON', '{"ocjene":[]}', '{"ocjene":[{"n":9,"izvor":"nije_potreban"}]}']) expect(await reviewCitationCheck(raw, TEXT, async () => answer)).toBe(raw)
    expect(await reviewCitationCheck(raw, TEXT, async () => { throw new Error('mreža') })).toBe(raw)
    expect(parseCitationReview('{"ocjene":[{"n":1,"izvor":"nije_potreban"},{"n":1,"izvor":"potreban"}]}', 1).size).toBe(0)
  })

  it('ostale vrste nalaza, nalaz s osloncem i priznata oznaka ne pregledavaju se', async () => {
    const marked = 'Stanari kamere rijetko prijavljuju nadležnom tijelu [TREBA IZVOR].'
    const ask = vi.fn(async () => verdicts('nije_potreban'))
    const raw = check(row(CITED, { problem: 'izvor_ne_podupire' }), row(FACT, { oslonac: 'I1.2' }), row(marked))
    expect(await reviewCitationCheck(raw, `${TEXT}\n\n${marked}`, ask)).toBe(raw)
    expect(ask).not.toHaveBeenCalled()
  })

  it('mnogo nalaza ide u ograničenom broju poziva, a nepregledani ostaju', async () => {
    const sentences = Array.from({ length: 40 }, (_, index) => `Zaključak ${'abcdefghijklmnopqrstuvwxyz'[index % 26]}${'xy'[Math.floor(index / 26)]} slijedi iz ranije citiranih rečenica.`)
    const ask = vi.fn(async (request: CitationReviewRequest) => verdicts(...request.reviewSentences.map(() => 'nije_potreban')))
    const out = await reviewCitationCheck(check(...sentences.map((sentence) => row(sentence))), sentences.join(' '), ask)
    expect(ask).toHaveBeenCalledTimes(CITATION_REVIEW_LIMITS.calls)
    expect(quotes(out)).toHaveLength(40 - CITATION_REVIEW_LIMITS.calls * CITATION_REVIEW_LIMITS.sentences)
  })
})
