/**
 * ToolRegistry - Convention-based tool registration
 *
 * Eliminates the boilerplate that every integrator writes: iterate tool classes,
 * validate schemas, register with McpServer, wrap handlers with auth/tracing/logging/error catching.
 *
 * Replaces ~100 lines of duplicated registry code per server with a constructor call.
 *
 * @example
 * import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
 *
 * const toolRegistry = new ToolRegistry({
 *   toolClasses: DATA_TOOL_CLASSES,
 *   models: MODEL_CLASSES,
 *   serverContext: { name: 'My Server', namespace: 'my-server' },
 *   createApiClient: (token) => createApiClient(token, { apiUrl }),
 * })
 *
 * // Complex setup with interceptors and capability gating:
 * const toolRegistry = new ToolRegistry({
 *   toolClasses: { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES, custom_tool: MyTool },
 *   models: MODEL_CLASSES,
 *   serverContext,
 *   promptRegistry,
 *   domainRegistry,
 *   createApiClient: (token) => createApiClient(token, { apiUrl }),
 *   vectorStorageEnabled: vectorStorage.isEnabled(),
 *   interceptors: [myAuditInterceptor],
 * })
 *
 * // Tools whose static `requires*` flag is true are filtered out when the
 * // corresponding registry dependency is absent — `requiresDomainRegistry`
 * // when `domainRegistry` is unset, `requiresPromptRegistry` when
 * // `promptRegistry` is unset, and `requiresVectorStorage` when
 * // `vectorStorageEnabled` is false.
 */

import type { ApiClient } from '#src/core/api-client.js'
import { createAnalysisLayerFactory } from '#src/mcp/analysis-layer/analysis-layer.js'
import {
  BUILT_IN_SUMMARY_STRATEGIES,
  SummaryStrategyRegistry
} from '#src/mcp/analysis-layer/summary-strategies/index.js'
import type {
  SearchGroup,
  SearchRequestShaper
} from '#src/mcp/data-layer/api-extensions/search/index.js'
import { withSearchEnabledDataLayer } from '#src/mcp/data-layer/api-extensions/search/index.js'
import type {
  ApiExtensionContext,
  ApiExtensionMap,
  ModelServiceMixin
} from '#src/mcp/data-layer/api-extensions/types.js'
import type { BaseConvention, DataLayer, DataLayerFactory } from '#src/mcp/data-layer/data-layer.js'
import { ModelService } from '#src/mcp/data-layer/model-service/model-service.js'
import {
  createModelLayerFactory,
  type ModelLayerFactory
} from '#src/mcp/model-layer/model-layer.js'
import type { ModelsRegistry } from '#src/mcp/models/model-definitions.js'
import type { FormSummaryRenderer } from '#src/mcp/prompts/form-strategies/form-strategy-definitions.js'
import { assertServerHandle, registerTool } from '#src/mcp/protocol/index.js'
import type { McpServerHandle } from '#src/mcp/protocol/protocol-definitions.js'
import { grantsAll } from '#src/oauth2/scopes.js'
import * as logger from '#src/runtime/logger.js'
import * as tracing from '#src/runtime/tracing.js'

import type { DomainRegistry } from '../domain/registry.js'
import { type PromptRegistry, promptsGrantedBy } from '../prompts/prompt-registry.js'
import type {
  BaseTool,
  ScopeRegistries,
  ServerContext,
  ToolClass,
  ToolHandlerExtra,
  ToolLogger
} from './base-tool.js'
import { errorInterceptor, loggingInterceptor } from './interceptors.js'
import type { ToolInterceptor } from './tool-pipeline.js'
import { wrapToolHandler } from './tool-pipeline.js'
import type { ToolCallResult } from './tool-result.js'
import { validateToolInputSchema } from './validators.js'

