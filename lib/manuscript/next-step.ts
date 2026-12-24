import { countDocumentWords } from './model'
import type { ManuscriptV1 } from './types'

export type NextStepKind = 'add_materials' | 'draft_section' | 'review_sections' | 'continue_section' | 'submit'
export type NextStepDestination = 'writing' | 'sources' | 'review' | 'lekta'

export type NextStep = {
  kind: NextStepKind
  /** The one sentence every surface shows. */
  title: string
  detail: string
  cta: string
  destination: NextStepDestination
  sectionId?: string
}

/**
 * Single source of truth for "what should the student do next".
 * Every surface (project home, writing sidebar, tools drawer) renders this.
 */
export function computeNextStep(manuscript: Pick<ManuscriptV1, 'sections' | 'sources' | 'meta'>): NextStep {
  const totalWords = manuscript.sections.reduce((sum, section) => sum + countDocumentWords(section.content), 0)
  const hasMaterials = (manuscript.meta.materials?.length ?? 0) + manuscript.sources.length > 0

  if (totalWords === 0 && !hasMaterials) {
    return {
      kind: 'add_materials',
      title: 'Dodaj literaturu ili upute.',
      detail: 'Upute mentora, literatura ili postojeći tekst daju projektu provjerljiv kontekst prije prvog nacrta.',
      cta: 'Dodaj literaturu',
      destination: 'sources',
    }
  }

  // Popis literature slaže se sam iz citiranih izvora: prazan nije nenapisana sekcija i ne zaustavlja put do predaje.
  const empty = manuscript.sections.find((section) => section.status === 'empty' && section.kind !== 'references')
  if (empty) {
    return {
      kind: 'draft_section',
      title: `Napiši nacrt sekcije "${empty.title}".`,
      detail: totalWords > 0 ? 'Nastavi s prvom sekcijom koja još nema tekst.' : 'Plan i materijali su spremni za prvi nacrt.',
      cta: 'Počni pisati',
      destination: 'writing',
      sectionId: empty.id,
    }
  }

  const review = manuscript.sections.filter((section) => section.status === 'review')
  if (review.length > 0) {
    return {
      kind: 'review_sections',
      title: review.length === 1 ? `Pregledaj sekciju "${review[0].title}".` : 'Pregledaj sekcije spremne za reviziju.',
      detail: `${review.length} ${review.length === 1 ? 'sekcija čeka' : 'sekcije čekaju'} tvoju potvrdu.`,
      cta: 'Otvori Radionicu',
      destination: 'review',
      sectionId: review[0].id,
    }
  }

  const draft = manuscript.sections.find((section) => section.status === 'draft')
  if (draft) {
    return {
      kind: 'continue_section',
      title: `Nastavi pisati sekciju "${draft.title}".`,
      detail: 'Vrati se sekciji i razvij argument uz dostupne izvore.',
      cta: 'Nastavi pisati',
      destination: 'writing',
      sectionId: draft.id,
    }
  }

  return {
    kind: 'submit',
    title: 'Izvezi DOCX i pošalji ga na provjeru u Lektu.',
    detail: 'Lekta je jedino mjesto za provjeru tehničke usklađenosti dokumenta.',
    cta: 'Otvori Predaju',
    destination: 'lekta',
  }
}
