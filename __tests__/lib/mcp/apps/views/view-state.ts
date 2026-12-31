/**
 * What a person and a screen reader can tell of a mounted view's state, for
 * the specs that compare a view that recovered from a load error with one
 * that never had it: the list and picker views' and the form views'.
 */

import type { MountedView } from './view-harness.js'

/** What the status bar shows as an alert, or null when it shows none. */
export const alertText = (view: MountedView) =>
  view.document.querySelector('[role="alert"]')?.textContent || null
/** The lines of the view's alert, first to last, or none when there is no alert. */
export const alertLines = (view: MountedView) => {
  const alert = view.document.querySelector('[role="alert"]')
  if (!alert) return []
  const lines = [...alert.children].map((line) => line.textContent)
  return lines.length > 0 ? lines : [alert.textContent]
}
/** The controls a load error disabled that are disabled still. */
export const loadDisabled = (view: MountedView) =>
  view.document.querySelectorAll('[data-mr-load-disabled]').length

/**
 * What a person and a screen reader can tell of a view's state: each
 * control, whether it is disabled or `aria-disabled`, what is marked busy,
 * the controls a load error holds, and the status bar's role and text.
 */
export function viewState(view: MountedView) {
  const doc = view.document
  const name = (el: Element) =>
    el.id || el.getAttribute('aria-label') || el.textContent?.trim().replace(/\s+/g, ' ') || ''
  const statusBar = doc.getElementById('status-bar')!
  return {
    controls: [...doc.querySelectorAll('button, input, select, textarea, a[href]')].map(
      (el) =>
        `${el.tagName.toLowerCase()} ${name(el)}: ` +
        `${(el as HTMLButtonElement).disabled ? 'disabled' : 'enabled'}` +
        `${el.getAttribute('aria-disabled') ? ` aria-disabled=${el.getAttribute('aria-disabled')}` : ''}`
    ),
    busy: [...doc.querySelectorAll('[aria-busy]')].map(
      (el) => `${name(el) || el.tagName}: ${el.getAttribute('aria-busy')}`
    ),
    marks: loadDisabled(view),
    status: `${statusBar.getAttribute('role')}: ${statusBar.textContent}`
  }
}
