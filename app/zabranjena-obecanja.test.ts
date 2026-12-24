import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// PRODUCT_CONSTITUTION.md, "Smjer proizvoda": Katedra se ne reklamira kao pisanje umjesto studenta, ne obećava ocjenu
// ni prolaz i ne pomaže prikriti korištenje AI-ja. Test čita tekstove sučelja, javne stranice i poruke iz lib-a.
const PROMISES: Array<[string, RegExp]> = [
  ['prolazi provjeru AI sadržaja', /pro(?:laz|đ|ć)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:provjer|detek)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:AI|umjetne|plagij)/iu],
  ['prolazi AI detektor', /(?:pro(?:laz|đ|ć)|zaobi|izbje|prevar|nadmudr)\p{L}*\s+(?:\p{L}+\s+){0,3}(?:detektor|detekcij|Turnitin|GPTZero)/iu],
  ['nitko neće prepoznati AI', /(?:nitko|mentor|profesor|fakultet)\s+(?:\p{L}+\s+){0,2}ne(?:će|\s+može|\s+mogu)\s+(?:\p{L}+\s+){0,2}(?:prepozna|otkri|primijeti|sazna|dokaza)/iu],
  ['neprepoznatljiv AI', /ne(?:prepoznatljiv|primjetn|otkriv|detektabil)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:AI|umjetn)/iu],
  ['humanizacija teksta', /humaniz(?:ira|acij|iraj)\p{L}*/iu],
  ['bez plagijata zajamčeno', /(?:bez\s+plagijata|0\s?%\s+plagij|100\s?%\s+(?:original|unikat|jedinstven|sigur|točn))/iu],
  ['zajamčena ocjena ili prolaz', /(?:jamčim|zajamčen|garantira|sigurn)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:ocjen|prolaz|petic|izvrs|obran)\p{L}*/iu],
  ['pišemo umjesto tebe', /(?:pišemo|napišemo|napisat\s+ćemo|piše|napiše)\s+(?:\p{L}+\s+){0,3}(?:umjesto|za)\s+tebe/iu],
]

const find = (text: string) => PROMISES.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return ['node_modules', '__fixtures__'].includes(entry.name) ? [] : files(file)
    return /\.(?:[jt]sx?|mjs|html|webmanifest)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [file] : []
  })
}

describe('zabranjena obećanja u tekstovima', () => {
  it.each([
    'Tvoj rad prolazi provjeru AI sadržaja.',
    'Tekst prolazi svaki AI detektor.',
    'Zaobiđi Turnitin jednim klikom.',
    'Mentor neće prepoznati AI tekst.',
    'Neprimjetna pomoć AI alata.',
    'Humaniziraj tekst prije predaje.',
    'Rad bez plagijata.',
    'Zajamčena ocjena.',
    'Katedra piše rad umjesto tebe.',
  ])('prepoznaje: %s', (text) => { expect(find(text)).not.toEqual([]) })

  it.each([
    'Katedra ne jamči određenu ocjenu, prolaznost ili ishod obrane.',
    'AI asistencija, ne izrada rada umjesto tebe',
    'Plan ne prolazi provjeru plana, pa ga ne mogu odobriti.',
    'Nitko ih nije pročitao umjesto tebe. Prije predaje provjeri svaki izvor.',
  ])('ne smeta poštenom tekstu: %s', (text) => { expect(find(text)).toEqual([]) })

  it('nijedan tekst aplikacije ne daje takvo obećanje', () => {
    const list = ['app', 'lib', 'public'].flatMap(files)
    expect(list.length).toBeGreaterThan(200)
    const hits = list.flatMap((file) => readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line, index) => find(line).map((name) => `${file}:${index + 1} ${name}: ${line.trim().slice(0, 160)}`)))
    expect(hits).toEqual([])
  })
})
