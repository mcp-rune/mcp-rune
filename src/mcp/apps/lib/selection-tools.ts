/**
 * Shared selection tool factory for MCP Apps.
 *
 * Three layers of tools:
 *
 *   1. Per-app `select_*_records` — bound to a resourceUri so the host
 *      enforces that only the owning app can call them. Each table-app
 *      factory (find-model-app, view-selection-app) instantiates its own
 *      via `createSelectionTools(...)`.
 *   2. Model-visible read tool `get_selection` — returned by every call
 *      and deduplicated by `AppRegistry`'s tool-name Map.
 *   3. Write tools `add_to_selection` (model-visible), and
 *      `remove_from_selection`, `clear_selection`, `materialize_selection`
 *      (visible to the model and to views, since view-selection-app's
 *      buttons call them) — returned by every call and deduplicated
 *      identically. Available via `createSharedSelectionTools()` for callers
 *      that want only the shared surface (no per-app select tool).
 *
 * Every stored selection is addressed by the `selectionId` the store minted
 * for it: the select tools answer it, and every other tool takes it. The
 * store answers only the caller's own selections (`context.principal`), so
 * a handle another principal presents is not found.
 *
 * Usage (inside an app factory):
 *
 *   const view = appView('multi-pick-model-app')
 *   const resourceUri = view.resourceUri(namespace)
 *   const selectionTools = createSelectionTools(
 *     'select_multi_records',   // per-app select tool name
 *     resourceUri,              // host enforces app-only access
 *     modelNames,               // enum constraint for the model arg
 *     { getHtml: view.getHtml } // shared with the main app tool
 *   )
 *   return [multiSelectTool, ...selectionTools]
 */

import { z } from 'zod'

import { appError } from '#src/mcp/apps/lib/helpers.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'

import type { AppModelClass, AppToolContext } from './app-shared-entities.js'
import { StoreBoundError } from './principal-entries.js'
import type { AppVisibility } from './registry.js'
import {
  IDS_PER_SELECTION,
  type SelectionEntry,
  type SelectionInput,
  SelectionMergeError,
  SelectionSizeError
} from './selection-store.js'

/** Records asked for per page when a filter is turned into IDs. */
const IDS_PER_PAGE = 100

interface AppToolDefinition {
  resourceUri?: string
  toolName: string
  needsAuth: boolean
  visibility: AppVisibility[]
  name: string
  title?: string
  description: string
  toolDescription: string
  toolDescriptionWithoutViews?: string
  toolInputSchema: Record<string, z.ZodTypeAny>
  annotations: ToolHints
  handleToolCall(args: Record<string, unknown>, context: AppToolContext): Promise<ToolResult>
  getHtml?: () => string
}

/** What a tool promises a host about its effects, so the host knows what it approves. */
interface ToolHints {
  readOnlyHint: boolean
  destructiveHint?: boolean
  idempotentHint: boolean
  openWorldHint: boolean
}

/** A tool that only reads the caller's stored selections. */
const READS_SELECTIONS: ToolHints = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false
}

function noSelectionStore(): ToolResult {
  return appError('Selection store not available')
}

function errorResult(message: string, code?: string): ToolResult {
  return appError(message, code ? { code } : {})
}

function notFound(selectionId: unknown): ToolResult {
  return errorResult(
    `Selection ${String(selectionId)} was not found: it expired or was never stored for this caller. ` +
      'Call get_selection without arguments to list the live selections.',
    'selection_not_found'
  )
}

function selectionToText(selection: SelectionEntry | null, message: string): ToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: true, selection, message })
      }
    ]
  }
}

/** Stores `input`, answering the stored selection, or the error result a caller returns as is. */
async function storeSelection(
  { selectionStore, principal }: AppToolContext,
  input: SelectionInput
): Promise<SelectionEntry | ToolResult> {
  try {
    const selection = await selectionStore!.set(principal, input)
    return selection ?? notFound(input.selectionId)
  } catch (err) {
    if (err instanceof SelectionMergeError || err instanceof SelectionSizeError) {
      return errorResult(err.message)
    }
    if (err instanceof StoreBoundError) return boundError(err)
    throw err
  }
}

/** The error result for a write a store refused past a bound, naming the bound. */
export function boundError(err: StoreBoundError): ToolResult {
  return appError(err.message, { code: 'store_bound', bound: err.bound, limit: err.limit })
}

function isToolResult(value: SelectionEntry | ToolResult): value is ToolResult {
  return 'content' in value
}