/**
 * A recursive Proxy used as a stand-in `ModelService` during boot-time mixin
 * factory invocation. The factory is called once per registration just to
 * collect the method names it contributes — the actual `service` argument is
 * bound lazily per tool instance via the `DataLayer` factory. Any property
 * chain on the sentinel returns another callable Proxy so factories that
 * dereference `service.endpointResolver.pathForType(...)` at factory time
 * (rather than inside their returned methods) still evaluate cleanly.
 */
const SENTINEL_MODEL_SERVICE: ModelService = (() => {
  const handler: ProxyHandler<() => void> = {
    get: () => new Proxy(() => undefined, handler),
    apply: () => new Proxy(() => undefined, handler)
  }
  return new Proxy(() => undefined, handler) as unknown as ModelService
})()

// ============================================================================
// Types
// ============================================================================

/** Map of tool names to tool class constructors */
export type ToolClassMap = Record<string, ToolClass>

/** Function that creates an authenticated API client from a bearer token */
export type ApiClientFactory = (token: string) => ApiClient

export interface ToolRegistryConfig {
  /** Tool classes to register (e.g., { ...DATA_TOOL_CLASSES, custom_tool: MyTool }) */
  toolClasses: ToolClassMap

  /** Models configuration (passed to all tool instances) */
  models: ModelsRegistry

  /** Server context for disambiguation (passed to all tool instances) */
  serverContext?: ServerContext

  /** Logger instance (defaults to mcp-rune logger) */
  logger?: ToolLogger

  /** Prompt registry (passed to tools that need it, e.g., strategy tools) */
  promptRegistry?: PromptRegistry

  /** Domain intelligence registry (passed to domain tools) */
  domainRegistry?: DomainRegistry

  /**
   * Factory function to create an authenticated API client from a bearer token.
   * Called per tool invocation for tools with `requiresAuth: true`.
   *
   * @example
   * createApiClient: (token) => createApiClient(token, { apiUrl: 'https://api.example.com' })
   */
  createApiClient?: ApiClientFactory

  /**
   * Optional `DataLayer` factory. Lets integrators swap the default
   * `ModelService` adapter for an alternative implementation (in-memory
   * stub, third-party library wrapper, etc.). When omitted, the registry
   * wraps `ModelService` and applies any `ApiExtension` mixins.
   *
   * The factory is invoked per authenticated tool or app invocation with
   * the fresh `ApiClient` produced by `createApiClient`: `createServer`
   * gives the apps of its `AppRegistry` this same data layer.
   */
  dataLayer?: DataLayerFactory

  /**
   * Server-wide namespace prefix passed to the default `ModelService`
   * adapter. Ignored when a custom `dataLayer` factory is supplied.
   * Applies to model CRUD endpoints only — search endpoints (per-model
   * `extensions.search` and `searchGroups`) are declared fully qualified.
   */
  namespace?: string

  /**
   * Multi-model search groups routed by `dataLayer.groupSearchNormalized`.
   * The registry wraps every per-request DataLayer in `SearchEnabledDataLayer`
   * so tools and apps reach search exclusively through the `*Normalized`
   * seam methods. `createDefaultAppRegistry` takes the same object for the
   * picker's presentation half.
   */
  searchGroups?: Record<string, SearchGroup>

  /**
   * Default search request shaper applied when a model or group does not
   * declare its own.
   */
  defaultShaper?: SearchRequestShaper

  /**
   * Server-wide wire-format default forwarded into
   * `DataLayerFactoryContext.defaultConvention`. The default adapter
   * (`ModelService`) applies it to any model that does not declare
   * `api.convention`. Falls back to `jsonApiConvention` when omitted.
   * Custom `dataLayer` factories may honor or ignore this (same contract
   * as `namespace`).
   */
  defaultConvention?: BaseConvention

