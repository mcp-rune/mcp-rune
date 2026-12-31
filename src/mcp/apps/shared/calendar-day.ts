/**
 * The calendar day a date-only value names, read the same in every time
 * zone. A `date` is a day, not a moment: whatever shape the backend stores
 * it in, the day a person reads must be the day stored, east and west of
 * UTC alike.
 *
 * Its own module, which imports nothing, so any view that shows or edits a
 * date-only value can read it the same way.
 */

/** A leading year, month and day, as `1965-08-01`, `1965-08-01T00:00:00`, `…Z` or `1965/08/01` begin. */
const LEADING_DAY = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/

/** The UTC midnight of a year, month (1-12) and day, or null when they name no day. */
function utcMidnight(year: number, month: number, day: number): Date | null {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  const named =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return named ? date : null
}

/**
 * The day `value` names, as its UTC midnight, which formatted in UTC is that
 * day everywhere; null when it names none.
 *
 * - A string that begins with a year, month and day names that day, with or
 *   without a time or a zone after it: `1965-08-01`, `1965-08-01T00:00:00`,
 *   `1965-08-01T00:00:00Z` and `1965/08/01` all name 1 August 1965.
 * - Any other string a `Date` reads, such as `Aug 1, 1965`, is read in the
 *   browser's zone, and names the day it falls on there.
 * - A `Date` or a timestamp is taken as the UTC midnight it already is, as
 *   the `date` kind's `fromInput` makes one.
 */
export function calendarDay(value: unknown): Date | null {
  if (typeof value === 'string') {
    const leading = LEADING_DAY.exec(value)
    if (leading) return utcMidnight(Number(leading[1]), Number(leading[2]), Number(leading[3]))
    const read = new Date(value)
    if (isNaN(read.getTime())) return null
    return utcMidnight(read.getFullYear(), read.getMonth() + 1, read.getDate())
  }
  if (value instanceof Date || typeof value === 'number') {
    const date = new Date(value)
    return isNaN(date.getTime()) ? null : date
  }
  return null
}
