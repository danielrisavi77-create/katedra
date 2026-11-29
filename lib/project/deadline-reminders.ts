/**
 * Podsjetnici na rok: čista logika bez poslužitelja, e-pošte i push usluge.
 * Rok je kalendarski datum (YYYY-MM-DD); razlika u danima računa se na
 * kalendarskim datumima u zadanoj vremenskoj zoni, pa je neovisna o DST-u.
 */

export type ReminderThreshold = 14 | 7 | 3 | 1 | 0 | -1

/** Pragovi od najblažeg prema najhitnijem; 0 = rok je danas, -1 = rok je prošao. */
export const REMINDER_THRESHOLDS: readonly ReminderThreshold[] = [14, 7, 3, 1, 0, -1]

export interface ReminderMilestone {
  id: string
  label: string
  /** YYYY-MM-DD */
  date: string
}

export interface DeadlineReminder {
  /** Stabilan ključ za pamćenje odbacivanja: id:datum:prag. */
  key: string
  id: string
  label: string
  date: string
  daysLeft: number
  threshold: ReminderThreshold
  message: string
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function dayNumber(date: string): number | null {
  const match = DATE_RE.exec(date.trim())
  if (!match) return null
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const ms = Date.UTC(y, m - 1, d)
  const check = new Date(ms)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null
  return Math.round(ms / 86_400_000)
}

/** Današnji kalendarski datum (YYYY-MM-DD) u zadanoj zoni; zadano je zona uređaja. */
export function localDateString(now: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function thresholdFor(daysLeft: number): ReminderThreshold | null {
  if (daysLeft < 0) return -1
  if (daysLeft > 14) return null
  for (const threshold of [0, 1, 3, 7, 14] as const) if (daysLeft <= threshold) return threshold
  return null
}

function messageFor(label: string, daysLeft: number): string {
  if (daysLeft < 0) {
    const late = -daysLeft
    return `${label} je prošao prije ${late} ${late === 1 ? 'dan' : 'dana'}.`
  }
  if (daysLeft === 0) return `${label} je danas.`
  if (daysLeft === 1) return `${label} je sutra.`
  return `${label} je za ${daysLeft} dana.`
}

export interface ReminderInput {
  deadline?: string
  milestones?: readonly ReminderMilestone[]
  now: Date
  timeZone?: string
}

/** Svi aktivni podsjetnici, najhitniji prvi. Neispravni ili prazni datumi se preskaču. */
export function computeReminders(input: ReminderInput): DeadlineReminder[] {
  const today = dayNumber(localDateString(input.now, input.timeZone))
  if (today === null) return []
  const entries: ReminderMilestone[] = [
    ...(input.deadline ? [{ id: 'deadline', label: 'Rok predaje', date: input.deadline.trim() }] : []),
    ...(input.milestones ?? []),
  ]
  const reminders: DeadlineReminder[] = []
  for (const entry of entries) {
    const target = dayNumber(entry.date)
    if (target === null) continue
    const daysLeft = target - today
    const threshold = thresholdFor(daysLeft)
    if (threshold === null) continue
    reminders.push({ key: `${entry.id}:${entry.date}:${threshold}`, id: entry.id, label: entry.label, date: entry.date, daysLeft, threshold, message: messageFor(entry.label, daysLeft) })
  }
  return reminders.sort((a, b) => a.daysLeft - b.daysLeft || a.id.localeCompare(b.id))
}

/** Najhitniji podsjetnik koji korisnik još nije odbacio. */
export function pickVisibleReminder(reminders: readonly DeadlineReminder[], dismissed: readonly string[]): DeadlineReminder | null {
  return reminders.find((reminder) => !dismissed.includes(reminder.key)) ?? null
}

function icsEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

function compact(date: string): string {
  return date.replaceAll('-', '')
}

/** .ics događaj za cijeli dan; obavijest šalje kalendar korisnika, ne Katedra. */
export function buildDeadlineIcs(input: { deadline: string; title: string; projectId: string; now: Date }): string | null {
  const day = dayNumber(input.deadline)
  if (day === null) return null
  const next = new Date((day + 1) * 86_400_000).toISOString().slice(0, 10)
  const stamp = input.now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const summary = icsEscape(`Rok predaje: ${input.title || 'Rad bez naslova'}`)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Katedra//Rok predaje//HR',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:deadline-${icsEscape(input.projectId)}-${compact(input.deadline.trim())}@katedra`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${compact(input.deadline.trim())}`,
    `DTEND;VALUE=DATE:${compact(next)}`,
    `SUMMARY:${summary}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Rok predaje je sutra',
    'TRIGGER:-P1D',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}
