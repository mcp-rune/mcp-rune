/**
 * What a form's `date` and `datetime-local` inputs show and send.
 *
 * A `date` is a day: the input shows the calendar day the stored value
 * names, whatever shape it is stored in (`calendarDay`), and the day typed is
 * sent as that day, in every time zone. A `datetime` is a moment: the input
 * shows its wall time in the host's time zone (`hostFormat().timeZone`, the
 * browser's when the host names none), as the lists display it, and the wall
 * time a person types is sent as the moment it names in that zone.
 *
 * The kinds' own `toInput` and `fromInput` (`src/mcp/models/kinds/`) read and
 * write a `datetime` in UTC and are shared with the server, so the zone is
 * applied here, in the view, and nowhere else.
 */

import { calendarDay } from '../calendar-day.js'

/** Two digits, as an input's value writes a month, day, hour or minute. */
function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** The `YYYY-MM-DD` a `date` input shows for a stored value, or '' when it names no day. */
export function dayToInput(value: unknown): string {
  const day = calendarDay(value)
  if (!day) return ''
  return `${day.getUTCFullYear()}-${pad2(day.getUTCMonth() + 1)}-${pad2(day.getUTCDate())}`
}

/** The year, month, day, hour and minute a moment reads as in `timeZone`. */
function wallTime(moment: Date, timeZone: string | undefined): number[] {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).formatToParts(moment)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value)
  return [part('year'), part('month'), part('day'), part('hour'), part('minute')]
}

/**
 * The `YYYY-MM-DDTHH:mm` a `datetime-local` input shows for a stored moment
 * in `timeZone`, or '' when the value is no moment.
 */
export function momentToInput(value: unknown, timeZone: string | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  const moment = value instanceof Date ? value : new Date(value as string | number)
  if (isNaN(moment.getTime())) return ''
  const [year, month, day, hour, minute] = wallTime(moment, timeZone)
  return `${year}-${pad2(month!)}-${pad2(day!)}T${pad2(hour!)}:${pad2(minute!)}`
}

/** How far `timeZone` is ahead of UTC at `moment`, in milliseconds. */
function offsetAt(moment: number, timeZone: string | undefined): number {
  const [year, month, day, hour, minute] = wallTime(new Date(moment), timeZone)
  const asUtc = Date.UTC(year!, month! - 1, day!, hour!, minute!)
  return asUtc - Math.floor(moment / 60_000) * 60_000
}

/**
 * The moment a `datetime-local` input's wall time names in `timeZone`, or
 * null when the text names none.
 */
export function inputToMoment(text: string, timeZone: string | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const asUtc = Date.UTC(year!, month! - 1, day!, hour!, minute!)
  // The zone's offset at the moment guessed, then again at the moment it gives.
  let moment = asUtc - offsetAt(asUtc, timeZone)
  moment = asUtc - offsetAt(moment, timeZone)
  return new Date(moment)
}
