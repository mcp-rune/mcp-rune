/**
 * Find Model MCP App
 *
 * Single browseable surface for "show me records of X". Supports optional
 * text query, structured filters, columns, and pagination. Replaces the
 * separate list-model-app and search-model-app — routing decisions about
 * whether to use a search endpoint, fall back to list, or fetch a
 * nested-only collection now live behind `DataLayer.searchNormalized`.
 *
 * The handler never imports `SearchService` directly; everything goes
 * through the `DataLayer` seam, which `ToolRegistry.createDataLayer` wraps
 * with `SearchEnabledDataLayer` to add text-search routing transparently.
 *
 * Build: npm run build:apps:find-model-app
 */

import { z } from 'zod'

import { appResponseMeta, extractIds, formatAppSummary } from '#src/mcp/apps/lib/format-summary.js'
import {
  applyColumnSelection,
  generateListSchema,
  getAvailableColumnNames
} from '#src/mcp/apps/lib/list-schema.js'
import { createSelectionTools } from '#src/mcp/apps/lib/selection-tools.js'
import {
  getSearchConfig,
  hasTextSearch,
  isListableAlone
} from '#src/mcp/data-layer/api-extensions/search/index.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type { ModelLayerFactory } from '#src/mcp/model-layer/model-layer.js'
import type { JsonSchema, ToolResult } from '#src/mcp/tools/tool-result.js'

import type { AppModelClass, ListSchema } from '../lib/app-shared-entities.js'
import { createHtmlLoader } from '../lib/html-loader.js'

const MAX_PER_PAGE = 20
const getHtml = createHtmlLoader('find-model-app')

/** The page of records the find view shows, with the columns and the filters it offers. */
const FIND_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    schema: { type: 'object', description: 'The columns the table shows' },
    records: {
      type: 'array',
      items: { type: 'object' },
      description: "Each record's id and the values of the columns shown"
    },
    pagination: { type: 'object', description: 'The page shown, the page size and the total' },
    query: { type: ['string', 'null'] },
    activeFilters: { type: 'object' },
    filterDefinitions: { type: 'object' }
  },
  required: ['schema', 'records', 'pagination']
}

interface FindModelAppOptions {
  modelClasses: Record<string, AppModelClass>
  namespace: string
}

