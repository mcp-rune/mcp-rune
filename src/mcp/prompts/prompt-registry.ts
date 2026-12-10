/**
 * PromptRegistry — canonical interface and a minimal concrete implementation
 * for the framework's prompt surface.
 *
 * The framework consumes a `PromptRegistry` in three places: tool descriptions
 * (`SaveModelBaseTool` queries `getRequiredPromptRestrictions` /
 * `getBulkRecommendations` / `getPromptRequiredModels` / `getPromptNameByModel`
 * to enrich tool docs), MCP server registration (`createServer` calls
 * `getDefinitions` and `getPrompt`), and the optional `PromptCache` wrapper
 * (delegates a wider surface). Until now each consumer redeclared the shape
 * locally as a duck-typed interface — four interfaces that did not agree.
 *
 * This file is the single source of truth.
 *
 * Deployers either implement `PromptRegistry` directly (any shape goes —
 * keep it as small as your server needs) or extend `BasePromptRegistry` for
 * the standard register-by-name pattern with collision detection.
 */

import type { PromptMessage } from '#src/mcp/protocol/protocol-definitions.js'
import { grantsAll } from '#src/oauth2/scopes.js'

import type { BasePrompt } from '../prompts/base-prompt.js'
import type { PromptArgument } from './prompt-definitions.js'

/**
 * Handle for a prompt — the class itself, carrying both its constructor and
 * its statics (`fieldDefinitions`, `fieldGroups`, `sections`, …). Consumers
 * read statics for completion and tool-doc derivation; the registry calls
 * `new()` for `getPrompt()`.
 */
export type PromptClass = typeof BasePrompt

/** Definition surfaced via `getDefinitions()`, mapped onto MCP `prompts/list` entries. */
export interface PromptDefinition {
  name: string
  description?: string
  required?: boolean
  /** The arguments `prompts/get` takes; absent when the prompt declares none. */
  arguments?: PromptArgument[]
  [key: string]: unknown
}

/** Content returned by `getPrompt(name)`, passed back to the MCP server. */
export interface PromptResult {
  description: string
  messages: unknown[]
}

/**
 * The canonical PromptRegistry interface.
 *
 * Required methods are consumed unconditionally by the framework. Optional
 * methods are consumed via runtime feature-detect (`typeof method === 'function'`)
 * and exist so deployers can enrich tool descriptions, expose cache stats, or
 * back `PromptCache` without being forced to implement every hook.
 */
export interface PromptRegistry {
  /** Required: list prompt definitions for MCP `prompts/list`. */
  getDefinitions(): PromptDefinition[]

  /** Required: resolve a prompt by name for MCP `prompts/get`, built with the request's arguments. */
  getPrompt(name: string, args?: Record<string, string>): PromptResult

  /** Required: look up a prompt class by name (used for completion / field metadata). */
  getPromptClass(name: string): PromptClass | null

  /** Optional: expose cache stats to `/health` and `/cache-stats`. */
  getStats?(): Record<string, unknown>

  /**
   * Optional: the model-bound prompt classes this registry holds, keyed by
   * model name. Consumed by boot validation (`createServer`) to include
   * prompts in `validateRegistries`. Bespoke registries may omit it — their
   * prompt declarations then sit outside boot validation's sight.
   */
  getModelBoundClasses?(): Record<string, PromptClass>

  /** Optional: feature-detected by `SaveModelBaseTool` to enrich tool descriptions. */
  getPromptNameByModel?(model: string): string | null
  getPromptClassByModel?(model: string): PromptClass | null
  getPromptRequiredModels?(): string[]
  getRequiredPromptRestrictions?(): string | null
  getBulkRecommendations?(): string | null

  /** Optional: consumed by `PromptCache` delegation when the cache wraps this registry. */
  getAllPromptNames?(): string[]
  getRequiredPrompts?(): unknown[]
  getPromptMap?(): Record<string, unknown>
  getToolDocDescriptionList?(): string
  getBulkRecommendedPrompts?(): unknown[]
  getFormSchema?(promptName: string): Record<string, unknown>

  /** Optional: consumed by `GetPromptGuideTool` for deployer-specific instance construction. */
  getPromptInstance?(
    name: string,
    args: Record<string, string>
  ): { promptContent: string | PromptMessage[]; description: string } | null
  getUnknownPromptError?(name: string): string
}

