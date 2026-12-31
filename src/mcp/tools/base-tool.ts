import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import type { RequestOptions } from '#src/core/api-client.js'
import {
  type AnalysisLayerFactory,
  createAnalysisLayerFactory
} from '#src/mcp/analysis-layer/analysis-layer.js'
import type { SummaryStrategyRegistry } from '#src/mcp/analysis-layer/summary-strategies/index.js'
import type { DataLayer, ToolLogger } from '#src/mcp/data-layer/data-layer.js'
import {
  createModelLayerFactory,
  type ModelLayerFactory
} from '#src/mcp/model-layer/model-layer.js'
import type { ModelConfig, ModelsRegistry } from '#src/mcp/models/model-definitions.js'
import { formElicitation, readElicitationResponse } from '#src/mcp/protocol/index.js'
import type {
  ElicitationMode,
  ElicitationResponse,
  FormElicitationRequest,
  Icon,
  InputRequests,
  InputRequiredResult,
  JsonSchema,
  JsonValue,
  ToolAnnotations,
  ToolNotification
} from '#src/mcp/protocol/protocol-definitions.js'
import { storeOperation } from '#src/runtime/vector-storage.js'

import type { AppRegistry } from '../apps/lib/registry.js'
import { ApiRequestError } from '../data-layer/errors.js'
import type { DomainRegistry } from '../domain/registry.js'
import type { FormSummaryRenderer } from '../prompts/form-strategies/form-strategy-definitions.js'
import type { PromptRegistry } from '../prompts/prompt-registry.js'

// ============================================================================
// Types
// ============================================================================

export type { RequestOptions, ToolLogger }

/**
 * A tool class constructor. Static metadata fields drive registry behavior:
 * - `requiresAuth` — whether to inject an authenticated `dataLayer` (default true on `BaseTool`).
 * - `requiresVectorStorage` — skip registration when vector storage is unavailable.
 * - `requiresDomainRegistry` — skip registration when no `domainRegistry` was passed.
 * - `requiresPromptRegistry` — skip registration when no `promptRegistry` was passed.
 * - `requiredScopes` — OAuth scopes `HttpServer` requires of a token calling the tool.
 * - `requiredScopesFor(args, registries)` — the scopes one call requires; defaults to `requiredScopes`.
 *
 * All are declared on `BaseTool` with safe defaults; family bases
 * (`BaseFormStrategyTool`, `BaseAnalysisTool`, `BaseOperationsTool`,
 * `BaseDomainTool`) override declaratively.
 */
export interface ToolClass {
  new (deps: ToolDependencies): BaseTool
  readonly requiresAuth: boolean
  readonly requiresVectorStorage: boolean
  readonly requiresAnalysisStorage: boolean
  readonly requiresDomainRegistry: boolean
  readonly requiresPromptRegistry: boolean
  readonly requiredScopes: readonly string[]
  requiredScopesFor(args: Record<string, unknown>, registries: ScopeRegistries): readonly string[]
}

/** The registries a tool's `static requiredScopesFor` reads to resolve what a call reaches. */
export interface ScopeRegistries {
  /** Prompts whose `static requiredScopes` guard `prompts/get` and every tool that reads them. */
  promptRegistry?: Pick<PromptRegistry, 'getPromptClass' | 'getPromptClassByModel'>
  /** Apps whose `requiredScopes` guard a `tools/call` of their tool. */
  appRegistry?: Pick<AppRegistry, 'getApp'>
}

/** Server context surfaced to tools (API-scope name, session id, etc.) */
export interface ServerContext {
  name?: string
  sessionId?: string
  /** The app tools the caller is listed, which the workflow tools name as not to be substituted for a data tool. */
  appToolNames?: readonly string[]
  /** With lists filtered by the caller's scopes, every tool it is listed; absent, every tool is. */
  listedToolNames?: ReadonlySet<string>
}