/** Create the find-model-app MCP App. */
export function createFindModelApp({
  modelClasses: allModelClasses,
  namespace
}: FindModelAppOptions): unknown[] {
  // The tool takes no parent, so a model listed only under one is not offered.
  const modelClasses = Object.fromEntries(
    Object.entries(allModelClasses).filter(([, MC]) => isListableAlone(MC))
  )
  const modelNames = Object.keys(modelClasses) as [string, ...string[]]
  if (modelNames.length === 0) return []

  const resourceUri = `ui://${namespace}/find-model-app`

  const columnInfo = Object.entries(modelClasses)
    .map(([name, MC]) => `${name}: ${getAvailableColumnNames(MC).join(', ')}`)
    .join('. ')

  const queryableModels = Object.entries(modelClasses)
    .filter(([, MC]) => hasTextSearch(MC))
    .map(([name]) => name)

  const findDetails =
    `For raw JSON suitable for programmatic processing, use search_records or find_records instead. ` +
    `For large-scale analysis use analysis_ingest. ` +
    `Call get_filters_guide first when the user wants to filter. ` +
    `Available models: ${modelNames.join(', ')}. ` +
    `Models supporting text \`query\`: ${queryableModels.length > 0 ? queryableModels.join(', ') : '(none)'}. ` +
    `Available columns — ${columnInfo}. ` +
    `Choose columns relevant to what the user wants to see, or omit to use defaults.`

  const findTool = {
    resourceUri,
    toolName: 'find_model_app',
    needsAuth: true,
    name: 'Find Records',
    description: 'Interactive table for finding records via text search and/or structured filters',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    ui: { prefersBorder: true },

    toolDescription:
      `Use this when the user wants to find records visually in an interactive, paginated table they can filter and select from. ` +
      `Supports a text \`query\` for the models that declare a search, and structured \`filters\`. ` +
      `Renders an MCP App where the host shows views; the result says whether the user can see the records, and what to tell the user. ` +
      findDetails,
    toolDescriptionWithoutViews:
      `Use this when the user wants to find records, a page at a time, by a text \`query\` for the models that declare a search, and by structured \`filters\`. ` +
      `The result carries the page of records and tells you to present them to the user. ` +
      findDetails,

    outputSchema: FIND_OUTPUT_SCHEMA,

    toolInputSchema: {
      model: z.enum(modelNames).describe('Model to browse'),
      query: z
        .string()
        .describe(
          'Text search query, for the models that support it. The others refuse it: use filters.'
        )
        .optional(),
      columns: z
        .array(z.string())
        .describe('Column names to display. Omit to use defaults.')
        .optional(),
      filters: z
        .record(z.string(), z.unknown())
        .describe(
          'Structured filters (call get_filters_guide to see options). Omit to show all records.'
        )
        .optional(),
      page: z.number().describe('Page number (default: 1)').optional(),
      per_page: z
        .number()
        .describe(`Results per page (max: ${MAX_PER_PAGE}, default: ${MAX_PER_PAGE})`)
        .optional()
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      {
        dataLayer,
        modelLayer,
        rendersViews
      }: { dataLayer?: DataLayer; modelLayer?: ModelLayerFactory; rendersViews?: boolean } = {}
    ): Promise<ToolResult> {
      const {
        model,
        query,
        filters: rawFilters = {},
        page = 1,
        per_page = MAX_PER_PAGE
      } = args as {
        model?: string
        query?: string
        filters?: Record<string, unknown>
        page?: number
        per_page?: number
      }

      if (!model || !modelClasses[model]) {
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

      const ModelClass = modelClasses[model]
      const fullSchema = generateListSchema(ModelClass)
      const schema: ListSchema & { model?: string } = applyColumnSelection(
        fullSchema,
        args.columns as string[] | undefined,
        ModelClass
      )
      schema.model = model
      const rawFilterDefinitions = getSearchConfig(ModelClass)?.filters ?? {}
      // TODO post-v1: support cascading filters. For now, definitions that
      // declare `dependsOn: '<other-filter>'` are hidden from the Filters UI
      // because the client doesn't yet know how to gate one filter's options
      // on another's selection.
      const filterDefinitions = Object.fromEntries(
        Object.entries(rawFilterDefinitions).filter(
          ([, def]) => !(def as { dependsOn?: string })?.dependsOn
        )
      )

      const clampedPerPage = Math.min(Math.max(1, per_page), MAX_PER_PAGE)
      const filters = dataLayer?.normalizeFilters(model, rawFilters) ?? rawFilters
      const hasFilters = Object.keys(filters).length > 0

      let records: Record<string, unknown>[] = []
      let pagination: { page: number; per_page: number; total: number } = {
        page,
        per_page: clampedPerPage,
        total: 0
      }

      if (dataLayer) {
        const validation = dataLayer.validateFilters(model, filters)
        if (!validation.valid) {
          throw new Error(`${validation.error}\n\n${validation.suggestion}`)
        }
        const result = await dataLayer.searchNormalized(model, query, filters, {
          page,
          perPage: clampedPerPage
        })
        records = result.records
        pagination = result.pagination
      }

      records = records.map((record) => ({ ...record }))
      modelLayer?.(model).resolveDerivedFields(records)
      // The view shows the columns asked for, and opens or selects a row by its id.
      records = records.map((record) => pickColumns(record, schema))
      const totalRecords = pagination.total || records.length

      const parts: string[] = []
      if (query) parts.push(`query: "${query}"`)
      if (hasFilters) parts.push(`filters: ${Object.keys(filters).join(', ')}`)
      const queryContext = parts.length > 0 ? parts.join(', ') : 'no filters (showing all)'

      const totalPages =
        pagination.total > 0 ? Math.max(1, Math.ceil(pagination.total / pagination.per_page)) : 1
      const summary = formatAppSummary({
        toolName: 'find_model_app',
        count: records.length,
        ids: extractIds(records),
        page: pagination.page,
        totalPages,
        totalRecords,
        rendersViews,
        context: `Search context: ${queryContext}.`,
        viewContext: `Users may select records and click Send Selection (Replace or Add) — if they later refer to "selected" records, call get_selection to retrieve the stored IDs.`
      })

      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          schema,
          records,
          pagination,
          query: query ?? null,
          activeFilters: filters,
          filterDefinitions
        },
        ...appResponseMeta(summary, rendersViews)
      }
    },

    getHtml
  }

  const selectionTools = createSelectionTools('select_find_records', resourceUri, modelNames, {
    getHtml,
    modelClasses
  })

  return [findTool, ...selectionTools]
}

/** `record` narrowed to its id and the values of the columns `schema` shows. */
function pickColumns(record: Record<string, unknown>, schema: ListSchema): Record<string, unknown> {
  const picked: Record<string, unknown> = { id: record.id }
  for (const { name } of schema.columns) {
    if (name in record) picked[name] = record[name]
  }
  return picked
}
