// The scaffold's `src/prompts/author-prompt.ts`, modelled for the guide fences
// marked check=scaffold: it mirrors `templates/advanced/src/prompts/_model_-prompt.ts.ejs`
// in the mcp-rune-cli repository, rendered with domain, apps and OAuth
// enabled, and declares exactly what that file exports, typed as the
// template types it. The model `author` stands for the reader's own model.

export declare class AuthorPrompt extends BasePrompt {
  static formStrategy: FormStrategyType
  get promptContent(): string
}

// ── Module-level imports and locals: in scope only for a fence at this path ──

import { BasePrompt, derivePromptSchema, PromptContentBuilder } from '@mcp-rune/mcp-rune/prompts'
import type { FormStrategyType } from '@mcp-rune/mcp-rune/prompts'

import { Author } from '../models/author.js'

export {}
