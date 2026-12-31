/**
 * What a form's date and datetime inputs show and send (`shared/model-form/date-inputs.ts`):
 * a day as the day stored, a moment as its wall time in a zone and back. The
 * browser suite walks the same rule through the edit view in two zones.
 */

import {
  dayToInput,
  inputToMoment,
  momentToInput
} from '#src/mcp/apps/shared/model-form/date-inputs.js'

describe("a form's date and datetime inputs", () => {
  it('a date input shows the day the stored value names, or nothing', () => {
    expect(dayToInput('1965-08-01')).toBe('1965-08-01')
    expect(dayToInput('1965-08-01T00:00:00')).toBe('1965-08-01')
    expect(dayToInput('1965/08/01')).toBe('1965-08-01')
    expect(dayToInput('not a day')).toBe('')
  })

  it('a datetime input shows a moment in a zone and sends the moment typed in it', () => {
    const moment = '2024-03-01T23:30:00Z'
    expect(momentToInput(moment, 'Asia/Kolkata')).toBe('2024-03-02T05:00')
    expect(momentToInput(moment, 'America/Los_Angeles')).toBe('2024-03-01T15:30')
    expect(momentToInput(new Date(moment), 'UTC')).toBe('2024-03-01T23:30')
    expect(inputToMoment('2024-03-01T23:30', 'Asia/Kolkata')?.toISOString()).toBe(
      '2024-03-01T18:00:00.000Z'
    )
    expect(inputToMoment('2024-03-01T23:30', 'America/Los_Angeles')?.toISOString()).toBe(
      '2024-03-02T07:30:00.000Z'
    )
    for (const empty of [null, undefined, '', 'not a moment']) {
      expect(momentToInput(empty, 'UTC')).toBe('')
    }
    expect(inputToMoment('', 'UTC')).toBeNull()
  })

  it('a wall time on either side of a clock change names the moment it reads as', () => {
    // Los Angeles moves from UTC-8 to UTC-7 at 02:00 on 10 March 2024.
    expect(inputToMoment('2024-03-10T01:30', 'America/Los_Angeles')?.toISOString()).toBe(
      '2024-03-10T09:30:00.000Z'
    )
    expect(inputToMoment('2024-03-10T03:30', 'America/Los_Angeles')?.toISOString()).toBe(
      '2024-03-10T10:30:00.000Z'
    )
    // And back from UTC-7 to UTC-8 at 02:00 on 3 November 2024.
    expect(inputToMoment('2024-11-03T03:30', 'America/Los_Angeles')?.toISOString()).toBe(
      '2024-11-03T11:30:00.000Z'
    )
  })
})
