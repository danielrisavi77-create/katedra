import { describe, expect, it } from 'vitest'
import { renderMarkdown, type CaseEntry } from './report'

const base = { label: 't', generatedAt: '2026-12-12', mode: 'datoteke', cases: [] as CaseEntry[] }
const entry = (hard: CaseEntry['hard']): CaseEntry => ({ id: 'c1', profileId: 'p', status: 'izmjereno', hard })

describe('renderMarkdown: signali determinističkih provjera', () => {
  it('SIGNAL, pojas i preskočena provjera idu u izvješće; pad HARD ostaje u stupcu tvrdih provjera', () => {
    const md = renderMarkdown({ ...base, cases: [entry({ ok: false, failed: ['stil: bez HARD nalaza (meta-napomena)'], counts: {}, band: '4 (drži: Izvori)', signals: [{ source: 'brojke', id: 'statistika-proturjecje', message: 'p = 0,32 opisano kao značajno' }, { source: 'rubrika', id: 'rubrika-pojas', message: 'pojas 4' }], skipped: ['pokrivenost: nema plana'] })] })
    expect(md).toContain('pale (stil: bez HARD nalaza (meta-napomena))')
    expect(md).toContain('## Signali determinističkih provjera (savjetodavno)')
    expect(md).toContain('- pojas rubrike iz artefakata: 4 (drži: Izvori)')
    expect(md).toContain('- [brojke] statistika-proturjecje: p = 0,32 opisano kao značajno')
    expect(md).toContain('- PRESKOČENO: pokrivenost: nema plana')
    expect(md).not.toContain('rubrika-pojas')
  })

  it('negativna kontrola: bez signala i preskočenih provjera nema odjeljka', () => {
    const md = renderMarkdown({ ...base, cases: [entry({ ok: true, failed: [], counts: {} })] })
    expect(md).not.toContain('Signali determinističkih provjera')
  })

  it('bez pojasa u unosu signal pojasa ostaje vidljiv', () => {
    const md = renderMarkdown({ ...base, cases: [entry({ ok: true, failed: [], counts: {}, signals: [{ source: 'rubrika', id: 'rubrika-pojas', message: 'pojas nepoznato' }] })] })
    expect(md).toContain('[rubrika] rubrika-pojas: pojas nepoznato')
  })
})