/** Dependencies injected into tool constructors */
export interface ToolDependencies {
  /**
   * The data-access seam. Set by `ToolRegistry` for tools with
   * `requiresAuth = true`; absent for `requiresAuth = false` tools that do
   * not touch CRUD. Constructed via the registry's `dataLayer` factory
   * with any registered `ApiExtension` mixins already applied.
   */
  dataLayer?: DataLayer
  logger?: ToolLogger
  models?: ModelsRegistry
  /**
   * Per-model-bound `ModelLayer` factory — `deps.modelLayer('episode')`
   * returns a `ModelLayer` bound to that model. Threaded in by
   * `ToolRegistry`. Apps/tools/prompts should consume this instead of
   * importing model-config helpers directly.
   */
  modelLayer?: ModelLayerFactory
  /**
   * Per-model-bound `AnalysisLayer` factory — `deps.analysisLayer('episode')`
   * returns an `AnalysisLayer` bound to that model and this request's
   * `DataLayer`. Only present for authenticated tool invocations (because
   * it needs `DataLayer`). Analysis-domain code should consume this
   * instead of importing edge/embedding/hop helpers directly.
   */
  analysisLayer?: AnalysisLayerFactory
  promptRegistry?: PromptRegistry
  serverContext?: ServerContext
  domainRegistry?: DomainRegistry
  /**
   * Registry of pluggable summary strategies for the analysis_* tool family.
   * Threaded in by `ToolRegistry`; absent for ad-hoc tool instantiations
   * (which fall back to a process-wide default seeded with built-ins).
   */
  summaryStrategies?: SummaryStrategyRegistry
  /**
   * Renderer for form-strategy summaries (`get_form_summary` tool). Consumed
   * by `BaseFormStrategyTool` subclasses; ignored by every other tool family.
   * Forwarded by `ToolRegistry` from the same-named option on
   * `ToolRegistryConfig`. Falls back to `defaultFormSummaryRenderer` when
   * omitted. Mirrors the `defaultConvention` seam.
   */
  summaryRenderer?: FormSummaryRenderer
}

import type { ToolCallResult, ToolResult } from './tool-result.js'

/** Subset of SDK RequestHandlerExtra exposed to tools via the pipeline */
export interface ToolHandlerExtra {
  signal?: AbortSignal
  sendNotification?: (notification: ToolNotification) => Promise<void>
  _meta?: { progressToken?: string | number; [key: string]: unknown }
  /**
   * The client's answers to the input the previous round of this call asked for, unvalidated.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  inputResponses?: Record<string, unknown>
  /**
   * The state the previous round of this call returned, its seal verified.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  requestState?: JsonValue
  /**
   * The ways this call's client can be asked for input; none when absent.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  elicitationModes?: readonly ElicitationMode[]
}

/** Error with optional HTTP response data */
// ============================================================================
// BaseTool
// ============================================================================

/**
 * Base class for MCP tool implementations
 *
 * All tools extend this class (directly or via a family base — `BaseFormStrategyTool`,
 * `BaseAnalysisTool`, `BaseOperationsTool`, `BaseDomainTool`) and provide:
 * - name: Tool name
 * - baseDescription: Base tool description (description getter adds sections)
 * - inputSchema: Zod raw shape for tool parameters (e.g., { model: z.string() })
 * - execute(args): Implementation logic
 *
 * Server-specific bases (e.g., BookshelfBaseTool) should extend this and:
 * - Override getUsageRules() to add server-specific behavioral rules (e.g. multi-product disambiguation)
 * - Add server-specific helpers
 *
 * Static metadata fields drive registry behavior. `BaseTool` itself defaults
 * to the (former DATA) "needs API auth, no special services" profile —
 * extending it directly is correct for any CRUD-style tool. Family bases
 * override the defaults declaratively (e.g. `BaseFormStrategyTool` sets
 * `requiresAuth = false`).
 */
export class BaseTool {
  /**
   * Whether this tool needs an authenticated `dataLayer`. When true, the
   * registry resolves the request's access token, constructs a `dataLayer`,
   * and passes it into the tool constructor. When false, the tool is
   * instantiated without a `dataLayer`; calling `requireDataLayer()` would
   * throw. Default: `true` (safe default — opting in is the dangerous case).
   */
  static requiresAuth: boolean = true

  /**
   * Whether this tool requires the CORE vector-storage feature (the
   * `tool_memories` table — semantic operation memory). Gated by
   * `vectorStorageEnabled`. The operations tool family sets this.
   */
  static requiresVectorStorage: boolean = false

  /**
   * Whether this tool requires the ANALYSIS storage feature (the
   * `analysis_memories` / `ingested_records` / `ingested_edges` tables).
   * Gated separately by `analysisStorageEnabled`, so a deployment can enable
   * core operation memory without shipping the heavier analysis tool family.
   * The analysis tool family sets this.
   */
  static requiresAnalysisStorage: boolean = false

