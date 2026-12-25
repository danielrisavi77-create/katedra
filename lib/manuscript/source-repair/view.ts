// Zapis popravaka za popis "Popravljeno bez tebe". Oblik je nadskup zapisa StudioRepair radnog stola (id, title, detail, taskId).
import type { LiveSession } from '../live-writing'
import { undoRepair } from './undo'
import type { RepairAction, SourceRepair } from './types'

export interface SourceRepairView {
  id: string
  repairId: string
  title: string
  detail: string
  taskId: string
  before: string
  after: string
  source?: SourceRepair['source']
  undone: boolean
  /** Staro se može vratiti dok je poglavlje prijedlog i dok rečenica stoji kako ju je popravak ostavio. */
  canUndo: boolean
}

export const REPAIR_TITLE: Readonly<Record<RepairAction, string>> = {
  stranica_potvrdena: 'Stranica potvrđena u izvoru',
  stranica_ispravljena: 'Stranica ispravljena prema izvoru',
  stranica_uklonjena: 'Nepotvrđena stranica maknuta',
  odlomak: 'Nađen odlomak koji nosi tvrdnju',
  drugi_izvor: 'Citat usklađen s izvorom koji nosi tvrdnju',
  citat_dodan: 'Dodan citat izvora koji nosi tvrdnju',
  novi_izvor: 'Dodan izvor za tvrdnju',
  ublazeno: 'Tvrdnja ublažena',
  uklonjeno: 'Tvrdnja bez potpore uklonjena',
}

/** Popravci svih poglavlja redom rada; samo zapisani, nijedan izveden iz teksta. */
export function sourceRepairViews(session: Pick<LiveSession, 'tasks' | 'chapters'>): SourceRepairView[] {
  return session.tasks.flatMap((task) => (session.chapters[task.id]?.sourceRepair?.repairs ?? []).map((repair) => ({
    id: `${task.id}:${repair.id}`, repairId: repair.id, undone: Boolean(repair.undone),
    canUndo: session.chapters[task.id]?.decision === 'pending' && undoRepair(session.chapters[task.id].text, repair) !== null,
    title: REPAIR_TITLE[repair.action], taskId: task.id, before: repair.before, after: repair.after,
    detail: [repair.reason, repair.source ? `Izvor: ${repair.source.title}${repair.source.page ? `, str. ${repair.source.page}` : ''}.` : ''].filter(Boolean).join(' '),
    ...(repair.source ? { source: repair.source } : {}),
  })))
}
