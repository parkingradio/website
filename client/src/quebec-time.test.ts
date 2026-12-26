import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays, daysBetween, formatDay, formatMinutes, formatMonth, formatTime, gridDays, quebecDateTime, quebecDayAndTime, quebecInstant, quebecInstants, shiftMonth, startOfWeek } from './quebec-time'

describe('Québec time', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('gives the instant of a day and time in Québec, in winter and in summer', () => {
    expect(quebecInstant('2026-11-14', '21:00')?.toISOString()).toBe('2026-11-15T02:00:00.000Z')
    expect(quebecInstant('2026-07-01', '00:30')?.toISOString()).toBe('2026-07-01T04:30:00.000Z')
  })

  it("refuses a time that doesn't happen as clocks spring forward, and a day that doesn't exist", () => {
    expect(quebecInstant('2026-03-08', '02:30')).toBeNull()
    expect(quebecInstant('2026-03-08', '03:00')?.toISOString()).toBe('2026-03-08T07:00:00.000Z')
    expect(quebecInstant('2026-02-30', '21:00')).toBeNull()
  })

  it('takes the first of the two times that happen twice as clocks fall back', () => {
    expect(quebecInstant('2026-11-01', '01:30')?.toISOString()).toBe('2026-11-01T05:30:00.000Z')
    expect(quebecInstant('2026-11-01', '02:00')?.toISOString()).toBe('2026-11-01T07:00:00.000Z')
  })

  it('takes years before 1000, which date fields go through as a year is typed', () => {
    expect(quebecDayAndTime(new Date('0002-11-14T12:00:00Z')).day).toBe('0002-11-14')
    expect(quebecInstant('0002-11-14', '21:00')).not.toBeNull()
    expect(quebecInstants('0202-11-14', '21:00')).toHaveLength(1)
  })

  it('writes an instant with the day, the time and the offset of Québec then', () => {
    expect(quebecDateTime(new Date('2026-11-15T02:00:00Z'))).toBe('2026-11-14T21:00-05:00')
    expect(quebecDateTime(new Date('2026-11-01T05:30:00Z'))).toBe('2026-11-01T01:30-04:00')
    expect(quebecDateTime(new Date('2026-11-01T06:30:00Z'))).toBe('2026-11-01T01:30-05:00')
    expect(quebecDayAndTime(new Date('2026-07-01T04:00:00Z'))).toEqual({ day: '2026-07-01', time: '00:00' })
  })

  it('gives every instant of a day and time in Québec: none when clocks skip it, and both when they show it twice', () => {
    const instants = (day: string, time: string) => quebecInstants(day, time).map((instant) => instant.toISOString())
    expect(instants('2026-11-14', '21:00')).toEqual(['2026-11-15T02:00:00.000Z'])
    expect(instants('2026-11-01', '01:30')).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'])
    expect(instants('2026-11-01', '02:00')).toEqual(['2026-11-01T07:00:00.000Z'])
    expect(instants('2026-03-08', '02:30')).toEqual([])
    expect(instants('2026-03-08', '25:00')).toEqual([])
    expect(instants('2026-02-30', '21:00')).toEqual([])
  })

  it("doesn't depend on the browser's time zone", async () => {
    // Loaded again in Tokyo's time zone, since formatters keep the one they're created in.
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    const { quebecDayAndTime, quebecInstant } = await import('./quebec-time')
    expect(new Date('2026-11-15T02:00:00Z').getHours()).toBe(11)
    expect(quebecInstant('2026-11-14', '21:00')?.toISOString()).toBe('2026-11-15T02:00:00.000Z')
    expect(quebecDayAndTime(new Date('2026-11-15T02:00:00Z'))).toEqual({ day: '2026-11-14', time: '21:00' })
    expect(quebecInstant('2026-03-08', '02:30')).toBeNull()
  })

  it('adds days, across months and years', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
  })

  it('counts the days between two days, across months, years and changes of the clocks', () => {
    expect(daysBetween('2026-11-14', '2026-11-15')).toBe(1)
    expect(daysBetween('2026-10-31', '2026-11-02')).toBe(2)
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(daysBetween('2026-11-21', '2026-11-14')).toBe(-7)
  })

  it('writes times of day by the hour, without a leading zero, and their minutes when there are some', () => {
    const nb = '\u00a0'
    expect(formatTime('21:00')).toBe(`21${nb}h`)
    expect(formatTime('21:30')).toBe(`21${nb}h${nb}30`)
    expect(formatTime('00:05')).toBe(`0${nb}h${nb}05`)
    expect(formatTime('09:00')).toBe(`9${nb}h`)
  })

  it("writes the time it is in Québec at an instant, whatever the browser's time zone", async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    const { formatQuebecTime } = await import('./quebec-time')
    expect(formatQuebecTime('2026-11-15T02:00:00Z')).toBe('21\u00a0h')
    expect(formatQuebecTime(Date.parse('2026-07-01T04:05:00Z'))).toBe('0\u00a0h\u00a005')
  })

  it('writes durations that always end in "min", so that they read apart from times of day', () => {
    const nb = '\u00a0'
    expect(formatMinutes(55)).toBe(`55${nb}min`)
    expect(formatMinutes(63)).toBe(`1${nb}h${nb}03${nb}min`)
    expect(formatMinutes(120)).toBe(`2${nb}h${nb}00${nb}min`)
  })

  it("writes short days on one line, and the day of the week it is in Québec, whatever the browser's time zone", async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.resetModules()
    const { formatShortDay, formatShortWeekday } = await import('./quebec-time')
    expect(formatShortDay('2026-10-07')).toBe('7\u00a0oct.\u00a02026')
    // Wednesday in Tokyo, but still Tuesday in Québec.
    expect(formatShortWeekday('2026-12-23T04:40:00Z')).toBe('mar.')
  })
})

describe('startOfWeek', () => {
  it('gives the Sunday of the week, from Sunday to Saturday, in the month before too', () => {
    expect(startOfWeek('2026-09-27')).toBe('2026-09-27')
    expect(startOfWeek('2026-10-01')).toBe('2026-09-27')
    expect(startOfWeek('2026-10-03')).toBe('2026-09-27')
  })
})

describe("a month's grid", () => {
  it('runs from the Sunday of the first week to the Saturday of the last', () => {
    // November 2026 starts on a Sunday, and ends on a Monday.
    const november = gridDays('2026-11')
    expect([november[0], november.at(-1), november.length]).toEqual(['2026-11-01', '2026-12-05', 35])
    // February 2026 starts on a Sunday, and has 4 weeks.
    expect(gridDays('2026-02')).toHaveLength(28)
    // August 2026 starts on a Saturday, and has 6 weeks.
    const august = gridDays('2026-08')
    expect([august[0], august.at(-1), august.length]).toEqual(['2026-07-26', '2026-09-05', 42])
  })

  it('goes from month to month, across years', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-11', -23)).toBe('2024-12')
  })

  it('names days and months, whatever the time zone they are formatted in', () => {
    expect([formatDay('2026-12-31'), formatMonth('2027-01')]).toEqual(['jeudi 31 décembre 2026', 'janvier 2027'])
  })
})
