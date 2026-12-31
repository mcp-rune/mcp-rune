/**
 * The locale and time zone the host asks a view to show dates in, read from
 * its host context (`locale`, `timeZone`) by `applyHostContext`, and read by
 * the kind renderers that format dates. A host that names neither leaves the
 * browser's own.
 *
 * Its own module, which imports nothing, so a view that shows no dates
 * carries no kind renderer for setting it.
 */

export interface HostFormat {
  /** A BCP 47 language tag, such as `en-GB`. */
  locale?: string
  /** An IANA time zone, such as `Europe/Madrid`. */
  timeZone?: string
}

let current: HostFormat = {}

/** Whether `Intl.DateTimeFormat` accepts this locale and time zone. */
function accepted(locale: string | undefined, timeZone: string | undefined): boolean {
  try {
    new Intl.DateTimeFormat(locale, timeZone ? { timeZone } : {})
    return true
  } catch {
    return false
  }
}

const listeners = new Set<() => void>()

/**
 * Call `listener` each time the locale or the time zone changes, as a host
 * that changes either after the first paint does: what shows a date redraws
 * it then, without waiting for the next result.
 */
export function onHostFormatChange(listener: () => void): void {
  listeners.add(listener)
}

/**
 * Keep what the host context says of its locale and time zone; a value
 * `Intl` refuses is left out. `ctx` is the whole context, so a change that
 * names neither keeps both.
 */
export function setHostFormat({
  locale,
  timeZone
}: {
  locale?: unknown
  timeZone?: unknown
}): void {
  const next: HostFormat = {}
  if (typeof locale === 'string' && locale && accepted(locale, undefined)) next.locale = locale
  if (typeof timeZone === 'string' && timeZone && accepted(undefined, timeZone)) {
    next.timeZone = timeZone
  }
  const changed = next.locale !== current.locale || next.timeZone !== current.timeZone
  current = next
  if (changed) for (const listener of listeners) listener()
}

export function hostFormat(): HostFormat {
  return current
}
