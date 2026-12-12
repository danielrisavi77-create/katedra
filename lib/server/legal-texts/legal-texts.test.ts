import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { ManuscriptSourceV1 } from '../../manuscript/types'
import { EU_TREATIES, eurlexUrl } from '../sources/primary'
import { buildTaskMessages } from '../writing-engine/index'
import { sourceRules } from '../writing-engine/source-context'
import { parseWritingTaskRequest } from '../writing-engine/request'
import { chunkParagraph, citedArticles, LEGAL_PASSAGE_CHARS, LEGAL_PASSAGES_HEAVY_MAX, LEGAL_PASSAGES_MAX, LEGAL_TEXTS, legalEvidence, legalMissingArticles, legalMissingNote, legalTextFor, namedArticles } from './index'

const TEU: ManuscriptSourceV1 = {
  id: 'eurlex:12016M/TXT', title: 'Ugovor o Europskoj uniji (pročišćena verzija)', year: '2016', type: 'legal', venue: 'SL C 202, 7.6.2016.',
  urlOrDoi: eurlexUrl('12016M/TXT'), verified: true,
  abstract: 'Glava V. Relevantni članci za temu: 18, 21, 22, 24, 26, 27, 31, 36, 42. SL C 202, 7.6.2016.',
}

describe('snimka službenog teksta ugovora (Cellar, SL C 202, 7.6.2016.)', () => {
  it('svaki akt nosi podrijetlo: poveznicu, verziju, datum preuzimanja i uvjete ponovne uporabe', () => {
    for (const act of LEGAL_TEXTS) {
      expect(act.sourceUrl).toMatch(/^https:\/\/publications\.europa\.eu\/resource\/celex\//)
      expect(act.eurlexUrl).toContain(`CELEX:${act.celex}`)
      expect(act.version).toContain('C 202, 7.6.2016.')
      expect(act.manifestation).toBe('C_2016202HR.01000101')
      expect(act.obtainedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(act.licence).toContain('2011/833/EU')
      expect(act.language).toBe('hr')
    }
  })

  it('pokriva sve članke koje katalog ugovora (primary.ts) predlaže za temu', () => {
    for (const treaty of EU_TREATIES) {
      const act = LEGAL_TEXTS.find((item) => item.celex === treaty.celex)
      expect(act, treaty.celex).toBeDefined()
      const have = new Set(act?.articles.map((article) => article.number))
      for (const area of Object.values(treaty.areas)) for (const number of area.articles) expect(have.has(number), `${treaty.celex} čl. ${number}`).toBe(true)
    }
  })

  it('tekst je doslovan iz službenog XHTML-a (čl. 24 i čl. 31 UEU-a, čl. 215 UFEU-a)', () => {
    const teu = LEGAL_TEXTS.find((act) => act.key === 'UEU')
    const art24 = teu?.articles.find((article) => article.number === 24)
    expect(art24?.former).toBe('(bivši članak 11. UEU-a)')
    expect(art24?.paragraphs[0].text.startsWith('1. Nadležnost Unije u pitanjima zajedničke vanjske i sigurnosne politike')).toBe(true)
    expect(teu?.articles.find((article) => article.number === 31)?.paragraphs[0].text).toContain('odlučujući jednoglasno')
    const tfeu = LEGAL_TEXTS.find((act) => act.key === 'UFEU')
    expect(tfeu?.articles.find((article) => article.number === 215)?.paragraphs).toHaveLength(3)
  })

  it('snimka je jedina datoteka teksta i nema poziva na bilješke ni HTML oznaka', () => {
    const raw = readFileSync(path.join(process.cwd(), 'lib', 'server', 'legal-texts', 'eu-treaties-hr-2016.json'), 'utf8')
    expect(raw).not.toMatch(/<[a-z]+[\s>]/i)
    expect(raw).not.toContain('note-tag')
  })
})

describe('odlomci službenog teksta s lokatorom članka', () => {
  it('dug stavak dijeli se na granici rečenice, kratak ostaje cijel', () => {
    const long = Array.from({ length: 12 }, (_, i) => `Rečenica broj ${i + 1} ima nešto teksta da bude dovoljno duga za podjelu.`).join(' ')
    const parts = chunkParagraph(long)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => part.length <= LEGAL_PASSAGE_CHARS)).toBe(true)
    expect(parts.join(' ')).toBe(long)
    expect(chunkParagraph('Kratko.')).toEqual(['Kratko.'])
  })

  it('članci koje tekst citira uz kraticu, ne uz drugi akt', () => {
    expect(citedArticles('(UEU, 2016: čl. 24) i (UEU, 2016: čl. 31. st. 2)', 'UEU').sort((a, b) => a - b)).toEqual([24, 31])
    expect(citedArticles('(UFEU, 2016: čl. 215)', 'UEU')).toEqual([])
  })

  it('provjera citata dobiva sve odlomke citiranog članka; pisanje najviše četiri iz članaka teme', () => {
    const cited = legalEvidence({ sources: [TEU], query: '', cited: 'Odluke se donose jednoglasno (UEU, 2016: čl. 31).' })
    expect(cited.length).toBeGreaterThan(0)
    expect(cited.every((p) => p.pageKind === 'article' && p.pageLabel === '31' && p.sourceId === TEU.id)).toBe(true)
    const writing = legalEvidence({ sources: [TEU], query: 'jednoglasnost odlučivanje Vijeće zajednička vanjska politika' })
    expect(writing.length).toBeGreaterThan(0)
    expect(writing.length).toBeLessThanOrEqual(4)
    expect(writing.every((p) => ['18', '21', '22', '24', '26', '27', '31', '36', '42'].includes(p.pageLabel ?? ''))).toBe(true)
  })

  it('negativna kontrola: izvor bez snimke (članak, nepoznat akt) ne dobiva odlomke', () => {
    const article: ManuscriptSourceV1 = { id: 'a1', title: 'Intergovernmentalism', authors: 'Sjursen, Helene', year: '2011', type: 'article', verified: true }
    const decision: ManuscriptSourceV1 = { id: 'd1', title: 'Strateški kompas', year: '2022', type: 'legal', verified: false }
    expect(legalTextFor(article)).toBeNull()
    expect(legalEvidence({ sources: [article, decision], query: 'Vijeće jednoglasno', cited: '(Strateški kompas, 2022: čl. 3)' })).toEqual([])
  })
})

