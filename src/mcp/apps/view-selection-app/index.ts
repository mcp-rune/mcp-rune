/**
 * View Selection MCP App
 *
 * Visual surface for inspecting and managing the caller's stored
 * selections. Without a `selectionId` it lists every live selection; with
 * one, it shows that selection in one of two modes:
 *
 *   - ids-mode selection → resolve its first 50 records via DataLayer and
 *     render them in a compact table with a per-row × that calls
 *     `remove_from_selection`; the view has no pager, and the summary says
 *     how many of how many it lists and where the rest are.
 *   - filter-mode selection → render the active filter chips + total
 *     count, with a "Materialize as IDs" action that calls
 *     `materialize_selection`.
 *
 * The app never imports SearchService directly — record resolution flows
 * through `DataLayer.find`, one read per row: a backend need not filter a
 * list by id.
 *
 * Build: npm run build:apps:view-selection-app
 */

import { z } from 'zod'

import { findRecord, readEach } from '#src/mcp/apps/lib/find-record.js'
import { appResponseMeta, formatAppSummary, withSummary } from '#src/mcp/apps/lib/format-summary.js'
import { appError } from '#src/mcp/apps/lib/helpers.js'
import {
  applyColumnSelection,
  generateListSchema,
  getAvailableColumnNames,
  recordsForList
} from '#src/mcp/apps/lib/list-schema.js'
import { createSelectionTools } from '#src/mcp/apps/lib/selection-tools.js'
import { getSearchConfig } from '#src/mcp/data-layer/api-extensions/search/index.js'
import type { ModelLayerFactory } from '#src/mcp/model-layer/model-layer.js'
import type { JsonSchema, ToolResult } from '#src/mcp/tools/tool-result.js'

import type { AppModelClass, AppToolContext, ListSchema } from '../lib/app-shared-entities.js'
import { createHtmlLoader } from '../lib/html-loader.js'

/** The records of a selection the view reads and shows, at most. */
const ROWS = 50

/** The reasons a record could not be read the summary names, at most. */
const REASONS = 5

/**
 * What the selection view renders: every live selection (`summary`), a
 * selection that is gone (`empty`), a filter-mode selection's filters
 * (`filter`), or the first page of an ids-mode selection's records (`ids`).
 */
const VIEW_SELECTION_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    view: { type: 'string', enum: ['summary', 'empty', 'filter', 'ids'] },
    selections: { type: 'array', items: { type: 'object' } },
    selectionId: { type: 'string' },
    model: { type: 'string' },
    schema: { type: 'object' },
    filterDefinitions: { type: 'object' },
    filters: { type: 'object' },
    query: { type: ['string', 'null'] },
    records: { type: 'array', items: { type: 'object' } },
    errors: { type: 'object' },
    total: { type: 'number' },
    createdAt: { type: 'number' }
  },
  required: ['view']
}

const getHtml = createHtmlLoader('view-selection-app')

interface ViewSelectionOptions {
  modelClasses: Record<string, AppModelClass>
  namespace: string
}

