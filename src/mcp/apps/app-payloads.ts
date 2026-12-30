/**
 * What each app tool's result carries, declared once for the two sides that
 * must agree on it: the server, which declares the schema as the tool's
 * `outputSchema` and returns the payload in `structuredContent`, and the
 * view, which reads the payload under the type derived from that schema.
 *
 * Each `*_OUTPUT_SCHEMA` is the JSON Schema the tool declares; `Payload`
 * derives the view's type from it, so a property added to or dropped from a
 * schema changes the type the view compiles against. Where the schema says
 * only "an object" or "an array", `shaped` gives the node the interface its
 * value has, such as the `ListSchema` a table renders from, without adding
 * anything to the schema the tool declares.
 *
 * This file sits in the vocabulary layer (`LAYERS` in `eslint.config.js`),
 * below the apps that build these results and the views that render them, so
 * both import it. A view imports its types only: the schemas stay out of the
 * bundles.
 */

import type { BaseConvention } from '#src/mcp/data-layer/api-conventions/base-convention.js'
import type { JsonSchema } from '#src/mcp/protocol/protocol-definitions.js'

// ─── The shapes a result is made of ─────────────────────────────────────────

/** A column of a list: the find view's table and the selection view's. */
export interface ColumnDefinition {
  name: string
  label: string
  type: string
  sortable: boolean
  enumValues?: string[]
  derived?: { from: string; field: string }
  enumHints?: Record<string, { icon?: string; className?: string }>
  /** Optional format discriminator (e.g. 'URL', 'rating', 'isbn') for formatter narrowing. */
  format?: string
}

/** Field definition for app form schemas */
export interface AppFormFieldDefinition {
  name: string
  label: string
  group: string
  required: boolean
  type: string
  description?: string
  placeholder?: string
  default?: unknown
  /**
   * Model attribute kind ('string', 'integer', 'boolean', 'date', 'datetime', …).
   * Distinct from `type`, which is the HTML widget type. Used by the bidirectional
   * formatter registry to apply parse/format/toInput/fromInput/serialize.
   */
  kind?: string
  options?: Array<{ value: string; label: string; color?: string }>
  /** How many records the backend holds, when `options` carries only some of them. */
  optionsTotal?: number
  /** Why the options could not be read; `options` then carries only the ids the record holds. */
  optionsError?: string
  association?: {
    model: string
    endpoint: string
    labelField: string
    valueField?: string
    convention?: BaseConvention
    nested?: { parentModel: string; childEndpoint: string }
  }
  validation?: Record<string, unknown>
  visibleWhen?: Record<string, unknown>
  enumValues?: string[]
  format?: string
}

/** Detail field definition */
export interface DetailFieldDefinition {
  name: string
  label: string
  type: string
  format?: string
  enumValues?: string[]
  validation?: Record<string, unknown>
  association?: {
    model: string
    endpoint: string
    labelField: string
  }
}

/** Fieldset definition for app form/detail schemas */
export interface AppFormFieldsetDefinition {
  key: string
  title: string
  description: string
  required: boolean
  groups: string[]
}

/** List schema shape */
export interface ListSchema {
  model: string
  title: string
  endpoint: string
  columns: ColumnDefinition[]
  searchFields: string[]
}

/** App form schema shape */
export interface AppFormSchema {
  model: string
  title: string
  fieldsets: AppFormFieldsetDefinition[]
  fields: AppFormFieldDefinition[]
  groupLayouts?: Record<string, unknown>
}

/** Detail schema shape */
export interface DetailSchema {
  model: string
  title: string
  endpoint: string
  fields: DetailFieldDefinition[]
}

/** The page a list result is, as the backend's pagination reports it. */
export interface PagePayload {
  page: number
  per_page: number
  total: number
}

/**
 * A filter a model declares in its search config, as the filter popover and
 * the filter chips read it. The config is the deployer's, so every field is
 * optional and an unknown `type` renders as a text input.
 */
export interface FilterDefinition {
  label?: string
  type?: string
  enumValues?: unknown[]
}

