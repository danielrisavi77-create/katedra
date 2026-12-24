import { describe, expect, it } from 'vitest'

import { createManuscript, plainTextDocument } from './model'
import { countTags, createOriginRecorder, originLogKey, originTotals, parseOrigin, retag, serializeOrigin, wordsOf } from './origin-log'
import type { ManuscriptV1 } from './types'

const KATEDRA = 'Obvezno glasanje povećava izlaznost birača u gotovo svim promatranim državama svijeta.'
const STUDENT = 'Smatram da kazne same po sebi ne grade povjerenje građana prema institucijama.'

function memory(fail = false) {
  const data = new Map<string, string>()
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { if (fail) throw new Error('quota'); data.set(key, value) } }
}

function setup(storage = memory(), clock = { at: '2026-12-01T10:00:00.000Z' }) {
  let manuscript: ManuscriptV1 = createManuscript({ projectId: 'p1', workType: 's', now: clock.at })
  const recorder = createOriginRecorder(() => storage, 'p1', () => new Date(clock.at))
  const section = manuscript.sections[0]
  const text = (value: string, index = 0) => {
    manuscript = { ...manuscript, sections: manuscript.sections.map((entry, position) => position === index ? { ...entry, content: plainTextDocument(value) } : entry) }
    recorder.observe(manuscript)
  }
  const type = (value: string, before = '') => { const words = value.split(' '); words.forEach((_word, index) => text(`${before}${words.slice(0, index + 1).join(' ')}`)) }
  const tags = (index = 0) => recorder.state()!.sections.get(manuscript.sections[index].id)!.tags
  return { recorder, section, text, type, tags, storage, clock, get manuscript() { return manuscript }, set manuscript(value: ManuscriptV1) { manuscript = value } }
}