export function createViewSelectionApp({
  modelClasses,
  namespace
}: ViewSelectionOptions): unknown[] {
  const modelNames = Object.keys(modelClasses) as [string, ...string[]]
  const resourceUri = `ui://${namespace}/view-selection-app`

  const columnInfo = Object.entries(modelClasses)
    .map(([name, MC]) => `${name}: ${getAvailableColumnNames(MC).join(', ')}`)
    .join('. ')

  const viewTool = {
    resourceUri,
    toolName: 'view_selection_app',
    needsAuth: true,
    name: 'View Selection',
    description: 'Inspect and manage stored record selections',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    ui: { prefersBorder: true },

    toolDescription:
      `Use this when the user wants to see what's currently selected, drop specific records, or convert a filter-based selection into explicit IDs. ` +
      `Renders the selection selectionId names: ids-mode as a removable table, filter-mode as chips with a Materialize action. ` +
      `If no selectionId is given, the app lists every live selection as a summary. ` +
      `For programmatic access without UI, use get_selection. ` +
      `Available models: ${modelNames.join(', ')}. ` +
      `Available columns — ${columnInfo}.`,
    toolDescriptionWithoutViews:
      `Use this when the user wants to see what's currently selected. ` +
      `Answers the records of the selection selectionId names, or a filter-mode selection's filters and count; ` +
      `if no selectionId is given, it lists every live selection as a summary. ` +
      `Remove records with remove_from_selection, and turn a filter-mode selection into explicit IDs with materialize_selection. ` +
      `Available models: ${modelNames.join(', ')}. ` +
      `Available columns — ${columnInfo}.`,

    outputSchema: withSummary(VIEW_SELECTION_OUTPUT_SCHEMA),

    toolInputSchema: {
      selectionId: z
        .string()
        .describe('The selection to inspect. Omit to summarize every selection.')
        .optional(),
      columns: z
        .array(z.string())
        .describe('Column names to display for ids-mode. Omit to use defaults.')
        .optional()
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      {
        dataLayer,
        modelLayer,
        selectionStore,
        principal,
        rendersViews
      }: AppToolContext & { modelLayer?: ModelLayerFactory } = {}
    ): Promise<ToolResult> {
      if (!selectionStore) return appError('Selection store not available')

      const selectionId = args.selectionId as string | undefined

      if (!selectionId) {
        const summary = (await selectionStore.list(principal)).map((s) => ({
          selectionId: s.selectionId,
          model: s.model,
          mode: s.mode,
          total: s.total,
          createdAt: s.createdAt
        }))
        const summaryText = `Currently ${summary.length} active selection(s): ${
          summary
            .map((s) => `${s.model} (${s.mode}, ${s.total}, selectionId ${s.selectionId})`)
            .join('; ') || 'none'
        }.`
        return {
          content: [{ type: 'text', text: summaryText }],
          structuredContent: { view: 'summary', selections: summary, summary: summaryText },
          ...appResponseMeta(summaryText, rendersViews)
        }
      }

      const entry = await selectionStore.get(principal, selectionId)
      if (!entry) {
        const text = `Selection ${selectionId} was not found: it expired or was never stored for this caller. Call view_selection_app without a selectionId to list the live selections.`
        return {
          content: [{ type: 'text', text }],
          structuredContent: { view: 'empty', selectionId, summary: text },
          ...appResponseMeta(text, rendersViews)
        }
      }

      const model = entry.model
      if (!modelClasses[model]) {
        return appError(`Unknown model: ${model}. Available: ${modelNames.join(', ')}`)
      }

      const ModelClass = modelClasses[model]
      const fullSchema = generateListSchema(ModelClass)
      const schema: ListSchema & { model?: string } = applyColumnSelection(
        fullSchema,
        args.columns as string[] | undefined,
        ModelClass
      )
      schema.model = model
      const filterDefinitions = getSearchConfig(ModelClass)?.filters ?? {}

      if (entry.mode === 'filter') {
        const filterCount = Object.keys(entry.filters).length
        const criteria = [
          ...(entry.query ? [`the text query "${entry.query}"`] : []),
          ...(filterCount > 0 || !entry.query ? [`${filterCount} filter(s)`] : [])
        ].join(' and ')
        const summary = `Filter-mode selection for ${model}: ${entry.total} record(s) match ${criteria}. Call materialize_selection to turn it into explicit IDs, so individual records can be removed.`
        return {
          content: [{ type: 'text', text: summary }],
          structuredContent: {
            view: 'filter',
            selectionId,
            model,
            schema,
            filterDefinitions,
            filters: entry.filters,
            query: entry.query ?? null,
            total: entry.total,
            createdAt: entry.createdAt,
            summary
          },
          ...appResponseMeta(summary, rendersViews)
        }
      }

      const errors: Record<string, string> = {}
      const records: Record<string, unknown>[] = await readEach(
        entry.ids.slice(0, ROWS),
        async (id) => {
          if (!dataLayer) return { id }
          try {
            return await findRecord(dataLayer, model, id)
          } catch (err) {
            errors[id] = (err as Error).message
            return { id }
          }
        }
      )
      modelLayer?.(model).resolveDerivedFields(records)

      const failures = Object.entries(errors)
      const reasons = failures
        .slice(0, REASONS)
        .map(([id, reason]) => `${id}: ${reason}`)
        .join('; ')
      const summary = formatAppSummary({
        toolName: 'view_selection_app',
        count: records.length,
        ids: entry.ids,
        totalRecords: entry.total,
        rendersViews,
        context:
          (records.length < entry.ids.length
            ? `These are the first ${records.length}; call get_selection with selectionId ${selectionId} for every id. `
            : '') +
          (failures.length > 0
            ? `${failures.length} of them could not be read (${reasons}${failures.length > REASONS ? '; …' : ''}). `
            : '') +
          `Act on the selection with bulk_action_models, passing its ids.`,
        viewContext:
          'Each row has an × to remove it from the selection; "Clear selection" empties the entry.'
      })

      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          view: 'ids',
          selectionId,
          model,
          schema,
          filterDefinitions,
          records: recordsForList(records, schema, { rendersViews, columns: args.columns }),
          errors,
          total: entry.total,
          createdAt: entry.createdAt,
          summary
        },
        ...appResponseMeta(summary, rendersViews)
      }
    },

    getHtml
  }

  // view-selection-app's per-app select tool exists for symmetry; in
  // practice the UI mainly invokes the shared `remove_from_selection`,
  // `clear_selection`, and `materialize_selection` tools.
  const selectionTools = createSelectionTools('select_view_records', resourceUri, modelNames, {
    getHtml,
    modelClasses
  })

  return [viewTool, ...selectionTools]
}
