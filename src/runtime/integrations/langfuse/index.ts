/**
 * Langfuse Tracing Vendor Implementation
 *
 * Provides Langfuse-specific initialization and configuration.
 * This module should only be imported by src/runtime/tracing.ts
 *
 * @see https://langfuse.com/docs/observability/sdk/typescript/instrumentation
 */

import type { LangfuseSpanProcessor } from '@langfuse/otel'
import type { NodeSDK } from '@opentelemetry/sdk-node'

import * as logger from '../../logger.js'
import { importOptionalPackage } from '../optional-package.js'
import { setTracingApi } from './mcp-integration.js'

// Re-export MCP-specific tracing functions
export {
  extractTraceContext,
  setSessionContext,
  traceApiCall,
  tracePromptGeneration,
  traceToolCall
} from './mcp-integration.js'

interface LangfuseOptions {
  publicKey?: string
  secretKey?: string
  serviceName?: string
  version?: string
}

// `@opentelemetry/sdk-node` 0.300 and later need `@opentelemetry/api` 1.10,
// which the OpenTelemetry 2.x packages `@langfuse/otel` peers on do not
// accept, so an unpinned install of the three fails to resolve.
const TRACING_INSTALL = ['@langfuse/otel', '@langfuse/tracing', '"@opentelemetry/sdk-node@<0.300"']

function loadTracingPackages() {
  return Promise.all([
    importOptionalPackage(
      '@langfuse/otel',
      'Tracing',
      TRACING_INSTALL,
      () => import('@langfuse/otel')
    ),
    importOptionalPackage(
      '@langfuse/tracing',
      'Tracing',
      TRACING_INSTALL,
      () => import('@langfuse/tracing')
    ),
    importOptionalPackage(
      '@opentelemetry/sdk-node',
      'Tracing',
      TRACING_INSTALL,
      () => import('@opentelemetry/sdk-node')
    )
  ])
}

let sdk: NodeSDK | null = null
let spanProcessor: LangfuseSpanProcessor | null = null
let _initialized = false

/** Check if Langfuse is configured and initialized */
export function isConfigured(): boolean {
  return _initialized
}

/**
 * Initialize Langfuse with OpenTelemetry SDK.
 * All config values come from the caller — no process.env reads (except VITEST).
 *
 * Note: The Langfuse SDK reads LANGFUSE_PUBLIC_KEY/SECRET_KEY from process.env
 * internally. We set them here so the SDK picks them up. This is the only
 * acceptable place to write to process.env — it's an SDK requirement, not a fallback.
 *
 * The tracing packages are imported only when both keys are given; when one
 * is not installed, this rejects with an error naming the packages to install.
 */
export async function initialize({
  publicKey,
  secretKey,
  serviceName,
  version
}: LangfuseOptions = {}): Promise<boolean> {
  if (!publicKey || !secretKey) {
    if (!process.env.VITEST) {
      logger.warn('Langfuse keys not provided, tracing disabled', {
        service: 'langfuse'
      })
    }
    _initialized = false
    setTracingApi(null)
    return false
  }

  const [otel, tracingApi, sdkNode] = await loadTracingPackages()

  // Set env vars for the Langfuse SDK (SDK requirement)
  process.env.LANGFUSE_PUBLIC_KEY = publicKey
  process.env.LANGFUSE_SECRET_KEY = secretKey

  spanProcessor = new otel.LangfuseSpanProcessor()

  sdk = new sdkNode.NodeSDK({
    serviceName: `${serviceName}@${version}`,
    spanProcessors: [spanProcessor]
  })

  sdk.start()
  _initialized = true
  setTracingApi(tracingApi)

  logger.info(`Initialized for ${serviceName}@${version}`, {
    service: 'langfuse',
    serviceName,
    version
  })

  return true
}

/** Flush pending traces (call before process exit) */
export async function flush(_timeout = 5000): Promise<void> {
  if (!spanProcessor) return
  await spanProcessor.forceFlush()
}

/** Close Langfuse SDK (call on shutdown) */
export async function close(_timeout = 5000): Promise<void> {
  if (!sdk) return
  await sdk.shutdown()
  sdk = null
  spanProcessor = null
  setTracingApi(null)
}
