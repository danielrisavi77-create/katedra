import { describe, expect, it } from 'vitest'

import type { AutopilotPlan, PlanChapter } from '../manuscript/autopilot'
import {
  approvalFingerprint, approvePlan, evaluatePerspectives, evaluatePlanGate, GRILL_NOTE, GRILL_QUESTIONS, isPlanApproved, isSubstantive, researchKindMismatch, sourcesPlanned,
} from './plan-gate'

const chapter = (title: string, role: PlanChapter['role'], extra: Partial<PlanChapter> = {}): PlanChapter => ({
  title, role, kind: role === 'zakljucak' ? 'conclusion' : role === 'literatura' ? 'references' : 'chapter', pages: 2, content: `${title}: sadržaj.`, visuals: [], ...extra,
})

/** Plan koji prolazi gate za završni rad: teza, potpoglavlja s opisom i izvorima, dvije perspektive. */
function passing(): AutopilotPlan {
  return {
    thesis: 'Populizam je u kampanji 2024. bio stil, ne ideologija.',
    question: 'U kojoj su mjeri čelnici koristili populistički stil?',
    perspectives: [
      { label: 'Ideacijska', position: 'Populizam je tanka ideologija.', why: 'Određuje što se kodira.', sources: ['I1'] },
      { label: 'Stilska', position: 'Populizam je stil komunikacije.', why: 'Mjeri intenzitet.' },
    ],
    chapters: [
      chapter('Uvod', 'uvod'),
      chapter('Teorijski okvir', 'teorija', { subchapters: [{ title: 'Pojam populizma', words: 800, content: 'Mudde i stilski pristup.', sources: ['I1'] }] }),
      chapter('Metodologija', 'metodologija', { subchapters: [{ title: 'Uzorak objava', words: 600, content: 'Razdoblje i čelnici.', sources: [], additionalSources: ['[E] Facebook objave'] }] }),
      chapter('Zaključak', 'zakljucak'),
      chapter('Literatura', 'literatura', { content: '' }),
      chapter('Sažetak', 'sazetak', { content: '' }),
    ],
    visuals: [],
    origin: 'ai',
  }
}

describe('isSubstantive (plan_gate.py je_sadrzajno)', () => {
  it('rezervirana mjesta i sama interpunkcija nisu sadržaj, ni u interpunkcijskim varijantama', () => {
    for (const hole of ['', '   ', '—', '?', '?.', '----', '- - -', '...', 'TBD', 'TBD.', 'tbd,', '(TBD)', 'todo:', 'n/a', 'n / a', 'N.A.', 'x', 'XXX', 'nema', 'Nepoznato']) {
      expect(isSubstantive(hole), hole).toBe(false)
    }
    for (const real of ['Mudde (2004)', 'I3', '[D] pregledni članak', 'Uzorak objava']) expect(isSubstantive(real), real).toBe(true)
  })

  it('sourcesPlanned traži barem jedan stvaran izvor', () => {
    expect(sourcesPlanned(['?', 'TBD'])).toBe(false)
    expect(sourcesPlanned(['?', 'I2'])).toBe(true)
    expect(sourcesPlanned([])).toBe(false)
  })
})

