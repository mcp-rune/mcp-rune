/**
 * Shared type definitions for MCP App modules.
 *
 * These extend the base model types with app-specific properties
 * (display visibility, derived fields, etc.) that the base model
 * layer does not know about.
 */

import type { BaseConvention } from '#src/mcp/data-layer/api-conventions/base-convention.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type {
  ApiConfig,
  AssociationConfig,
  AttributeDefinition
} from '#src/mcp/models/model-definitions.js'

import type { AppFormDataStore } from './app-form-data-store.js'
import type { SelectionStore } from './selection-store.js'

// The shapes an app result carries are declared with the results, where the
// views read them too.
export type {
  AppFormFieldDefinition,
  AppFormFieldsetDefinition,
  AppFormSchema,
  ColumnDefinition,
  DetailFieldDefinition,
  DetailSchema,
  ListSchema
} from '#src/mcp/apps/app-payloads.js'

/**
 * Attribute definition as seen by MCP Apps. Alias of the canonical
 * `AttributeDefinition` so app schema generators and the model layer share
 * one shape — any field that needs to be visible to apps belongs on
 * `AttributeDefinition`.
 */
export type AppAttributeDefinition = AttributeDefinition

/**
 * Model class interface as seen by MCP Apps. Aligned with the static shape
 * of `BaseModel` so that `typeof MyModel` (a `BaseModel` subclass) is
 * directly assignable without an explicit cast.
 */
export interface AppModelClass {
  new (data?: Record<string, unknown>): AppModelInstance
  singularName: string
  attributes: Record<string, AttributeDefinition>
  associations?: AssociationConfig
  /**
   * Opt-in extension configs, keyed by extension name. Apps read search
   * config via `getSearchConfig(ModelClass)` from the search extension —
   * no direct `.search.*` access.
   */
  extensions?: Record<string, unknown>
  api: ApiConfig & { convention?: BaseConvention }
  defaultColumns?: string[]
  description?: string
}

export interface AppModelInstance {
  data: Record<string, unknown>
  id?: string | number
  displayValue: string
  lookupFields: Record<string, unknown>
}

/** Context passed to handleToolCall by AppRegistry */
export interface AppToolContext {
  dataLayer?: DataLayer
  selectionStore?: SelectionStore
  formDataStore?: AppFormDataStore
  /** The caller the stores partition by; absent in token mode and over stdio. */
  principal?: string
  /** Whether the host renders views; absent when it is not known (the apps record). */
  rendersViews?: boolean
}
