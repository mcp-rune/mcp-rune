/**
 * Show Record MCP App
 *
 * Creates an MCP App that renders read-only detail cards for one or more model records.
 * The schema is generated from model attributes, records are fetched from the API in parallel.
 *
 * Supports three call patterns:
 *   show_model_app(model, ids: ['1','2','3'])  -- explicit IDs
 *   show_model_app(model, selectionId)         -- reads IDs from a stored selection
 *   show_model_app(model, ids: ['1'])          -- single record
 *
 * Build: npm run build:engineer:apps
 */

import { z } from 'zod'

import { generateDetailSchema } from '#src/mcp/apps/lib/detail-schema.js'
import { findRecord, readEach } from '#src/mcp/apps/lib/find-record.js'
import { appResponseMeta, formatAppSummary } from '#src/mcp/apps/lib/format-summary.js'
import { errorMeta } from '#src/mcp/apps/lib/helpers.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type { JsonSchema, ToolResult } from '#src/mcp/tools/tool-result.js'
import * as logger from '#src/runtime/logger.js'

import type {
  AppModelClass,
  AppToolContext,
  DetailFieldDefinition
} from '../lib/app-shared-entities.js'
import { createHtmlLoader } from '../lib/html-loader.js'

const MAX_RECORDS = 20
const getHtml = createHtmlLoader('show-model-app')

/** The detail cards the show view renders: each record read, or why it could not be. */
const SHOW_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    schema: { type: 'object', description: 'The fields each card shows' },
    records: {
      type: 'array',
      items: { type: 'object' },
      description: 'Each record as `{ data }`, or `{ id, error }` when it could not be read'
    },
    cappedMessage: { type: 'string' }
  },
  required: ['schema', 'records']
}

/**
 * Resolve association field IDs to human-readable labels across multiple records.
 * Deduplicates API calls -- each unique (endpoint, id) pair is fetched once.
 *
 * Example: 3 records all referencing category_id=5 -> one read of category 5
 */
async function resolveAssociationLabelsBatch(
  fields: DetailFieldDefinition[],
  records: Record<string, unknown>[],
  dataLayer: DataLayer
): Promise<void> {
  const assocFields = fields.filter((f) => f.association)
  if (assocFields.length === 0) return

  // Collect unique (model, id) pairs across all records
  const lookups = new Map<string, { model: string; id: unknown; labelField: string }>()
  for (const field of assocFields) {
    for (const record of records) {
      const id = record[field.name]
      if (id === null || id === undefined || id === '') continue
      const key = `${field.association!.model}/${id}`
      if (!lookups.has(key)) {
        lookups.set(key, {
          model: field.association!.model,
          id,
          labelField: field.association!.labelField
        })
      }
    }
  }

  if (lookups.size === 0) return

  // Fetch all unique associations in parallel
  const resolved = new Map<string, string>()
  await readEach([...lookups], async ([key, { model, id, labelField }]) => {
    try {
      const record = await findRecord(dataLayer, model, String(id))
      const label = record[labelField] || record.name
      if (label) resolved.set(key, String(label))
    } catch (err) {
      logger.warn('Failed to resolve association label', {
        service: 'mcp-app',
        model,
        id,
        ...errorMeta(err)
      })
      // Keep raw ID on failure
    }
  })

  // Apply resolved labels to all records
  for (const field of assocFields) {
    for (const record of records) {
      const id = record[field.name]
      if (id === null || id === undefined || id === '') continue
      const key = `${field.association!.model}/${id}`
      if (resolved.has(key)) {
        record[field.name] = resolved.get(key)
      }
    }
  }
}

interface RecordDetailOptions {
  modelClasses: Record<string, AppModelClass>
  promptClasses?: Record<string, unknown>
  namespace: string
}

