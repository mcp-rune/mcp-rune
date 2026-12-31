/**
 * Shared helpers for the new_model_app and edit_model_app factories.
 *
 * Both apps render the same form schema, fetch association options from the
 * API at form-open time, and merge prefill values onto defaults. Only the
 * mode-specific concerns (mode gate + parent-context banner for new; record
 * fetch for edit) stay in each factory.
 */

import { encodeIdPath } from '#src/core/id-path.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'

import type { AppFormFieldDefinition, AppModelClass } from './app-shared-entities.js'

/** The options a form offers for one association field, at most. */
const OPTIONS_PER_FIELD = 200

/**
 * The options a form offers in all, at most: its association fields share
 * them evenly, each up to `OPTIONS_PER_FIELD`, so a form with up to five
 * associations offers each its 200 and a form with more stays a payload a
 * host renders (the apps record). A field whose backend holds more says so
 * (`optionsTotal`).
 */
const OPTIONS_PER_FORM = 1000

/**
 * Fetch association options from the API for fields that declare associations,
 * at most `OPTIONS_PER_FORM` in all, shared evenly between the fields.
 * Mutates the fields array in place, adding `options` to association fields,
 * `optionsTotal` when the backend holds more than the form offers, and
 * `optionsError` when they could not be read: an empty select alone would say
 * that no record exists. The ids the record already holds are always offered,
 * read or not, since a save writes back only what the form can show.
 */
export async function resolveAssociationOptions(
  fields: AppFormFieldDefinition[],
  dataLayer: DataLayer,
  defaults: Record<string, unknown> = {}
): Promise<void> {
  const associations = fields.filter((field) => field.association).length
  const perField = Math.min(
    OPTIONS_PER_FIELD,
    Math.max(1, Math.floor(OPTIONS_PER_FORM / Math.max(1, associations)))
  )
  await Promise.all(
    fields.map(async (field) => {
      if (!field.association) return
      try {
        await resolveOptions(field, field.association, dataLayer, defaults, perField)
      } catch (err) {
        field.options = []
        field.optionsError = (err as Error).message
      }
      field.options = [...unreadStoredOptions(field, defaults), ...(field.options ?? [])]
    })
  )
}

/** An option for each id the record holds that the options read did not include. */
function unreadStoredOptions(
  field: AppFormFieldDefinition,
  defaults: Record<string, unknown>
): NonNullable<AppFormFieldDefinition['options']> {
  const offered = new Set(field.options?.map((option) => option.value))
  return [defaults[field.name] ?? []]
    .flat()
    .map(String)
    .filter((id) => id !== '' && !offered.has(id))
    .map((id) => ({ value: id, label: `ID: ${id}` }))
}

async function resolveOptions(
  field: AppFormFieldDefinition,
  association: NonNullable<AppFormFieldDefinition['association']>,
  dataLayer: DataLayer,
  defaults: Record<string, unknown>,
  perPage: number
): Promise<void> {
  const { nested, valueField = 'id', labelField } = association
  const target = dataLayer.models[association.model]
  let endpoint = association.endpoint

  if (nested) {
    const parent = dataLayer.models[nested.parentModel]
    if (!parent) throw new Error(`the parent model "${nested.parentModel}" is not registered`)
    const parentValue = defaults[`${nested.parentModel}_id`]
    if (!parentValue) throw new Error(`${nested.parentModel}_id has no value`)
    endpoint = dataLayer.endpointResolver.applyNamespace(
      parent,
      `${endpoint}/${encodeIdPath(String(parentValue))}/${nested.childEndpoint}`
    )
  } else if (target) {
    endpoint = dataLayer.endpointResolver.resolveCollection({
      model: association.model,
      modelConfig: target
    })
  }

  const convention = association.convention ?? target?.api.convention ?? dataLayer.defaultConvention
  const page = { page: 1, perPage }
  const data = await dataLayer.dispatch(
    'GET',
    endpoint,
    undefined,
    convention.serializeListParams(page)
  )
  const { records, pagination } = convention.normalizeListResponse(data, page)

  field.options = records.map((record) => ({
    value: String(record[valueField] || record.id),
    label: String(record[labelField] || record.name || `ID: ${record.id}`),
    ...(record.color ? { color: String(record.color) } : {})
  }))
  if (pagination.total > records.length) field.optionsTotal = pagination.total
}

/**
 * Build default values from model attributes for fields in the form.
 * Used when no PromptClass is available.
 */
export function buildDefaultsFromModel(
  ModelClass: AppModelClass,
  FormClass: { fields?: string[]; [key: string]: unknown }
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  const fieldNames = FormClass?.fields || []
  for (const name of fieldNames) {
    const attr = ModelClass.attributes[name]
    if (attr?.default !== undefined) {
      defaults[name] = attr.default
    }
  }
  return defaults
}

/** Filter out null/undefined/empty-string values from an object */
export function filterEmpty(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(obj)) {
    if (val !== null && val !== undefined && val !== '') {
      result[key] = val
    }
  }
  return result
}
