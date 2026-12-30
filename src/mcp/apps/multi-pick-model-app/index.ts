/**
 * Multi-Pick Records MCP App
 *
 * Browse all records for a model and pick one or many.
 * Loads up to `MAX_RECORDS` records upfront, then filters client-side; the
 * result carries the total the backend reports, so the view says how many of
 * it it shows when the model holds more.
 * Best suited for small-to-medium sets (tags, categories, themes, locations).
 *
 * Build: npm run build:engineer:apps
 */

import { z } from 'zod'

import { appResponseMeta, extractIds, formatAppSummary } from '#src/mcp/apps/lib/format-summary.js'
import { createSelectionTools } from '#src/mcp/apps/lib/selection-tools.js'
import {
  getSearchConfig,
  isListableAlone
} from '#src/mcp/data-layer/api-extensions/search/index.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type { JsonSchema, ToolResult } from '#src/mcp/tools/tool-result.js'

import type { AppModelClass } from '../lib/app-shared-entities.js'
import { createHtmlLoader } from '../lib/html-loader.js'

const MAX_RECORDS = 200
const getHtml = createHtmlLoader('multi-pick-model-app')

/** What the multi-picker lists: the first records of the model, and how many it holds. */
const MULTI_PICK_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    model: { type: 'string' },
    records: {
      type: 'array',
      items: { type: 'object' },
      description: "Each record's id and the text it is shown by"
    },
    total: { type: 'number' }
  },
  required: ['model', 'records', 'total']
}

interface MultiSelectOptions {
  modelClasses: Record<string, AppModelClass>
  namespace: string
}

/** Create the multi-pick-model-app picker MCP App. */
export function createMultiPickModelApp({
  modelClasses,
  namespace
}: MultiSelectOptions): unknown[] {
  // Only models with lookup fields that can be listed without a parent are eligible
  const eligible = Object.fromEntries(
    Object.entries(modelClasses).filter(([, MC]) => {
      const fields = getSearchConfig(MC)?.lookup?.fields
      return Array.isArray(fields) && fields.length > 0 && isListableAlone(MC)
    })
  )
  const modelNames = Object.keys(eligible)

  if (modelNames.length === 0) return []

  const resourceUri = `ui://${namespace}/multi-pick-model-app`

  const multiSelectTool = {
    resourceUri,
    toolName: 'multi_pick_model_app',
    needsAuth: true,
    name: 'Multi-Pick Records',
    description: 'Browse and select records from a complete list',
    listedWithoutViews: false,
    ui: { prefersBorder: true },

    toolDescription:
      `Open a picker to browse and select records from scratch. ` +
      `IMPORTANT: Do NOT use this when the user says "selected" records, "those records", ` +
      `or references records they previously picked -- call get_selection first to check ` +
      `for a stored selection from a prior search/list view. ` +
      `Use this picker ONLY when the user needs to make a NEW selection. ` +
      `Best for small-to-medium sets (${modelNames.join(', ')}).`,

    toolInputSchema: {
      model: z.enum(modelNames as [string, ...string[]]).describe('Model to browse and select from')
    },
    outputSchema: MULTI_PICK_OUTPUT_SCHEMA,

    async handleToolCall(
      args: Record<string, unknown> = {},
      { dataLayer, rendersViews }: { dataLayer?: DataLayer; rendersViews?: boolean } = {}
    ): Promise<ToolResult> {
      const { model } = args as { model?: string }

      if (!model || !eligible[model]) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: `Unknown model: ${model}. Available: ${modelNames.join(', ')}`
              })
            }
          ]
        }
      }

      const ModelClass = eligible[model]!
      let records: Array<{ id: unknown; display: string; [key: string]: unknown }> = []
      let total = 0

      if (dataLayer) {
        const { records: rawRecords, pagination } = await dataLayer.searchNormalized(
          model,
          undefined,
          undefined,
          { page: 1, perPage: MAX_RECORDS }
        )
        records = rawRecords.map((record) => {
          const instance = new ModelClass(record)
          return {
            id: record.id,
            display: instance.displayValue,
            ...instance.lookupFields
          }
        })
        total = pagination.total ?? 0
      }
      total = Math.max(total, records.length)

      const summary = formatAppSummary({
        toolName: 'multi_pick_model_app',
        count: records.length,
        ids: extractIds(records),
        totalRecords: total,
        rendersViews,
        context: `The ${model} records the picker offers.`,
        viewContext:
          'The user checks records and sends them; when they refer to what they picked, call get_selection to read the stored IDs.'
      })
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: { model, records, total },
        ...appResponseMeta(summary, rendersViews)
      }
    },

    getHtml
  }

  const selectionTools = createSelectionTools(
    'select_multi_records',
    resourceUri,
    modelNames as [string, ...string[]],
    { getHtml }
  )

  return [multiSelectTool, ...selectionTools]
}
