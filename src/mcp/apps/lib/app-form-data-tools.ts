/**
 * Form data tools for MCP Apps.
 *
 * Creates a `collect_form_data` tool (called by the form client) and a
 * `get_form_data` tool (called by the LLM to retrieve collected data).
 *
 * This follows the same pattern as selection-tools.ts:
 *   - collect_form_data is app-only (client stores data)
 *   - get_form_data is model-only (LLM retrieves data)
 *
 * The form never calls create_model directly. Instead:
 *   1. Form collects scalar fields -> calls collect_form_data, which answers
 *      the `formDataId` the store minted
 *   2. LLM calls get_form_data with that formDataId -> merges with prerequisites
 *   3. LLM validates full payload -> presents review -> submits
 *
 * The store answers only the caller's own entries (`context.principal`), so
 * a handle another principal presents is not found.
 */

import { z } from 'zod'

import { appError } from '#src/mcp/apps/lib/helpers.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'

import type { AppFormDataInput } from './app-form-data-store.js'
import type { AppToolContext } from './app-shared-entities.js'
import { StoreBoundError } from './principal-entries.js'
import type { AppVisibility } from './registry.js'
import { boundError } from './selection-tools.js'

interface AppToolDefinition {
  resourceUri?: string
  toolName: string
  needsAuth: boolean
  visibility: AppVisibility[]
  name: string
  title: string
  description: string
  toolDescription: string
  listedWithoutViews?: boolean
  toolInputSchema: Record<string, z.ZodTypeAny>
  annotations: {
    readOnlyHint: boolean
    destructiveHint?: boolean
    idempotentHint: boolean
    openWorldHint: boolean
  }
  handleToolCall(args: Record<string, unknown>, context: AppToolContext): Promise<ToolResult>
  getHtml?: () => string
}

function noFormDataStore(): ToolResult {
  return appError('Form data store not available')
}

/**
 * Create form data tools for the form MCP Apps (`new_model_app` /
 * `edit_model_app`). The tools bind to one form app's `resourceUri` +
 * `getHtml` — by convention `new_model_app`'s, since both bundles wrap the
 * same `shared/model-form/main.ts` and render identically.
 */
export function createAppFormDataTools(
  resourceUri: string,
  modelNames: [string, ...string[]],
  { getHtml }: { getHtml: () => string }
): AppToolDefinition[] {
  const collectTool: AppToolDefinition = {
    resourceUri,
    toolName: 'collect_form_data',
    needsAuth: false,
    visibility: ['app'],
    name: 'Collect Form Data',
    description: 'Store form data collected by the interactive form',
    title: 'Collect Form Data',
    // It writes: each call stores the fields under a new formDataId, and only adds.
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    },

    toolDescription:
      'Save form field values collected by the interactive form UI, and answer their formDataId. ' +
      'Called by the form client when the user clicks Done.',

    toolInputSchema: {
      model: z.enum(modelNames).describe('Model the form was editing'),
      fields: z.record(z.string(), z.unknown()).describe('Collected form field values'),
      mode: z.enum(['create', 'update']).optional().describe('Form mode: create or update')
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      { formDataStore, principal }: AppToolContext = {}
    ) {
      if (!formDataStore) return noFormDataStore()

      let entry
      try {
        entry = await formDataStore.set(principal, args as unknown as AppFormDataInput)
      } catch (err) {
        if (err instanceof StoreBoundError) return boundError(err)
        throw err
      }
      const fieldCount = Object.keys(entry.fields).length
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              entry,
              message:
                `Form data collected for ${entry.model} (${fieldCount} field${fieldCount !== 1 ? 's' : ''}), ` +
                `stored as formDataId ${entry.formDataId}. Retrieve it with get_form_data, ` +
                `review the data, merge with any pre-selected associations, validate, and confirm with the user before submitting.`
            })
          }
        ]
      }
    },

    getHtml
  }

  const getFormDataTool: AppToolDefinition = {
    toolName: 'get_form_data',
    needsAuth: false,
    visibility: ['model'],
    listedWithoutViews: false,
    name: 'Get Form Data',
    description: 'Retrieve form data collected by the interactive form',
    title: 'Get Form Data',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

    toolDescription:
      'Retrieve field values collected by the interactive form. ' +
      "Call this after the form signals completion to get the user's input: " +
      'pass the formDataId the form handed you, or omit it to list every live collected form with its formDataId. ' +
      'Then merge with any pre-selected associations (from get_selection), ' +
      'validate the full payload, present a review summary, and submit on confirmation.',

    toolInputSchema: {
      formDataId: z
        .string()
        .describe('The formDataId of the collected form. Omit to list every collected form.')
        .optional()
    },

    async handleToolCall(
      args: Record<string, unknown> = {},
      { formDataStore, principal }: AppToolContext = {}
    ) {
      if (!formDataStore) return noFormDataStore()

      if (args.formDataId) {
        const entry = await formDataStore.get(principal, args.formDataId as string)
        if (!entry) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error:
                    `Form data ${String(args.formDataId)} was not found: it expired or was never collected for this caller. ` +
                    'Call get_form_data without arguments to list the collected forms.'
                })
              }
            ],
            isError: true
          }
        }
        return {
          content: [{ type: 'text', text: JSON.stringify({ entry }) }]
        }
      }

      const entries = await formDataStore.list(principal)
      const count = entries.length
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              entries,
              count,
              message: count === 0 ? 'No form data collected' : `${count} form(s) collected`
            })
          }
        ]
      }
    }
  }

  return [collectTool, getFormDataTool]
}
