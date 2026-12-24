// Spoj dviju grana vala 13: popravak izvora i prijenos ranijih rezultata rade nad istim tekstom poglavlja.
import { describe, expect, it, vi } from 'vitest'
import type { EvidenceSourceRecord } from '../evidence/types'
import { carriedItems } from './carry-over'
import { CITATION_JSON_CLOSE, CITATION_JSON_OPEN, scanChapterCitations } from './citation-check'
import { createManuscript } from './model'
import { protectionFor } from './source-repair/policy'
import { repairSources, type RepairInput } from './source-repair/run'
import type { ManuscriptSourceV1 } from './types'

const HORVAT: ManuscriptSourceV1 = { id: 'h', title: 'Studentsko odgađanje', authors: 'Horvat, Ana', year: '2020', verified: true, type: 'article' }
const PASSAGE = 'U ispitanom uzorku studenata prokrastinacija se redovito javlja kod 46,5 % sudionika, najčešće pri pisanju dužih radova.'
const RECORD: EvidenceSourceRecord = {
  sourceId: 'h', fileName: 'h.pdf', pageCount: 1, pageKind: 'printed', hints: {}, textChars: 1_000, ingestedAt: '2026-12-22T00:00:00.000Z',
  passages: [{ id: 'h-0', sourceId: 'h', pageLabel: '12', pageKind: 'printed', passage: 1, text: PASSAGE, charStart: 0, charEnd: PASSAGE.length }],
}
const CLAIM = 'Prokrastinacija se javlja kod 46,5 % studenata u uzorku (Horvat, 2020: [PROVJERI STR.]).'
const FIXED = 'Prokrastinacija se javlja kod 46,5 % studenata u uzorku (Horvat, 2020: 12).'

async function repair(text: string) {
  const propose = vi.fn(async () => '{"popravci":[]}')
  const check = vi.fn(async () => `${CITATION_JSON_OPEN}{"findings":[]}${CITATION_JSON_CLOSE}`)
  const input: RepairInput = {
    text, findings: scanChapterCitations(text, [HORVAT]).findings, material: { sources: [HORVAT], records: [RECORD] }, evidence: [],
    style: { key: 'fpzg', pages: 'svaki', footnotes: false, numeric: false }, protection: protectionFor({ meta: {}, sources: [] }),
    budget: { calls: 0, searches: 0 }, signal: new AbortController().signal, ports: { propose, check, current: () => true, isBudgetError: () => false },
  }
  return { out: await repairSources(input), propose }
}

describe('popravak izvora i prijenos ranijih rezultata', () => {
  it('kasniji dio dobiva popravljenu rečenicu; nepopravljena se ne prenosi', async () => {
    const text = `Istraživanja odgađanja obveza razlikuju se po uzorku. ${CLAIM}`
    const manuscript = createManuscript({ projectId: 'p', workType: 'd' })
    const [review, later] = manuscript.sections
    review.title = 'Pregled literature'
    later.title = 'Rasprava'
    const carried = (value: string) => carriedItems({ sections: [{ ...review, order: 0 }, { ...later, order: 1 }] }, later.id, { [review.id]: value }).map((item) => item.text)
    const { out } = await repair(text)
    expect(out.text).toContain(FIXED)
    expect(carried(text).join(' ')).not.toContain('46,5 %')
    expect(carried(out.text)).toContain(FIXED)
  })

  it('u poglavlju s vlastitim proračunom popravlja citat, a izračun i decimale ne dira i ne plaća', async () => {
    const own = 'f_r = 1475 / 60 = 24,5833 Hz\nBPFO = 9 · 9,7918 = 88,1260 Hz\n\nFrekvencija vanjskog prstena iznosi 88,13 Hz, a omjer promjera (0,35) ostaje stalan.'
    const { out, propose } = await repair(`${own}\n\nUvodna rečenica odlomka najavljuje temu. ${CLAIM}`)
    expect(out.text).toBe(`${own}\n\nUvodna rečenica odlomka najavljuje temu. ${FIXED}`)
    expect(propose).not.toHaveBeenCalled()
    expect(out.log.open).toEqual([])
  })
})