describe('evaluatePlanGate', () => {
  it('plan s tezom, potpoglavljima, sadržajem, izvorima i dvjema perspektivama prolazi', () => {
    const result = evaluatePlanGate(passing(), 'z')
    expect(result.reasons).toEqual([])
    expect(result.passed).toBe(true)
    expect(result.checks).toEqual({ thesis: true, outline: true, content_complete: true, sources_planned: true, perspective_map: true })
  })

  it('negativna kontrola: plan bez izvora po poglavlju ne prolazi i kaže koje potpoglavlje', () => {
    const plan = passing()
    plan.chapters[1] = chapter('Teorijski okvir', 'teorija', { subchapters: [{ title: 'Pojam populizma', words: 800, content: 'Mudde.', sources: ['TBD'] }] })
    const result = evaluatePlanGate(plan, 'z')
    expect(result.passed).toBe(false)
    expect(result.checks.sources_planned).toBe(false)
    expect(result.reasons).toEqual(['poglavlja ili potpoglavlja bez planiranih izvora: 2.1 Pojam populizma'])
  })

  it('poglavlje "Cilj rada" ne traži izvor ni potpoglavlja, ali traži opis; teorija izvor i dalje traži', () => {
    const plan = passing()
    plan.chapters.splice(1, 0, chapter('Cilj rada', 'cilj'))
    expect(evaluatePlanGate(plan, 'd').reasons).toEqual([])
    plan.chapters[1] = chapter('Cilj rada', 'cilj', { content: '—' })
    expect(evaluatePlanGate(plan, 'd').reasons.join(' ')).toContain('bez opisa sadržaja: 2 Cilj rada')
    plan.chapters[1] = chapter('Pregled', 'teorija')
    expect(evaluatePlanGate(plan, 'd').reasons.join(' ')).toContain('bez planiranih izvora: 2 Pregled')
  })

  it('metodologija, etika, postupak, struktura rada i zaključak ne traže izvor (test engina 20. 12. 2026.)', () => {
    const plan = passing()
    plan.chapters[0] = chapter('Uvod', 'uvod', { subchapters: [{ title: 'Metoda i struktura rada', words: 300, content: 'Kratak pregled.', sources: [] }] })
    plan.chapters[2] = chapter('Metodologija', 'metodologija', {
      subchapters: [
        { title: 'Postupak', words: 330, content: 'Kad i kako je teklo prikupljanje.', sources: [] },
        { title: 'Etika i zaštita podataka', words: 320, content: 'Suglasnost i anonimizacija.', sources: [] },
      ],
    })
    plan.chapters[3] = chapter('Zaključak', 'zakljucak', { subchapters: [{ title: 'Odgovor na pitanje', words: 250, content: 'Odgovor.', sources: [] }, { title: 'Doprinos', words: 250, content: 'Doprinos.', sources: [] }] })
    const result = evaluatePlanGate(plan, 'z')
    expect(result.reasons).toEqual([])
    expect(result.checks.sources_planned).toBe(true)
  })

  it('negativna kontrola: potpoglavlje teorije bez izvora i dalje ruši gate, i u poglavlju s izuzetim potpoglavljima', () => {
    const plan = passing()
    plan.chapters[1] = chapter('Teorijski okvir', 'teorija', { subchapters: [{ title: 'Pojam populizma', words: 800, content: 'Mudde.', sources: [] }, { title: 'Etika istraživanja populizma', words: 300, content: 'Rasprava o etici.', sources: [] }] })
    const result = evaluatePlanGate(plan, 'z')
    expect(result.reasons).toEqual(['poglavlja ili potpoglavlja bez planiranih izvora: 2.1 Pojam populizma'])
  })

  it('negativna kontrola: poglavlje razrade bez potpoglavlja provjerava se kao cjelina', () => {
    const plan = passing()
    plan.chapters.splice(2, 0, chapter('Analiza', 'analiza', { content: 'Nalazi.' }))
    const result = evaluatePlanGate(plan, 'z')
    expect(result.reasons).toEqual(['poglavlja ili potpoglavlja bez planiranih izvora: 3 Analiza'])
    plan.chapters[2] = chapter('Analiza', 'analiza', { content: 'Nalazi.', sources: ['I4'] })
    expect(evaluatePlanGate(plan, 'z').passed).toBe(true)
  })

  it('negativna kontrola: teza kao rezervirano mjesto ne prolazi', () => {
    const plan = { ...passing(), thesis: 'TBD.' }
    const result = evaluatePlanGate(plan, 'z')
    expect(result.checks.thesis).toBe(false)
    expect(result.reasons[0]).toContain('"TBD." je rezervirano mjesto')
    expect(evaluatePlanGate({ ...passing(), thesis: '' }, 'z').reasons).toEqual(['plan nema obranjivu tezu'])
  })

  it('negativna kontrola: plan bez ijednog potpoglavlja nema strukturu', () => {
    const plan = passing()
    plan.chapters = plan.chapters.map((item) => ({ ...item, subchapters: undefined, sources: ['I1'] }))
    const result = evaluatePlanGate(plan, 'z')
    expect(result.checks.outline).toBe(false)
    expect(result.reasons).toHaveLength(1)
    expect(result.reasons[0]).toContain('plan nema potpoglavlja')
  })

  it('negativna kontrola: potpoglavlje bez opisa sadržaja', () => {
    const plan = passing()
    plan.chapters[2] = chapter('Metodologija', 'metodologija', { subchapters: [{ title: 'Uzorak objava', words: 600, content: '—', sources: ['I3'] }] })
    const result = evaluatePlanGate(plan, 'z')
    expect(result.checks.content_complete).toBe(false)
    expect(result.reasons).toEqual(['poglavlja ili potpoglavlja bez opisa sadržaja: 3.1 Uzorak objava'])
  })

  it('negativna kontrola: završni i diplomski traže dvije različite perspektive, seminarski ne', () => {
    const one = { ...passing(), perspectives: [passing().perspectives[0]] }
    expect(evaluatePlanGate(one, 'z').reasons).toEqual(['perspektive: završni i diplomski rad traže najmanje dvije perspektive'])
    expect(evaluatePlanGate(one, 'd').passed).toBe(false)
    expect(evaluatePlanGate(one, 's').passed).toBe(true)
    const duplicate = { ...passing(), perspectives: [passing().perspectives[0], { ...passing().perspectives[0], label: ' ideacijska ' }] }
    expect(evaluatePlanGate(duplicate, 'd').reasons).toEqual(['perspektive: perspektive moraju biti međusobno različite, ne duplikati iste pozicije'])
    const noWhy = { ...passing(), perspectives: [passing().perspectives[0], { label: 'Stilska', position: 'Stil.' }] }
    expect(evaluatePlanGate(noWhy, 'z').reasons).toEqual([
      'perspektive: perspektiva 2 mora imati oznaku, stav i zašto je važna',
      'perspektive: završni i diplomski rad traže najmanje dvije perspektive',
    ])
  })

  it('perspektive traže istraživačko pitanje (perspective_map research_question)', () => {
    expect(evaluatePerspectives({ ...passing(), question: '' }, 'z').reasons).toEqual(['istraživačko pitanje je prazno'])
    expect(evaluatePlanGate({ ...passing(), question: '' }, 's').passed).toBe(true)
  })

  it('kanonska struktura bez teze (fallback) i nepostojeći plan ne prolaze', () => {
    expect(evaluatePlanGate(null, 'z')).toMatchObject({ passed: false, reasons: ['plan ne postoji ili nije čitljiv'] })
    const fallback: AutopilotPlan = { ...passing(), thesis: '', question: '', perspectives: [], chapters: passing().chapters.map((item) => ({ ...item, subchapters: undefined })), origin: 'fallback' }
    expect(evaluatePlanGate(fallback, 'z').passed).toBe(false)
  })
})

