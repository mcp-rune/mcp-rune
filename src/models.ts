// mcp-rune/models — model-domain layer public surface
export * from './mcp/analysis-layer/summary-strategies/index.js'
export type { ModelWithDerivedAttrs } from './mcp/model-layer/derived-fields.js'
export { resolveDerivedFields } from './mcp/model-layer/derived-fields.js'
export {
  validateAssociation,
  validateAttributeDefinition,
  validateModelClass
} from './mcp/model-layer/model-validator.js'
export * from './mcp/models/index.js'
export type {
  Issue,
  IssueLevel,
  IssueScope,
  RegistriesInput,
  ValidationReport
} from './mcp/schema/index.js'
export { formatReport, SchemaValidationError, validateRegistries } from './mcp/schema/index.js'
