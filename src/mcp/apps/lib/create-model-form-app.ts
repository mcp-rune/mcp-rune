/**
 * Consolidated factory for the new_model_app and edit_model_app MCP Apps.
 *
 * The two apps share ~70% of their setup: eligibility filter, schema
 * generation, defaults composition, association-options resolution, and
 * the iframe HTML bundle (src/mcp/apps/shared/model-form/main.ts). This
 * factory parameterizes the diverging concerns by mode:
 *
 *   create  — `new_model_app` tool; requires mode: "form" arg; runs the
 *             association pre-check; computes hiddenValues + parentContext;
 *             schema title is "Create <Endpoint>".
 *
 *   update  — `edit_model_app` tool; requires record_id; pre-fills from
 *             the fetched record; skips the association pre-check;
 *             schema title is "Edit <Singular>".
 */

import { z } from 'zod'

import type { Built, FormPayload } from '#src/mcp/apps/app-payloads.js'
import { FORM_OUTPUT_SCHEMA } from '#src/mcp/apps/app-payloads.js'
import {
  buildAssociationInstructions,
  resolveFormAssociations
} from '#src/mcp/apps/lib/app-form-associations.js'
import { generateAppFormSchema } from '#src/mcp/apps/lib/app-form-schema.js'
import { findRecord } from '#src/mcp/apps/lib/find-record.js'
import { formatFormSummary, withSummary } from '#src/mcp/apps/lib/format-summary.js'
import { appError, derivedOnce, errorMeta, humanize } from '#src/mcp/apps/lib/helpers.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import * as logger from '#src/runtime/logger.js'

import type { AppFormClass } from './app-form-entities.js'
import {
  buildDefaultsFromModel,
  filterEmpty,
  resolveAssociationOptions
} from './app-form-helpers.js'
import type { AppFormSchema, AppModelClass } from './app-shared-entities.js'
import { appView } from './app-view.js'
import { bindAppForm, type BoundAppForm } from './bind-app-form.js'
import type { FormSubmitMode } from './registry.js'
import type { AppDefinition } from './registry.js'

interface PromptClassLike {
  new (args: Record<string, unknown>): { getDefaultFormState(): Record<string, unknown> }
  [key: string]: unknown
}

export interface CreateModelFormAppOptions {
  mode: 'create' | 'update'
  modelClasses: Record<string, AppModelClass>
  formClasses: Record<string, AppFormClass>
  promptClasses?: Record<string, PromptClassLike>
  namespace: string
}

interface BuildContext {
  modelClasses: Record<string, AppModelClass>
  eligible: Record<string, AppModelClass>
  /** The form of an eligible model bound to it, derived once; read, never changed. */
  boundFormOf: (model: string) => BoundAppForm
  /** The form schema of an eligible model, derived once, each caller's own copy. */
  formSchemaOf: (model: string) => AppFormSchema
  modelNames: [string, ...string[]]
  formClasses: Record<string, AppFormClass>
  promptClasses: Record<string, PromptClassLike>
  namespace: string
}

const newView = appView('new-model-app')
const editView = appView('edit-model-app')

export function createModelFormApp(options: CreateModelFormAppOptions): AppDefinition {
  const { mode, modelClasses, formClasses, promptClasses = {}, namespace } = options

  const eligible = Object.fromEntries(
    Object.entries(modelClasses).filter(([name]) => name in formClasses)
  )
  const modelNames = Object.keys(eligible) as [string, ...string[]]

  const boundForms = new Map<string, BoundAppForm>()
  const boundFormOf = (model: string): BoundAppForm => {
    if (!boundForms.has(model)) {
      boundForms.set(model, bindAppForm(formClasses[model]!, eligible[model]!))
    }
    return boundForms.get(model)!
  }

  const ctx: BuildContext = {
    modelClasses,
    eligible,
    boundFormOf,
    formSchemaOf: derivedOnce((model) =>
      generateAppFormSchema(boundFormOf(model), { allModelClasses: eligible })
    ),
    modelNames,
    formClasses,
    promptClasses,
    namespace
  }

  return mode === 'create' ? buildCreateApp(ctx) : buildUpdateApp(ctx)
}

