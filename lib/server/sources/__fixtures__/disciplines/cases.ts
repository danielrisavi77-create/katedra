// Teme iz cetiri struke izvan politologije (evals/cases) i prijedlog pojmova u obliku odgovora modela (source_concepts).
// Prijedlozi su napisani rucno u formatu koji model vraca; vrijede samo nakon deterministicke provjere (concepts.ts).
import type { DisciplineId } from '../../../../academic/disciplines'
import type { ProposedConcept } from '../../concepts'
import { resolvePaperSpec, type PaperSpec } from '../../../writing-engine/paper-spec'

export const NOW = new Date('2026-12-12T10:00:00Z')

export interface DisciplineCase { id: string; discipline: DisciplineId; workType: 's' | 'z' | 'd'; topic: string; researchQuestion: string; proposal: ProposedConcept[] }

export const CASES: DisciplineCase[] = [
  {
    id: 'ekonomija', discipline: 'ekonomija', workType: 'd',
    topic: 'Utjecaj inflacije na potrošnju kućanstava u Hrvatskoj',
    researchQuestion: 'Kako je rast cijena promijenio strukturu potrošnje kućanstava nakon 2021.?',
    proposal: [
      { hr: 'inflacija', en: 'inflation', strong: true },
      { hr: 'potrošnja kućanstava', en: 'household consumption', strong: true },
      { hr: 'rast cijena', en: 'price increases', strong: false },
      { hr: 'Hrvatska', en: 'Croatia', strong: false },
    ],
  },
  {
    id: 'pravo', discipline: 'pravo', workType: 's',
    topic: 'Pravo na zaborav i zaštita osobnih podataka',
    researchQuestion: 'Kako se pravo na zaborav uravnotežuje sa slobodom izražavanja u praksi Suda EU-a?',
    proposal: [
      { hr: 'pravo na zaborav', en: 'right to be forgotten', strong: true },
      { hr: 'zaštita osobnih podataka', en: 'personal data protection', strong: true },
      { hr: 'sloboda izražavanja', en: 'freedom of expression', strong: true },
    ],
  },
  {
    id: 'medicina', discipline: 'medicina', workType: 'd',
    topic: 'Telemedicina u primarnoj zdravstvenoj zaštiti',
    researchQuestion: 'Smanjuje li telekonzultacija broj kontrolnih posjeta u ambulanti obiteljske medicine?',
    proposal: [
      { hr: 'telemedicina', en: 'telemedicine', strong: true },
      { hr: 'primarna zdravstvena zaštita', en: 'primary health care', strong: true },
      { hr: 'telekonzultacija', en: 'teleconsultation', strong: true },
      { hr: 'obiteljska medicina', en: 'family medicine', strong: false },
    ],
  },
  {
    id: 'tehnika', discipline: 'tehnika', workType: 'z',
    topic: 'Detekcija anomalija u mrežnom prometu strojnim učenjem',
    researchQuestion: 'Postiže li autoenkoder bolji odziv od izolacijske šume na sintetičkom prometu?',
    proposal: [
      { hr: 'detekcija anomalija', en: 'anomaly detection', strong: true },
      { hr: 'mrežni promet', en: 'network traffic', strong: true },
      { hr: 'strojno učenje', en: 'machine learning', strong: false },
      { hr: 'autoenkoder', en: 'autoencoder', strong: true },
      { hr: 'izolacijska šuma', en: 'isolation forest', strong: true },
    ],
  },
]

/** Specifikacija za snimku i test: plan struke, ali pretraga samo u OpenAlexu (snimljeni odgovori su samo OpenAlexovi). */
export function fixtureSpec(c: DisciplineCase): PaperSpec {
  const full = resolvePaperSpec({ discipline: c.discipline, workType: c.workType, topic: c.topic })
  return { ...full, researchPlan: { ...full.researchPlan, databases: [{ order: 1, name: 'OpenAlex', role: 'recenzirani', access: 'otvoreno', note: '' }] } }
}