/** Options for `BasePromptRegistry.register`. */
export interface RegisterOptions {
  /** Definition fields surfaced via `getDefinitions()`. */
  description?: string
  required?: boolean
  /** Model this prompt is associated with — populates `getPromptByModel` lookups. */
  model?: string
  /** Identifier of the contributor (an extension key, or `<built-in>`) for collision diagnostics. */
  ownerKey?: string
}

const BUILT_IN_OWNER = '<built-in>'

/**
 * The arguments `promptClass` declares in `static arguments`, or none. A class
 * that does not extend `BasePrompt`, which a hand-written registry may return,
 * reaches `Function.prototype.arguments` instead, an accessor that throws in
 * strict code, so only a static the class or an ancestor defines is read.
 */
function argumentsDeclaredBy(promptClass: PromptClass): readonly PromptArgument[] {
  for (
    let owner: unknown = promptClass;
    typeof owner === 'function' && owner !== Function.prototype;
    owner = Object.getPrototypeOf(owner)
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, 'arguments')
    if (descriptor) return Array.isArray(descriptor.value) ? descriptor.value : []
  }
  return []
}

/** The arguments `promptClass` declares, of `args`; every one of `args` when it declares none. */
function declaredArguments(
  promptClass: PromptClass,
  args: Record<string, string>
): Record<string, string> {
  const declared = argumentsDeclaredBy(promptClass)
  if (declared.length === 0) return args
  const names = new Set(declared.map((argument) => argument.name))
  return Object.fromEntries(Object.entries(args).filter(([name]) => names.has(name)))
}

/** The required arguments `promptClass` declares that `args` lacks. */
export function missingRequiredArguments(
  promptClass: PromptClass,
  args: Record<string, string> = {}
): string[] {
  return argumentsDeclaredBy(promptClass)
    .filter((argument) => argument.required && !Object.hasOwn(args, argument.name))
    .map((argument) => argument.name)
}

/**
 * `registry` as a caller granted `grantedScopes`, already expanded by their
 * implications, sees it: a prompt whose `requiredScopes` those scopes do not
 * satisfy is absent from every lookup and every list of names, models or
 * classes, so a tool reading prompts through the view answers it as an
 * unknown one. While a prompt is hidden, nothing the view answers is the
 * registry's own text, which may name it: the guide list and the required
 * prompts' restrictions are written from the granted definitions, in the
 * format `BasePromptRegistry` writes them, the bulk recommendations are
 * absent, and an unknown prompt gets the default error. With nothing hidden,
 * and for the stats, the registry answers.
 */