function buildCreateApp(ctx: BuildContext): AppDefinition {
  const {
    modelClasses,
    eligible,
    boundFormOf,
    formSchemaOf,
    modelNames,
    formClasses,
    promptClasses,
    namespace
  } = ctx

  return {
    resourceUri: newView.resourceUri(namespace),
    toolName: 'new_model_app',
    needsAuth: true,
    name: 'New Record',
    description: 'Interactive form for creating a new record',
    // It reads: it opens a form, and the write is the create_model, update_model
    // or collect_form_data call the form makes, each with its own hints.
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    listedWithoutViews: false,
    ui: { prefersBorder: true },

    toolDescription:
      `Open an interactive form for creating a new record. ` +
      `Requires mode: "form" -- do NOT call without it. ` +
      `If the user asks to create a record, call get_prompt_guide first to present creation mode options.\n` +
      `For models with associations, use specialized tools BEFORE opening the form, ` +
      `then pass selected values via prefill.\n` +
      `Available models: ${modelNames.join(', ')}.`,

    toolInputSchema: {
      model: z.enum(modelNames).describe('Model to create'),
      mode: z
        .enum(['form'])
        .optional()
        .describe(
          'Set to "form" to open the interactive form. If omitted, returns creation mode options for the user to choose.'
        ),
      prefill: z
        .record(z.string(), z.string())
        .optional()
        .describe(
          'Pre-filled values for association fields (e.g., { platform_link: "...", content_id: "123" })'
        )
    },
    outputSchema: withSummary(FORM_OUTPUT_SCHEMA),

    async handleToolCall(
      args: Record<string, unknown> = {},
      context: Record<string, unknown> = {}
    ): Promise<ToolResult> {
      const dataLayer = context.dataLayer as DataLayer | undefined
      const formSubmitMode = (context.formSubmitMode as FormSubmitMode | undefined) ?? 'direct'
      const rendersViews = context.rendersViews as boolean | undefined

      const { model, mode: openMode, prefill, ...extraArgs } = args

      if (openMode !== 'form') {
        return {
          content: [
            {
              type: 'text',
              text:
                'Do not call this tool without mode: "form". ' +
                'To start a creation workflow, call get_prompt_guide with the appropriate guide_name. ' +
                'That tool will present the user with creation mode options (Interactive Form, Guided, Quick).'
            }
          ],
          isError: true
        }
      }

      if (!model || !eligible[model as string]) {
        return appError(`Unknown model: ${model}. Available: ${modelNames.join(', ')}`)
      }

      const ModelClass = eligible[model as string]!
      const FormClass = formClasses[model as string]!
      const PromptClass = promptClasses[model as string]
      const prefillArgs: Record<string, unknown> = {
        ...extraArgs,
        ...(prefill as Record<string, unknown>)
      }

      const boundForm = boundFormOf(model as string)

      if (boundForm.associations.length > 0) {
        const { unresolved, hasUnresolvedRequired } = resolveFormAssociations(
          boundForm,
          prefillArgs
        )

        if (hasUnresolvedRequired) {
          // The form is not opened: the model resolves these first, then calls again.
          return appError(
            'Resolve required associations before opening the form. Optional associations can be skipped.',
            {
              status: 'associations_needed',
              model,
              associations: buildAssociationInstructions(unresolved)
            }
          )
        }
      }

      const schema = formSchemaOf(model as string)
      schema.title = `Create ${humanize(ModelClass.api.endpoint)}`

      const defaults: Record<string, unknown> = PromptClass
        ? new PromptClass(prefillArgs).getDefaultFormState()
        : buildDefaultsFromModel(ModelClass, FormClass)
      Object.assign(defaults, filterEmpty(prefillArgs))

      if (dataLayer) {
        await resolveAssociationOptions(schema.fields, dataLayer, defaults)
      }

      const renderedFieldNames = new Set(schema.fields.map((f) => f.name))
      const hiddenValues: Record<string, unknown> = {}
      for (const [key, val] of Object.entries(prefillArgs)) {
        if (!renderedFieldNames.has(key) && val !== undefined && val !== '' && val !== null) {
          hiddenValues[key] = val
        }
      }

      // Parent context uses the full modelClasses map: the parent often has
      // no form of its own (e.g. `domain` parents `subdomain` but isn't
      // authored through this factory).
      const parentContext = await resolveParentContext(
        ModelClass,
        modelClasses,
        hiddenValues,
        defaults,
        dataLayer
      )

      const summary = formatFormSummary({
        toolName: 'new_model_app',
        model: model as string,
        mode: 'create',
        dataTool: 'create_model',
        submitMode: formSubmitMode,
        rendersViews
      })
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          schema,
          defaults,
          mode: 'create',
          submitMode: formSubmitMode,
          ...(Object.keys(hiddenValues).length > 0 && { hiddenValues }),
          ...(parentContext && { parentContext }),
          summary
        } satisfies Built<FormPayload>
      }
    },

    getHtml: newView.getHtml
  }
}

