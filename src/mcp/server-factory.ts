/**
 * MCP Server Factory
 *
 * Creates configured McpServer instances with standard handler registration.
 * Used by both stdio and HTTP transports to ensure consistent behavior.
 *
 * The server is built and its handlers registered through the protocol seam
 * (`src/mcp/protocol/index.ts`), whose typed functions pair each handler with
 * the request it answers: tools validate their inputs against their Zod
 * schemas, and the prompt and completion handlers are set below the SDK's
 * high-level API, after declaring their capabilities.
 *
 * MCP Apps (tools + resources) are registered by the `AppRegistry` through
 * the same seam.
 * App tools get their `DataLayer` from `toolRegistry.createDataLayer`, so the
 * data layer configured on the `ToolRegistry` serves tools and apps alike.
 */

import type { AppDefinition, AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type {
  ContextKey,
  ToolFlowExtension,
  ToolFlowExtensionContext,
  ToolFlowExtensionMap
} from '#src/mcp/extensions/tool-flow.js'
import type { PromptRegistry } from '#src/mcp/prompts/prompt-registry.js'
import {
  createProtocolServer,
  declarePromptCapabilities,
  onClientInitialized,
  setCompletionHandler,
  setGetPromptHandler,
  setListPromptsHandler
} from '#src/mcp/protocol/index.js'
import type { McpServerHandle } from '#src/mcp/protocol/protocol-definitions.js'
import { formatReport } from '#src/mcp/schema/format-report.js'
import { SchemaValidationError } from '#src/mcp/schema/schema-validation-error.js'
import type { Issue, ModelClassLike } from '#src/mcp/schema/types.js'
import { validateRegistries } from '#src/mcp/schema/validate-registries.js'
import type { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { setMcpClientContext } from '#src/runtime/error-tracking.js'
import * as logger from '#src/runtime/logger.js'
import { setSessionContext } from '#src/runtime/tracing.js'

interface CreateServerConfig {
  name: string
  version: string
  sessionId: string
  transport: string
  toolRegistry: ToolRegistry
  promptRegistry?: PromptRegistry
  appRegistry?: AppRegistry
  /**
   * Opt-in tool-flow extensions. Applied before app tools are registered on
   * the underlying McpServer; capabilities are validated at boot. See
   * `docs/guides/extensions.md`.
   */
  toolFlowExtensions?: ToolFlowExtensionMap
  getAccessToken: () => Promise<string>
  /**
   * The caller the app stores partition selections and collected form data
   * by, for a transport that authenticates callers itself. `HttpServer` needs
   * none: the principal a request authenticated as is bound to the request
   * scope and wins over this one. Absent in token mode and over stdio, where
   * one caller is served.
   */
  principal?: string
  /**
   * Boot-validation policy. `'throw'` (default) runs `validateRegistries`
   * over the tool registry's models and the prompt registry's model-bound
   * classes, raising `SchemaValidationError` on any error-level issue;
   * `'warn'` logs the report and continues; `'off'` skips validation.
   * Form declarations validate in `createDefaultAppRegistry`, where they
   * live — an `AppRegistry` holds built apps, not form classes.
   */
  validate?: 'throw' | 'warn' | 'off'
}

function unroutedSearchGroups(
  appRegistry: AppRegistry | undefined,
  toolRegistry: ToolRegistry
): Issue[] {
  const routed = new Set(toolRegistry.searchGroupNames ?? [])
  return Object.entries(appRegistry?.getSearchGroups?.() ?? {}).flatMap(([toolName, groups]) =>
    groups
      .filter((group) => !routed.has(group))
      .map((group) => ({
        level: 'error' as const,
        scope: 'app' as const,
        model: toolName,
        attribute: group,
        message: `${toolName} searches group "${group}", which the ToolRegistry does not route`,
        hint: `declare "${group}" in the searchGroups option of the ToolRegistry`
      }))
  )
}

/** Create an McpServer with standard handler registration */
export function createServer({
  name,
  version,
  sessionId,
  transport,
  toolRegistry,
  promptRegistry,
  appRegistry,
  toolFlowExtensions,
  getAccessToken,
  principal,
  validate = 'throw'
}: CreateServerConfig): McpServerHandle {
  const mcpServer = createProtocolServer({ name, version })
  const logContext: Record<string, unknown> = { service: name }

  if (validate !== 'off') {
    const report = validateRegistries({
      models: (toolRegistry.models ?? {}) as Record<string, ModelClassLike>,
      ...(promptRegistry?.getModelBoundClasses
        ? { prompts: promptRegistry.getModelBoundClasses() }
        : {})
    })
    report.errors.push(...unroutedSearchGroups(appRegistry, toolRegistry))
    if (report.errors.length > 0) {
      if (validate === 'warn') {
        logger.warn(formatReport(report), logContext)
      } else {
        throw new SchemaValidationError(report)
      }
    } else if (report.warnings.length > 0) {
      logger.warn(formatReport(report), logContext)
    }
  }

  // ============================================================================
  // TOOL-FLOW EXTENSIONS (must run before app tool registration)
  // ============================================================================

  const extraContext: Record<string, unknown> = {}

  if (toolFlowExtensions && Object.keys(toolFlowExtensions).length > 0) {
    if (!appRegistry) {
      throw new Error(
        'createServer: toolFlowExtensions require an appRegistry. ' +
          'Either remove the extensions or provide an AppRegistry.'
      )
    }
    applyToolFlowExtensions(toolFlowExtensions, appRegistry, extraContext, name)
  }

  // ============================================================================
  // TOOL REGISTRATION
  // ============================================================================

  // Inject app tool names into server context for dynamic exclusion in workflow renderer
  if (appRegistry) {
    toolRegistry.serverContext.appToolNames = appRegistry.getToolNames()
  }

  toolRegistry.registerTools(mcpServer, {
    getAccessToken,
    logContext
  })

  // ============================================================================
  // MCP APPS (tools + resources)
  // ============================================================================

  if (appRegistry) {
    appRegistry.registerTools(mcpServer, {
      createDataLayer: () => toolRegistry.createDataLayer(getAccessToken),
      ...(principal !== undefined && { principal }),
      extraContext
    })
    appRegistry.registerResources(mcpServer)
  }

  // ============================================================================
  // PROMPT HANDLERS (on underlying server -- needs custom list augmentation)
  // ============================================================================

  if (promptRegistry) {
    declarePromptCapabilities(mcpServer)

    setListPromptsHandler(mcpServer, async () => {
      const prompts = promptRegistry.getDefinitions()
      logger.info('ListPromptsRequestSchema handler invoked', {
        ...logContext,
        service: 'mcp-prompts',
        handler: 'ListPromptsRequestSchema',
        promptCount: prompts.length
      })
      return { prompts }
    })

    setGetPromptHandler(
      mcpServer,
      async ({ name: promptName, arguments: args }) => {
        logger.info('GetPromptRequestSchema handler invoked', {
          ...logContext,
          service: 'mcp-prompts',
          handler: 'GetPromptRequestSchema',
          prompt: promptName
        })
        return promptRegistry.getPrompt(promptName, args)
      },
      (promptName) => promptRegistry.getPromptClass(promptName) !== null
    )
  }

  // ============================================================================
  // COMPLETION HANDLERS (on underlying server -- custom logic)
  // ============================================================================

  if (promptRegistry) {
    setCompletionHandler(mcpServer, async ({ ref, argument }) => {
      logger.info('CompleteRequestSchema handler invoked', {
        ...logContext,
        service: 'mcp-prompts',
        handler: 'CompleteRequestSchema',
        refType: ref?.type,
        refName: ref?.name,
        argumentName: argument?.name
      })

      // Only handle prompt references
      if (ref?.type !== 'ref/prompt') {
        return { completion: { values: [], hasMore: false } }
      }

      const promptClass = promptRegistry.getPromptClass(ref.name!)
      if (!promptClass) {
        return { completion: { values: [], hasMore: false } }
      }

      const fieldName = argument?.name
      const fieldDef = fieldName ? promptClass.fieldDefinitions?.[fieldName] : undefined

      if (!fieldDef?.completion?.enabled) {
        return { completion: { values: [], hasMore: false } }
      }

      // Handle enum-based completion
      if (fieldDef.enumValues && Array.isArray(fieldDef.enumValues)) {
        const query = (argument?.value || '').toLowerCase()
        const filtered = fieldDef.enumValues.filter((v) => v.toLowerCase().includes(query))
        return {
          completion: { values: filtered, total: filtered.length, hasMore: false }
        }
      }

      return { completion: { values: [], hasMore: false } }
    })
  }

  // ============================================================================
  // CLIENT IDENTIFICATION (after MCP handshake completes)
  // ============================================================================

  onClientInitialized(mcpServer, (client) => {
    const clientCapabilities = client.capabilities

    const clientName = client.name ?? 'unknown'
    const clientVer = client.version ?? 'unknown'

    // Enrich logContext — all tool handlers that spread logContext automatically pick these up
    logContext.clientName = clientName
    logContext.clientVersion = clientVer
    logContext.transport = transport

    logger.info('Client connected', {
      ...logContext,
      sessionId,
      capabilities: {
        sampling: !!clientCapabilities?.sampling,
        roots: !!clientCapabilities?.roots,
        rootsListChanged: !!clientCapabilities?.roots?.listChanged,
        experimental: clientCapabilities?.experimental
          ? Object.keys(clientCapabilities.experimental)
          : []
      }
    })

    setMcpClientContext({ name: clientName, version: clientVer, transport })
    setSessionContext({
      sessionId,
      metadata: { transport, clientName, clientVersion: clientVer }
    })
  })

  return mcpServer
}

/**
 * Validate + apply each tool-flow extension. The context exposes a narrow
 * surface (`registerTool`, `getApp`, `setFormSubmitMode`, `provideContext`)
 * mirroring the `HttpExtensionContext` design — extensions cannot reach the
 * raw `AppRegistry` or `McpServer`.
 */
function applyToolFlowExtensions(
  extensions: ToolFlowExtensionMap,
  appRegistry: AppRegistry,
  extraContext: Record<string, unknown>,
  mcpName: string
): void {
  // Tracks which extension contributed each context key name, for collision
  // diagnostics. Mirrors `_toolOwners` / `_mixinMethodOwners` on ToolRegistry.
  const contextKeyOwners = new Map<string, string>()

  for (const [name, extension] of Object.entries(extensions) as Array<
    [string, ToolFlowExtension]
  >) {
    const ctx: ToolFlowExtensionContext = {
      name,
      mcpName,
      registerTool(app: AppDefinition): void {
        appRegistry.registerApp(app)
      },
      getApp(toolName: string): AppDefinition | undefined {
        return appRegistry.getApp(toolName)
      },
      setFormSubmitMode(mode): void {
        appRegistry.setFormSubmitMode(mode)
      },
      provideContext<T>(key: ContextKey<T>, value: T): void {
        const existingOwner = contextKeyOwners.get(key.name)
        if (existingOwner !== undefined) {
          throw new Error(
            `ToolFlowExtension "${name}" attempted to provide context key "${key.name}", ` +
              `which is already provided by "${existingOwner}". Context key names must be ` +
              `globally unique across all tool-flow extensions.`
          )
        }
        contextKeyOwners.set(key.name, name)
        extraContext[key.name] = value
      },
      logger
    }

    // register() must be synchronous. `createServer` is synchronous and
    // registers app tools immediately after, so any tool a `register()` added
    // after its first `await` would land in the app Map too late to reach the
    // McpServer — a silent drop. Forbid the async form outright rather than
    // fire-and-forget its Promise.
    const result = extension.register(ctx) as unknown
    if (result instanceof Promise) {
      throw new Error(
        `Tool-flow extension "${name}" returned a Promise from register(). register() must be ` +
          `synchronous — do async setup before createServer() and pass the results in via the ` +
          `extension's options.`
      )
    }

    logger.info(`Tool-flow extension "${name}" registered`, {
      service: mcpName,
      extensionName: name
    })
  }
}
