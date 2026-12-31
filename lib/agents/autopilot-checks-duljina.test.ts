import { describe, expect, it } from 'vitest'
import { runChapterChecks, fixFindings } from './autopilot-checks'

const long = `Povjerenje u institucije ${'i povjerenje u aktere '.repeat(13)}mijenja se kroz vrijeme.`
const run = (text: string) => runChapterChecks({ text, section: { id: 's1', kind: 'chapter', title: 'Analiza' } as never, plan: null, parts: null, coverage: 'nije_izmjereno' })
  .findings.filter((item) => item.id === 'recenica-preduga')

describe('preduga rečenica', () => {
  it('ide na jedan mehanički popravak', () => {
    const found = run(long)
    expect(found).toHaveLength(1)
    expect(fixFindings(found)[0]).toContain('Prelomi')
  })

  it('tablica i kratka proza ne daju nalaz', () => {
    expect(run(`| ${long} |\n\nPovjerenje raste. Zatim pada.`)).toHaveLength(0)
  })
})
