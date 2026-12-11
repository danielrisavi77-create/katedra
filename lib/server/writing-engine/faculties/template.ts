// Predložak novog sloja fakulteta. Kopiraj u <unitId>.ts, popuni samo ono što je potvrđeno
// i dodaj u FACULTY_OVERLAYS u ./index.ts. Postupak: docs/product/KAKO_NASTAJE_RAD.md ("Sloj fakulteta").
// Ovaj predložak namjerno NIJE registriran.
import type { FacultyOverlay } from './types'

export const TEMPLATE_OVERLAY: FacultyOverlay = {
  id: 'predlozak',
  unitId: 'predlozak',
  label: 'Naziv fakulteta',
  source: 'odakle su pravila i koliko su potvrđena',
  houseStyle: [],
  structure: {},
  structureNotes: [],
  sectionProtocol: {},
  mentorExpectations: [],
}