describe('odobrenje plana (approval_hash)', () => {
  it('odobrenje vrijedi samo za plan koji prolazi gate', () => {
    expect(approvePlan({ ...passing(), thesis: '?' }, 'z')).toBeNull()
    const approved = approvePlan(passing(), 'z', '2026-12-12T10:00:00.000Z')
    expect(approved?.approval).toMatchObject({ actor: 'student', at: '2026-12-12T10:00:00.000Z' })
    expect(isPlanApproved(approved, 'z')).toBe(true)
  })

  it('negativna kontrola: promjena teze, izvora, opisa ili vrste rada poništava odobrenje', () => {
    const approved = approvePlan(passing(), 'z')
    if (!approved) throw new Error('plan')
    expect(isPlanApproved({ ...approved, thesis: `${approved.thesis} Dodatak.` }, 'z')).toBe(false)
    const moved = { ...approved, chapters: approved.chapters.map((item, index) => index === 1 ? { ...item, subchapters: [{ ...item.subchapters![0], sources: ['I9'] }] } : item) }
    expect(isPlanApproved(moved, 'z')).toBe(false)
    expect(isPlanApproved(approved, 'd')).toBe(false)
    expect(isPlanApproved(passing(), 'z')).toBe(false)
  })

  it('id sekcije i bilješka ne mijenjaju otisak (primjena plana na rukopis ne poništava odobrenje)', () => {
    const plan = passing()
    const attached = { ...plan, note: 'x', chapters: plan.chapters.map((item, index) => ({ ...item, sectionId: `s${index}` })) }
    expect(approvalFingerprint(attached, 'z')).toBe(approvalFingerprint(plan, 'z'))
  })
})

describe('banka pitanja (grill_me.py)', () => {
  it('dvanaest fiksnih pitanja u šest kategorija i napomena po vrsti rada', () => {
    expect(GRILL_QUESTIONS).toHaveLength(12)
    expect([...new Set(GRILL_QUESTIONS.map((item) => item.category))]).toEqual(['teza', 'metodologija', 'dokazi', 'struktura', 'doprinos', 'obrana'])
    expect(Object.keys(GRILL_NOTE).sort()).toEqual(['d', 'p', 'r', 's', 'z'])
  })
})

describe('plan i vrsta istraživanja', () => {
  const built = (kind: 'empirijski' | 'teorijski') => ({ ...passing(), research: { kind, basis: 'test' } })

  it('plan za drugu vrstu od odabrane ne može se odobriti', () => {
    expect(researchKindMismatch(built('teorijski'), 'empirijski')).toBe(true)
    expect(approvePlan(built('teorijski'), 'z', undefined, 'empirijski')).toBeNull()
  })

  it('kontrola: plan za odabranu vrstu, ili bez odabira, odobrava se', () => {
    expect(researchKindMismatch(built('teorijski'), 'teorijski')).toBe(false)
    expect(approvePlan(built('teorijski'), 'z', undefined, 'teorijski')).not.toBeNull()
    expect(approvePlan(built('teorijski'), 'z')).not.toBeNull()
    // Plan bez zapisa o vrsti (stariji ili server bez zaglavlja) nema što usporediti.
    expect(approvePlan(passing(), 'z', undefined, 'empirijski')).not.toBeNull()
  })

  it('odobrenje vrijedi samo za vrstu za koju je plan izgrađen, a otisak starog plana ostaje isti', () => {
    const approved = approvePlan(built('teorijski'), 'z') as NonNullable<ReturnType<typeof approvePlan>>
    expect(isPlanApproved(approved, 'z')).toBe(true)
    expect(isPlanApproved({ ...approved, research: { kind: 'empirijski', basis: 'test' } }, 'z')).toBe(false)
    expect(approvalFingerprint(passing(), 'z')).toBe(approvalFingerprint({ ...passing(), research: undefined }, 'z'))
    expect(approvalFingerprint(built('teorijski'), 'z')).not.toBe(approvalFingerprint(passing(), 'z'))
  })
})
