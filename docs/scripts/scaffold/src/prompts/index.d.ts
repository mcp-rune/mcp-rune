// The scaffold's `src/prompts/index.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/prompts/index.ts.ejs` in
// the mcp-rune-cli repository, rendered with domain, apps and OAuth enabled,
// and declares exactly what that file exports, typed as the template types
// it. The prompts it registers stand for the reader's own models.

export declare const promptRegistry: BasePromptRegistry

// ── Module-level imports and locals: in scope only for a fence at this path ──

import { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'

import { Book } from '../models/book.js'
import { Author } from '../models/author.js'
import { BookPrompt } from './book-prompt.js'
import { AuthorPrompt } from './author-prompt.js'

export {}