export function promptsGrantedBy(
  registry: PromptRegistry,
  grantedScopes: readonly string[]
): PromptRegistry {
  const granted = <T extends PromptClass>(promptClass: T | null | undefined): T | null =>
    promptClass && grantsAll(grantedScopes, promptClass.requiredScopes ?? []) ? promptClass : null
  const grantedName = (name: string): boolean => granted(registry.getPromptClass(name)) !== null
  const view: PromptRegistry = {
    getDefinitions: () => registry.getDefinitions().filter(({ name }) => grantedName(name)),
    getPrompt: (name, args) => {
      if (!grantedName(name)) throw new Error(`Prompt "${name}" not found in registry.`)
      return registry.getPrompt(name, args)
    },
    getPromptClass: (name) => granted(registry.getPromptClass(name))
  }
  if (registry.getModelBoundClasses) {
    const classes = registry.getModelBoundClasses.bind(registry)
    view.getModelBoundClasses = () =>
      Object.fromEntries(
        Object.entries(classes()).filter(([, promptClass]) => granted(promptClass))
      )
  }
  if (registry.getPromptClassByModel) {
    const byModel = registry.getPromptClassByModel.bind(registry)
    view.getPromptClassByModel = (model) => granted(byModel(model))
  }
  if (registry.getPromptNameByModel) {
    const nameByModel = registry.getPromptNameByModel.bind(registry)
    view.getPromptNameByModel = (model) => {
      const name = nameByModel(model)
      return name !== null && grantedName(name) ? name : null
    }
  }
  if (registry.getAllPromptNames) {
    const names = registry.getAllPromptNames.bind(registry)
    view.getAllPromptNames = () => names().filter(grantedName)
  }
  if (registry.getPromptInstance) {
    const instance = registry.getPromptInstance.bind(registry)
    view.getPromptInstance = (name, args) => (grantedName(name) ? instance(name, args) : null)
  }
  if (registry.getFormSchema) {
    const formSchema = registry.getFormSchema.bind(registry)
    view.getFormSchema = (name) => {
      if (!grantedName(name)) throw new Error(`Unknown prompt: ${name}`)
      return formSchema(name)
    }
  }
  const hidesAny = (): boolean => registry.getDefinitions().some(({ name }) => !grantedName(name))
  const grantedModel = (model: string): boolean => {
    const name = registry.getPromptNameByModel?.(model)
    if (name !== undefined) return name !== null && grantedName(name)
    return granted(registry.getPromptClassByModel?.(model)) !== null
  }
  const grantedEntry = (entry: unknown): boolean => {
    const name = Array.isArray(entry)
      ? entry[0]
      : (entry as { name?: unknown } | null | undefined)?.name
    return typeof name === 'string' && grantedName(name)
  }
  const grantedMap = (map: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(map).filter(([, name]) => typeof name === 'string' && grantedName(name))
    )
  const unlessHiding = <K extends keyof PromptRegistry>(
    method: K,
    whileHiding: NonNullable<PromptRegistry[K]>
  ): void => {
    const own = registry[method]
    if (typeof own !== 'function') return
    const bound = (own as (...args: unknown[]) => unknown).bind(registry)
    Object.assign(view, {
      [method]: (...args: unknown[]) =>
        hidesAny() ? (whileHiding as (...args: unknown[]) => unknown)(...args) : bound(...args)
    })
  }

  if (registry.getStats) view.getStats = registry.getStats.bind(registry)
  unlessHiding('getPromptRequiredModels', () =>
    registry.getPromptRequiredModels!().filter(grantedModel)
  )
  unlessHiding('getRequiredPrompts', () => registry.getRequiredPrompts!().filter(grantedEntry))
  unlessHiding('getBulkRecommendedPrompts', () =>
    registry.getBulkRecommendedPrompts!().filter(grantedEntry)
  )
  unlessHiding('getPromptMap', () => grantedMap(registry.getPromptMap!()))
  unlessHiding('getBulkRecommendations', () => null)
  unlessHiding('getUnknownPromptError', (name: string) => `Unknown prompt: ${name}`)
  unlessHiding('getRequiredPromptRestrictions', () => {
    const modelOf = new Map(
      Object.entries(registry.getPromptMap?.() ?? {}).map(([model, name]) => [name, model])
    )
    const lines = registry
      .getDefinitions()
      .filter(({ name, required }) => required === true && grantedName(name))
      .map(
        ({ name }) =>
          `- "${modelOf.get(name) ?? name}" - First call get_prompt_guide(guide_name: "${name}")`
      )
    return lines.length > 0 ? lines.join('\n') : null
  })
  unlessHiding('getToolDocDescriptionList', () =>
    registry
      .getDefinitions()
      .filter(({ name }) => grantedName(name))
      .map(({ name, description }) => `- "${name}" - ${description ?? ''}`)
      .join('\n')
  )
  return view
}

interface RegistryEntry {
  promptClass: PromptClass
  description?: string
  required?: boolean
  model?: string
}

/**
 * BasePromptRegistry — a minimal concrete `PromptRegistry` with
 * name-based registration and fail-fast collision detection.
 *
 * Mirrors the shape of `SummaryStrategyRegistry`: names are globally unique,
 * duplicates throw at registration with both contributor keys in the error.
 *
 * Deployers with bespoke prompt-lookup logic (dynamic prompts, multi-source
 * registries, custom enrichment for `SaveModelBaseTool`) implement
 * `PromptRegistry` directly instead.
 */
export class BasePromptRegistry implements PromptRegistry {
  private readonly _entries = new Map<string, RegistryEntry>()
  private readonly _owners = new Map<string, string>()
  private readonly _modelToName = new Map<string, string>()

  register(name: string, promptClass: PromptClass, options: RegisterOptions = {}): void {
    const ownerKey = options.ownerKey ?? BUILT_IN_OWNER
    const existingOwner = this._owners.get(name)
    if (existingOwner !== undefined) {
      throw new Error(
        `Prompt "${name}" attempted by "${ownerKey}" is already registered by ` +
          `"${existingOwner}". Prompt names must be globally unique.`
      )
    }
    this._entries.set(name, {
      promptClass,
      description: options.description,
      required: options.required,
      model: options.model
    })
    this._owners.set(name, ownerKey)
    if (options.model !== undefined) {
      const existingModelName = this._modelToName.get(options.model)
      if (existingModelName !== undefined) {
        throw new Error(
          `Model "${options.model}" already has prompt "${existingModelName}"; ` +
            `cannot also bind to "${name}" (from "${ownerKey}").`
        )
      }
      this._modelToName.set(options.model, name)
    }
  }

