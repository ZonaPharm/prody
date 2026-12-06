import { describe, expect, it } from 'vitest'
import { reportDay, sofiaWeekday, weeklyReportCheck } from './weekly-schedule'

const base = { smtp_host: 'smtp-relay.brevo.com', smtp_user: 'x', recipients: ['a@b.bg'] }

describe('sofiaWeekday', () => {
  it('uses the Sofia day, not UTC', () => {
    // Fri 4 Dec 2026, 23:30 UTC = Sat 01:30 in Sofia
    expect(sofiaWeekday(new Date('2026-12-04T23:30:00Z'))).toBe(6)
    expect(sofiaWeekday(new Date('2026-12-04T05:00:00Z'))).toBe(5)
  })
})

describe('reportDay', () => {
  it('Sunday (0) stays Sunday; nothing saved is Friday', () => {
    expect(reportDay({ report_day: 0 })).toBe(0)
    expect(reportDay({ report_day: null })).toBe(5)
    expect(reportDay({})).toBe(5)
  })
})

describe('weeklyReportCheck', () => {
  const friday = new Date('2026-12-04T05:00:00Z')
  it('sends on the chosen day, whatever the hour', () => {
    expect(weeklyReportCheck({ ...base, report_day: 5 }, friday)).toEqual({ send: true })
    expect(weeklyReportCheck({ ...base, report_day: 1 }, friday)).toEqual({ send: false, reason: 'wrong_day' })
  })
  it('Sunday works', () => {
    expect(weeklyReportCheck({ ...base, report_day: 0 }, new Date('2026-12-06T05:00:00Z'))).toEqual({ send: true })
  })
  it('no mail settings or nobody to send to: nothing goes out', () => {
    expect(weeklyReportCheck(null, friday)).toEqual({ send: false, reason: 'no_smtp' })
    expect(weeklyReportCheck({ ...base, smtp_host: '' , report_day: 5 }, friday)).toEqual({ send: false, reason: 'no_smtp' })
    expect(weeklyReportCheck({ ...base, recipients: [], report_day: 5 }, friday)).toEqual({ send: false, reason: 'no_recipients' })
  })
})
