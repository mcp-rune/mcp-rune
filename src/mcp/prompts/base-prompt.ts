/**
 * BasePrompt — definition class for MCP prompts.
 *
 * An instance is built for one `prompts/get` request, or one
 * `get_prompt_guide` call, and holds its arguments in `args`; its
 * `promptContent` is the text of one user message, or the message list itself
 * when the prompt returns images, embedded resources or several messages.
 *
 * Holds the static configuration that describes a prompt:
 *   - `strategy`         — stateless / hybrid / stateful
 *   - `sections`         — user-facing workflow structure
 *   - `fieldGroups`      — semantic groupings used by validation + extraction
 *   - `fieldDefinitions` — per-field schema, validation, completion
 *
 * Subclasses override these four static maps and a `get promptContent()`
 * getter that assembles the documentation via `PromptContentBuilder`
 * (see `./prompt-content-builder.ts`).
 *
 * The type vocabulary (`Section`, `FieldGroup`, `PromptFieldDefinition`, …)
 * lives in `./prompt-definitions.ts`. Rendering helpers live as pure
 * functions in `./generators/` and are reached through
 * `PromptContentBuilder`, not from this class.
 */

import type { PromptMessage } from '#src/mcp/protocol/protocol-definitions.js'

import type {
  FieldGroup,
  FormSchema,
  FormSchemaFieldDefinition,
  FormStrategyType,
  PromptArgument,
  PromptFieldDefinition,
  Section
} from './prompt-definitions.js'

export class BasePrompt {
  /**
   * The arguments `prompts/get` takes, listed by `prompts/list`. A request
   * missing a required one is refused with invalid params before the prompt
   * is built; an argument not declared here is ignored. A prompt that
   * declares none receives every argument sent.
   */
  static arguments: readonly PromptArgument[] = []

  /** The arguments the prompt was requested with, by name; empty when none were given. */
  readonly args: Record<string, string>

  constructor(args: Record<string, string> = {}) {
    this.args = args
  }

  /**
   * Assembled prompt content: a string, sent as one user text message, or
   * the messages themselves, each with text, image, audio, a resource link
   * or an embedded resource. Subclasses override with a getter, built with
   * `PromptContentBuilder` for a form guide. Returns an empty string by
   * default so the base class can be instantiated for inspection.
   */
  get promptContent(): string | PromptMessage[] {
    return ''
  }

  /**
   * Optional per-instance description shown in `prompts/get` responses.
   * Falls back to the registry entry's description. `declare` so subclasses
   * can override with a `get description()` getter without being shadowed by
   * an emitted class field.
   */
  declare description?: string

  /** Form-strategy type for this prompt. Override in subclasses. */
  static formStrategy: FormStrategyType = 'stateless'

  /** Sections define the user-facing workflow structure. */
  static sections: Record<string, Section> = {}

  /** Field groups organized for validation and technical structure. */
  static fieldGroups: Record<string, FieldGroup> = {}

  /** Field definitions with validation and extraction hints. */
  static fieldDefinitions: Record<string, PromptFieldDefinition> = {}

  /**
   * OAuth scopes a token must hold to get this prompt, e.g. `['books:read']`.
   * Enforced by `HttpServer` when its `scopes` option is given this prompt's
   * registry (see `src/mcp/scope-enforcement.ts`). Default: none.
   */
  static requiredScopes: readonly string[] = []

  /** Get default values for all fields. */
  static getDefaults(): Record<string, unknown> {
    const defaults: Record<string, unknown> = {}
    for (const [fieldName, fieldDef] of Object.entries(this.fieldDefinitions)) {
      if (fieldDef.default !== undefined) {
        defaults[fieldName] = fieldDef.default
      }
    }
    return defaults
  }

  /**
   * Get default form state for the interactive form.
   * Subclasses may override to provide custom defaults.
   */
  getDefaultFormState(): Record<string, unknown> {
    return (this.constructor as typeof BasePrompt).getDefaults()
  }

  /**
   * Strategy-specific intro fragment used by subclasses when composing their
   * `static description`. Downstream consumers embed this as:
   *   `static description = `${MyPrompt.getStrategyIntro()} something.``
   */
  static getStrategyIntro(): string {
    switch (this.formStrategy) {
      case 'stateless':
        return 'Guide for creating'
      case 'hybrid':
        return 'Interactive guide for creating'
      case 'stateful':
        return 'REQUIRED interactive guided prompt for creating'
      default:
        return 'Guide for creating'
    }
  }

  /** Get section by group name (reverse lookup). */
  static getSectionForGroup(groupName: string): {
    name: string
    title: string
    description: string
    required: boolean
    groups: string[]
  } | null {
    for (const [sectionName, section] of Object.entries(this.sections)) {
      if (section.groups.includes(groupName)) {
        return { name: sectionName, ...section }
      }
    }
    return null
  }

  /**
   * Serialize prompt class metadata into a transport-safe form schema.
   * Used by the custom `prompts/getFormSchema` MCP handler.
   *
   * Handles:
   * - Converting RegExp validation.pattern to string
   * - Stripping function-type validators (server handles those via validate_form)
   * - Including completion config as-is (client uses it for autocomplete)
   */
  static toFormSchema(): FormSchema {
    const fieldDefinitions: Record<string, FormSchemaFieldDefinition> = {}
    for (const [fieldName, def] of Object.entries(this.fieldDefinitions || {})) {
      const fieldSchema: FormSchemaFieldDefinition = {
        type: def.type,
        required: !!def.required,
        description: def.description || ''
      }
      if (def.label) fieldSchema.label = def.label
      if (def.examples) fieldSchema.examples = def.examples
      if (def.enumValues) fieldSchema.enumValues = def.enumValues
      if (def.format) fieldSchema.format = def.format
      if (def.default !== undefined) fieldSchema.default = def.default
      if (def.completion) fieldSchema.completion = def.completion

      if (def.validation) {
        const validation: Record<string, unknown> = {}
        for (const [key, val] of Object.entries(def.validation)) {
          if (val instanceof RegExp) {
            validation[key] = val.source
          } else if (typeof val !== 'function') {
            validation[key] = val
          }
        }
        if (Object.keys(validation).length > 0) {
          fieldSchema.validation = validation
        }
      }

      fieldDefinitions[fieldName] = fieldSchema
    }

    return {
      name: this.name,
      title: (this as unknown as { title?: string }).title || this.name,
      description: (this as unknown as { description?: string }).description || '',
      modelName: (this as unknown as { modelName?: string }).modelName || null,
      formStrategy: this.formStrategy || 'stateless',
      fieldDefinitions,
      fieldGroups: this.fieldGroups || {},
      sections: this.sections || {},
      defaults: this.getDefaults()
    }
  }
}
