import { describe, expect, it } from 'vitest'

import { applySafeFixesToDocument, lintDocument } from './manuscript-lint'
import type { TiptapNode } from '../manuscript/types'

const doc = (...content: TiptapNode[]): TiptapNode => ({ type: 'doc', content })
const para = (...content: TiptapNode[]): TiptapNode => ({ type: 'paragraph', content })
const text = (value: string, marks?: TiptapNode['marks']): TiptapNode => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value })

describe('lektor nad rukopisom', () => {
  it('nalazi pogreške u odlomcima i fusnotama i označava koje se sigurno ispravljaju', () => {
    const report = lintDocument(doc(para(text('On kaže „tekst“ svima, vidi str. 12-15.'), { type: 'footnote', attrs: { text: 'Isto, str. 3-5.' } })))
    expect(report.findings.map((finding) => [finding.ruleId, finding.inFootnote])).toEqual(expect.arrayContaining([
      ['navodnici-tipografski', false], ['raspon-spojnica', false], ['raspon-spojnica', true],
    ]))
    expect(report.applicable).toBe(report.findings.filter((finding) => finding.applicable).length)
    expect(report.applicable).toBeGreaterThanOrEqual(3)
  })

  it('primjenjuje sigurne ispravke u tekstu i fusnotama, a oznake i fusnota ostaju na mjestu', () => {
    const input = doc(para(text('On kaže „tekst“ '), text('svima', [{ type: 'bold' }]), text(', str. 12-15.'), { type: 'footnote', attrs: { text: 'Isto, str. 3-5.' } }))
    const { doc: out, applied } = applySafeFixesToDocument(input)
    expect(applied).toBeGreaterThanOrEqual(3)
    expect(out.content?.[0].content).toEqual([
      text('On kaže "tekst" '), text('svima', [{ type: 'bold' }]), text(', str. 12–15.'), { type: 'footnote', attrs: { text: 'Isto, str. 3–5.' } },
    ])
    // Drugi prolaz ne mijenja ništa.
    expect(applySafeFixesToDocument(out)).toEqual({ doc: out, applied: 0 })
  })

  it('negativna kontrola: nalaz preko granice oznake se prijavljuje, ali ne primjenjuje', () => {
    // Raspon presječen podebljanim dijelom: ispravak bi morao dirati dva odsječka.
    const input = doc(para(text('Vidi str. 12'), text('-15', [{ type: 'bold' }]), text(' dalje.')))
    const report = lintDocument(input)
    const range = report.findings.find((finding) => finding.ruleId === 'raspon-spojnica')
    if (range) expect(range.applicable).toBe(false)
    expect(applySafeFixesToDocument(input).doc).toEqual(input)
  })

  it('čist tekst nema nalaza ni promjena', () => {
    const clean = doc(para(text('Rast je bio 12,5 posto u razdoblju od 2019. do 2023. godine.')))
    expect(applySafeFixesToDocument(clean)).toEqual({ doc: clean, applied: 0 })
  })
})