/** The filters a list was read with, by filter name. */
export type FilterValues = Record<string, unknown>

/** One record the show view renders, or why it could not be read. */
export interface ShowRecordPayload {
  data?: Record<string, unknown>
  id?: string | number
  error?: string
}

/**
 * One result the pickers list: its id, the text it is shown by, in a group
 * search the type of entity it is, and the lookup fields shown beside it.
 */
export interface PickResultPayload {
  id: string | number
  display: string
  entityType?: string
  [field: string]: unknown
}

/** A live selection, as the selection view's summary lists it. */
export interface SelectionSummaryPayload {
  selectionId: string
  model: string
  mode: string
  total: number
  createdAt: number
}

/** The parent record a nested create form is opened under. */
export interface ParentContextPayload {
  parentModel: string
  parentId: string
  label: string
}

/** A workflow the panel renders as a card. */
export interface WorkflowPanelEntry {
  /** Stable identifier passed back to `suggest_workflow` on click. */
  name: string
  /** Human-readable card title. */
  title: string
  /** Card body text — truncated client-side at ~120 chars. */
  description: string
  /** Tag list — drives both the visible chips and the category bucket. */
  tags: string[]
  /** When true, render the amber "draft" badge on the card. */
  draftRequired?: boolean
}

// ─── From a schema to the type of its payload ───────────────────────────────

declare const SHAPE: unique symbol

/** A schema node whose value has the shape `T`. */
type Shaped<T> = JsonSchema & { readonly [SHAPE]: T }

/**
 * `schema`, typed as describing a `T`: for a node the schema states only as
 * an object or an array, whose interface the view needs. Returns `schema`
 * itself, so the tool declares exactly what is written.
 */
function shaped<T>(schema: JsonSchema): Shaped<T> {
  return schema as Shaped<T>
}

type TypeNamed<Name> = Name extends 'string'
  ? string
  : Name extends 'number'
    ? number
    : Name extends 'boolean'
      ? boolean
      : Name extends 'null'
        ? null
        : Name extends 'object'
          ? Record<string, unknown>
          : unknown

type ValueOf<S> = S extends { readonly [SHAPE]: infer T }
  ? T
  : S extends { enum: readonly (infer Member)[] }
    ? Member
    : S extends { type: 'array'; items: infer Item }
      ? ValueOf<Item>[]
      : S extends { type: readonly (infer Name)[] }
        ? TypeNamed<Name>
        : S extends { type: infer Name }
          ? TypeNamed<Name>
          : unknown

/**
 * The payload an output schema describes: each property under the type its
 * schema states, required when the schema's `required` names it.
 */
export type Payload<S extends { properties: object; required: readonly string[] }> = {
  -readonly [K in keyof S['properties'] & S['required'][number]]: ValueOf<S['properties'][K]>
} & {
  -readonly [K in Exclude<keyof S['properties'], S['required'][number]>]?: ValueOf<
    S['properties'][K]
  >
}

/**
 * A payload as an app tool returns it: with the `summary` its `content`
 * opens with, which `withSummary` declares on the schema.
 */
export type WithSummary<P> = P & { summary: string }

// ─── The result of each app tool ────────────────────────────────────────────

/** The page of records the find view shows, with the columns and the filters it offers. */
export const FIND_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    schema: shaped<ListSchema>({ type: 'object', description: 'The columns the table shows' }),
    records: {
      type: 'array',
      items: { type: 'object' },
      description: "Each record's id and the values of the columns shown"
    },
    pagination: shaped<PagePayload>({
      type: 'object',
      description: 'The page shown, the page size and the total'
    }),
    query: { type: ['string', 'null'] },
    activeFilters: shaped<FilterValues>({ type: 'object' }),
    filterDefinitions: shaped<Record<string, FilterDefinition>>({ type: 'object' })
  },
  required: ['schema', 'records', 'pagination']
} as const satisfies JsonSchema
export type FindPayload = Payload<typeof FIND_OUTPUT_SCHEMA>

