// mcp-rune model-domain public surface — `@mcp-rune/mcp-rune/models`.
//
// What a model IS: `BaseModel`, the kinds vocabulary, and the attribute /
// association definition types. `src/models.ts` adds the summary strategies,
// the derived-field resolver and the schema validators, which sit in the
// layers above this one.

export type { ModelData } from './base-model.js'
export { BaseModel } from './base-model.js'
export type {
  KindDescriptor,
  KindOpts,
  KindOptsSource,
  KindRenderHint,
  KnownKind
} from './kinds/index.js'
export {
  getKind,
  kindOptsFrom,
  registerKind,
  resolveInputType,
  UnknownKindError
} from './kinds/index.js'
export type {
  ApiConfig,
  AssociationConfig,
  AttributeDefinition,
  AttributesConfig,
  BelongsToAssociation,
  CompletionConfig,
  EndpointOverrides,
  HasManyAssociation
} from './model-definitions.js'