function buildUpdateApp(ctx: BuildContext): AppDefinition {
  const { eligible, formSchemaOf, modelNames, formClasses, promptClasses, namespace } = ctx

  return {
    resourceUri: editView.resourceUri(namespace),
    toolName: 'edit_model_app',
    needsAuth: true,
    name: 'Edit Record',
    description: 'Interactive form for editing an existing record',
    // It reads: it opens a form, and the write is the create_model, update_model
    // or collect_form_data call the form makes, each with its own hints.
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    listedWithoutViews: false,
    ui: { prefersBorder: true },

    toolDescription:
      `Show an interactive form for editing an existing record. ` +
      `The form pre-fills with current values and submits changes via update_model. ` +
      `Use this when the user wants to edit a record interactively. ` +
      `Available models: ${modelNames.join(', ')}.`,

    toolInputSchema: {
      model: z.enum(modelNames).describe('Model to edit'),
      record_id: z.string().describe('ID of the record to edit')
    },
    outputSchema: withSummary(FORM_OUTPUT_SCHEMA),

    async handleToolCall(
      args: Record<string, unknown> = {},
      context: Record<string, unknown> = {}
    ): Promise<ToolResult> {
      const dataLayer = context.dataLayer as DataLayer | undefined
      const formSubmitMode = (context.formSubmitMode as FormSubmitMode | undefined) ?? 'direct'
      const rendersViews = context.rendersViews as boolean | undefined

      const { model, record_id, ...prefillArgs } = args

      if (!model || !eligible[model as string]) {
        return appError(`Unknown model: ${model}. Available: ${modelNames.join(', ')}`)
      }

      const ModelClass = eligible[model as string]!
      const FormClass = formClasses[model as string]!
      const PromptClass = promptClasses[model as string]

      const schema = formSchemaOf(model as string)
      schema.title = `Edit ${humanize(ModelClass.singularName)}`

      let defaults: Record<string, unknown>
      let record: Record<string, unknown> | undefined
      if (record_id && dataLayer) {
        // A failed read fails the call: a blank form would invite a save over values nobody saw.
        record = await findRecord(dataLayer, model as string, record_id as string)
        defaults = record
      } else if (PromptClass) {
        defaults = new PromptClass(prefillArgs).getDefaultFormState()
        Object.assign(defaults, filterEmpty(prefillArgs))
      } else {
        defaults = buildDefaultsFromModel(ModelClass, FormClass)
        Object.assign(defaults, filterEmpty(prefillArgs))
      }

      if (dataLayer) {
        // Options are read from the whole record: a nested association's parent id
        // (`genre_id` for a category under a genre) need not be a field of the form.
        await resolveAssociationOptions(schema.fields, dataLayer, defaults)
      }
      // The form shows, and saves, only the fields it renders.
      if (record) defaults = pickFields(record, ['id', ...schema.fields.map((field) => field.name)])

      const summary = formatFormSummary({
        toolName: 'edit_model_app',
        model: model as string,
        mode: 'update',
        ...(record_id ? { recordId: String(record_id) } : {}),
        dataTool: 'update_model',
        submitMode: formSubmitMode,
        rendersViews
      })
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          schema,
          defaults,
          mode: 'update',
          submitMode: formSubmitMode,
          ...(record_id ? { recordId: String(record_id) } : {}),
          summary
        } satisfies Built<FormPayload>
      }
    },

    getHtml: editView.getHtml
  }
}

/** The values `record` holds for `names`, and none other. */
function pickFields(record: Record<string, unknown>, names: string[]): Record<string, unknown> {
  return Object.fromEntries(
    names.filter((name) => name in record).map((name) => [name, record[name]])
  )
}

/**
 * When the form is for a nested model (e.g. `subdomain` under `domains/`),
 * resolve the parent record so the client can render a context banner
 * (`"Adding subdomain to Software Engineering"`). Returns `null` when the
 * model is standalone, the parent id isn't known, or fetching fails — the
 * banner is a UX nicety, not a hard requirement.
 */
async function resolveParentContext(
  ModelClass: AppModelClass,
  allModelClasses: Record<string, AppModelClass>,
  hiddenValues: Record<string, unknown>,
  defaults: Record<string, unknown>,
  dataLayer?: DataLayer
): Promise<{ parentModel: string; parentId: string; label: string } | null> {
  if (!dataLayer) return null
  const parent = ModelClass.api.parent
  if (!parent) return null
  const parentNames = Array.isArray(parent) ? parent : [parent]
  for (const parentName of parentNames) {
    const parentIdKey = `${parentName}_id`
    const parentIdRaw = hiddenValues[parentIdKey] ?? defaults[parentIdKey]
    if (parentIdRaw === undefined || parentIdRaw === null || parentIdRaw === '') continue
    if (!allModelClasses[parentName]) continue
    try {
      const record = await findRecord(dataLayer, parentName, String(parentIdRaw))
      const labelField = ['name', 'title', 'slug'].find(
        (f) => typeof record[f] === 'string' && (record[f] as string).length > 0
      )
      const label =
        labelField !== undefined ? String(record[labelField]) : `${parentName} #${parentIdRaw}`
      return {
        parentModel: parentName,
        parentId: String(parentIdRaw),
        label
      }
    } catch (err) {
      logger.warn('Failed to resolve parent context for form', {
        service: 'mcp-app',
        parentModel: parentName,
        parentId: String(parentIdRaw),
        ...errorMeta(err)
      })
    }
  }
  return null
}
