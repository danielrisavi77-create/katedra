import { describe, expect, it } from 'vitest'

import { MARKERS } from '../agents/doctrine'
import { buildCitationCheckMessages, citationSummaryLine, countFindings, mergeFindings, parseCitationCheckResponse, scanChapterCitations, splitMarkers, splitSentences } from './citation-check'
import { createManuscript, createSection } from './model'
import type { ManuscriptSourceV1 } from './types'

const sources: ManuscriptSourceV1[] = [
  { id: 'a', title: 'A Strategy of Decision', authors: 'Lindblom, Charles', year: '1959', verified: true },
  { id: 'b', title: 'Politika Europske unije', authors: 'Horvat, Ana', year: '2020', verified: false },
]

describe('scanChapterCitations', () => {
  it('finds each marker with its sentence', () => {
    const text = `Tvrdnja bez potpore ${MARKERS.needsSource}. Stranica je nepoznata ${MARKERS.checkPage}. Propis ${MARKERS.checkGazette} i ${MARKERS.checkArticle} treba provjeriti.`
    const scan = scanChapterCitations(text, [])
    const markers = scan.findings.filter((finding) => finding.problem === 'oznaka')
    expect(markers).toHaveLength(3)
    expect(markers.find((finding) => finding.quote.includes('bez potpore'))?.severity).toBe('vazno')
    expect(markers.find((finding) => finding.quote.includes('Stranica'))?.severity).toBe('sitno')
  })

  it('accepts author-year citations that match a listed source, with or without page', () => {
    const text = 'Odluke su postupne (Lindblom, 1959: 81). Unija se širi (Horvat, 2020., str. 12).'
    const scan = scanChapterCitations(text, sources)
    expect(scan.findings).toEqual([])
    expect(scan.citationsInText).toBe(2)
    expect(scan.uncitedSources).toEqual([])
  })

  it('flags a cited author that is not in the source list and a year that disagrees', () => {
    const text = 'Odluke su postupne (Dahl, 1961: 5). Unija se širi (Horvat, 2018: 12).'
    const scan = scanChapterCitations(text, sources)
    const notes = scan.findings.map((finding) => `${finding.problem}|${finding.severity}`)
    expect(notes).toEqual(['izvor_nije_na_popisu|kriticno', 'izvor_nije_na_popisu|vazno'])
    expect(scan.findings[1].note).toContain('2020')
  })

  it('maps numeric citations to the source list by position and flags out-of-range numbers', () => {
    const scan = scanChapterCitations('Prva tvrdnja [1]. Druga tvrdnja [7].', sources)
    expect(scan.findings).toHaveLength(1)
    expect(scan.findings[0].quote).toBe('Druga tvrdnja [7].')
    expect(scan.uncitedSources).toEqual([expect.stringContaining('Horvat')])
  })

  it('reads (12) as a numeric citation only when no author-year citations exist', () => {
    expect(scanChapterCitations('Tvrdnja (1).', sources).findings).toEqual([])
    expect(scanChapterCitations('Tvrdnja (Horvat, 2020: 3). Druga (9).', sources).findings).toEqual([])
  })

  it('flags numbers and percentages with no citation nearby, but not years, pages or cited numbers', () => {
    const text = 'Nezaposlenost je pala na 12,5 % u 2019. godini. Nešto prije toga nije bilo ništa. Ništa se nije dogodilo ovdje. Udio je 40 % (Horvat, 2020: 3). Vidi str. 45.'
    const scan = scanChapterCitations(text, sources)
    const flagged = scan.findings.filter((finding) => finding.problem === 'brojka_bez_izvora')
    expect(flagged.map((finding) => finding.quote)).toEqual(['Nezaposlenost je pala na 12,5 % u 2019. godini.'])
  })

  it('lists sources the chapter never cites', () => {
    const scan = scanChapterCitations('Samo jedan izvor (Lindblom, 1959: 2).', sources)
    expect(scan.uncitedSources).toHaveLength(1)
    expect(scan.uncitedSources[0]).toContain('Horvat')
  })

  it('keeps abbreviations inside one sentence', () => {
    expect(splitSentences('Vidi (Horvat, 2020., str. 12). Sljedeća rečenica.')).toHaveLength(2)
  })
})

describe('mergeFindings and counts', () => {
  it('dedupes by quote, keeps the more severe finding and joins origins', () => {
    const scan = scanChapterCitations('Udio je 40 % i raste.', [])
    const ai = parseCitationCheckResponse('<!-- CITATI:JSON -->{"findings":[{"quote":"Udio je 40 % i raste.","problem":"brojka_nije_u_izvoru","note":"Nema u izvoru.","severity":"kriticno"}]}<!-- /CITATI:JSON -->', 'Udio je 40 % i raste.')
    expect(ai.ok).toBe(true)
    const merged = mergeFindings(scan.findings, ai.ok ? ai.findings : [])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ severity: 'kriticno', origin: 'both' })
    expect(merged[0].note).toContain('Nema u izvoru.')
    expect(countFindings(merged)).toMatchObject({ total: 1, kriticno: 1 })
  })
})