  /**
   * Renderer used by the `get_form_summary` tool for the human and technical
   * summary halves. Mirrors the `defaultConvention` seam: forwarded into
   * `ToolDependencies.summaryRenderer` and consumed by `BaseFormStrategyTool`
   * subclasses. Falls back to `defaultFormSummaryRenderer` when omitted.
   * Subclassing a form-strategy is no longer required to customize summary
   * format — supply a renderer here instead.
   */
  summaryRenderer?: FormSummaryRenderer

  /**
   * Whether the CORE vector-storage feature (the `tool_memories` table) is
   * available. Tools with `static requiresVectorStorage = true` (the
   * operations family) are skipped when false.
   *
   * `requiresDomainRegistry` and `requiresPromptRegistry` are gated
   * implicitly by the presence of `domainRegistry` and `promptRegistry`
   * config options — no separate flag needed.
   */
  vectorStorageEnabled?: boolean

  /**
   * Whether the ANALYSIS storage feature (the `analysis_memories` /
   * `ingested_records` / `ingested_edges` tables) is available. Tools with
   * `static requiresAnalysisStorage = true` (the analysis family) are skipped
   * when false. Independent of `vectorStorageEnabled`, so a deployment can
   * ship core operation memory without the heavier analysis tool family.
   */
  analysisStorageEnabled?: boolean

  /**
   * Custom interceptors applied to every tool handler.
   * Built-in interceptors (logging, error-catch) are always applied;
   * custom interceptors run between logging and error-catch.
   *
   * Order: [logging, ...custom, error-catch]
   * Tracing wraps the entire chain externally via traceToolCall.
   */
  interceptors?: ToolInterceptor[]

  /**
   * Opt-in `ApiExtension`s. Each extension may contribute MCP tools and
   * `ModelService` mixin methods. Registered synchronously at construction:
   * capability validation and tool-name collision detection happen here, so
   * misconfiguration surfaces at boot rather than as a missing tool at runtime.
   *
   * Keys are user-chosen identifiers used for log lines and the dedupe
   * primitive (object semantics guarantee key uniqueness). Built-in
   * extensions document their conventional key.
   *
   * See `docs/guides/api-extensions.md`.
   */
  apiExtensions?: ApiExtensionMap
}

// ============================================================================
// ToolRegistry
// ============================================================================

/** What one request's tool instances read: the prompts and the context as its caller sees them. */
interface ServedTo {
  promptRegistry: PromptRegistry | undefined
  serverContext: ServerContext
}

export class ToolRegistry {
  readonly serverContext: Record<string, unknown>

  private _toolClasses: ToolClassMap
  private _models: ModelsRegistry
  private _logger: ToolLogger
  private _promptRegistry: PromptRegistry | undefined
  private _domainRegistry: DomainRegistry | undefined
  private _createApiClient: ApiClientFactory | undefined
  private _dataLayerFactory: DataLayerFactory
  private _namespace: string | undefined
  private _searchGroups: Record<string, SearchGroup>
  private _defaultShaper: SearchRequestShaper | undefined
  private _defaultConvention: BaseConvention | undefined
  private _summaryRenderer: FormSummaryRenderer | undefined
  private _vectorStorageEnabled: boolean
  private _analysisStorageEnabled: boolean
  private _interceptors: ToolInterceptor[]
  private _enabledTools: Set<string> | null = null
  private _modelServiceMixins: ModelServiceMixin[] = []
  /** Tracks which extension contributed each tool name, for collision diagnostics. */
  private _toolOwners: Map<string, string> = new Map()
  /** Tracks which extension contributed each mixin method name, for collision diagnostics. */
  private _mixinMethodOwners: Map<string, string> = new Map()
  private _summaryStrategies: SummaryStrategyRegistry
  private _modelLayer: ModelLayerFactory