/** The detail cards the show view renders: each record read, or why it could not be. */
export const SHOW_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    schema: shaped<DetailSchema>({ type: 'object', description: 'The fields each card shows' }),
    records: shaped<ShowRecordPayload[]>({
      type: 'array',
      items: { type: 'object' },
      description: 'Each record as `{ data }`, or `{ id, error }` when it could not be read'
    }),
    cappedMessage: { type: 'string' }
  },
  required: ['schema', 'records']
} as const satisfies JsonSchema
export type ShowPayload = Payload<typeof SHOW_OUTPUT_SCHEMA>

/** What the picker shows: one model's or one search group's results for the query. */
export const PICK_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    model: { type: 'string' },
    searchFields: { type: 'array', items: { type: 'string' } },
    group: { type: 'string' },
    groupLabel: { type: 'string' },
    typeField: { type: 'string' },
    typeToModel: shaped<Record<string, string>>({ type: 'object' }),
    results: shaped<PickResultPayload[]>({
      type: 'array',
      items: { type: 'object' },
      description: "Each result's id and the text it is shown by"
    }),
    query: { type: 'string' },
    limit: { type: 'number' }
  },
  required: ['results', 'query', 'limit']
} as const satisfies JsonSchema
export type PickPayload = Payload<typeof PICK_OUTPUT_SCHEMA>

/** What the multi-picker lists: the first records of the model, and how many it holds. */
export const MULTI_PICK_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    model: { type: 'string' },
    records: shaped<PickResultPayload[]>({
      type: 'array',
      items: { type: 'object' },
      description: "Each record's id and the text it is shown by"
    }),
    total: { type: 'number' }
  },
  required: ['model', 'records', 'total']
} as const satisfies JsonSchema
export type MultiPickPayload = Payload<typeof MULTI_PICK_OUTPUT_SCHEMA>

/**
 * What the selection view shows: every live selection (`summary`), that the
 * selection asked for is gone (`empty`), the filters of a filter-mode selection
 * (`filter`), or the first page of an ids-mode selection's records (`ids`).
 */
export const VIEW_SELECTION_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    view: { type: 'string', enum: ['summary', 'empty', 'filter', 'ids'] },
    selections: shaped<SelectionSummaryPayload[]>({ type: 'array', items: { type: 'object' } }),
    selectionId: { type: 'string' },
    model: { type: 'string' },
    schema: shaped<ListSchema>({ type: 'object' }),
    filterDefinitions: shaped<Record<string, FilterDefinition>>({ type: 'object' }),
    filters: shaped<FilterValues>({ type: 'object' }),
    query: { type: ['string', 'null'] },
    records: { type: 'array', items: { type: 'object' } },
    errors: shaped<Record<string, string>>({ type: 'object' }),
    total: { type: 'number' },
    createdAt: { type: 'number' }
  },
  required: ['view']
} as const satisfies JsonSchema
export type ViewSelectionPayload = Payload<typeof VIEW_SELECTION_OUTPUT_SCHEMA>

/** The workflows the panel renders as cards. */
export const WORKFLOW_PANEL_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    workflows: shaped<WorkflowPanelEntry[]>({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          draftRequired: { type: 'boolean' }
        },
        required: ['name', 'title']
      }
    })
  },
  required: ['workflows']
} as const satisfies JsonSchema
export type WorkflowPanelPayload = Payload<typeof WORKFLOW_PANEL_OUTPUT_SCHEMA>

/** The form a form view renders, the values it opens with, and how it submits. */
export const FORM_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    schema: shaped<AppFormSchema>({
      type: 'object',
      description: 'The fields and fieldsets the form renders'
    }),
    defaults: { type: 'object', description: 'The value each field opens with' },
    mode: { type: 'string', enum: ['create', 'update'] },
    submitMode: { type: 'string', enum: ['direct', 'collect'] },
    recordId: { type: 'string' },
    hiddenValues: { type: 'object' },
    parentContext: shaped<ParentContextPayload>({ type: 'object' })
  },
  required: ['schema', 'defaults', 'mode', 'submitMode']
} as const satisfies JsonSchema
export type FormPayload = Payload<typeof FORM_OUTPUT_SCHEMA>
