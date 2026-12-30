/**
 * Center of Control — built-in opt-in `ToolFlowExtension`.
 *
 * Reinstates the "collect → review → confirm → submit" pattern that was
 * baked into the framework before v0.51. The standard model-form flow now
 * defaults to direct submission; servers that need a human-in-the-loop
 * review interstitial register this extension explicitly.
 *
 * When registered:
 *   - `new_model_app` / `edit_model_app` advertise `submitMode: 'collect'`.
 *   - The client-side form calls `collect_form_data` on Done instead of
 *     `create_model` / `update_model`.
 *   - `collect_form_data` (app-only) stages the payload into the
 *     extension's `AppFormDataStore` and answers its `formDataId`. Its
 *     iframe UI is bound to the
 *     `new_model_app` bundle's resourceUri + getHtml; since both form-app
 *     bundles wrap the same shared `shared/model-form/main.js` module,
 *     the review interstitial renders identically whether the source was a
 *     new or edit submission.
 *   - `get_form_data` (model-only) lets the LLM retrieve the staged payload
 *     by that handle, present a review to the user, and submit on confirmation.
 *   - Both form data tools require every scope `new_model_app` and
 *     `edit_model_app` require (`createDefaultAppRegistry`'s `requiredScopes`).
 *
 * The staged payload is read by a later request than the one that collected
 * it, so the store lives as long as the extension: call
 * `centerOfControlExtension()` once, at the composition root, and it builds
 * an `InMemoryAppFormDataStore`. A deployer running several nodes passes an
 * `AppFormDataStore` over shared storage as `{ formDataStore }`; see
 * `app-form-data-store.ts` for the rules it keeps.
 *
 * Built-in canonical registration key: `centerOfControl`.
 *
 * Usage:
 * ```js
 * import { createServer } from '@mcp-rune/mcp-rune/server'
 * import { centerOfControlExtension } from '@mcp-rune/mcp-rune/extensions/center-of-control'
 *
 * // Once, at the composition root, outside the per-request
 * // callback: the extension holds the form-data store.
 * const centerOfControl = centerOfControlExtension()
 *
 * createServer({
 *   ...,
 *   toolFlowExtensions: { centerOfControl }
 * })
 * ```
 *
 * The extension depends on a `new_model_app` app being registered so it
 * can derive the form's `resourceUri` and `getHtml` for the
 * `collect_form_data` tool. If no such app exists, registration throws at
 * boot.
 */

import {
  type AppFormDataStore,
  InMemoryAppFormDataStore
} from '#src/mcp/apps/lib/app-form-data-store.js'
import { createAppFormDataTools } from '#src/mcp/apps/lib/app-form-data-tools.js'
import { defineContextKey, type ToolFlowExtension } from '#src/mcp/extensions/tool-flow.js'

const FORM_TOOL_NAME = 'new_model_app'
/** The form apps whose submissions the form data tools carry, and so whose scopes they require. */
const FORM_APP_TOOL_NAMES = [FORM_TOOL_NAME, 'edit_model_app']

/**
 * Typed key for the `AppFormDataStore` that `centerOfControlExtension`
 * threads into every app-tool handler's context. Consumers (the
 * `collect_form_data` / `get_form_data` tools, plus any deployer-built tool
 * that needs to read staged form payloads) import this key to read the store
 * with its typed shape.
 */
export const FORM_DATA_STORE_KEY = defineContextKey<AppFormDataStore>('formDataStore')

export interface CenterOfControlOptions {
  /** Where collected form data lives; an `InMemoryAppFormDataStore` by default. */
  formDataStore?: AppFormDataStore
}

export function centerOfControlExtension({
  formDataStore = new InMemoryAppFormDataStore()
}: CenterOfControlOptions = {}): ToolFlowExtension {
  return {
    requires: ['apps'],
    register(ctx) {
      const formApp = ctx.getApp(FORM_TOOL_NAME)
      if (!formApp || !formApp.resourceUri || !formApp.getHtml) {
        throw new Error(
          `centerOfControlExtension: "${FORM_TOOL_NAME}" app is required (resourceUri + getHtml). ` +
            'Register createNewModelApp on the AppRegistry before applying this extension.'
        )
      }

      // Discover the model names accepted by the form from its Zod schema. The
      // form tool's input schema declares `model: z.enum([...names])`, which we
      // re-use to keep the collect tool's accepted models in lockstep without
      // requiring the consumer to thread the list separately.
      const modelNames = extractModelNames(formApp.toolInputSchema as Record<string, unknown>)
      if (modelNames.length === 0) {
        throw new Error(
          `centerOfControlExtension: could not derive model names from ${FORM_TOOL_NAME}.toolInputSchema. ` +
            'Ensure the model input is declared as z.enum([...]).'
        )
      }

      ctx.setFormSubmitMode('collect')

      ctx.provideContext(FORM_DATA_STORE_KEY, formDataStore)

      const formDataTools = createAppFormDataTools(
        formApp.resourceUri,
        modelNames as [string, ...string[]],
        { getHtml: formApp.getHtml }
      )
      // The form data tools carry what the form apps submit, so they require
      // every scope either form app requires (`requiredScopes` given to
      // `createDefaultAppRegistry` for 'new-model-app' / 'edit-model-app').
      const requiredScopes = [
        ...new Set(FORM_APP_TOOL_NAMES.flatMap((name) => ctx.getApp(name)?.requiredScopes ?? []))
      ]
      for (const tool of formDataTools) {
        ctx.registerTool(requiredScopes.length > 0 ? { ...tool, requiredScopes } : tool)
      }

      ctx.logger.info(`[${ctx.name}] active: form Done → collect_form_data → LLM review → submit`, {
        service: ctx.mcpName,
        extensionName: ctx.name,
        models: modelNames.length
      })
    }
  }
}

/** Read enum values from a Zod schema entry without depending on Zod internals. */
function extractModelNames(schema: Record<string, unknown> | undefined): string[] {
  const modelField = schema?.model as
    { _def?: { values?: unknown[] }; options?: unknown[] } | undefined
  if (!modelField) return []
  const values = (modelField._def?.values ?? modelField.options) as unknown
  if (!Array.isArray(values)) return []
  return values.filter((v): v is string => typeof v === 'string')
}