  constructor(config: ToolRegistryConfig) {
    this._toolClasses = { ...config.toolClasses }
    this._models = config.models
    this._logger = config.logger ?? logger
    this._promptRegistry = config.promptRegistry
    this._domainRegistry = config.domainRegistry
    this._createApiClient = config.createApiClient
    this._namespace = config.namespace
    this._searchGroups = config.searchGroups ?? {}
    this._defaultShaper = config.defaultShaper
    this._defaultConvention = config.defaultConvention
    this._summaryRenderer = config.summaryRenderer
    this._vectorStorageEnabled = config.vectorStorageEnabled ?? false
    this._analysisStorageEnabled = config.analysisStorageEnabled ?? false
    this._interceptors = config.interceptors ?? []
    this.serverContext = (config.serverContext as Record<string, unknown>) ?? {}

    // Seed with built-ins before _applyApiExtensions runs so extensions can
    // (in Step 3) contribute additional strategies with collision detection
    // against the built-ins.
    this._summaryStrategies = new SummaryStrategyRegistry(BUILT_IN_SUMMARY_STRATEGIES)

    // Per-model-bound ModelLayer factory. Stateless w.r.t. auth, so it's
    // constructed once over the registry and shared across every tool
    // instance. Cached per model class internally.
    this._modelLayer = createModelLayerFactory(this._models)

    // Default DataLayer factory wraps ModelService and applies extension mixins.
    // Integrators can override to back the projection layer with a different
    // adapter (in-memory stub, third-party library, etc.).
    const mixins = this._modelServiceMixins
    this._dataLayerFactory =
      config.dataLayer ??
      (({ apiClient, models, namespace, logger: log, defaultConvention, signal }): DataLayer => {
        if (!apiClient) {
          throw new Error(
            'Default DataLayer factory requires an apiClient. Provide one via createApiClient ' +
              'or supply a custom `dataLayer` factory that does not depend on HTTP.'
          )
        }
        const service = new ModelService({
          apiClient,
          models,
          namespace,
          defaultConvention,
          logger: log,
          ...(signal && { signal })
        })
        for (const mixin of mixins) {
          Object.assign(service, mixin(service))
        }
        return service
      })

    if (config.apiExtensions) {
      this._applyApiExtensions(config.apiExtensions)
    }

    // ApiExtension mixins are applied only inside the default ModelService
    // factory. A custom `dataLayer` factory never sees them, so a tool that
    // depends on a mixin method (e.g. `model_action` calling `service.action`)
    // would throw per-invocation. Fail at boot instead, with the remedy.
    if (config.dataLayer && this._modelServiceMixins.length > 0) {
      const methods = this._modelServiceMixins
        .flatMap((m) => Object.keys(m(SENTINEL_MODEL_SERVICE)))
        .join(', ')
      throw new Error(
        `ToolRegistry: a custom \`dataLayer\` factory is configured alongside ApiExtension ` +
          `mixins (${methods}), which the custom factory never applies. Either drop the custom ` +
          `factory so the default ModelService adapter applies the mixins, or apply them inside ` +
          `your factory.`
      )
    }
  }

