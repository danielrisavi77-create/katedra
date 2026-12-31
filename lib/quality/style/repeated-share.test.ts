import { expect, it } from 'vitest'
import { checkStyle } from './index'

it('upozorava na šablonu s različitim iznosima samo u duljoj prozi', () => {
  const lines = Array.from({ length: 44 }, (_, i) => `Ukupan je udio u zemlji iznosio ${i} posto od svih zabilježenih prijava.`)
  const find = (text: string) => checkStyle(text).findings.find(f => f.id === 'ponovljeni-obrazac')
  expect(find(lines.join('\n\n'))?.level).toBe('SIGNAL')
  expect(find(lines.slice(0, 3).join('\n\n'))).toBeUndefined()
  expect(find(lines.map(t => `| ${t} |`).join('\n'))).toBeUndefined()
})