const SELECTION_ID = z
  .string()
  .describe('The selectionId a select tool or get_selection returned for the selection')

/**
 * Create the per-app select tool plus the shared read/write surface.
 *
 * The per-app `select_*_records` tool is `visibility: ['app']` and bound
 * to a `resourceUri`. The shared tools are unbound and visible to the model
 * (see `createSharedSelectionTools` for the ones views also call) — `AppRegistry`'s Map deduplicates by `toolName` so only one
 * copy is registered even though every factory call returns them.
 */
export function createSelectionTools(
  selectToolName: string,
  resourceUri: string,
  modelNames: [string, ...string[]],
  { getHtml, modelClasses }: { getHtml: () => string; modelClasses?: Record<string, AppModelClass> }
): AppToolDefinition[] {
  const selectTool: AppToolDefinition = {
    resourceUri,
    toolName: selectToolName,
    needsAuth: false,
    visibility: ['app'],
    name: 'Record Selection',
    description: 'Store record selection server-side',
    title: 'Store Selection',
    // It writes: it stores a selection, and replaces the one selectionId names.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false
    },

    toolDescription:
      'Save the current record selection (specific IDs or filter-based) for use in follow-up tool calls, ' +
      'and answer its selectionId. Without a selectionId a new selection is stored; with one, ' +
      'strategy=replace overwrites that selection and strategy=add unions with it (ids-mode only).',

    toolInputSchema: {
      selectionId: SELECTION_ID.describe(
        'The selection to replace or add to. Omit to store a new selection.'
      ).optional(),
      model: z.enum(modelNames).describe('Model being selected'),
      mode: z
        .enum(['ids', 'filter'])
        .describe('Selection mode: specific IDs or all matching a filter'),
      ids: z.array(z.string()).describe('Selected record IDs (when mode is ids)').optional(),
      filters: z
        .record(z.string(), z.unknown())
        .describe('Active filters (when mode is filter)')
        .optional(),
      query: z
        .string()
        .describe('The text query the records were found by (when mode is filter)')
        .optional(),
      total: z.number().describe('Total number of selected records').optional(),
      strategy: z
        .enum(['replace', 'add'])
        .describe(
          'How to combine with the selection selectionId names. Defaults to replace. ' +
            'Use add only when mode=ids and that selection is not filter-mode.'
        )
        .optional()
    },

    async handleToolCall(args: Record<string, unknown> = {}, context: AppToolContext = {}) {
      if (!context.selectionStore) return noSelectionStore()

      const selection = await storeSelection(context, args as unknown as SelectionInput)
      if (isToolResult(selection)) return selection
      const total = selection.total || selection.ids.length
      const verb = args.strategy === 'add' ? 'merged into a selection of' : 'selected'
      return selectionToText(
        selection,
        `User ${verb} ${total} ${selection.model} record(s), stored as selectionId ${selection.selectionId}. ` +
          'Pass that selectionId to get_selection, view_selection_app or show_model_app to use the selection. ' +
          'Confirm the selection is saved and let them know what they can do with it.'
      )
    },

    getHtml
  }

  return [selectTool, ...createSharedSelectionTools(modelClasses)]
}

/**
 * The four selection-management tools plus `get_selection`. Each one a
 * bundled view calls is also visible to views (`'app'`).
 *
 * Returned independently from `createSelectionTools` so callers that
 * don't want a per-app select tool (e.g., a host-level integration) can
 * still register the shared surface. AppRegistry deduplicates by tool
 * name, so emitting these from every factory call is safe.
 */
