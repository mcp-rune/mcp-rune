/**
 * The one way a view keeps only the answer to the request it made last: the
 * find view's pages, the selection view's refreshes and the pick view's
 * searches each start a request here, and drop its answer when a later
 * request has started since, or the view cancelled what was in flight. A
 * slow earlier answer therefore never replaces a later one, whatever order
 * the host delivers them in.
 */

export interface RequestSequence {
  /**
   * Start a request; answers whether it is still the latest, to be asked
   * once its answer has arrived and before anything is drawn from it.
   */
  start(): () => boolean
  /** Drop every request in flight, as a search whose input was emptied does. */
  cancel(): void
}

export function createRequestSequence(): RequestSequence {
  let latest = 0
  return {
    start() {
      const request = ++latest
      return () => request === latest
    },
    cancel() {
      latest++
    }
  }
}
