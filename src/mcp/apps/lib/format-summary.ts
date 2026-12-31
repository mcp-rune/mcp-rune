/**
 * Standardized LLM-facing summary for MCP App tool responses.
 *
 * An app tool returns the data its view renders in `structuredContent` and,
 * first in `content`, the summary built here, with an explicit id list so the
 * model can reference rows by id. For a host known not to render views, the
 * registry puts the data before it in `content` as JSON (see `registry.ts`).
 * What the summary tells the model follows whether the host renders views
 * (`rendersViews`, see the apps record): shown, the records are on screen and
 * must not be repeated; not shown, the model presents them from the data
 * above; unknown, they may not have been shown, so the model gives the count
 * and the ids rather than every field, and never claims the user sees them.
 *
 * `formatAppSummary` speaks of records a view shows; `formatFormSummary` of a
 * form a view opens, in the same three cases.
 *
 * The same summary is also the `summary` of the result's `structuredContent`,
 * declared by `withSummary`, for a host that hands the model the structured
 * content in place of `content`: either way the model reads the next step.
 */

import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import type { JsonSchema } from '#src/mcp/tools/tool-result.js'

/**
 * `schema`, an app's output schema, declaring the `summary` its structured
 * content carries: the text `content` opens with.
 */
export function withSummary(schema: JsonSchema): JsonSchema {
  const properties = (schema.properties ?? {}) as Record<string, unknown>
  const required = (schema.required ?? []) as string[]
  return {
    ...schema,
    properties: {
      ...properties,
      summary: {
        type: 'string',
        description:
          'What the result tells the model: the text its content opens with, for a host that shows the model this structured content instead.'
      }
    },
    required: [...required, 'summary']
  }
}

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
 * Build the LLM-facing summary text that comes first in an app response's
 * `content`. Wording is identical across apps so the LLM gets a consistent
 * signal of whether the records are on the user's screen.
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
  const idsLabel = ids.length > 20 ? `the first 20 of ${ids.length} ids` : 'ids'
  const details = `${ctx} ${idsLabel}: [${idPreview}${idEllipsis}]. `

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

export interface FormSummaryInput {
  toolName: string
  model: string
  mode: 'create' | 'update'
  /** The record an edit form opened, in update mode. */
  recordId?: string
  /** The data tool that does the form's work where no view is shown. */
  dataTool: string
  /** `collect` when the form hands its values to the model rather than saving them. */
  submitMode?: 'direct' | 'collect'
  /** Whether the host renders views; absent when it is not known. */
  rendersViews?: boolean
}

/**
 * Build the LLM-facing summary of a form an app opened: what the form is for,
 * and, by whether the host renders views, that the user fills it in, or that
 * the model may have to ask for the values and call `dataTool` itself.
 */
export function formatFormSummary({
  toolName,
  model,
  mode,
  recordId,
  dataTool,
  submitMode = 'direct',
  rendersViews
}: FormSummaryInput): string {
  const form =
    mode === 'update'
      ? `the form editing ${model} ${recordId ?? ''}`.trimEnd()
      : `the form creating a ${model}`
  if (rendersViews === true) {
    const after =
      submitMode === 'collect'
        ? 'wait for the user, then read the values they submitted with get_form_data.'
        : 'wait for the user, then confirm what was saved.'
    return (
      `Opened ${form} in the ${toolName} MCP App. The user can see the form and submits it there: ` +
      `do NOT list its fields or ask for their values; ${after}`
    )
  }
  return (
    `Opened ${form}. The ${toolName} MCP App view may not have been shown, since this host did not say whether it renders views: ` +
    `if the user did not see it, ask for the values and call ${dataTool} yourself.`
  )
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
 * The response-level `_meta` to spread into an app result, tagging the result
 * as transient for a host that renders views only. Harnesses that honour
 * `_meta.context.lifecycle` compress it out of the LLM's working context once
 * the summary has been read, which matters in a host that shows the model
 * `structuredContent`; where the view was not shown, or may not have been,
 * the data is the only copy of the records, so nothing is tagged. The
 * `summary` mirrors the summary in `content`, so the trimmed context still
 * names the ids.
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

/**
 * An app's complete result for a view: `summary` first in `content` for the
 * model, the view's data in `structuredContent`, and the payload marked
 * transient where the host renders views (`appResponseMeta`).
 */
export function viewResult(
  summary: string,
  structuredContent: Record<string, unknown>,
  rendersViews: boolean | undefined
): ToolResult {
  return {
    content: [{ type: 'text', text: summary }],
    structuredContent,
    ...appResponseMeta(summary, rendersViews)
  }
}