  /**
   * Register opt-in `ApiExtension`s synchronously at construction.
   *
   * Validates `requires` capabilities, collects contributed tools (throwing
   * on tool-name collisions with both extension keys in the message), and
   * collects `ModelService` mixins (which are applied lazily when each tool
   * instance's `modelService` getter is first read).
   *
   * Errors are thrown synchronously so misconfiguration surfaces at boot.
   */
  private _applyApiExtensions(extensions: ApiExtensionMap): void {
    for (const [name, extension] of Object.entries(extensions)) {
      // Capability validation: reserved for future use; the type is `never`,
      // so any non-empty `requires` array is by definition unsatisfiable today.
      const required = extension.requires ?? []
      for (const capability of required) {
        throw new Error(
          `ApiExtension "${name}" requires capability "${capability as string}", ` +
            `which is not provided by ToolRegistry.`
        )
      }

      extension.register({
        name,
        models: this._models,
        serverContext: this.serverContext as ServerContext,
        logger: this._logger as unknown as ApiExtensionContext['logger'],
        registerTool: (toolName, ToolCls) => {
          const existingOwner = this._toolOwners.get(toolName)
          if (toolName in this._toolClasses) {
            const owner = existingOwner ?? '<core>'
            throw new Error(
              `ApiExtension "${name}" attempted to register tool "${toolName}", ` +
                `which is already registered by "${owner}". Tool names must be globally unique.`
            )
          }
          this._toolClasses[toolName] = ToolCls
          this._toolOwners.set(toolName, name)
        },
        registerModelServiceMixin: (mixin) => {
          // Invoke the factory with a sentinel ModelService just to collect
          // the method names — the actual `service` is bound lazily per tool
          // instance via the DataLayer factory below. Fail fast on duplicate
          // names across extensions (mirrors tool-name and summary-strategy
          // collision rules).
          const methods = mixin(SENTINEL_MODEL_SERVICE)
          for (const methodName of Object.keys(methods)) {
            const existingOwner = this._mixinMethodOwners.get(methodName)
            if (existingOwner !== undefined) {
              throw new Error(
                `ApiExtension "${name}" attempted to register ModelService mixin method ` +
                  `"${methodName}", which is already registered by "${existingOwner}". ` +
                  `Mixin method names must be globally unique across all extensions.`
              )
            }
            this._mixinMethodOwners.set(methodName, name)
          }
          this._modelServiceMixins.push(mixin)
        },
        registerSummaryStrategy: (strategy) => {
          this._summaryStrategies.register(name, strategy)
        }
      })

      this._logger.info(`ApiExtension "${name}" registered`, {
        service: 'tool-registry',
        extensionName: name
      })
    }
  }

