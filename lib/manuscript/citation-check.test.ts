import { describe, expect, it } from 'vitest'

import { MARKERS } from '../academic/markers'
import { citationUsage, citedClaims, CITATION_JSON_CLOSE, CITATION_JSON_OPEN, DATA_MARKER_TEMPLATE, MARKER_LIST, citationSummaryLine, countFindings, mergeFindings, parseCitationCheckResponse, relationForProblem, scanChapterCitations, splitMarkers, splitSentences } from './citation-check'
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

// RP8 (rad-audit faza D, pisanje_dokazi.md §2.1): brojka mora biti u građi izvora koji rečenica citira,
// a odgovor provjere razlikuje kontekstualizaciju i proturječje od potpore.
describe('brojke naspram građe citiranog izvora (number-in-source)', () => {
  const closa: ManuscriptSourceV1 = { id: 'closa', title: 'Institutional logics', authors: 'Closa, Carlos', year: '2021', abstract: 'Council held 12 hearings. Support stood at 62,1 %.', verified: false }
  const thinus: ManuscriptSourceV1 = { id: 'thinus', title: 'Transactional Approach', authors: 'Thinus, Pauline', year: '2025', abstract: 'Compliance improved by 16,3 percentage points.', verified: false }

  it('brojka iz izvora A pripisana izvoru B je kritičan lokalni nalaz s imenom izvora u kojem stoji', () => {
    const text = 'Vijeće je održalo 12 saslušanja (Closa, 2021). Usklađenost se popravila za 16,3 postotnih bodova (Closa, 2021: 4).'
    const scan = scanChapterCitations(text, [closa, thinus])
    expect(scan.findings).toHaveLength(1)
    expect(scan.findings[0]).toMatchObject({ problem: 'brojka_iz_drugog_izvora', severity: 'kriticno', origin: 'local', quote: 'Usklađenost se popravila za 16,3 postotnih bodova (Closa, 2021: 4).' })
    expect(scan.findings[0].note).toContain('Thinus')
  })

  it('negativna kontrola: ista brojka uz izvor u kojem stoji nije nalaz; lokator u citatu nije brojka tvrdnje', () => {
    expect(scanChapterCitations('Usklađenost se popravila za 16,3 postotnih bodova (Thinus, 2025: 45).', [closa, thinus]).findings).toEqual([])
  })

  it('narativni citat veže rečenicu s izvorom: Closa (2021) za brojku iz Thinusa je krivi izvor', () => {
    const scan = scanChapterCitations('Prema Closa (2021) usklađenost se popravila za 16,3 postotnih bodova.', [closa, thinus])
    expect(scan.findings.map((finding) => finding.problem)).toEqual(['brojka_iz_drugog_izvora'])
    expect(scan.uncitedSources).toEqual([expect.stringContaining('Thinus')])
  })

  it('brojka koje nema u sažetku je sitan nalaz; kad su pročitani i odlomci punog teksta, važan', () => {
    const text = 'Potpora je iznosila 88,4 % (Thinus, 2025).'
    expect(scanChapterCitations(text, [closa, thinus]).findings[0]).toMatchObject({ problem: 'brojka_nije_u_gradi', severity: 'sitno' })
    const withPassage = scanChapterCitations(text, [closa, thinus], [{ sourceId: 'thinus', text: 'The survey covered 1.200 respondents.' }])
    expect(withPassage.findings[0]).toMatchObject({ problem: 'brojka_nije_u_gradi', severity: 'vazno' })
    expect(scanChapterCitations(text, [closa, thinus], [{ sourceId: 'thinus', text: 'Support reached 88.4 %.' }]).findings).toEqual([])
  })

  it('izvor bez građe ne daje nalaz o brojki (granica, ne nalaz)', () => {
    expect(scanChapterCitations('Udio je 45 % (Horvat, 2020).', sources).findings).toEqual([])
  })
})