describe('bilješka o podrijetlu teksta', () => {
  it('upisane riječi su studentove, zalijepljeni odlomak nije zabilježen', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.type(STUDENT)
    expect(s.tags()).toBe('S'.repeat(wordsOf(STUDENT).length))
    s.text(`${STUDENT}\n\nOvo je dulji odlomak zalijepljen iz nekog drugog alata.`)
    expect(countTags(s.tags())).toEqual({ katedra: 0, student: wordsOf(STUDENT).length, unknown: 9 })
  })

  it('jedna zalijepljena dugačka riječ nije upisana', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.text(`https://primjer.hr/${'a'.repeat(60)}`)
    expect(s.tags()).toBe('U')
  })

  it('prihvaćen prijedlog je Katedrin, a prepravljena riječ studentova', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.recorder.accept(s.section, KATEDRA, 'draft')
    s.text(KATEDRA)
    expect(s.tags()).toBe('K'.repeat(11))
    s.text(KATEDRA.replace('povećava', 'podiže'))
    expect(s.tags()).toBe('KKSKKKKKKKK')
    // Dodan zarez nije prepravak.
    s.text(KATEDRA.replace('povećava', 'podiže').replace('državama', 'državama,'))
    expect(countTags(s.tags()).student).toBe(1)
  })

  it('kratak prihvaćen prijedlog je Katedrin i kad mijenja samo dvije riječi', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.type('Kazne ne grade povjerenje')
    s.recorder.accept(s.section, 'Sankcije ne stvaraju povjerenje', 'improve')
    s.text('Sankcije ne stvaraju povjerenje')
    expect(s.tags()).toBe('KKKS')
  })

  it('Katedrin tekst ostaje Katedrin kad ga student izreže i zalijepi, zalijepi neprihvaćen ili prepiše', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.recorder.accept(s.section, KATEDRA, 'draft')
    s.text(KATEDRA)
    s.text('')
    s.text(KATEDRA, 1)
    expect(s.tags(1)).toBe('K'.repeat(11))

    const pasted = setup()
    pasted.recorder.observe(pasted.manuscript)
    pasted.recorder.offer(KATEDRA)
    pasted.text(KATEDRA)
    expect(pasted.tags()).toBe('K'.repeat(11))

    const retyped = setup()
    retyped.recorder.observe(retyped.manuscript)
    retyped.recorder.offer(KATEDRA)
    retyped.type(KATEDRA)
    expect(retyped.tags()).toBe('K'.repeat(11))
  })

  it('studentove rečenice koje je Katedra zadržala u poboljšanju ostaju studentove', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.type(STUDENT)
    const improved = `Uvodna rečenica koju je dodala sama Katedra ovdje. ${STUDENT} Završna rečenica koju je dodala Katedra.`
    s.recorder.offer(improved)
    s.recorder.accept(s.section, improved, 'improve')
    s.text(improved)
    expect(s.tags()).toBe(`${'K'.repeat(8)}${'S'.repeat(wordsOf(STUDENT).length)}${'K'.repeat(6)}`)
  })

  it('premješten vlastiti odlomak ostaje studentov', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.type(STUDENT)
    s.text('')
    s.text(STUDENT, 1)
    expect(s.tags(1)).toBe('S'.repeat(wordsOf(STUDENT).length))
  })

  it('zatečeni tekst i promjena izvana nisu studentovi, ni kad je razlika jedna riječ', () => {
    const s = setup()
    s.text(STUDENT)
    expect(s.recorder.state()!.fromEmpty).toBe(false)
    expect(originTotals(s.recorder.state()!)).toEqual({ katedra: 0, student: 0, unknown: wordsOf(STUDENT).length })
    s.recorder.expectExternal()
    s.text(`${STUDENT} Točno.`)
    expect(countTags(s.tags()).student).toBe(0)
    // Kontrola: ista razlika upisana u uređivaču jest studentova.
    s.text(`${STUDENT} Točno. Da.`)
    expect(countTags(s.tags()).student).toBe(1)
  })

  it('zapis preživi ponovno otvaranje, a tekst dodan bez nas je nezabilježen', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.recorder.accept(s.section, KATEDRA, 'draft')
    s.text(KATEDRA)
    expect(s.recorder.save()).toBe(true)
    const again = createOriginRecorder(() => s.storage, 'p1', () => new Date(s.clock.at))
    again.observe({ ...s.manuscript, sections: s.manuscript.sections.map((section, index) => index ? section : { ...section, content: plainTextDocument(`${KATEDRA} Novo.`) }) })
    expect(again.state()!.sections.get(s.section.id)!.tags).toBe(`${'K'.repeat(11)}U`)
  })

  it('druga kartica ne briše Katedrin trag', () => {
    const storage = memory()
    const a = setup(storage)
    const b = createOriginRecorder(() => storage, 'p1')
    a.recorder.observe(a.manuscript)
    b.observe(a.manuscript)
    a.recorder.accept(a.section, KATEDRA, 'draft')
    a.recorder.save()
    b.save()
    const stored = parseOrigin(storage.getItem(originLogKey('p1')), 'p1')!
    expect(stored.katedra.size).toBeGreaterThan(0)
    expect(stored.events.some((event) => event.kind === 'katedra')).toBe(true)
  })

  it('pokvaren zapis ne daje podrijetlo, a pogrešan broj oznaka postaje nezabilježen', () => {
    const s = setup()
    s.recorder.observe(s.manuscript)
    s.type(STUDENT)
    const raw = serializeOrigin(s.recorder.state()!)
    expect(countTags(parseOrigin(raw, 'p1')!.sections.get(s.section.id)!.tags).student).toBe(12)
    expect(countTags(parseOrigin(raw.replace('"S12"', '"S99"'), 'p1')!.sections.get(s.section.id)!.tags)).toEqual({ katedra: 0, student: 0, unknown: 12 })
    expect(parseOrigin('{', 'p1')).toBeNull()
    expect(parseOrigin(raw, 'drugi')).toBeNull()
  })

  it('puna pohrana se prijavi, ne prešuti', () => {
    const s = setup(memory(true))
    s.recorder.observe(s.manuscript)
    expect(s.recorder.save()).toBe(false)
    expect(s.recorder.state()!.saved).toBe(false)
  })

  it('bilježi izvore i primjedbe s datumom samo kad ih je vidio nastati', () => {
    const s = setup()
    const source = (id: string) => ({ id, title: `Izvor ${id}`, verified: false })
    const old = { id: 'm1', text: 'Stara', done: false }
    s.manuscript = { ...s.manuscript, sources: [source('a')] }
    s.recorder.observe(s.manuscript, [old])
    expect(s.recorder.state()!.events).toEqual([])
    s.manuscript = { ...s.manuscript, sources: [source('b')] }
    s.recorder.observe(s.manuscript, [{ ...old, done: true }, { id: 'm2', text: 'Nova', done: false }])
    expect(s.recorder.state()!.events.map((event) => event.kind)).toEqual(['izvor_dodan', 'izvor_uklonjen', 'primjedba_rijesena', 'primjedba_dodana'])
    expect(s.recorder.state()!.sources.get('b')!.addedAt).toBe(s.clock.at)
    expect(s.recorder.state()!.tasks.get('m1')).toEqual({ done: true, doneAt: s.clock.at })
  })

  it('uklanjanje riječi ne mijenja oznake ostalih', () => {
    const known = { katedra: new Set<string>(), typed: new Set<string>() }
    expect(retag({ words: ['a', 'b', 'c', 'd'], tags: 'KSUK' }, ['a', 'c', 'd'], known, 'typed').tags).toBe('KUK')
  })
})