  /**
   * Register all enabled tools on an McpServer instance.
   *
   * Each tool is registered with:
   * - its title, icons and output schema, when it declares them
   * - Zod input schema validation
   * - Auth wrapping per tool category
   * - Tracing via traceToolCall (outermost wrapper)
   * - Logging via loggingInterceptor
   * - Error catching via errorInterceptor
   * - Custom interceptors in between
   * - The answers a retry carries merged into its arguments by the tool's
   *   `completeArgs`, before every interceptor
   *
   * Given `grantedScopes`, the scopes a caller's token grants expanded by
   * their implications, only the tools whose `static requiredScopes` they
   * satisfy are registered, and each tool reads the prompt registry as that
   * caller sees it (`promptsGrantedBy`) and the tools it is listed as
   * `serverContext.listedToolNames`. `appToolNames`, the app tools the
   * caller is listed, reach each tool as `serverContext.appToolNames`.
   */
  registerTools(
    mcpServer: McpServerHandle,
    options: {
      getAccessToken: () => Promise<string>
      logContext?: Record<string, unknown>
      grantedScopes?: readonly string[]
      appToolNames?: readonly string[]
    }
  ): void {
    assertServerHandle(mcpServer, 'ToolRegistry.registerTools')
    const { getAccessToken, logContext = {}, grantedScopes, appToolNames } = options
    const enabledTools = this._getEnabledTools()
    const listedTools = Object.entries(this._toolClasses).filter(
      ([toolName, ToolCls]) =>
        enabledTools.has(toolName) &&
        (!grantedScopes || grantsAll(grantedScopes, ToolCls.requiredScopes))
    )
    const served: ServedTo = {
      promptRegistry:
        grantedScopes && this._promptRegistry
          ? promptsGrantedBy(this._promptRegistry, grantedScopes)
          : this._promptRegistry,
      serverContext: {
        ...(this.serverContext as ServerContext),
        ...(appToolNames && { appToolNames }),
        ...(grantedScopes && {
          listedToolNames: new Set([
            ...listedTools.map(([toolName]) => toolName),
            ...(appToolNames ?? [])
          ])
        })
      }
    }

    for (const [toolName, ToolCls] of listedTools) {
      // Create definition instance and validate schema. A schema that cannot
      // serialize is a programming error, never an operational condition —
      // fail the boot loudly instead of silently shipping a server with the
      // tool missing.
      let defInstance: BaseTool
      try {
        defInstance = this._createInstance(ToolCls, served)
        validateToolInputSchema(toolName, defInstance.inputSchema)
      } catch (err) {
        const error = err as Error
        throw new Error(
          `ToolRegistry: tool "${toolName}" has an invalid input schema and cannot be registered: ${error.message}`,
          { cause: err }
        )
      }

      // Build the interceptor chain: [logging, ...custom, error-catch]
      const interceptors: ToolInterceptor[] = [
        loggingInterceptor({ logContext }),
        ...this._interceptors,
        errorInterceptor()
      ]

      // Core handler: create tool instance (with or without auth) and execute
      const coreHandler = async (
        args: Record<string, unknown>,
        extra?: ToolHandlerExtra
      ): Promise<ToolCallResult> => {
        const instance = ToolCls.requiresAuth
          ? await this._createAuthenticatedInstance(ToolCls, getAccessToken, served, extra?.signal)
          : this._createInstance(ToolCls, served)

        instance._extra = extra
        return instance.execute(args)
      }

      // Wrap with interceptor chain
      const wrappedHandler = wrapToolHandler(toolName, interceptors, coreHandler)

      // Wrap with tracing as outermost layer (captures full execution including interceptors)
      const tracedHandler = async (
        args: Record<string, unknown>,
        extra?: ToolHandlerExtra
      ): Promise<ToolCallResult> => {
        const completed = this._completeArgs(ToolCls, args ?? {}, extra, served)
        // A client that traces its own work sends a W3C `traceparent` in `_meta`:
        // the tool's span becomes a child of the client's.
        const traceContext = tracing.extractTraceContext(extra?._meta)
        const run = (): Promise<ToolCallResult> => wrappedHandler(completed, extra)
        return traceContext
          ? tracing.traceToolCall(toolName, completed, run, { traceContext })
          : tracing.traceToolCall(toolName, completed, run)
      }

      registerTool(
        mcpServer,
        toolName,
        {
          ...(defInstance.title !== undefined && { title: defInstance.title }),
          description: defInstance.description,
          inputSchema: defInstance.inputSchema,
          ...(defInstance.outputSchema && { outputSchema: defInstance.outputSchema }),
          annotations: defInstance.annotations,
          ...(defInstance.icons && { icons: defInstance.icons })
        },
        tracedHandler
      )
    }
  }

  /**
   * Get enabled tool names. Tools are filtered out when one of their
   * static `requires*` flags is true but the corresponding registry
   * dependency is not configured.
   */
  /**
   * The models registry this ToolRegistry was constructed over. Exposed for
   * composition roots — `createServer` reads it to run boot validation.
   */
  get models(): ModelsRegistry {
    return this._models
  }

  /** Names of the search groups this registry's data layer routes. */
  get searchGroupNames(): string[] {
    return Object.keys(this._searchGroups)
  }

  /**
   * The OAuth scopes a call of the named tool requires (its
   * `static requiredScopesFor`), or none for a tool this registry does not
   * hold. Read by `HttpServer`'s scope enforcement.
   */
  getRequiredScopes(
    toolName: string,
    args: Record<string, unknown> = {},
    registries: ScopeRegistries = {}
  ): readonly string[] {
    return this._toolClasses[toolName]?.requiredScopesFor(args, registries) ?? []
  }

  /**
   * The OAuth scopes the named tool declares (its `static requiredScopes`),
   * by which a list filtered by the caller's scopes holds it; none for a tool
   * this registry does not hold.
   */
  getDeclaredScopes(toolName: string): readonly string[] {
    return this._toolClasses[toolName]?.requiredScopes ?? []
  }