describe('odnos izvora prema tvrdnji u odgovoru provjere (supports, contextualizes, contradicts)', () => {
  const text = 'Populizam je tanka ideologija (Sardelić, 2020). Stranka je izgubila potporu (Horvat, 2020).'
  const raw = `<!-- CITATI:JSON -->${JSON.stringify({ findings: [
    { quote: 'Populizam je tanka ideologija (Sardelić, 2020).', problem: 'izvor_ne_podupire', relation: 'contextualizes', source: 'I2', note: 'Sažetak ne spominje tanku ideologiju.', severity: 'vazno' },
    { quote: 'Stranka je izgubila potporu (Horvat, 2020).', problem: 'izvor_ne_podupire', relation: 'contradicts', source: 'I1', note: 'Izvor navodi rast potpore.', severity: 'kriticno' },
    { quote: 'Stranka je izgubila potporu (Horvat, 2020).', problem: 'provjeri_stranicu', relation: 'izmisljeno', source: 'nije-kljuc', note: 'n', severity: 'sitno' },
  ] })}<!-- /CITATI:JSON -->`

  it('parsira odnos i ključ izvora i iznosi ih u bilješci; nepoznat odnos i ključ ne prolaze', () => {
    const parsed = parseCitationCheckResponse(raw, text)
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings[0]).toMatchObject({ relation: 'contextualizes', sourceKey: 'I2' })
    expect(parsed.findings[0].note).toBe('Izvor samo kontekstualizira tvrdnju (I2). Sažetak ne spominje tanku ideologiju.')
    expect(parsed.findings[1]).toMatchObject({ relation: 'contradicts', sourceKey: 'I1' })
    expect(parsed.findings[1].note).toContain('Izvor proturječi tvrdnji (I1).')
    expect(parsed.findings[2].relation).toBeUndefined()
    expect(parsed.findings[2].sourceKey).toBeUndefined()
  })

  it('supports uz provjeri_stranicu: izvor nosi tvrdnju, nepotvrđena je samo stranica (prvi živi test)', () => {
    const pageOnly = `<!-- CITATI:JSON -->${JSON.stringify({ findings: [
      { quote: 'Populizam je tanka ideologija (Sardelić, 2020).', problem: 'provjeri_stranicu', relation: 'supports', source: 'I2', note: 'Tvrdnja je u izvatku sažetka; upiši stranicu iz punog teksta.', severity: 'sitno' },
      // Negativna kontrola: supports uz izvor_ne_podupire je proturječan par; odnos se odbacuje, nalaz ostaje.
      { quote: 'Stranka je izgubila potporu (Horvat, 2020).', problem: 'izvor_ne_podupire', relation: 'supports', source: 'I1', note: 'n', severity: 'vazno' },
    ] })}<!-- /CITATI:JSON -->`
    const parsed = parseCitationCheckResponse(pageOnly, text)
    if (parsed.ok === false) throw new Error(parsed.reason)
    expect(parsed.findings[0]).toMatchObject({ problem: 'provjeri_stranicu', relation: 'supports', sourceKey: 'I2' })
    // Nalog iz odgovora modela ispada iz bilješke, opis ostaje (finding-note).
    expect(parsed.findings[0].note).toBe('Izvor podupire tvrdnju (I2). Tvrdnja je u izvatku sažetka.')
    expect(parsed.findings[1]).toMatchObject({ problem: 'izvor_ne_podupire', sourceKey: 'I1' })
    expect(parsed.findings[1].relation).toBeUndefined()
    expect(relationForProblem('provjeri_stranicu', 'supports')).toBe('supports')
    expect(relationForProblem('bez_izvora', 'supports')).toBeUndefined()
    expect(relationForProblem('izvor_ne_podupire', 'contextualizes')).toBe('contextualizes')
  })

  it('spajanje po citatu čuva odnos najozbiljnijeg nalaza', () => {
    const parsed = parseCitationCheckResponse(raw, text)
    if (parsed.ok === false) throw new Error(parsed.reason)
    const merged = mergeFindings([], parsed.findings)
    expect(merged.find((finding) => finding.quote.startsWith('Stranka'))).toMatchObject({ relation: 'contradicts', severity: 'kriticno' })
  })
})

