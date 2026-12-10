/**
 * View Selection MCP App
 *
 * Visual surface for inspecting and managing the caller's stored
 * selections. Without a `selectionId` it lists every live selection; with
 * one, it shows that selection in one of two modes:
 *
 *   - ids-mode selection → resolve the records via DataLayer and render
 *     them in a compact table with a per-row × that calls
 *     `remove_from_selection`.
 *   - filter-mode selection → render the active filter chips + total
 *     count, with a "Materialize as IDs" action that calls
 *     `materialize_selection`.
 *
 * The app never imports SearchService directly — record resolution flows
 * through `DataLayer.searchNormalized`.
 *
 * Build: npm run build:apps:view-selection-app
 */

import { z } from 'zod'

import { appResponseMeta, formatAppSummary } from '#src/mcp/apps/lib/format-summary.js'
import { errorMeta } from '#src/mcp/apps/lib/helpers.js'
import {
  applyColumnSelection,
  generateListSchema,
  getAvailableColumnNames
} from '#src/mcp/apps/lib/list-schema.js'
import {
  createSelectionTools,
  createSharedSelectionTools
} from '#src/mcp/apps/lib/selection-tools.js'
import { getSearchConfig } from '#src/mcp/data-layer/api-extensions/search/index.js'
import type { ModelLayerFactory } from '#src/mcp/model-layer/model-layer.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import * as logger from '#src/runtime/logger.js'

import type { AppModelClass, AppToolContext, ListSchema } from '../lib/app-shared-entities.js'
import { createHtmlLoader } from '../lib/html-loader.js'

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
      if (!selectionStore) {
        return {
          content: [
            { type: 'text', text: JSON.stringify({ error: 'Selection store not available' }) }
          ],
          isError: true
        }
      }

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
          content: [
            {
              type: 'text',
              text: JSON.stringify({ view: 'summary', selections: summary })
            },
            { type: 'text', text: summaryText }
          ],
          ...appResponseMeta(summaryText, rendersViews)
        }
      }

      const entry = await selectionStore.get(principal, selectionId)
      if (!entry) {
        const text = `Selection ${selectionId} was not found: it expired or was never stored for this caller. Call view_selection_app without a selectionId to list the live selections.`
        return {
          content: [
            { type: 'text', text: JSON.stringify({ view: 'empty', selectionId }) },
            { type: 'text', text }
          ],
          ...appResponseMeta(text, rendersViews)
        }
      }

      const model = entry.model
      if (!modelClasses[model]) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: `Unknown model: ${model}. Available: ${modelNames.join(', ')}`
              })
            }
          ],
          isError: true
        }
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
        const summary = `Filter-mode selection for ${model}: ${entry.total} record(s) match ${
          Object.keys(entry.filters).length
        } filter(s). Call materialize_selection to turn it into explicit IDs, so individual records can be removed.`
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                view: 'filter',
                selectionId,
                model,
                schema,
                filterDefinitions,
                filters: entry.filters,
                total: entry.total,
                createdAt: entry.createdAt
              })
            },
            { type: 'text', text: summary }
          ],
          ...appResponseMeta(summary, rendersViews)
        }
      }

      // ids-mode: resolve records for display
      let records: Record<string, unknown>[]
      if (dataLayer && entry.ids.length > 0) {
        try {
          const result = await dataLayer.searchNormalized(
            model,
            undefined,
            { id: entry.ids },
            { page: 1, perPage: Math.max(entry.ids.length, 1) }
          )
          records = result.records
        } catch (err) {
          logger.warn('Failed to resolve selection records', {
            service: 'mcp-app',
            model,
            ...errorMeta(err)
          })
          records = entry.ids.map((id) => ({ id }))
        }
      } else {
        records = entry.ids.map((id) => ({ id }))
      }
      records = records.map((record) => ({ ...record }))
      modelLayer?.(model).resolveDerivedFields(records)

      const summary = formatAppSummary({
        toolName: 'view_selection_app',
        count: records.length,
        ids: entry.ids,
        totalRecords: entry.total,
        rendersViews,
        context: 'Use bulk_action_models with these IDs to act on them.',
        viewContext:
          'Each row has an × to remove it from the selection; "Clear selection" empties the entry.'
      })

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              view: 'ids',
              selectionId,
              model,
              schema,
              filterDefinitions,
              records,
              ids: entry.ids,
              total: entry.total,
              createdAt: entry.createdAt
            })
          },
          { type: 'text', text: summary }
        ],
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

  // `createSelectionTools` already returns the shared tools (deduped by
  // AppRegistry), so we explicitly re-export `createSharedSelectionTools`
  // here for any wiring that wants only the management surface.
  void createSharedSelectionTools

  return [viewTool, ...selectionTools]
}
