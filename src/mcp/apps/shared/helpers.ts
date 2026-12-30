/**
 * Shared client-side text and DOM helpers for MCP App UIs.
 * Imported by each view's `app.ts` and inlined by Vite at build time.
 */

// The views humanize a name as the kinds do, which every bundle that renders
// a cell already carries.
export { humanize } from '#src/mcp/models/kinds/helpers.js'
import { humanize } from '#src/mcp/models/kinds/helpers.js'

export function pluralize(word: string): string {
  if (word.endsWith('y') && !/[aeiou]y$/i.test(word)) {
    return word.slice(0, -1) + 'ies'
  }
  if (
    word.endsWith('s') ||
    word.endsWith('sh') ||
    word.endsWith('ch') ||
    word.endsWith('x') ||
    word.endsWith('z')
  ) {
    return word + 'es'
  }
  return word + 's'
}

/** What a list shows, as its live region announces it: "Showing 20 of 134 books, page 2". */
export function shownSummary({
  shown,
  total,
  model,
  page
}: {
  shown: number
  total: number
  model: string
  page?: number
}): string {
  const noun = humanize(model).toLowerCase()
  const records = `Showing ${shown} of ${total} ${total === 1 ? noun : pluralize(noun)}`
  return page ? `${records}, page ${page}` : records
}

/**
 * `value`, which a view cannot go on without: the model a result names, say.
 * A view's types do not assert that a host sent it; where it is absent this
 * throws, naming what is missing, and the listener it was read in stops
 * there, as it did when the missing value was read as if present. The Apps
 * client hands the error to `app.onerror`, which logs it.
 */
export function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new TypeError(`The view has no ${what}`)
  return value
}

export function escapeHtml(str: string): string {
  const div = document.createElement('div')
  div.textContent = str
  return div.innerHTML
}

/**
 * The element with this id, which the view's own markup carries: a view's
 * `index.html` and its `app.ts` are written together, so the element is
 * there, and `T` names the kind of element the markup makes it.
 */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}
