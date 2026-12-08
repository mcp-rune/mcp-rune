/**
 * The association and completion declarations of a model: the part of
 * `model-definitions.ts` the API conventions read. They live apart because
 * `model-definitions.ts` names a convention in `ApiConfig`; it re-exports
 * every type declared here.
 */

export interface CompletionConfig {
  enabled?: boolean
  provider?: string
  target_model?: string
  search_fields?: string[]
  display_template?: string
  value_field?: string
  [key: string]: unknown
}

export interface BelongsToAssociation {
  target_model: string
  required?: boolean
  description?: string
  endpoint?: string
  autocomplete?: boolean
}

export interface HasManyAssociation {
  target_model: string
  required?: boolean
  many: true
  description?: string
  autocomplete?: boolean
}

export interface AssociationConfig {
  belongsTo?: Record<string, BelongsToAssociation>
  hasMany?: Record<string, HasManyAssociation>
}