  getModelBoundClasses(): Record<string, PromptClass> {
    const out: Record<string, PromptClass> = {}
    for (const [model, name] of this._modelToName) {
      const entry = this._entries.get(name)
      if (entry) out[model] = entry.promptClass
    }
    return out
  }

  getDefinitions(): PromptDefinition[] {
    return [...this._entries.entries()].map(([name, entry]) => {
      const def: PromptDefinition = { name }
      if (entry.description !== undefined) def.description = entry.description
      if (entry.required !== undefined) def.required = entry.required
      const declared = argumentsDeclaredBy(entry.promptClass)
      if (declared.length > 0) def.arguments = declared.map((argument) => ({ ...argument }))
      return def
    })
  }

  getPrompt(name: string, args: Record<string, string> = {}): PromptResult {
    const entry = this._entries.get(name)
    if (!entry) {
      throw new Error(`Prompt "${name}" not found in registry.`)
    }
    const instance = new entry.promptClass(declaredArguments(entry.promptClass, args))
    const content = instance.promptContent
    return {
      description: instance.description ?? entry.description ?? '',
      messages:
        typeof content === 'string'
          ? [{ role: 'user', content: { type: 'text', text: content } }]
          : Array.isArray(content)
            ? content
            : []
    }
  }

  getPromptClass(name: string): PromptClass | null {
    return this._entries.get(name)?.promptClass ?? null
  }

  getAllPromptNames(): string[] {
    return [...this._entries.keys()]
  }

  getPromptNameByModel(model: string): string | null {
    return this._modelToName.get(model) ?? null
  }

  getPromptClassByModel(model: string): PromptClass | null {
    const name = this._modelToName.get(model)
    return name ? (this._entries.get(name)?.promptClass ?? null) : null
  }

  /** @internal — for diagnostic logging. */
  ownerOf(name: string): string | undefined {
    return this._owners.get(name)
  }

  // ===========================================================================
  // Optional PromptRegistry methods — implemented with sensible defaults so
  // BasePromptRegistry can be passed directly to `createPromptCache` and other
  // consumers that previously required a hand-rolled custom registry.
  // ===========================================================================

  getRequiredPrompts(): Array<[string, RegistryEntry]> {
    return [...this._entries.entries()].filter(([, entry]) => entry.required === true)
  }

  getPromptRequiredModels(): string[] {
    return this.getRequiredPrompts()
      .map(([, entry]) => entry.model)
      .filter((m): m is string => typeof m === 'string')
  }

  getPromptMap(): Record<string, string> {
    const map: Record<string, string> = {}
    for (const [name, entry] of this._entries) {
      if (entry.model !== undefined) map[entry.model] = name
    }
    return map
  }

  getToolDocDescriptionList(): string {
    return [...this._entries.entries()]
      .map(([name, entry]) => `- "${name}" - ${entry.description ?? ''}`)
      .join('\n')
  }

  getRequiredPromptRestrictions(): string | null {
    const required = this.getRequiredPrompts()
    if (required.length === 0) return null
    return required
      .map(
        ([name, entry]) =>
          `- "${entry.model ?? name}" - First call get_prompt_guide(guide_name: "${name}")`
      )
      .join('\n')
  }

  getBulkRecommendedPrompts(): Array<[string, RegistryEntry]> {
    // Default implementation: no prompts marked as bulk-recommended. Subclasses
    // override to surface model-specific bulk-creation patterns.
    return []
  }

  getBulkRecommendations(): string | null {
    return null
  }

  getFormSchema(name: string): Record<string, unknown> {
    const entry = this._entries.get(name)
    if (!entry) {
      throw new Error(`Unknown prompt: ${name}`)
    }
    const promptClass = entry.promptClass as PromptClass & {
      toFormSchema?: () => Record<string, unknown>
    }
    if (typeof promptClass.toFormSchema !== 'function') {
      throw new Error(
        `Prompt "${name}" does not implement toFormSchema(). Override BasePromptRegistry.getFormSchema to provide one.`
      )
    }
    const schema = promptClass.toFormSchema() as unknown as Record<string, unknown>
    if (entry.model !== undefined) schema.modelName = entry.model
    return schema
  }
}