function snapshotWith(sources: Array<Record<string, unknown>>) {
  return {
    title: 'Intergovernmentalizam i uloga država članica u vanjskoj i sigurnosnoj politici EU',
    workType: 'z',
    sections: [
      { id: 'uvod', title: '1. Uvod', kind: 'chapter', text: '' },
      { id: 'arh', title: '2. Institucionalna arhitektura ZVSP-a', kind: 'chapter', text: '' },
      { id: 'zakljucak', title: '3. Zaključak', kind: 'conclusion', text: '' },
    ],
    sources,
    meta: { unitId: 'fpzg', citationStyle: 'fpzg' },
  }
}

function messages(task: Record<string, unknown>, context: Record<string, unknown>): string {
  const parsed = parseWritingTaskRequest({ projectId: 'p1', task, context })
  if (!parsed.ok) throw new Error('error' in parsed ? parsed.error : 'parse')
  return buildTaskMessages(parsed.value.task, { ...parsed.value, profile: null, overlay: null }).map((m) => m.content).join('\n')
}

describe('pravni izvor u uputi modelu', () => {
  const sources = [{ ...TEU }, { id: 'a1', title: 'Intergovernmentalism and the CFSP', authors: 'Sjursen, Helene', year: '2011', type: 'article', verified: true }]

  it('redak izvora nosi kraticu umjesto "autor nepoznat", lokator članak i pravilo za pravne izvore', () => {
    const text = messages({ kind: 'chapter_draft', sectionId: 'arh' }, { manuscript: snapshotWith(sources) })
    expect(text).toContain('[I1] UEU (2016)')
    expect(text).not.toContain('autor nepoznat')
    expect(text).toContain('lokator: članak, npr. (UEU, 2016: čl. N)')
    expect(text).toContain('Pravni izvor s oznakom "lokator: članak"')
    // Odlomak službenog teksta s lokatorom članka, ne stranice.
    expect(text).toMatch(/\[I1\.\d+, čl\. \d+\] "/)
  })

  it('negativna kontrola: bez pravnog izvora u bloku nema pravila za pravne izvore', () => {
    expect(sourceRules({ block: '[I1] Sjursen (2011) | Intergovernmentalism' })).not.toContain('Pravni izvor s oznakom')
    expect(messages({ kind: 'chapter_draft', sectionId: 'arh' }, { manuscript: snapshotWith([sources[1]]) })).not.toContain('Pravni izvor s oznakom')
  })

  it('provjera citata dobiva tekst članka koji poglavlje citira', () => {
    const chapterText = 'Zajedničku vanjsku i sigurnosnu politiku utvrđuju i provode Europsko vijeće i Vijeće, odlučujući jednoglasno (UEU, 2016: čl. 24).'
    const text = messages({ kind: 'citation_check', sectionId: 'arh' }, { manuscript: snapshotWith(sources), chapterText })
    expect(text).toMatch(/\[I1\.\d+, čl\. 24\] "1\. Nadležnost Unije/)
  })

  it('negativna kontrola: plan koji dijelu ne dodjeljuje ugovor ne dobiva odlomke ugovora', () => {
    const plan = {
      thesis: 'Države članice zadržavaju kontrolu.', question: 'Djeluje li EU kao nadnacionalni akter?', perspectives: [],
      chapters: [
        { title: 'Uvod', role: 'uvod', pages: 2, content: 'Uvod.', sources: ['I2'], subchapters: [] },
        { title: 'Institucionalna arhitektura ZVSP-a', role: 'analiza', pages: 5, content: 'Institucije.', sources: ['I2'], subchapters: [] },
        { title: 'Zaključak', role: 'zakljucak', pages: 1, content: 'Odgovor.', sources: [], subchapters: [] },
      ],
    }
    const without = messages({ kind: 'chapter_draft', sectionId: 'arh' }, { manuscript: snapshotWith(sources), plan })
    expect(without).not.toMatch(/\[I1\.\d+, čl\. \d+\]/)
    const withTreaty = messages({ kind: 'chapter_draft', sectionId: 'arh' }, { manuscript: snapshotWith(sources), plan: { ...plan, chapters: plan.chapters.map((c) => c.role === 'analiza' ? { ...c, sources: ['I1', 'I2'] } : c) } })
    expect(withTreaty).toMatch(/\[I1\.\d+, čl\. \d+\]/)
  })
})

describe('odabir članaka za dio koji analizira odlučivanje u ZVSP-u', () => {
  const articlesOf = (items: Array<{ pageLabel?: string | null }>) => [...new Set(items.map((item) => item.pageLabel))]

  it('dio o jednoglasnosti dobiva čl. 31, 24 i 42 iako ih tema ne nabraja, i više od četiri odlomka', () => {
    const noList = { ...TEU, abstract: 'Glava V. SL C 202, 7.6.2016.' }
    const found = legalEvidence({ sources: [noList], focus: 'Jednoglasno odlučivanje u ZVSP-u i konstruktivno suzdržavanje', query: 'Institucionalna arhitektura Unije' })
    const labels = articlesOf(found)
    for (const article of ['24', '31', '42']) expect(labels).toContain(article)
    expect(found.length).toBeGreaterThan(LEGAL_PASSAGES_MAX)
    expect(found.length).toBeLessThanOrEqual(LEGAL_PASSAGES_HEAVY_MAX)
    // Prvi odlomci svakog članka idu prije drugih odlomaka (proračun reže od kraja).
    expect(articlesOf(found.slice(0, 3))).toHaveLength(3)
  })

  it('negativna kontrola: dio bez teme odlučivanja i bez imenovanih članaka ostaje na najviše četiri odlomka i ne vuče čl. 31', () => {
    const found = legalEvidence({ sources: [TEU], focus: 'Uloga Europskog parlamenta u savjetovanju', query: 'Europski parlament savjetuje Visokog predstavnika' })
    expect(found.length).toBeLessThanOrEqual(LEGAL_PASSAGES_MAX)
    expect(articlesOf(found)).not.toContain('42')
  })

  it('članci imenovani u planu ("čl. 24, 31 i 42") ulaze, a lokator bez ključa ne vrijedi kao citat', () => {
    expect(namedArticles('npr. čl. 24, 31 i 42; čl. 275. st. 2')).toEqual([24, 31, 42, 275])
    const found = legalEvidence({ sources: [TEU], focus: 'Pravna izdvojenost', query: 'članci npr. čl. 42, 46 i 15' })
    expect(articlesOf(found)).toEqual(expect.arrayContaining(['42', '46', '15']))
  })
})

describe('provjera citata dobiva svaki citirani članak', () => {
  const chapter = 'Nadležnost Suda ograničena je (UEU, 2016: čl. 24). Komisija zastupa Uniju (UEU, 2016: čl. 17). Visoki predstavnik predsjeda Vijećem (UEU, 2016: čl. 27).'

  it('čl. 17 s mnogo odlomaka ne istiskuje čl. 24 i 27 (kružni poredak, prvi odlomci naprijed)', () => {
    const found = legalEvidence({ sources: [TEU], query: '', cited: chapter })
    const labels = found.map((p) => p.pageLabel)
    expect(labels.slice(0, 3)).toEqual(['24', '17', '27'])
    const art17 = LEGAL_TEXTS.find((act) => act.key === 'UEU')?.articles.find((a) => a.number === 17)
    expect(art17?.paragraphs.length).toBeGreaterThan(1)
    expect(found.filter((p) => p.pageLabel === '17').length).toBeGreaterThan(1)
  })

  it('lokatori u popisu i iza ključa: "čl. 24, 31 i 42 UEU", "čl. 40. UEU i čl. 275. st. 2. UFEU"', () => {
    expect(citedArticles('Vidi čl. 24, 31 i 42 UEU.', 'UEU')).toEqual([24, 31, 42])
    expect(citedArticles('osim za čl. 40. UEU i čl. 275. st. 2. UFEU', 'UEU')).toEqual([40])
    expect(citedArticles('osim za čl. 40. UEU i čl. 275. st. 2. UFEU', 'UFEU')).toEqual([275])
    // Negativna kontrola: lokator bez ključa akta se ne broji.
    expect(citedArticles('| čl. 24 | ZVSP provode |', 'UEU')).toEqual([])
  })

  it('članak izvan snimke daje bilješku "nije u građi", ne šutnju', () => {
    const text = `${chapter} Istupanje uređuje (UEU, 2016: čl. 50).`
    const missing = legalMissingArticles([TEU], text)
    expect(missing).toEqual([{ key: 'UEU', missing: [50] }])
    expect(legalMissingNote(missing)).toContain('nije u građi za: UEU čl. 50')
    expect(legalMissingNote(legalMissingArticles([TEU], chapter))).toBe('')
    const out = messages({ kind: 'citation_check', sectionId: 'arh' }, { manuscript: snapshotWith([{ ...TEU }]), chapterText: text })
    expect(out).toContain('nije u građi za: UEU čl. 50')
    expect(out).toMatch(/\[I1\.\d+, čl\. 27\]/)
    expect(out).not.toMatch(/\[I1\.\d+, čl\. 50\]/)
  })
})
