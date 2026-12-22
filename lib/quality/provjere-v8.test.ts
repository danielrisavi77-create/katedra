// Osmi val (out10): lažni nalazi, napomene bez crtice i dosljednost plana.
import { describe, expect, it } from 'vitest'
import { splitAnswerNotes } from '../academic/answer-notes'
import { carriesPlannedScope } from '../academic/evidence-coverage'
import { planConsistency, unreachableMinimum } from '../academic/plan-consistency'
import { lintCroatian } from '../language/croatian'
import type { AutopilotPlan, PlanChapter } from '../manuscript/autopilot'
import type { ManuscriptSourceV1 } from '../manuscript/types'
import { termVariants } from './field/check'
import { checkCalculationText } from './numbers/calculations'

describe('napomene bez crtice iza točnog naslova', () => {
  it('kratki retci odmah ispod "RUČNO PROVJERI" izlaze iz teksta (pravo 4.1 i 5.1)', () => {
    const split = splitAnswerNotes('Tekst rada.\n\nRUČNO PROVJERI\nBrojeve točaka presude provjeriti na HUDOC-u.\n[PROVJERI STR.]: kod Komanovics samo fizičke stranice.')
    expect(split.body).toBe('Tekst rada.')
    expect(split.notes).toHaveLength(2)
  })
  it('negativna kontrola: naslov malim slovima, prazan redak ili duga proza', () => {
    for (const text of ['Tekst.\n\nRučno provjeri\nOvo je odlomak proze.', 'Tekst.\n\nRUČNO PROVJERI\nPrva stavka.\n\nNovi odlomak rada.', `Tekst.\n\nRUČNO PROVJERI\n${'Duga rečenica rada. '.repeat(30).trim()}`]) expect(splitAnswerNotes(text).body).toBe(text)
  })
})

describe('lažni nalazi', () => {
  const realno = (text: string) => checkCalculationText(text).some((item) => item.pravilo === 'realno')
  it('"vrijednost" bez novca nije novčana veličina', () => {
    expect(realno('Njezina se vrijednost procjenjuje prema tome povećava li vjerojatnost izlaska.')).toBe(false)
    expect(realno('Vrijednost izvoza povećala se na 3 milijuna eura.')).toBe(true)
    expect(realno('Plaće su povećane u svim županijama.')).toBe(true)
  })
  it('"želi da se ocijeni" je upozorenje, a "treba da se napravi" greška', () => {
    const severity = (text: string) => lintCroatian(text).filter((item) => item.ruleId === 'da-prezent').map((item) => item.severity)
    expect(severity('Radnik koji želi da se ocijeni otkaz mora voditi postupak.')).toEqual(['upozorenje'])
    expect(severity('Treba da se napravi.')).toEqual(['greska'])
  })
  it('građa koja nosi cijeli opseg nije smanjen opseg', () => {
    expect(carriesPlannedScope({ plannedWords: 750, recommendedWords: 750 })).toBe(true)
    expect(carriesPlannedScope({ plannedWords: 750, recommendedWords: 700 })).toBe(false)
    expect(carriesPlannedScope({ plannedWords: null, recommendedWords: null })).toBe(false)
  })
  it('inačice navedene kao primjer nisu nedosljednost, vlastita uporaba jest', () => {
    expect(termVariants('Jedinice s dvama zapisima, primjerice chris-craft i chriscraft te crash test i crash-test, znak su integracije.')).toEqual([])
    expect(termVariants('Primjerice socio-ekonomski status utječe na izbor. Socioekonomski položaj mjeri se prihodom.')).toHaveLength(1)
  })
})

describe('dosljednost plana', () => {
  const sub = (title: string, content: string, sources: string[]) => ({ title, words: 400, content, sources })
  const chapter = (title: string, role: PlanChapter['role'], subchapters: ReturnType<typeof sub>[]) => ({ title, role, kind: 'chapter', pages: 3, content: 'Opis.', visuals: [], sources: [], subchapters }) as PlanChapter
  const plan = (...chapters: PlanChapter[]) => ({ thesis: 'T.', question: 'P?', perspectives: [], visuals: [], origin: 'ai', chapters }) as AutopilotPlan
  const source = (id: string, abstract?: string): ManuscriptSourceV1 => ({ id, title: id, verified: true, ...(abstract ? { abstract } : {}) })
  const sources = [source('a', 'Sažetak.'), source('b', 'Sažetak.'), source('c', 'Sažetak.'), source('d')]

  it('sličan naslov uz različit zadatak nije isti sadržaj (UNIZD 2.4 i 4.2)', () => {
    const theory = 'Zapis, rod, broj i sročnost kao mjesta integracije posuđenica u francuski sustav.'
    const two = (content: string) => planConsistency(plan(chapter('Teorija', 'teorija', [sub('Grafijska i morfosintaktička prilagodba', theory, ['I1'])]), chapter('Razrada', 'razrada', [sub('Nacrt analize grafijske i morfosintaktičke prilagodbe', content, ['I1'])])), { sources })
    expect(two('Postupak bilježenja oblika u tablicama i prikaz udjela po novinama.')).toEqual([])
    expect(two('Zapis, rod i broj posuđenica u francuskom sustavu.').join(' ')).toContain('isti sadržaj')
  })

  it('javlja neraspoređene izvore s građom i minimum koji raspored ne može dosegnuti', () => {
    const thin = plan(chapter('Teorija', 'teorija', [sub('Nadzor', 'Opis nadzora.', ['I1'])]))
    expect(planConsistency(thin, { sources, minCited: 3 }).join(' ')).toContain('I2, I3')
    expect(planConsistency(thin, { sources, minCited: 3 }).join(' ')).not.toContain('I4')
    expect(unreachableMinimum(thin, { sources, minCited: 3 })).toBeNull()
    expect(unreachableMinimum(thin, { sources, minCited: 5 })).toContain('još najmanje 2 izvora')
    // Negativna kontrola: raspored koji doseže minimum ili nepoznat minimum.
    expect(planConsistency(thin, { sources, minCited: 1 })).toEqual([])
    expect(planConsistency(thin, { sources })).toEqual([])
  })
})