  /**
   * Whether this tool requires a domain registry to be configured. Implicit
   * for `BaseDomainTool` subclasses; integrators don't need to set a
   * separate gate.
   */
  static requiresDomainRegistry: boolean = false

  /**
   * Whether this tool requires a prompt registry to be configured. Implicit
   * for `BaseFormStrategyTool` subclasses.
   */
  static requiresPromptRegistry: boolean = false

  /**
   * OAuth scopes a token must hold to call this tool, e.g. `['tasks:write']`.
   * Enforced by `HttpServer` when its `scopes` option is given this tool's
   * registry (see `src/mcp/scope-enforcement.ts`). Default: none, so any valid
   * token may call the tool.
   */
  static requiredScopes: readonly string[] = []

  /**
   * The OAuth scopes one call of this tool requires, given its arguments and
   * the registries scope enforcement holds. Default: `requiredScopes`. A tool
   * whose call hands out a prompt's or app's content overrides it to add that
   * operation's scopes, so the content is guarded on this route too.
   */
  static requiredScopesFor(
    _args: Record<string, unknown>,
    _registries: ScopeRegistries
  ): readonly string[] {
    return this.requiredScopes
  }

  /**
   * MCP tool annotation defaults for this tool family. Subclasses override
   * to reflect the family's read-only / destructive character. The instance
   * `annotations` getter reads this static field; tools that need
   * per-instance shaping can still override the getter.
   */
  static defaultAnnotations: ToolAnnotations = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  }

  /**
   * Icons a client may show beside this tool, listed in `tools/list`. Read
   * by the instance `icons` getter. Default: none.
   */
  static icons: readonly Icon[] | undefined = undefined

  dataLayer: DataLayer | undefined
  logger: ToolLogger | undefined
  models: ModelsRegistry
  modelLayer: ModelLayerFactory | undefined
  analysisLayer: AnalysisLayerFactory | undefined
  promptRegistry: PromptRegistry | undefined
  serverContext: ServerContext
  domainRegistry: DomainRegistry | undefined
  summaryStrategies: SummaryStrategyRegistry | undefined

  /** @internal Set by ToolRegistry before execute(). Exposes SDK request context (progress, abort). */
  _extra?: ToolHandlerExtra

  constructor(dependencies: ToolDependencies = {}) {
    this.dataLayer = dependencies.dataLayer
    this.logger = dependencies.logger
    this.models = dependencies.models ?? {}
    // Default both layer factories to one built over the local models registry
    // so ad-hoc tool instantiations (tests, integrators not using ToolRegistry)
    // get a working layer without extra wiring. ToolRegistry always passes
    // explicit factories that win over these defaults.
    this.modelLayer = dependencies.modelLayer ?? createModelLayerFactory(this.models)
    this.analysisLayer =
      dependencies.analysisLayer ??
      (this.dataLayer ? createAnalysisLayerFactory(this.models, this.dataLayer) : undefined)
    this.promptRegistry = dependencies.promptRegistry
    this.serverContext = dependencies.serverContext ?? {}
    this.domainRegistry = dependencies.domainRegistry
    this.summaryStrategies = dependencies.summaryStrategies
  }

  /** Tool name (override in subclasses) */
  get name(): string {
    throw new Error('Tool must implement name getter')
  }

  /**
   * The name a person reads where a client shows the tool, such as
   * `'Find Records'`. Every bundled tool declares one. Default: none, so a
   * client shows `name`.
   */
  get title(): string | undefined {
    return undefined
  }

  /** The tool class's `static icons`. */
  get icons(): Icon[] | undefined {
    const icons = (this.constructor as typeof BaseTool).icons
    return icons && [...icons]
  }

  /**
   * The JSON Schema of the object every complete result's `structuredContent`
   * holds, listed in `tools/list`. A tool declaring one returns its results
   * through `structuredResponse`; the server refuses a complete result whose
   * structured content does not validate, with an error result. Return the
   * same object on every call: the server compiles it once per object.
   * Default: none.
   */
  get outputSchema(): JsonSchema | undefined {
    return undefined
  }

  /** Base description without sections (override in subclasses) */
  get baseDescription(): string {
    throw new Error('Tool must implement baseDescription getter')
  }

  /** Zod raw shape for tool parameters (override in subclasses) */
  get inputSchema(): Record<string, ZodTypeAny> {
    throw new Error('Tool must implement inputSchema getter')
  }

  /** MCP tool annotations (override in subclasses to customize per-instance) */
  get annotations(): ToolAnnotations {
    return { ...(this.constructor as typeof BaseTool).defaultAnnotations }
  }