export function createSharedSelectionTools(
  modelClasses?: Record<string, AppModelClass>
): AppToolDefinition[] {
  const getSelectionTool: AppToolDefinition = {
    toolName: 'get_selection',
    needsAuth: false,
    visibility: ['model'],
    name: 'Record Selection',
    title: 'Get Selection',
    description: 'Retrieve stored record selections',
    annotations: READS_SELECTIONS,

    toolDescription:
      'Retrieve record IDs from a stored selection. ' +
      'IMPORTANT: Call this FIRST whenever the user mentions "selected" records, ' +
      '"those records", or references records they previously picked -- ' +
      'it returns the IDs needed for bulk_action_models. ' +
      'Pass the selectionId a view handed you to get that selection, or omit it to list every live selection with its selectionId. ' +
      'To inspect a selection visually, use view_selection_app instead.',
    toolDescriptionWithoutViews:
      'Retrieve record IDs from a stored selection. ' +
      'IMPORTANT: Call this FIRST whenever the user mentions "selected" records, ' +
      '"those records", or references records they previously picked -- ' +
      'it returns the IDs needed for bulk_action_models. ' +
      'Pass the selectionId add_to_selection answered to get that selection, or omit it to list every live selection with its selectionId.',

    toolInputSchema: {
      selectionId: SELECTION_ID.describe(
        'The selection to retrieve. Omit to list every live selection.'
      ).optional()
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      { selectionStore, principal }: AppToolContext = {}
    ) {
      if (!selectionStore) return noSelectionStore()

      if (args.selectionId) {
        const selection = await selectionStore.get(principal, args.selectionId as string)
        if (!selection) return notFound(args.selectionId)
        return {
          content: [{ type: 'text', text: JSON.stringify({ selection }) }]
        }
      }

      const selections = await selectionStore.list(principal)
      const count = selections.length
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              selections,
              count,
              message: count === 0 ? 'No active selections' : `${count} active selection(s)`
            })
          }
        ]
      }
    }
  }

  const addToSelectionTool: AppToolDefinition = {
    toolName: 'add_to_selection',
    needsAuth: false,
    visibility: ['model'],
    name: 'Add to Selection',
    description: 'Append record IDs to an existing selection',
    title: 'Add to Selection',
    // It writes, and only adds: the union keeps every ID already stored. It is
    // not idempotent: called without a selectionId, each call starts another
    // selection, which counts toward SELECTIONS_PER_PRINCIPAL.
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },

    toolDescription:
      'Add record IDs to the selection selectionId names, unioning with the IDs already stored, ' +
      'or omit selectionId to start a new selection of model with them. ' +
      'Fails if the existing selection is filter-mode (a predicate cannot be merged with explicit IDs) — ' +
      'materialize it first with materialize_selection.',

    toolInputSchema: {
      selectionId: SELECTION_ID.describe(
        'The selection to add to. Omit to start a new selection.'
      ).optional(),
      model: z.string().describe('Model of the records'),
      ids: z.array(z.string()).describe('Record IDs to add')
    },

    async handleToolCall(args: Record<string, unknown> = {}, context: AppToolContext = {}) {
      if (!context.selectionStore) return noSelectionStore()
      const model = args.model as string
      const ids = (args.ids as string[]) ?? []
      const selection = await storeSelection(context, {
        ...(args.selectionId ? { selectionId: args.selectionId as string } : {}),
        model,
        mode: 'ids',
        ids,
        strategy: 'add'
      })
      if (isToolResult(selection)) return selection
      return selectionToText(
        selection,
        `Added ${ids.length} ID(s) to ${model} selection ${selection.selectionId}. Total is now ${selection.total}.`
      )
    }
  }

  const removeFromSelectionTool: AppToolDefinition = {
    toolName: 'remove_from_selection',
    needsAuth: false,
    visibility: ['model', 'app'],
    name: 'Remove from Selection',
    description: 'Drop record IDs from an existing selection',
    title: 'Remove from Selection',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    },

    toolDescription:
      'Remove record IDs from the ids-mode selection selectionId names. ' +
      'No-op when the selection is filter-mode (the predicate is the unit). ' +
      'Removing every remaining ID deletes the selection.',

    toolInputSchema: {
      selectionId: SELECTION_ID,
      ids: z.array(z.string()).describe('Record IDs to remove')
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      { selectionStore, principal }: AppToolContext = {}
    ) {
      if (!selectionStore) return noSelectionStore()
      const selectionId = args.selectionId as string
      const ids = (args.ids as string[]) ?? []
      const selection = await selectionStore.removeIds(principal, selectionId, ids)
      if (selection === undefined) return notFound(selectionId)
      if (selection === null) {
        return selectionToText(
          null,
          `Removed ${ids.length} ID(s) from selection ${selectionId}. The selection was left empty and is deleted.`
        )
      }
      return selectionToText(
        selection,
        `Removed ${ids.length} ID(s) from selection ${selectionId}. ${selection.total} remain.`
      )
    }
  }

  const clearSelectionTool: AppToolDefinition = {
    toolName: 'clear_selection',
    needsAuth: false,
    visibility: ['model', 'app'],
    name: 'Clear Selection',
    description: 'Clear stored record selections',
    title: 'Clear Selection',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    },

    toolDescription:
      'Delete the selection selectionId names, or omit selectionId to delete every selection of this caller.',

    toolInputSchema: {
      selectionId: SELECTION_ID.describe(
        'The selection to delete. Omit to delete every selection.'
      ).optional()
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      { selectionStore, principal }: AppToolContext = {}
    ) {
      if (!selectionStore) return noSelectionStore()
      const selectionId = args.selectionId as string | undefined
      if (selectionId) {
        if (!(await selectionStore.delete(principal, selectionId))) return notFound(selectionId)
      } else {
        await selectionStore.clear(principal)
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              message: selectionId ? `Cleared selection ${selectionId}.` : 'Cleared all selections.'
            })
          }
        ]
      }
    }
  }

  const materializeSelectionTool: AppToolDefinition = {
    toolName: 'materialize_selection',
    needsAuth: true,
    visibility: ['model', 'app'],
    name: 'Materialize Selection',
    description: 'Resolve a filter-mode selection into explicit record IDs',
    title: 'Materialize Selection',
    // It writes: the filter it stored is replaced by the IDs the backend
    // answers. A repeat finds an ids-mode selection and changes nothing.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true
    },

    toolDescription:
      'For a filter-mode selection (e.g. "all records matching these filters"), ' +
      'run the same text query and filters through DataLayer and rewrite the selection, under the same selectionId, as an explicit list of IDs. ' +
      'Refused when the filters are not valid for the model, or when they now match more records than the user selected. ' +
      'After materializing, individual IDs can be pruned with remove_from_selection.',

    toolInputSchema: {
      selectionId: SELECTION_ID
    },

    async handleToolCall(args: Record<string, unknown> = {}, context: AppToolContext = {}) {
      const { selectionStore, dataLayer, principal } = context
      if (!selectionStore) return noSelectionStore()
      if (!dataLayer) return errorResult('DataLayer not available')

      const selectionId = args.selectionId as string
      const existing = await selectionStore.get(principal, selectionId)
      if (!existing) return notFound(selectionId)
      const model = existing.model
      if (existing.mode !== 'filter') {
        return selectionToText(
          existing,
          `Selection ${selectionId} is already ids-mode (${existing.total} record(s)).`
        )
      }

      // The stored filters are checked and normalised as find_model_app checks
      // the ones it is called with, so a filter it would refuse never reaches
      // the backend.
      const filters = dataLayer.normalizeFilters(model, existing.filters) ?? existing.filters
      const validation = dataLayer.validateFilters(model, filters)
      if (!validation.valid) {
        return errorResult(`${validation.error}\n\n${validation.suggestion}`)
      }

      // Until a page adds nothing: a backend may cap `per_page` below what is asked
      // and send no total, so neither a short page nor the total marks the last one.
      const found = new Set<string>()
      let total: number
      for (let page = 1; ; page++) {
        const { records, pagination } = await dataLayer.searchNormalized(
          model,
          existing.query,
          filters,
          { page, perPage: IDS_PER_PAGE }
        )
        const before = found.size
        for (const { id } of records) if (id !== undefined && id !== null) found.add(String(id))
        total = pagination.total ?? 0
        const matching = Math.max(found.size, total)
        if (matching > IDS_PER_SELECTION) {
          return errorResult(new SelectionSizeError(matching).message)
        }
        // The selection stands for the records the user saw counted; more
        // matching now are records the user never selected. A selection
        // stored without a total (0) has no count to hold it to.
        if (existing.total > 0 && matching > existing.total) {
          return errorResult(
            `Selection ${selectionId} was made of ${existing.total} ${model} record(s), and its filters now match ${matching}, ` +
              'so it is not materialized. Select the records again.',
            'selection_grew'
          )
        }
        if (found.size === before) break
      }
      if (found.size < total) {
        return errorResult(
          `Only ${found.size} of the ${total} matching ${model} records could be read, so the selection stays a filter.`
        )
      }

      const ids = [...found]
      const next = await storeSelection(context, {
        selectionId,
        model,
        mode: 'ids',
        ids,
        total: ids.length,
        strategy: 'replace'
      })
      if (isToolResult(next)) return next
      return selectionToText(
        next,
        `Materialized ${model} selection ${selectionId}: ${ids.length} ID(s) now stored.`
      )
    }
  }

  // `modelClasses` is currently unused but threaded through so future
  // tools can validate model names against the live registry without
  // another factory parameter.
  void modelClasses

  return [
    getSelectionTool,
    addToSelectionTool,
    removeFromSelectionTool,
    clearSelectionTool,
    materializeSelectionTool
  ]
}
