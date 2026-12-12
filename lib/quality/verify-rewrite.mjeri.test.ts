// Mjerenje brzine verify-rewrite na poglavlju od oko 3800 riječi (dio B). Ne ide u CI: pokreni s KATEDRA_MJERI=1
//   KATEDRA_MJERI=1 npx vitest run lib/quality/verify-rewrite.mjeri.test.ts --reporter=verbose
// Prije predizbora (c9951b7 + dio A): oko 1600 ms po pozivu; s real_quick_ratio, quick_ratio i tipiziranim retcima oko 90 ms.
import { it } from 'vitest'
import { verifyRewrite } from './verify-rewrite'

const WORDS = 'građani potpora socijalna europa povjerenje institucije tržište rada uzorak ispitanika istraživanje analiza stavovi skupine razlike položaj politika država članica unija mjere'.split(' ')
function chapter(seed: number): string {
  let x = seed
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648 }
  const paragraphs: string[] = []
  let words = 0
  while (words < 3800) {
    const sentences: string[] = []
    for (let s = 0; s < 5; s += 1) {
      const n = 14 + Math.floor(rnd() * 16)
      const w = Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)])
      w[0] = w[0][0].toUpperCase() + w[0].slice(1)
      sentences.push(`${w.join(' ')} (Horvat, ${2000 + Math.floor(rnd() * 20)}).`)
      words += n + 2
    }
    paragraphs.push(sentences.join(' '))
  }
  return paragraphs.join('\n\n')
}

it.skipIf(!process.env.KATEDRA_MJERI)('mjeri verify-rewrite na poglavlju od oko 3800 riječi', () => {
  const before = chapter(7)
  const after = before.replace(/ (\p{L}+) (\p{L}+) \(/gu, ' $2 $1 (')
  const words = (before.match(/\S+/g) ?? []).length
  const runs: number[] = []
  let report = verifyRewrite(before, after, { mode: 'stil' })
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now()
    report = verifyRewrite(before, after, { mode: 'stil' })
    runs.push(performance.now() - t)
  }
  console.log(`MJERENJE riječi=${words} ms=${runs.map((r) => r.toFixed(0)).join(',')} recenice=${report.findings.find((f) => f.check === 'recenice')?.message}`)
}, 600_000)
