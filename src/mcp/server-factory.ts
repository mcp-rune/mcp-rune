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
 * the same seam, told by `client.rendersViews` whether the host renders
 * their views.
 * App tools get their `DataLayer` from `toolRegistry.createDataLayer`, so the
 * data layer configured on the `ToolRegistry` serves tools and apps alike.
 *
 * Given `grantedScopes`, the server is built for one caller: it holds only
 * the tools, prompts and apps those scopes satisfy, and anything else is
 * answered as a name it does not know.
 *
 * `HttpServer` calls it once per request and `StdioServer` once per
 * connection. Boot validation and the tool-flow extensions run once per set
 * of registries and are remembered, so a per-request build only registers
 * the prepared definitions; a server that state must outlive keeps it by
 * principal and handle (ADR 0021), never on the built server.
 */

import type { AppDefinition, AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type {
  ContextKey,
  ToolFlowExtension,
  ToolFlowExtensionContext,
  ToolFlowExtensionMap
} from '#src/mcp/extensions/tool-flow.js'
import {
  missingRequiredArguments,
  type PromptRegistry,
  promptsGrantedBy
} from '#src/mcp/prompts/prompt-registry.js'
import {
  createProtocolServer,
  declareLoggingCapability,
  declarePromptCapabilities,
  setCompletionHandler,
  setGetPromptHandler,
  setListPromptsHandler
} from '#src/mcp/protocol/index.js'
import type {
  CacheHint,
  ClientIdentity,
  Icon,
  McpServerHandle,
  ProtocolEra
} from '#src/mcp/protocol/protocol-definitions.js'
import { formatReport } from '#src/mcp/schema/format-report.js'
import { SchemaValidationError } from '#src/mcp/schema/schema-validation-error.js'
import type { Issue, ModelClassLike } from '#src/mcp/schema/types.js'
import { validateRegistries } from '#src/mcp/schema/validate-registries.js'
import { markFilteredBy } from '#src/mcp/scope-enforcement.js'
import type { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { setMcpClientContext } from '#src/runtime/error-tracking.js'
import * as logger from '#src/runtime/logger.js'
import { getRequestId } from '#src/runtime/request-context.js'
import { setSessionContext } from '#src/runtime/tracing.js'

interface CreateServerConfig {
  name: string
  version: string
  /**
   * Icons a client may show for the server, served in its identity: the
   * `serverInfo` of `initialize` and of a 2026-07-28 result's `_meta`.
   */
  icons?: Icon[]
  transport: string
  /**
   * The revision the server serves: `modern` (2026-07-28) or `legacy`
   * (2025-11-25, the default). A `modern` server declares `logging`, so a
   * tool's log message reaches a client whose request names a log level.
   *
   * @experimental Carries `ProtocolEra`, which a minor release may widen. Its tier is declared in `src/stability-tiers.ts`.
   */
  era?: ProtocolEra
  /**
   * The client the request names, for the log, error-tracking and tracing
   * context. Its `rendersViews` decides which app tools are registered and
   * what their results say (ADR 0022); without it the host's support is
   * unknown, and every app tool is registered.
   */
  client?: ClientIdentity
  /**
   * @deprecated There is no session: ignored, and always `undefined` in the
   * request `HttpServer` and `StdioServer` hand their `createServer` option.
   * Removed before 1.0.0.
   */
  sessionId?: string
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
   * The scopes the request's token grants, expanded by their implications,
   * which `HttpServer` passes on its request when its `scopes.filterLists`
   * is on. Given, the server holds only the tools, prompts and apps whose
   * `requiredScopes` they satisfy, so its lists hold only those and a call,
   * get or read of anything else is answered as an unknown name; the lists
   * then vary by caller, so `cache.scope` must not be `public`. Absent, every
   * definition is served.
   */
  grantedScopes?: readonly string[]
  /**
   * How long, and by whom, a revision 2026-07-28 client may reuse
   * `server/discover` and the lists (`ttlMs` and `cacheScope`). Five minutes
   * and `private` by default: the lists vary by caller when a deployer
   * builds different registries for different principals, which the
   * framework cannot tell. Declare `scope: 'public'` only when every caller
   * gets the same lists. An app's UI resource is the same for every caller,
   * so its `resources/read` is `public` whatever `scope` says, for `ttlMs`.
   *
   * @experimental Carries `CacheHint`, which a minor release may change or remove. Its tier is declared in `src/stability-tiers.ts`.
   */
  cache?: CacheHint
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

function conflictingViewPolicies(appRegistry: AppRegistry | undefined): Issue[] {
  return (appRegistry?.getViewPolicyConflicts?.() ?? []).map(({ resourceUri, toolNames }) => ({
    level: 'error' as const,
    scope: 'app' as const,
    model: toolNames[1],
    message:
      `${toolNames[0]} and ${toolNames[1]} share the view ${resourceUri} ` +
      'but declare different ui policies, and a view is served with one',
    hint: `declare the same ui on both, or on one of them only`
  }))
}

/**
 * Refuse, or under `validate: 'warn'` log, apps sharing a view that declare
 * different policies. Checked once the tool-flow extensions have registered
 * their apps, so theirs are checked too.
 */
function validateViewPolicies(
  appRegistry: AppRegistry | undefined,
  validate: CreateServerConfig['validate'],
  name: string
): void {
  if (validate === 'off') return
  const errors = conflictingViewPolicies(appRegistry)
  if (errors.length === 0) return
  const report = { errors, warnings: [] }
  if (validate === 'warn') logger.warn(formatReport(report), { service: name })
  else throw new SchemaValidationError(report)
}

const NO_REGISTRY = {}

/**
 * The context each prepared set of registries' tool-flow extensions
 * provided, found by the registries themselves, then by the validation policy
 * and the extensions' names. The registries are built once, at the
 * composition root, and are held weakly; the extension map is often written
 * inside the per-request callback, so its identity and its values' are never
 * part of the key, and a request can add no entry.
 */
const preparedRegistries = new WeakMap<
  ToolRegistry,
  WeakMap<object, WeakMap<object, Map<string, Record<string, unknown>>>>
>()

function preparedEntries(
  toolRegistry: ToolRegistry,
  promptRegistry: PromptRegistry | undefined,
  appRegistry: AppRegistry | undefined
): Map<string, Record<string, unknown>> {
  const byPrompts = preparedRegistries.get(toolRegistry) ?? new WeakMap()
  preparedRegistries.set(toolRegistry, byPrompts)
  const byApps = byPrompts.get(promptRegistry ?? NO_REGISTRY) ?? new WeakMap()
  byPrompts.set(promptRegistry ?? NO_REGISTRY, byApps)
  const entries = byApps.get(appRegistry ?? NO_REGISTRY) ?? new Map()
  byApps.set(appRegistry ?? NO_REGISTRY, entries)
  return entries
}

/**
 * Validate a set of registries and apply its tool-flow extensions, once per
 * process: the context the extensions provide is remembered for every later
 * build of the same registries with extensions of the same names, whatever
 * map object or extension instances a later build is handed, so an
 * extension's `register` runs once. A refused set is not remembered, so it is
 * refused on every build.
 */
function prepareRegistries(
  config: Pick<
    CreateServerConfig,
    'name' | 'toolRegistry' | 'promptRegistry' | 'appRegistry' | 'toolFlowExtensions' | 'validate'
  >
): Record<string, unknown> {
  const { name, toolRegistry, promptRegistry, appRegistry, toolFlowExtensions, validate } = config
  const entries = preparedEntries(toolRegistry, promptRegistry, appRegistry)
  const key = JSON.stringify([validate ?? 'throw', Object.keys(toolFlowExtensions ?? {})])
  const known = entries.get(key)
  if (known) return known

  validateOnce(config)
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
  validateViewPolicies(appRegistry, validate, name)

  entries.set(key, extraContext)
  return extraContext
}

function validateOnce({
  name,
  toolRegistry,
  promptRegistry,
  appRegistry,
  validate = 'throw'
}: Pick<
  CreateServerConfig,
  'name' | 'toolRegistry' | 'promptRegistry' | 'appRegistry' | 'validate'
>): void {
  const logContext = { service: name }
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
}

/** Create an McpServer with standard handler registration */
export function createServer({
  name,
  version,
  icons,
  transport,
  era = 'legacy',
  client = {},
  toolRegistry,
  promptRegistry,
  appRegistry,
  toolFlowExtensions,
  getAccessToken,
  principal,
  grantedScopes,
  validate = 'throw',
  cache = {}
}: CreateServerConfig): McpServerHandle {
  if (grantedScopes && cache.scope === 'public') {
    throw new Error(
      'createServer: lists filtered by grantedScopes (HttpServer scopes.filterLists) vary by ' +
        "caller, so cache: { scope: 'public' } would let a shared cache serve one caller's " +
        "lists to another. Leave cache.scope out, or set it to 'private'."
    )
  }
  const extraContext = prepareRegistries({
    name,
    toolRegistry,
    promptRegistry,
    appRegistry,
    toolFlowExtensions,
    validate
  })

  const mcpServer = createProtocolServer({ name, version, ...(icons && { icons }) }, cache)
  if (grantedScopes) markFilteredBy(mcpServer, grantedScopes)
  const servedPrompts =
    grantedScopes && promptRegistry
      ? promptsGrantedBy(promptRegistry, grantedScopes)
      : promptRegistry
  if (era === 'modern') declareLoggingCapability(mcpServer)

  const clientName = client.name ?? 'unknown'
  const clientVersion = client.version ?? 'unknown'
  const requestId = getRequestId()
  const logContext: Record<string, unknown> = {
    service: name,
    transport,
    era,
    clientName,
    clientVersion
  }
  setMcpClientContext({ name: clientName, version: clientVersion, transport })
  setSessionContext({
    metadata: {
      transport,
      era,
      clientName,
      clientVersion,
      ...(requestId !== undefined && { requestId })
    }
  })

  // ============================================================================
  // TOOL REGISTRATION
  // ============================================================================

  // Inject app tool names into server context for dynamic exclusion in workflow renderer
  if (appRegistry) {
    toolRegistry.serverContext.appToolNames = appRegistry.getToolNames()
  }

  toolRegistry.registerTools(mcpServer, {
    getAccessToken,
    logContext,
    ...(grantedScopes && { grantedScopes })
  })

  // ============================================================================
  // MCP APPS (tools + resources)
  // ============================================================================

  if (appRegistry) {
    appRegistry.registerTools(mcpServer, {
      createDataLayer: () => toolRegistry.createDataLayer(getAccessToken),
      ...(principal !== undefined && { principal }),
      ...(client.rendersViews !== undefined && { rendersViews: client.rendersViews }),
      ...(grantedScopes && { grantedScopes }),
      extraContext
    })
    appRegistry.registerResources(mcpServer, {
      ...(cache.ttlMs !== undefined && { ttlMs: cache.ttlMs }),
      ...(grantedScopes && { grantedScopes })
    })
  }

  // ============================================================================
  // PROMPT HANDLERS (on underlying server -- needs custom list augmentation)
  // ============================================================================

  if (servedPrompts) {
    declarePromptCapabilities(mcpServer)

    setListPromptsHandler(mcpServer, async () => {
      const prompts = servedPrompts.getDefinitions()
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
        return servedPrompts.getPrompt(promptName, args)
      },
      (promptName) => servedPrompts.getPromptClass(promptName) !== null,
      (promptName, args) => {
        const promptClass = servedPrompts.getPromptClass(promptName)
        return promptClass ? missingRequiredArguments(promptClass, args) : []
      }
    )
  }

  // ============================================================================
  // COMPLETION HANDLERS (on underlying server -- custom logic)
  // ============================================================================

  if (servedPrompts) {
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

      const promptClass = servedPrompts.getPromptClass(ref.name!)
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
