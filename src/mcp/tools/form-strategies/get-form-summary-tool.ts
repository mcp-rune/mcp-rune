/**
 * Tool for generating form summaries before submission
 *
 * This is a strategy tool that doesn't require API authentication.
 * It generates human-readable and technical summaries using the appropriate strategy.
 */

import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import { coerceToObject } from '#src/core/helpers.js'
import type { FormSummaryRenderer } from '#src/mcp/prompts/form-strategies/form-strategy-definitions.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'

import { BaseFormStrategyTool } from './base-form-strategy-tool.js'

export class GetFormSummaryTool extends BaseFormStrategyTool {
  get name(): string {
    return 'get_form_summary'
  }

  get title(): string {
    return 'Get Form Summary'
  }

  get baseDescription(): string {
    return `Get a server-generated summary of form fields before submission.

Returns both human-readable and technical (API-ready) summaries.
Useful for presenting a confirmation to the user before final submission.

Supported by: Hybrid and Stateful strategy models
Not supported by: Stateless strategy models`
  }

  get inputSchema(): Record<string, ZodTypeAny> {
    return {
      model: z.string().describe('Model name'),
      fields: z.record(z.string(), z.unknown()).describe('Field values to summarize')
    }
  }

  async execute(args: Record<string, unknown>): Promise<ToolResult> {
    const { model } = args as { model: string }

    // Coerce fields to object - LLMs sometimes pass JSON strings instead of objects
    const fields = coerceToObject(args.fields)
    if (args.fields !== undefined && fields === null) {
      return this.formatResponse({
        error: 'fields must be a valid object or JSON string, received: ' + typeof args.fields
      })
    }

    if (this.logger) {
      this.logger.info('get_form_summary invoked', {
        service: 'mcp-tools',
        tool: 'get_form_summary',
        model,
        fieldCount: Object.keys(fields || {}).length
      })
    }

    // Get the prompt class for this model
    const promptClass = this.getPromptClassByModel(model)

    if (!promptClass) {
      return this.formatUnknownModelError(model)
    }

    // Get the strategy for this prompt
    const strategy = this.getFormStrategy(
      promptClass as { formStrategy?: 'stateless' | 'hybrid' | 'stateful' }
    )

    // Check if summary generation is supported
    const check = this.checkOperation(strategy, 'generateSummary', model)
    if (!check.supported) {
      return this.formatOperationError(check.error!)
    }

    // Generate summary — thread the registry-supplied renderer through so
    // deployers can customize the human/technical format without subclassing.
    const generateSummary = (
      strategy as unknown as {
        generateSummary: (
          pc: unknown,
          f: Record<string, unknown>,
          ctx: Record<string, unknown>,
          renderer: FormSummaryRenderer
        ) => Record<string, unknown>
      }
    ).generateSummary.bind(strategy)
    const result = generateSummary(promptClass, fields || {}, { model }, this.summaryRenderer)

    if (this.logger) {
      this.logger.info('get_form_summary result', {
        service: 'mcp-tools',
        tool: 'get_form_summary',
        model,
        hasHumanSummary: !!result.human,
        hasTechnicalSummary: !!result.technical
      })
    }

    return this.formatResponse(result)
  }
}
