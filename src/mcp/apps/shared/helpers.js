/**
 * Shared client-side text helpers for MCP App UIs.
 * Imported by app.js files and inlined by Vite at build time.
 */

export function humanize(str) {
  return str.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export function pluralize(word) {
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
export function shownSummary({ shown, total, model, page }) {
  const noun = humanize(model).toLowerCase()
  const records = `Showing ${shown} of ${total} ${total === 1 ? noun : pluralize(noun)}`
  return page ? `${records}, page ${page}` : records
}

export function escapeHtml(str) {
  const div = document.createElement('div')
  div.textContent = str
  return div.innerHTML
}
