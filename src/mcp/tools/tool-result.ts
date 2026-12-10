import type { ToolResult } from '#src/mcp/protocol/protocol-definitions.js'

export { isInputRequiredResult } from '#src/mcp/protocol/index.js'
export type {
  AudioContent,
  BlobResourceContents,
  ContentAnnotations,
  ElicitationBooleanField,
  ElicitationField,
  ElicitationMode,
  ElicitationMultiSelectField,
  ElicitationNumberField,
  ElicitationResponse,
  ElicitationSchema,
  ElicitationSingleSelectField,
  ElicitationStringField,
  EmbeddedResource,
  FormElicitationRequest,
  Icon,
  ImageContent,
  InputRequest,
  InputRequests,
  InputRequiredResult,
  JsonSchema,
  JsonValue,
  LoggingLevel,
  LoggingMessageNotification,
  ProgressNotification,
  ResourceLink,
  TextContent,
  TextResourceContents,
  ToolAnnotations,
  ToolCallResult,
  ToolContent,
  ToolNotification,
  ToolResult,
  UrlElicitationRequest
} from '#src/mcp/protocol/protocol-definitions.js'

export function textResult(text: string, meta?: Record<string, unknown>): ToolResult {
  const result: ToolResult = { content: [{ type: 'text', text }] }
  if (meta) result._meta = meta
  return result
}

export function textError(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}
