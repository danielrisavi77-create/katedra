import { describe, expect, it } from 'vitest'

import { buildDeadlineIcs, computeReminders, localDateString, pickVisibleReminder, thresholdFor } from './deadline-reminders'

const at = (iso: string) => new Date(iso)

describe('thresholdFor', () => {
  it.each([[15, null], [14, 14], [10, 14], [7, 7], [5, 7], [3, 3], [2, 3], [1, 1], [0, 0], [-1, -1], [-30, -1]])('%i dana -> %s', (days, expected) => {
    expect(thresholdFor(days)).toBe(expected)
  })
})

describe('computeReminders', () => {
  const tz = 'Europe/Zagreb'
  it('računa dane do roka u kalendarskim danima', () => {
    const [r] = computeReminders({ deadline: '2026-12-15', now: at('2026-12-01T10:00:00Z'), timeZone: tz })
    expect(r).toMatchObject({ daysLeft: 14, threshold: 14, message: 'Rok predaje je za 14 dana.' })
    expect(computeReminders({ deadline: '2026-12-15', now: at('2026-11-30T10:00:00Z'), timeZone: tz })).toEqual([])
  })

  it('poštuje vremensku zonu: 23:30 UTC je već sutra u Zagrebu', () => {
    const now = at('2026-12-14T23:30:00Z')
    expect(localDateString(now, tz)).toBe('2026-12-15')
    expect(localDateString(now, 'UTC')).toBe('2026-12-14')
    expect(computeReminders({ deadline: '2026-12-15', now, timeZone: tz })[0].message).toBe('Rok predaje je danas.')
    expect(computeReminders({ deadline: '2026-12-15', now, timeZone: 'UTC' })[0].message).toBe('Rok predaje je sutra.')
  })

  it('DST: proljetni pomak (29. 3. 2026.) ne mijenja broj dana', () => {
    const [r] = computeReminders({ deadline: '2026-03-30', now: at('2026-03-27T12:00:00Z'), timeZone: tz })
    expect(r.daysLeft).toBe(3)
    const [s] = computeReminders({ deadline: '2026-03-29', now: at('2026-03-28T23:30:00Z'), timeZone: tz })
    expect(s.daysLeft).toBe(0)
  })

  it('DST: jesenski pomak (25. 10. 2026.) ne mijenja broj dana', () => {
    const [r] = computeReminders({ deadline: '2026-10-26', now: at('2026-10-24T22:30:00Z'), timeZone: tz })
    expect(r.daysLeft).toBe(1)
    expect(r.message).toBe('Rok predaje je sutra.')
  })

  it('prošao rok je overdue', () => {
    const [r] = computeReminders({ deadline: '2026-11-20', now: at('2026-11-29T10:00:00Z'), timeZone: tz })
    expect(r).toMatchObject({ threshold: -1, daysLeft: -9, message: 'Rok predaje je prošao prije 9 dana.' })
    expect(computeReminders({ deadline: '2026-11-28', now: at('2026-11-29T10:00:00Z'), timeZone: tz })[0].message).toContain('1 dan.')
  })

  it('preskače prazne i neispravne datume', () => {
    const now = at('2026-11-29T10:00:00Z')
    expect(computeReminders({ deadline: '', now })).toEqual([])
    expect(computeReminders({ deadline: '2026-02-30', now })).toEqual([])
    expect(computeReminders({ deadline: '15.12.2026.', now })).toEqual([])
  })

  it('sortira rok i međuroke, najhitnije prvo, a ključ ovisi o pragu i datumu', () => {
    const list = computeReminders({
      deadline: '2026-12-05',
      milestones: [{ id: 'm1', label: 'Prvi nacrt', date: '2026-12-01' }, { id: 'm2', label: 'Daleko', date: '2027-03-01' }],
      now: at('2026-11-29T10:00:00Z'),
      timeZone: tz,
    })
    expect(list.map((r) => r.id)).toEqual(['m1', 'deadline'])
    expect(list[0].key).toBe('m1:2026-12-01:3')
    expect(list[1].key).toBe('deadline:2026-12-05:7')
  })
})

describe('pickVisibleReminder', () => {
  it('preskače odbačene pragove; novi prag se opet prikazuje', () => {
    const tz = 'Europe/Zagreb'
    const week = computeReminders({ deadline: '2026-12-05', now: at('2026-11-29T10:00:00Z'), timeZone: tz })
    expect(pickVisibleReminder(week, [week[0].key])).toBeNull()
    const three = computeReminders({ deadline: '2026-12-05', now: at('2026-12-02T10:00:00Z'), timeZone: tz })
    expect(pickVisibleReminder(three, [week[0].key])?.threshold).toBe(3)
  })
})

describe('buildDeadlineIcs', () => {
  const now = at('2026-11-29T10:00:00.123Z')
  it('gradi cjelodnevni događaj s CRLF-om', () => {
    const ics = buildDeadlineIcs({ deadline: '2026-12-31', title: 'Rad; o, temi', projectId: 'p1', now })!
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\n')
    expect(ics).toContain('DTEND;VALUE=DATE:20270101\r\n')
    expect(ics).toContain('DTSTAMP:20261129T100000Z')
    expect(ics).toContain('SUMMARY:Rok predaje: Rad\\; o\\, temi')
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })
  it('vraća null za neispravan rok', () => {
    expect(buildDeadlineIcs({ deadline: 'sutra', title: 'x', projectId: 'p', now })).toBeNull()
  })
})