  /**
   * The arguments this call runs with once the answers it carries to the
   * tool's input requests complete them. `ToolRegistry` calls it before the
   * first interceptor, so every `before` hook sees, and may refuse or
   * rewrite, a value the user gave as it does any other argument, and
   * `execute` receives what the hooks left. A tool that takes values from
   * `inputResponse` into its arguments merges them here, never in `execute`.
   * The default returns `args` unchanged.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  completeArgs(args: Record<string, unknown>): Record<string, unknown> {
    return args
  }

  /**
   * Execute tool logic (override in subclasses). Returns the call's result,
   * or `this.requireInput(...)` to ask the user for input first.
   */
  async execute(_args: Record<string, unknown>): Promise<ToolCallResult> {
    throw new Error('Tool must implement execute method')
  }

  /**
   * Full tool description with usage rules appended.
   * Combines baseDescription + usageRules.
   */
  get description(): string {
    let desc = this.baseDescription

    const rules = this.getUsageRules()
    if (rules.length > 0) {
      desc += '\n\n' + rules.join('\n\n')
    }

    return desc
  }

  /**
   * Behavioral rules appended to the tool description (can be overridden).
   * Used to inject mandatory restrictions and usage instructions the LLM must follow.
   */
  getUsageRules(): string[] {
    return []
  }

  /** Generate model names from models configuration */
  getModelNames(): string[] {
    return Object.keys(this.models)
  }

  /** Generate model names excluding read-only models (for write operations) */
  getWritableModelNames(): string[] {
    return Object.keys(this.models).filter((name) => !this.models[name]!.api?.readOnly)
  }

  /**
   * Create a Zod enum or string schema from a list of values.
   * Falls back to z.string() when the list is empty (z.enum requires >= 1 value).
   */
  zodEnum(values: string[]): ZodTypeAny {
    return values.length > 0 ? z.enum(values as [string, ...string[]]) : z.string()
  }

  /** Validate model exists in configuration */
  validateModel(modelName: string): void {
    if (!this.models[modelName]) {
      const available = this.getModelNames().join(', ')
      throw new Error(`Unknown model: ${modelName}. Available models: ${available}`)
    }
  }

  /**
   * Throw, naming the attribute, when `attributes` hold a value a write of
   * `modelName` must not carry (`ModelLayer.writeRefusal`), such as a `url`
   * whose scheme is not http, https or mailto. Only the attributes given are
   * checked; a tool that writes calls it before it sends anything.
   */
  refuseUnwritableAttributes(modelName: string, attributes: Record<string, unknown>): void {
    const refusal = this.modelLayer?.(modelName).writeRefusal(attributes)
    if (refusal) throw new Error(`The ${modelName} was not written: ${refusal.message}.`)
  }

  /** Get model configuration */
  getModelConfig(modelName: string): ModelConfig | undefined {
    return this.models[modelName]
  }

  /**
   * Format an error into an LLM-facing ToolResult. Backend failures arrive
   * as the seam's typed taxonomy (`DataLayerError` subclasses) with messages
   * already parsed through the failing model's convention — no transport
   * duck-typing or convention parsing happens here.
   */
  formatError(error: Error): ToolResult {
    const errorMessage = this.truncateString(error.message, 5000)

    if (this.logger) {
      this.logger.error('Tool execution failed', {
        service: 'mcp-tools',
        tool: this.name,
        error: errorMessage,
        status: error instanceof ApiRequestError ? error.status : undefined,
        stack: error.stack
      })
    }

    return {
      content: [{ type: 'text', text: errorMessage }],
      isError: true
    }
  }

  /** Truncate string to maximum length */
  truncateString(str: string, maxLength: number): string {
    if (str.length <= maxLength) return str
    return str.substring(0, maxLength) + '...\n[truncated]'
  }

  /** Sanitize response data for display */
  sanitizeResponseData(data: unknown): string {
    return JSON.stringify(data, null, 2)
  }

  /** Format success response */
  formatResponse(
    data: string | Record<string, unknown>,
    { meta }: { meta?: Record<string, unknown> } = {}
  ): ToolResult {
    const text = typeof data === 'string' ? data : this.sanitizeResponseData(data)
    const response: ToolResult = {
      content: [
        {
          type: 'text',
          text
        }
      ]
    }
    if (meta) response._meta = meta
    return response
  }