describe('oslonac tvrdnje bez izvora', () => {
  it('čita se samo uz bez_izvora i samo kao oznaka odlomka', () => {
    const text = 'Planiranje smanjuje odgađanje obveza.'
    const support = (problem: string, oslonac: unknown) => {
      const out = parseCitationCheckResponse(`${CITATION_JSON_OPEN}${JSON.stringify({ findings: [{ quote: text, problem, note: 'Nema.', severity: 'vazno', oslonac }] })}${CITATION_JSON_CLOSE}`, text)
      return out.ok ? out.findings[0].supportKey : 'pad'
    }
    expect(support('bez_izvora', 'I14.2')).toBe('I14')
    expect(support('bez_izvora', '[I14.2, čl. 28]')).toBe('I14')
    expect(support('bez_izvora', 'I3')).toBe('I3')
    expect(support('bez_izvora', 'nema')).toBeUndefined()
    expect(support('bez_izvora', null)).toBeUndefined()
    expect(support('izvor_ne_podupire', 'I14.2')).toBeUndefined()
  })
})

describe('oznaka [PODATAK: opis]', () => {
  it('zaostala oznaka za podatak hvata se prije predaje kao oznaka u tekstu, uz opis bilo koje duljine', () => {
    const scan = scanChapterCitations('Odgovorilo je [PODATAK: broj vraćenih upitnika] ispitanika. Druga rečenica nema oznaku.', [])
    const markers = scan.findings.filter((finding) => finding.problem === 'oznaka')
    expect(markers).toHaveLength(1)
    expect(markers[0].severity).toBe('vazno')
    expect(markers[0].note).toContain('podatak')
    expect(MARKER_LIST).toContain(DATA_MARKER_TEMPLATE)
    expect(splitMarkers('a [PODATAK: x] b').filter((part) => part.marker).map((part) => part.text)).toEqual(['[PODATAK: x]'])
  })

  it('negativna kontrola: obične uglate zagrade i nepotpuna oznaka nisu oznaka', () => {
    const scan = scanChapterCitations('Vidi [1] i [PODATAK bez dvotočke] te [podatak: mala slova].', [])
    expect(scan.findings.filter((finding) => finding.problem === 'oznaka')).toHaveLength(0)
  })
})

it('u MEDLINE popisu prepoznaje prezime prije inicijala i poštuje redoslijed autora', () => {
  const refs = [{ ...sources[0], authors: 'Goldman MB, Thornton KL, Ryley D, et al.', year: '2014' }]
  expect(citationUsage('Nalaz (Goldman i sur., 2014).', refs).cited).toEqual([0])
  expect(citationUsage('Nalaz (Thornton i sur., 2014).', refs).cited).toEqual([])
})

it('ne zamjenjuje godinu u naslovu odlomka godinom nedatiranog izvora', () => {
  const undated = { id: 'office', title: 'Sputnik', authors: 'Office of the Historian', year: 'b. g.', verified: false }
  const text = 'Opis događaja (Office of the Historian, b. g.: Sputnik, 1957, prvi odlomak).'
  expect(citationUsage(text, [undated]).cited).toContain(0)
  expect(citationUsage(text, [undated]).mismatched).toEqual([])
  expect(citationUsage(text, [{ ...undated, year: '1957' }]).mismatched).toContain(0)
})

it('prepoznaje drugu ustanovu iza lokatora bez pretvaranja naslova poglavlja u autora', () => {
  const academy = { id: 'a', title: 'The 41st Academy Awards', authors: 'Academy of Motion Picture Arts and Sciences', year: '1969', verified: false }
  const festival = { id: 'b', title: '2001', authors: 'Festival de Cannes', year: '2018', verified: false }
  const text = 'Usporedba (Festival de Cannes, 2018: Country, Academy of Motion Picture Arts and Sciences, 1969: Highlights).'
  expect(citationUsage(text, [festival, academy]).cited).toEqual([0, 1])
  expect(citationUsage(text, [festival]).unmatched).toEqual([])
})