/** Create the record detail MCP App. */
export function createShowModelApp({
  modelClasses,
  promptClasses,
  namespace
}: RecordDetailOptions): unknown {
  const modelNames = Object.keys(modelClasses) as [string, ...string[]]

  return {
    resourceUri: `ui://${namespace}/show-model-app`,
    toolName: 'show_model_app',
    needsAuth: true,
    name: 'Show Record',
    description: 'Read-only detail cards for viewing one or more records',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    ui: { prefersBorder: true },

    toolDescription:
      `Use this when the user wants to view one or more specific records as detail cards in an interactive MCP App. ` +
      `Pass explicit IDs, or a selectionId a list/search app returned to view that selection. ` +
      `Renders an MCP App where the host shows views; the result says whether the user can see the cards, and what to tell the user. Do NOT call find_records afterwards for these records: the result carries them. ` +
      `For raw JSON suitable for programmatic processing, use find_records instead. ` +
      `Available models: ${modelNames.join(', ')}.`,
    toolDescriptionWithoutViews:
      `Use this when the user wants to see one or more specific records in full. ` +
      `Pass explicit IDs, or the selectionId of a stored selection to see its records. ` +
      `The result carries the records with their associations' labels and tells you to present them to the user. ` +
      `For raw JSON suitable for programmatic processing, use find_records instead. ` +
      `Available models: ${modelNames.join(', ')}.`,

    outputSchema: SHOW_OUTPUT_SCHEMA,

    toolInputSchema: {
      model: z.enum(modelNames).describe('Model to view'),
      ids: z
        .array(z.string())
        .optional()
        .describe('Record IDs to view. Omit to view the selection selectionId names.'),
      selectionId: z
        .string()
        .optional()
        .describe('A stored selection to view, when ids are omitted')
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      { dataLayer, selectionStore, principal, rendersViews }: AppToolContext = {}
    ): Promise<ToolResult> {
      const { model } = args
      let ids = args.ids as string[] | undefined

      if (!model || !modelClasses[model as string]) {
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

      if ((!ids || ids.length === 0) && args.selectionId) {
        const selection = await selectionStore?.get(principal, args.selectionId as string)
        if (selection?.model === model && selection.ids.length > 0) {
          ids = selection.ids.map(String)
        }
      }

      if (!ids || ids.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: args.selectionId
                  ? `Selection ${String(args.selectionId)} holds no ${model} IDs: it expired, was never stored for this caller, or is filter-mode.`
                  : `No IDs provided for ${model}. Pass ids, or the selectionId of a stored selection.`
              })
            }
          ]
        }
      }

      const ModelClass = modelClasses[model as string]!
      const PromptClass = (promptClasses as Record<string, unknown> | undefined)?.[model as string]
      const schema = generateDetailSchema(
        ModelClass,
        PromptClass as Record<string, unknown> | undefined
      )

      // Cap at MAX_RECORDS
      let cappedMessage: string | null = null
      if (ids.length > MAX_RECORDS) {
        cappedMessage = `Showing first ${MAX_RECORDS} of ${ids.length} records.`
        ids = ids.slice(0, MAX_RECORDS)
      }

      // Each record answers { data } or { id, error }
      const records = await readEach(ids, async (id) => {
        try {
          if (!dataLayer) throw new Error('No data layer available')
          return { data: await findRecord(dataLayer, model as string, id) }
        } catch (err) {
          logger.warn('Failed to fetch record for detail view', {
            service: 'mcp-app',
            model,
            id,
            ...errorMeta(err)
          })
          return { id, error: (err as Error).message }
        }
      })

      // Batch-resolve association labels for all successful records
      const successfulRecords = records
        .filter((r): r is { data: Record<string, unknown> } => 'data' in r)
        .map((r) => r.data)
      if (successfulRecords.length > 0 && dataLayer) {
        await resolveAssociationLabelsBatch(schema.fields, successfulRecords, dataLayer)
      }

      const response: Record<string, unknown> = { schema, records }
      if (cappedMessage) response.cappedMessage = cappedMessage

      const successIds = records
        .filter((r): r is { data: Record<string, unknown> } => 'data' in r)
        .map((r) => {
          const id = r.data.id
          return typeof id === 'string' || typeof id === 'number' ? id : '?'
        })
      const summary = formatAppSummary({
        toolName: 'show_model_app',
        count: successIds.length,
        ids: successIds,
        totalRecords: ids.length,
        context: cappedMessage ?? undefined,
        rendersViews
      })

      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: response,
        ...appResponseMeta(summary, rendersViews)
      }
    },

    getHtml
  }
}