  /**
   * A result whose `structuredContent` is `data` as JSON carries it, and
   * whose one text block is `sanitizeResponseData` of that value: by
   * default its complete serialization, so a client or host that reads
   * only one of the two sees the same thing. An override of
   * `sanitizeResponseData`, such as a truncating one, shapes the text only.
   */
  structuredResponse(
    data: Record<string, unknown>,
    { meta }: { meta?: Record<string, unknown> } = {}
  ): ToolResult {
    const structuredContent = JSON.parse(JSON.stringify(data)) as Record<string, unknown>
    return {
      content: [{ type: 'text', text: this.sanitizeResponseData(structuredContent) }],
      structuredContent,
      ...(meta && { _meta: meta })
    }
  }

  /**
   * Assert the data layer is available (i.e. the tool ran in an
   * authenticated context). Returns the instance for chaining.
   */
  requireDataLayer(): DataLayer {
    if (!this.dataLayer) {
      throw new Error('Not authenticated. Please authenticate first.')
    }
    return this.dataLayer
  }

  /** Fire-and-forget: store operation embedding for retrospective analysis */
  protected storeToolMemory(params: {
    toolName: string
    toolArgs: Record<string, unknown>
    toolOutput?: Record<string, unknown>
    userId?: string
  }): void {
    storeOperation({
      ...params,
      sessionId: this.serverContext.sessionId
    }).catch((err: Error) => {
      if (this.logger) {
        this.logger.warn('Vector storage failed', { service: 'mcp-tools', error: err.message })
      }
    })
  }

  /**
   * Send an MCP progress notification.
   * No-op if the client didn't request progress tracking (no progressToken).
   */
  protected async sendProgress(params: {
    progress: number
    total?: number
    message?: string
  }): Promise<void> {
    const token = this._extra?._meta?.progressToken
    if (token == null || !this._extra?.sendNotification) return

    await this._extra.sendNotification({
      method: 'notifications/progress',
      params: { progressToken: token, ...params }
    })
  }

  /**
   * Whether this call's client can be asked for input in `mode`: it declared
   * the `elicitation` capability with that mode, an empty declaration
   * counting as form only, and the server has a channel to reach it, which a
   * 2025-11-25 client over HTTP does not. A tool asks through `requireInput`
   * only when this holds, and otherwise answers without asking.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  protected canAsk(mode: ElicitationMode): boolean {
    return this._extra?.elicitationModes?.includes(mode) ?? false
  }

  /**
   * Ask the client for input before the call can complete. The client
   * fulfils `inputRequests` and calls the tool again with the same
   * arguments, its answers, which `inputResponse` reads, and `state`, which
   * `requestState` reads. The server seals `state` before it reaches the
   * client, which can read it but not alter it, and refuses it after ten
   * minutes, from another principal, or on a call to another tool or with
   * other arguments. Never ask a form for a secret.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  protected requireInput(inputRequests: InputRequests, state?: JsonValue): InputRequiredResult {
    if (Object.keys(inputRequests).length === 0 && state === undefined) {
      throw new Error(`${this.name}: requireInput needs a request for input or a state`)
    }
    return {
      resultType: 'input_required',
      ...(Object.keys(inputRequests).length > 0 && { inputRequests }),
      ...(state !== undefined && { requestState: state })
    }
  }

  /**
   * A request for the user to fill in a form `schema` describes: a Zod
   * object of strings, numbers, booleans and enums. Pass the same schema to
   * `inputResponse` to read the answer.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  protected elicit(message: string, schema: z.ZodObject): FormElicitationRequest {
    return formElicitation(message, schema)
  }

  /**
   * The user's answer to the request for input named `key`: accepted with
   * its content validated against `schema`, declined, or cancelled.
   * `undefined` when this call carries no answer to it, or the content does
   * not match `schema`; a tool then asks again.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  protected inputResponse<S extends ZodTypeAny>(
    key: string,
    schema: S
  ): ElicitationResponse<z.infer<S>> | undefined {
    return readElicitationResponse(this._extra?.inputResponses, key, schema)
  }

  /**
   * The state the previous round of this call handed to `requireInput`; `undefined` on its first round.
   *
   * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
   */
  protected requestState<T extends JsonValue = JsonValue>(): T | undefined {
    return this._extra?.requestState as T | undefined
  }

  /** Abort signal from the client request (if available) */
  protected get abortSignal(): AbortSignal | undefined {
    return this._extra?.signal
  }
}