it('razlikuje više spisa istog autora u istom godištu i istom svesku', () => {
  const volume = ['1919a', '1919b'].map((year) => ({ id: year, title: 'Spis ' + year, authors: 'Weber, Max',
    year, urlOrDoi: 'https://example.org/volume', verified: false }))
  expect(citationUsage('Usporedba (Weber, 1919b: 237).', volume).cited).toEqual([1])
  expect(citationUsage('Weber (1919a) piše.', volume).cited).toEqual([0])
  expect(citationUsage('Weber (1919) piše.', volume).ambiguous).toEqual([[0, 1]])
})

it('priznaje označene stranice autorskog PDF-a bez općenitog prihvaćanja teksta u zagradi', () => {
  const author = [{ id: 'a', title: 'Politika', authors: 'Horvat, Ana', year: '2021', verified: false }]
  expect(citationUsage('Horvat (2021, autorski PDF, 28–31) tvrdi.', author).cited).toEqual([0])
  expect(citationUsage('Horvat (2021, PDF 12) tvrdi.', author).cited).toEqual([0])
  expect(citationUsage('Horvat (2021, tekst bez stranice) tvrdi.', author).cited).toEqual([])
})

it('razlikuje dva akta istog donositelja i godine te uzima u obzir izmjene', () => {
  const acts = ['58/07', '71/07', '22/13', '84/21'].map((nn,i) => ({ id: nn, authors: 'Hrvatski sabor',
    title: 'Zakon, NN ' + nn, year: ['2007','2007','2013','2021'][i], verified: false }))
  expect(citationUsage('Pravo (Hrvatski sabor, 2007, NN 58/2007, čl. 3., 2013, čl. 4. i 2021, čl. 3.).', acts).cited).toEqual([0,2,3])
  expect(citationUsage('Pravo (Hrvatski sabor, 2007, NN 72/07, čl. 3.).', acts).cited).toEqual([])
})

it('razlikuje zapisnike iste ustanove po datumu', () => {
  const meetings = ['25. listopada', '15. studenoga'].map(day => ({ id: day, authors: 'Senat Sveučilišta u Zagrebu',
    title: 'Zapisnik ' + day + ' 2022.', year: '2022', verified: false }))
  expect(citationUsage('Upisi (Senat Sveučilišta u Zagrebu, 2022, 15. studenoga, PDF 5, t. 1.).', meetings).cited).toEqual([1])
})

describe('citedClaims', () => {
  it('daje samo rečenice s izvorom, a zagradi iza godine s točkom vraća njezinu tvrdnju', () => {
    const claims = citedClaims('Ovo je uvod. Mjera je uvedena 2010. (Horvat, 2020). Odluke se donose postupno (Lindblom, 1959: 81).', sources)
    expect(claims.map((claim) => claim.sources)).toEqual([[1], [0]])
    expect(claims[0].sentence).toBe('Mjera je uvedena 2010. (Horvat, 2020).')
    expect(claims[0].claimText).toContain('Mjera je uvedena')
  })
})

describe('ustanova zapisana kraticom i punim nazivom', () => {
  const src = (id: string, authors: string, year: string): ManuscriptSourceV1 => ({ id, title: `Dokument ${id}`, authors, year, origin: 'registry', verified: true })
  const refs = [src('a', 'GP (Grad Primjer)', '2025'), src('b', 'Ured za primjere (UZP)', 'b.g.'), src('c', 'GP (Grad Primjer)', '2024'), src('d', 'GD (Grad Drugi)', '2025')]
  it('citat kraticom ili punim nazivom nalazi izvor iste godine', () => {
    for (const [text, index] of [['(GP, 2025: 3)', 0], ['(Grad Primjer, 2024)', 2], ['(UZP, b.g.)', 1], ['(Ured za primjere, b.g.)', 1], ['(GD, 2025)', 3]] as const) {
      const usage = citationUsage(`Tvrdnja je potvrđena ${text}.`, refs)
      expect([text, usage.cited, usage.unmatched]).toEqual([text, [index], []])
    }
  })
  it('nepoznata kratica ostaje bez izvora', () => {
    expect(citationUsage('Tvrdnja je potvrđena (GX, 2025).', refs).unmatched).toHaveLength(1)
  })
})
