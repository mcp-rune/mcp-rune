import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import type { ModelForm } from '#src/mcp/model-layer/model-layer.js'
import type { JsonSchema } from '#src/mcp/protocol/protocol-definitions.js'

import { MissingRequiredFieldsError } from '../../data-layer/errors.js'
import { SaveModelBaseTool } from '../save-model-base-tool.js'
import type { ToolAnnotations, ToolCallResult, ToolResult } from '../tool-result.js'
import { CREATE_MODEL_OUTPUT_SCHEMA } from './output-schemas.js'

const MISSING_FIELDS = 'missing_fields'

/** The most fields one form asks for: the limit Claude's clients document. */
const MAX_FORM_FIELDS = 64

interface AskedFields {
  asked: string[]
}

function askedFields(state: unknown): string[] | undefined {
  const asked = (state as Partial<AskedFields> | undefined)?.asked
  return Array.isArray(asked) && asked.every((field) => typeof field === 'string')
    ? asked
    : undefined
}

/**
 * Tool for creating new records.
 *
 * Delegates CRUD to ModelService. Owns MCP concerns:
 * input schema, response formatting, vector storage, usage rules.
 *
 * Supports parent_path for creating nested resources
 * (e.g., parent_path="titles/42/assets").
 *
 * When the data layer refuses the create for missing required fields and
 * the call's client can show a form, the tool asks the user for them in one
 * form and creates the record on the retry with the answers, which
 * `completeArgs` merges into the attributes before any interceptor runs, so
 * every hook polices them as attributes passed in the call. It asks only
 * when a form can hold every missing field: none is secret or of a kind a
 * flat form cannot express, and there are at most 64. Every other refusal
 * is answered with an error result naming the fields, which tells the
 * assistant to ask the user for each but a secret one: a secret has to be
 * supplied out of band, never typed into the conversation.
 */
export class CreateModelTool extends SaveModelBaseTool {
  override get name(): string {
    return 'create_model'
  }

  override get title(): string {
    return 'Create Record'
  }

  override get outputSchema(): JsonSchema {
    return CREATE_MODEL_OUTPUT_SCHEMA
  }

  override get annotations(): ToolAnnotations {
    return {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    }
  }

  override get baseDescription(): string {
    const scope = this.serverContext.name ? ` in the ${this.serverContext.name} API` : ''
    return (
      `Create a single record${scope}. Provide the required attributes for the model. ` +
      'For multiple records, use bulk_action_models instead — never call this tool more than once per turn.'
    )
  }

  override get inputSchema(): Record<string, ZodTypeAny> {
    return {
      model: this.zodEnum(this.getWritableModelNames()).describe(
        'Model name to create. For complex models: call get_prompt_guide first to get valid attribute values.'
      ),
      attributes: z.record(z.string(), z.unknown()).describe('Model attributes as key-value pairs'),
      parent_path: z
        .string()
        .describe(
          "Parent path for nested resources: '{parent_endpoint}/{parent_id}/{model_endpoint}' " +
            "(e.g., 'titles/42/assets'). Required when model has standalone: false. " +
            'Use list_models to discover parent relationships and endpoint names.'
        )
        .optional(),
      user_id: z
        .string()
        .describe(
          'User ID to impersonate (service accounts only). When provided, creates resources belonging to the specified user.'
        )
        .optional(),
      plan_id: z
        .string()
        .describe('Plan ID from preview_mutation_plan for batch tracking in Changeset')
        .optional()
    }
  }

  override async execute(args: Record<string, unknown>): Promise<ToolCallResult> {
    try {
      const service = this.requireDataLayer()

      const { model, attributes, parent_path, user_id } = args as {
        model: string
        attributes: Record<string, unknown>
        parent_path?: string
        user_id?: string
      }

      this.validateModel(model)
      const options =
        user_id || parent_path
          ? { ...(user_id && { userId: user_id }), ...(parent_path && { parentPath: parent_path }) }
          : undefined

      const asked = askedFields(this.requestState())
      if (asked) {
        const answer = this.inputResponse(MISSING_FIELDS, this.formFor(model, asked).schema)
        if (answer && answer.action !== 'accept') return this.unansweredResult(asked, answer.action)
      }

      let data: Record<string, unknown>
      try {
        data = await service.create(model, attributes, options)
      } catch (error) {
        if (error instanceof MissingRequiredFieldsError) {
          return this.askForMissingFields(model, error)
        }
        throw error
      }

      this.storeToolMemory({
        toolName: 'create_model',
        toolArgs: { model, attributes },
        toolOutput: data,
        userId: user_id
      })

      return this.structuredResponse({ status: 'created', model, id: data.id })
    } catch (error) {
      return this.formatError(error as Error)
    }
  }

  override completeArgs(args: Record<string, unknown>): Record<string, unknown> {
    const asked = askedFields(this.requestState())
    const { model, attributes } = args
    if (!asked || typeof model !== 'string' || !this.getWritableModelNames().includes(model)) {
      return args
    }
    const answer = this.inputResponse(MISSING_FIELDS, this.formFor(model, asked).schema)
    if (answer?.action !== 'accept') return args
    return {
      ...args,
      attributes: { ...(attributes as Record<string, unknown>), ...answer.content }
    }
  }

  private formFor(model: string, fields: readonly string[]): ModelForm {
    return this.modelLayer!(model).formFor(fields)
  }

  private askForMissingFields(model: string, error: MissingRequiredFieldsError): ToolCallResult {
    const form = this.formFor(model, error.missingFields)
    const fitsOneForm =
      form.unaskable.length === 0 && form.fields.length > 0 && form.fields.length <= MAX_FORM_FIELDS
    if (!fitsOneForm || !this.canAsk('form')) {
      return this.missingFieldsResult(model, error.missingFields, form.secret)
    }
    return this.requireInput(
      {
        [MISSING_FIELDS]: this.elicit(
          `Fill in the fields this ${model} needs before it can be created.`,
          form.schema
        )
      },
      { asked: form.fields } satisfies AskedFields
    )
  }

  private missingFieldsResult(
    model: string,
    fields: readonly string[],
    secret: readonly string[]
  ): ToolResult {
    const askable = fields.filter((field) => !secret.includes(field))
    const ask =
      askable.length > 0
        ? ` Ask the user for ${askable.join(', ')}, then call create_model again with them in attributes.`
        : ''
    const [verb, pronoun, supplied] =
      secret.length === 1 ? ['is', 'it', 'it has'] : ['are', 'them', 'they have']
    const outOfBand =
      secret.length > 0
        ? ` ${secret.join(', ')} ${verb} secret: ` +
          `never ask the user to type ${pronoun} into this conversation, and do not accept ${pronoun} if they offer; ` +
          `${supplied} to be supplied out of band, through whatever this deployment provides for credentials.`
        : ''
    const prompt = this.getRequiredPromptName(model)
    const guided = prompt
      ? ` For a guided form, call get_prompt_guide with guide_name "${prompt}".`
      : ''
    return {
      content: [
        {
          type: 'text',
          text: `Missing required fields: ${fields.join(', ')}.${ask}${outOfBand}${guided}`
        }
      ],
      isError: true
    }
  }

  private unansweredResult(fields: readonly string[], action: 'decline' | 'cancel'): ToolResult {
    const outcome = action === 'decline' ? 'declined' : 'dismissed'
    return {
      content: [
        {
          type: 'text',
          text:
            `Missing required fields: ${fields.join(', ')}. The user ${outcome} the form asking ` +
            'for them, so nothing was created.'
        }
      ],
      isError: true
    }
  }
}
