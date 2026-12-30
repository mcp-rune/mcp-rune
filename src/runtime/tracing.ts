/**
 * Tracing Service — stable public API over the Langfuse integration.
 *
 * The `integrations/langfuse` module is an anti-corruption facade over the
 * `@langfuse/otel` npm package (not vendored source). The facade earns its
 * place with three jobs: it injects the shared `sanitizers` redaction into
 * every span, turns tracing into a no-op when no key is configured
 * (graceful-disable), and keeps this module's surface stable across the
 * OpenTelemetry/Langfuse major-version churn underneath. See the packaging record.
 *
 * The tracing packages are optional peers, loaded only by `initTracing` with
 * both keys: a deployer who traces installs `@langfuse/otel` `^6.0.0`,
 * `@langfuse/tracing` `^6.0.0` and `@opentelemetry/sdk-node`
 * `>=0.220.0 <0.300.0`.
 *
 * @example
 * import { initTracing, traceToolCall } from '#src/runtime/tracing.js'
 *
 * // Initialize once at startup
 * await initTracing({ publicKey, secretKey, serviceName: 'my-mcp-server' })
 *
 * // Trace tool calls
 * const result = await traceToolCall('find_records', args, () => handler(args))
 */

import * as integration from './integrations/langfuse/index.js'

export interface TracingOptions {
  /** Langfuse public key; tracing stays disabled unless both keys are set. */
  publicKey?: string
  /** Langfuse secret key. */
  secretKey?: string
  serviceName?: string
  version?: string
}

export interface SessionContext {
  sessionId?: string
  metadata?: Record<string, string>
}

export interface TraceContext {
  traceId: string
  spanId: string
  traceFlags: number
}

export interface ToolCallContext {
  sessionId?: string
  traceContext?: TraceContext
}

/**
 * Initialize tracing service
 *
 * Call this once at server startup before handling requests. Resolves
 * `false` when no keys are given; rejects, naming the packages to install,
 * when keys are given and a tracing package is not installed.
 */
export async function initTracing(options: TracingOptions = {}): Promise<boolean> {
  return integration.initialize(options)
}

/** Check if tracing is configured and enabled */
export function isTracingEnabled(): boolean {
  return integration.isConfigured()
}

/**
 * Trace an MCP tool call
 *
 * Wraps a tool handler with tracing. Creates a tool-type observation
 * in the tracing backend. Nested API calls within the handler become
 * child spans automatically.
 */
export async function traceToolCall<T>(
  name: string,
  args: Record<string, unknown>,
  handler: () => Promise<T> | T,
  ctx: ToolCallContext = {}
): Promise<T> {
  return integration.traceToolCall(name, args, handler, ctx)
}

/**
 * Trace an API call
 *
 * Wraps an HTTP call with tracing. When called inside a traceToolCall,
 * it automatically nests as a child span.
 */
export async function traceApiCall<T>(
  method: string,
  url: string,
  handler: () => Promise<T> | T
): Promise<T> {
  return integration.traceApiCall(method, url, handler)
}

/** Trace prompt generation */
export async function tracePromptGeneration<T>(
  name: string,
  handler: () => Promise<T> | T
): Promise<T> {
  return integration.tracePromptGeneration(name, handler)
}

/**
 * Set the attributes traces are grouped by
 *
 * Inside a request scope they tag only that request's traces; outside one,
 * every later trace.
 */
export function setSessionContext(ctx: SessionContext): void {
  integration.setSessionContext(ctx)
}

/**
 * Extract trace context from MCP request metadata
 *
 * Parses W3C traceparent from _meta to link server traces
 * to client-side traces (e.g., LangChain with Langfuse). A well-formed
 * `traceparent` gives the tool's span the client's trace id and parent and
 * marks it sampled; one that is not well formed returns null. Under the
 * default sampler every call is recorded either way; under a parent-based
 * ratio sampler (`parentbased_traceidratio`) a call carrying the header is
 * recorded whatever the ratio; under a plain trace-id ratio sampler
 * (`traceidratio`) the trace id the client names decides. A sampler is set
 * only through `OTEL_TRACES_SAMPLER`, since `initTracing` takes none.
 */
export function extractTraceContext(
  meta: Record<string, unknown> | null | undefined
): TraceContext | null {
  return integration.extractTraceContext(meta)
}

/**
 * Flush pending traces
 *
 * Call before process exit to ensure all traces are sent.
 */
export async function flushTracing(timeout = 5000): Promise<void> {
  return integration.flush(timeout)
}

/**
 * Close tracing service
 *
 * Call on graceful shutdown.
 */
export async function closeTracing(timeout = 5000): Promise<void> {
  return integration.close(timeout)
}
