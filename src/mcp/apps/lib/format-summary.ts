/**
 * Standardized LLM-facing summary block for MCP App tool responses.
 *
 * App tools return two content blocks: block 0 carries the UI payload the
 * sandboxed iframe consumes, block 1 is the LLM directive built here, with an
 * explicit id list so the model can reference rows by id. What block 1 tells
 * the model follows whether the host renders views (`rendersViews`, see the
 * apps record): shown, the records are on screen and must not be repeated; not
 * shown, the model presents them from block 0; unknown, they may not have
 * been shown, so the model gives the count and the ids rather than every
 * field, and never claims the user sees them.
 */

export interface AppSummaryInput {
  toolName: string
  count: number
  ids: Array<string | number>
  page?: number
  totalPages?: number
  totalRecords?: number
  context?: string
  /**
   * What the user can do in the view, such as the controls it offers. Said
   * as is when the host renders views, as a condition when that is unknown,
   * and not at all when it does not, where no such control exists.
   */
  viewContext?: string
  /** Whether the host renders views; absent when it is not known. */
  rendersViews?: boolean
}

/**
 * Build the LLM-facing summary text that becomes block 1 of an app response.
 * Wording is identical across apps so the LLM gets a consistent signal of
 * whether the records are on the user's screen.
 */
export function formatAppSummary({
  toolName,
  count,
  ids,
  page,
  totalPages,
  totalRecords,
  context,
  viewContext,
  rendersViews
}: AppSummaryInput): string {
  const idPreview = ids.slice(0, 20).map(String).join(', ')
  const idEllipsis = ids.length > 20 ? ', …' : ''
  const total = totalRecords ?? count
  const pageInfo =
    page !== undefined && totalPages !== undefined ? ` (page ${page}/${totalPages})` : ''
  const totalSuffix = total !== count ? ` of ${total}` : ''
  const ctx = [context, viewSentence(viewContext, rendersViews)]
    .filter(Boolean)
    .map((part) => ` ${part}`)
    .join('')
  const records = `${count}${totalSuffix} records`
  const details = `${ctx} ids: [${idPreview}${idEllipsis}]. `

  if (rendersViews === true) {
    return (
      `Displayed ${records} in the ${toolName} MCP App${pageInfo}.${details}` +
      `The user can see these records in the App UI. Do NOT repeat their fields in your reply; ` +
      `reference them by id if needed and ask the user what to do next.`
    )
  }
  const found = `Found ${records}${pageInfo}.${details}`
  if (rendersViews === false) {
    return (
      found +
      `This host does not render MCP App views, so the user has not seen them: ` +
      `present these records to the user from the data above, then ask what to do next.`
    )
  }
  return (
    found +
    `The ${toolName} MCP App view may not have been shown, since this host did not say whether it renders views: ` +
    `give the user the count and the ids, not every field, and offer to present any record in full.`
  )
}

function viewSentence(viewContext: string | undefined, rendersViews: boolean | undefined) {
  if (!viewContext || rendersViews === false) return undefined
  return rendersViews === true ? viewContext : `If the view was shown: ${viewContext}`
}

/** Extract ids from a heterogeneous records array. Falls back to '?' for missing ids. */
export function extractIds(
  records: ReadonlyArray<Record<string, unknown>>
): Array<string | number> {
  return records.map((r) => {
    const id = r.id
    if (typeof id === 'string' || typeof id === 'number') return id
    return '?'
  })
}

/**
 * The response-level `_meta` to spread into an app result, tagging its bulky
 * UI payload as transient for a host that renders views only. Harnesses that
 * honour `_meta.context.lifecycle` compress the payload out of the LLM's
 * working context once block 1 has been read; where the view was not shown,
 * or may not have been, the payload is the only copy of the records, so
 * nothing is tagged. The `summary` mirrors block 1, so the trimmed context
 * still names the ids.
 */
export function appResponseMeta(
  summary: string,
  rendersViews: boolean | undefined
): { _meta?: Record<string, unknown> } {
  if (rendersViews !== true) return {}
  return {
    _meta: {
      context: {
        lifecycle: 'transient',
        summary
      }
    }
  }
}
