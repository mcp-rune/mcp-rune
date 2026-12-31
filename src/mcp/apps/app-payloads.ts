/**
 * What each app tool's result carries: the schema the server declares as the
 * tool's `outputSchema`, and the type the view reads `structuredContent`
 * under. How far the two are one declaration, exactly:
 *
 * - **What a schema states is the view's type.** `Payload` derives the type
 *   from each `*_OUTPUT_SCHEMA`: a property's name, its type and whether it
 *   is required, and for an object the schema spells out, such as a workflow
 *   of the panel, the same of each property inside it. A property added to,
 *   dropped from or retyped in a schema changes the type the view compiles
 *   against, so the two cannot differ.
 * - **What a schema states only as "an object" or "an array" has its
 *   interface beside it**, given to the node by `shaped`: the `ListSchema` a
 *   table renders from, the records of a picker. The schema says nothing of
 *   such a node's properties, so nothing of it can differ from the
 *   interface but its kind, and `shaped` refuses an array interface on an
 *   object node and the reverse. The interface is TypeScript's alone: no
 *   host is promised it, and nothing checks a result against it at run time.
 * - **A handler is held to the type its view reads** by writing its payload
 *   `satisfies Built<...>`: a property the schema does not state, or a value
 *   that is not of the interface, does not compile. Two properties are
 *   outside that check, named where the handler writes `Built<P, '...'>`:
 *   `filterDefinitions`, which is the deployer's search config as declared,
 *   and a pick's `results`, whose entity type is whatever the backend
 *   holds. For those the interface is the view's reading, and the view
 *   journeys of `bundled-views.spec.ts` are what hold it.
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
  id: unknown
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

// ─── From a schema to the type of its payload ───────────────────────────────

declare const SHAPE: unique symbol

/** A schema node whose value has the shape `T`. */
type Shaped<T> = JsonSchema & { readonly [SHAPE]: T }

/**
 * `schema`, typed as describing a `T`: for a node the schema states only as
 * an object or an array, whose interface the view needs. Returns `schema`
 * itself, so the tool declares exactly what is written.
 */
function shaped<T>(schema: JsonSchema & { type: NodeTypeOf<T> }): Shaped<T> {
  return schema as Shaped<T>
}

/** The `type` a schema node states for a `T`: a list is an array, anything else `shaped` is used for an object. */
type NodeTypeOf<T> = T extends readonly unknown[] ? 'array' : 'object'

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
      : S extends { type: 'object'; properties: object; required: readonly string[] }
        ? Payload<S>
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

/**
 * A payload as its handler builds it: what the handler writes `satisfies`
 * against, so the compiler holds the result it returns to the type its view
 * reads. `Loose` names the properties the handler passes on as the
 * deployer's configuration or the backend holds them, typed `unknown`
 * there, which the compiler therefore cannot hold: the view's interface for
 * one of those is the view's reading of it, and the view journeys hold it.
 */
export type Built<P, Loose extends keyof P = never> = WithSummary<
  Omit<P, Loose> & { [K in keyof Pick<P, Loose>]: unknown }
>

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
    workflows: {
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
    }
  },
  required: ['workflows']
} as const satisfies JsonSchema
export type WorkflowPanelPayload = Payload<typeof WORKFLOW_PANEL_OUTPUT_SCHEMA>
/** A workflow as the panel's result carries it: what the schema states of it, and no more. */
export type WorkflowCardPayload = WorkflowPanelPayload['workflows'][number]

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