describe('parseCitationCheckResponse', () => {
  const text = 'Prva rečenica. Druga rečenica s brojkom 5.'
  const wrap = (body: string) => `Evo:\n<!-- CITATI:JSON -->\n${body}\n<!-- /CITATI:JSON -->`

  it('parses a valid block, trims long quotes, drops unknown problems and defaults severity', () => {
    const long = 'x'.repeat(400)
    const result = parseCitationCheckResponse(wrap(`{"findings":[{"quote":"Druga rečenica s brojkom 5.","problem":"bez_izvora","note":"n"},{"quote":"${long}","problem":"bez_izvora","note":"n","severity":"sitno"},{"quote":"a","problem":"izmisljeno"}]}`), text)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.findings).toHaveLength(2)
    expect(result.findings[0]).toMatchObject({ severity: 'vazno', origin: 'ai', located: true })
    expect(result.findings[1].quote.length).toBeLessThanOrEqual(200)
    expect(result.findings[1].located).toBe(false)
  })

  it('tolerates code fences and trailing commas', () => {
    const result = parseCitationCheckResponse(wrap('```json\n{"findings":[{"quote":"Prva rečenica.","problem":"provjeri_stranicu","note":"n","severity":"sitno",},]}\n```'), text)
    expect(result.ok && result.findings).toHaveLength(1)
  })

  it('reports garbage or a missing block as a failure instead of passing', () => {
    expect(parseCitationCheckResponse('nema bloka', text).ok).toBe(false)
    expect(parseCitationCheckResponse(wrap('to nije json'), text).ok).toBe(false)
    expect(parseCitationCheckResponse(wrap('{"nalazi":1}'), text).ok).toBe(false)
  })
})

describe('prompt and wording', () => {
  it('builds a single user message with doctrine, sources, chapter text and the JSON contract', () => {
    const base = createManuscript({ projectId: 'p1', title: 'Rad', workType: 's' })
    const section = createSection({ title: '1. Uvod', order: 0 })
    const messages = buildCitationCheckMessages({ manuscript: { ...base, sections: [section], sources }, sectionId: section.id, chapterText: 'Tekst poglavlja.' })
    expect(messages).toHaveLength(1)
    const content = messages[0].content
    expect(content).toContain('ZADATAK citation')
    expect(content).toContain('Horvat, Ana (2020) Politika Europske unije')
    expect(content).toContain('Tekst poglavlja.')
    expect(content).toContain('<!-- CITATI:JSON -->')
    expect(content).toContain('provjerava Lekta')
  })

  it('never describes an incomplete check as passed', () => {
    const counts = countFindings([])
    expect(citationSummaryLine({ status: 'done', counts })).toBe('Citati: bez nalaza')
    expect(citationSummaryLine({ status: 'failed', counts, aiFailed: true })).toContain('AI provjera nije uspjela')
    expect(citationSummaryLine({ status: 'failed', counts, aiFailed: true })).not.toContain('bez nalaza')
  })

  it('splits markers for highlighting', () => {
    expect(splitMarkers(`a ${MARKERS.needsSource} b`)).toEqual([{ text: 'a ', marker: false }, { text: MARKERS.needsSource, marker: true }, { text: ' b', marker: false }])
  })
})

describe('buildCitationCheckMessages s profilom', () => {
  it('nosi citatni dijalekt iz profila fakulteta', async () => {
    const { buildCitationCheckMessages } = await import('./citation-check')
    const manuscript = { title: 'T', projectId: 'p', sections: [{ id: 's1', title: '1. Uvod', kind: 'chapter' }], sources: [], meta: {} } as any
    const [msg] = buildCitationCheckMessages({ manuscript, sectionId: 's1', chapterText: 'Tekst.', profile: { citation: 'vancouver' } })
    expect(msg.content).toContain('Vancouver')
  })
})

describe('nalazi iz pregleda PR #75', () => {
  const src = (over: Record<string, unknown>) => ({ id: 'a', title: 'Naslov', verified: false, ...over }) as any
  it('jednoznamenkasti citat u zagradi je numerički citat', () => {
    const result = scanChapterCitations('Udio je 40 % (1).', [src({ authors: 'Horvat, Ana', year: '2020' })])
    expect(result.findings.some((f) => f.problem === 'brojka_bez_izvora')).toBe(false)
    expect(result.uncitedSources).toHaveLength(0)
  })
  it('autor se ne prepoznaje iz riječi u naslovu kad postoji polje autora', () => {
    const result = scanChapterCitations('Tvrdnja (Smith, 2020).', [src({ authors: 'Horvat, Ana', title: 'Smith and economic theory', year: '2020' })])
    expect(result.findings.length).toBeGreaterThan(0)
  })
  it('neprepoznatljivi nalazi znače neuspjelu provjeru', () => {
    const raw = '<!-- CITATI:JSON -->{"findings":[{"quote":"x","problem":"missing_source"}]}<!-- /CITATI:JSON -->'
    expect(parseCitationCheckResponse(raw, 'x').ok).toBe(false)
  })
})