  private _getEnabledTools(): Set<string> {
    if (!this._enabledTools) {
      const tools = Object.keys(this._toolClasses).filter((name) => {
        const ToolCls = this._toolClasses[name]!
        if (ToolCls.requiresVectorStorage && !this._vectorStorageEnabled) return false
        if (ToolCls.requiresAnalysisStorage && !this._analysisStorageEnabled) return false
        if (ToolCls.requiresDomainRegistry && !this._domainRegistry) return false
        if (ToolCls.requiresPromptRegistry && !this._promptRegistry) return false
        return true
      })
      this._enabledTools = new Set(tools)
    }
    return this._enabledTools
  }

  private _completeArgs(
    ToolCls: ToolClass,
    args: Record<string, unknown>,
    extra: ToolHandlerExtra | undefined,
    served: ServedTo
  ): Record<string, unknown> {
    if (!extra?.inputResponses) return args
    const instance = this._createInstance(ToolCls, served)
    instance._extra = extra
    return instance.completeArgs(args)
  }

  /** Create a tool instance without auth (for definitions or no-auth tools) */
  private _createInstance(
    ToolCls: ToolClass,
    { promptRegistry, serverContext }: ServedTo = {
      promptRegistry: this._promptRegistry,
      serverContext: this.serverContext as ServerContext
    }
  ): BaseTool {
    return new ToolCls({
      logger: this._logger,
      models: this._models,
      modelLayer: this._modelLayer,
      promptRegistry,
      serverContext,
      domainRegistry: this._domainRegistry,
      summaryStrategies: this._summaryStrategies,
      summaryRenderer: this._summaryRenderer
    })
  }

  /**
   * The authenticated `DataLayer` for one call: the backend token
   * `getAccessToken` resolves for the request goes
   * through `createApiClient` into the `dataLayer` factory (or the default
   * `ModelService` adapter with its `ApiExtension` mixins), and the result is
   * wrapped in `SearchEnabledDataLayer` so every text/filter/lookup/group
   * operation routes through the `*Normalized` seam methods. Tools receive it
   * as `this.dataLayer`; `createServer` hands this method to
   * `AppRegistry.registerTools`, so apps reach the same backend as tools.
   * `signal`, the request's abort signal, reaches the factory as
   * `DataLayerFactoryContext.signal`, so a read stops when the client
   * cancels the call or disconnects.
   */
  async createDataLayer(
    getAccessToken: () => Promise<string>,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<DataLayer> {
    const token = await getAccessToken()
    if (!token) {
      throw new Error('Not authenticated. Please ensure you are authenticated.')
    }
    if (!this._createApiClient) {
      throw new Error(
        'ToolRegistry requires createApiClient option for tools that need authentication'
      )
    }
    const apiClient = this._createApiClient(token)
    const baseDataLayer = this._dataLayerFactory({
      apiClient,
      models: this._models,
      namespace: this._namespace,
      defaultConvention: this._defaultConvention,
      logger: this._logger,
      ...(signal && { signal })
    })
    return withSearchEnabledDataLayer(baseDataLayer, {
      searchGroups: this._searchGroups,
      defaultShaper: this._defaultShaper
    })
  }

  /** Create a tool instance with a DataLayer constructed from the request's access token. */
  private async _createAuthenticatedInstance(
    ToolCls: ToolClass,
    getAccessToken: () => Promise<string>,
    { promptRegistry, serverContext }: ServedTo = {
      promptRegistry: this._promptRegistry,
      serverContext: this.serverContext as ServerContext
    },
    signal?: AbortSignal
  ): Promise<BaseTool> {
    const dataLayer = await this.createDataLayer(getAccessToken, { signal })
    const analysisLayer = createAnalysisLayerFactory(this._models, dataLayer)
    return new ToolCls({
      dataLayer,
      logger: this._logger,
      models: this._models,
      modelLayer: this._modelLayer,
      analysisLayer,
      promptRegistry,
      serverContext,
      domainRegistry: this._domainRegistry,
      summaryStrategies: this._summaryStrategies,
      summaryRenderer: this._summaryRenderer
    })
  }
}
