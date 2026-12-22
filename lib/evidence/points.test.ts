import { describe, expect, it } from 'vitest'
import { isJudgment, legalFootnoteExample, legalInTextExample } from '../academic/legal-source'
import { INTERNAL_LOCATOR, scanChapterCitations } from '../manuscript/citation-check'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { formatSourceSection } from '../server/writing-engine/source-context'
import { pointLabel } from './points'
import { evidenceForSection } from './snapshot'
import type { EvidenceSourceRecord } from './types'

// Test engina 2026-12-22 (pravo): uputa je uz odlomak presude nudila "odl. 374", a mjerila stoje u točki 121.
const record = (texts: string[], sourceId = 'web:presuda'): EvidenceSourceRecord => {
  let at = 0
  const passages = texts.map((text, index) => {
    const charStart = at
    at += text.length + 2
    return { id: `p${index}`, sourceId, pageLabel: null, pageKind: 'none' as const, passage: index + 1, text, charStart, charEnd: charStart + text.length }
  })
  return { sourceId, fileName: 'presuda.pdf', pageCount: 1, pageKind: 'none', hints: {}, passages, textChars: at, ingestedAt: '2026-12-22T00:00:00.000Z' }
}
const point = (n: number, text = 'The Court notes the submissions of the parties in this case.') => `${n}. ${text}`
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => point(from + i))

describe('točke presude iz teksta odlomaka', () => {
  const texts = [
    'GRAND CHAMBER', ...range(1, 9),
    // Citirani propis s vlastitim stavcima usred točke 10.
    '10. The Labour Code provided as follows.', '“1. The employer shall have the following rights. 2. The employer shall inform.', ...range(11, 17),
    'The domestic authorities should treat these factors as relevant. 18.', 'With regard to monitoring, the employee must be told in advance.',
    'Labour relations must be based on mutual trust. 19. Lastly, the employee must have a remedy before a court.', ...range(20, 22),
    'FOR THESE REASONS, THE COURT', '1. Holds that there has been a violation.', 'DISSENTING OPINION', '2. We disagree with the majority.',
  ]
  const presuda = record(texts)
  const label = (start: string) => { const passage = presuda.passages.find((item) => item.text.startsWith(start))!; return pointLabel(presuda, passage, passage.text) }

  it('odlomak nosi broj točke, i kad broj stoji na kraju prethodnog odlomka', () => {
    expect(label('15. ')).toBe('15')
    expect(label('With regard')).toBe('18')
    expect(label('Labour relations')).toBe('18-19')
    expect(label('“1. The employer')).toBe('10')
  })

  it('negativna kontrola: izreka i izdvojeno mišljenje, kratak popis i dvosmislen broj nemaju točku', () => {
    expect(label('FOR THESE')).toBeNull()
    expect(label('2. We disagree')).toBeNull()
    expect(label('GRAND')).toBeNull()
    const list = record(range(1, 8))
    expect(pointLabel(list, list.passages[3], list.passages[3].text)).toBeNull()
    const twice = record([...range(1, 10), point(11), point(11, 'Another numbered remark quoted from elsewhere.'), ...range(12, 20)])
    expect(pointLabel(twice, twice.passages[10], twice.passages[10].text)).toBeNull()
    expect(pointLabel(twice, twice.passages[4], twice.passages[4].text)).toBe('5')
  })
})

describe('lokator u uputi: točka presude ili oznaka za provjeru, nikad redni broj odlomka', () => {
  const judgment: ManuscriptSourceV1 = { id: 'web:presuda', title: 'Bărbulescu protiv Rumunjske, br. 61496/08', venue: 'Europski sud za ljudska prava', type: 'legal', year: '2017', verified: true }
  const article: ManuscriptSourceV1 = { id: 'clanak', title: 'Monitoring Employees', authors: 'Eszteri, Dániel', type: 'chapter', year: '2026', verified: true }
  const block = (records: EvidenceSourceRecord[], footnotes = true) => formatSourceSection({
    sources: [judgment, article], budget: 5_000, footnotes,
    passages: evidenceForSection({ records, sourceIds: ['web:presuda', 'clanak'], focus: { title: 'mutual trust employee court' } }),
  })
  const numbered = [...range(1, 17), '18. Labour relations must be based on mutual trust of the employee.', ...range(19, 21)]

  it('presuda dobiva točku, članak bez paginacije istih brojeva dobiva oznaku', () => {
    const text = block([record(numbered), record(numbered, 'clanak')])
    expect(text).toMatch(/\[I1\.\d+, t\. 18\] "18\. Labour/)
    expect(text).toMatch(/\[I2\.\d+, bez paginacije, \[PROVJERI STR\.\]\]/)
    expect(text).toContain('lokator: točka presude')
    expect(text).not.toMatch(/, odl\. \d/)
    expect(text).not.toContain('čl. N]')
  })

  it('negativna kontrola: presuda bez pouzdane numeracije nosi oznaku, a propis ostaje na članku', () => {
    expect(block([record(['Labour relations must be based on mutual trust of the employee.'])])).toContain('broj točke nepoznat, [PROVJERI STR.]')
    expect(isJudgment(judgment)).toBe(true)
    expect(legalFootnoteExample(judgment)).toMatch(/t\. N\]$/)
    expect(legalInTextExample(judgment)).toMatch(/: t\. N\)$/)
    for (const title of ['Konvencija protiv mučenja', 'Zakon o radu', 'Odluka o visini naknade, br. 12345/20']) expect(isJudgment({ title, type: 'legal' })).toBe(false)
    expect(isJudgment({ title: 'Presuda C-34/21 Hauptpersonalrat', type: 'article' })).toBe(false)
  })
})

describe('provjera citata prijavljuje interni broj odlomka', () => {
  const locators = (text: string) => [...text.matchAll(INTERNAL_LOCATOR)].map(([hit]) => hit)

  it('"odl. N" u fusnoti i zagradi je nalaz za stranicu ili točku', () => {
    const scan = scanChapterCitations('Nadzor mora biti najavljen.^[Bărbulescu protiv Rumunjske, br. 61496/08, odl. 374.] Isto tvrdi drugi rad (Eszteri, 2026: odl. 19, 26).', [])
    expect(scan.findings.filter((item) => item.note.includes('interni redni broj'))).toHaveLength(2)
    expect(locators('odl. 16. do 18.; odl. 19, 26; odl. 75. i 76.')).toEqual(['odl. 16. do 18', 'odl. 19, 26', 'odl. 75. i 76'])
  })

  it('negativna kontrola: točka, stranica i oznaka odluke nisu nalaz', () => {
    expect(locators('t. 121; str. 19; odl. 12/2019; odl. br. 5; model. 4')).toEqual([])
  })
})
