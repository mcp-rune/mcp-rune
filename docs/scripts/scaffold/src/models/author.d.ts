// The scaffold's `src/models/author.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/models/_model_.ts.ejs` in
// the mcp-rune-cli repository, rendered with domain, apps and OAuth enabled,
// and declares exactly what that file exports, typed as the template types
// it. The model `author` stands for the reader's own model.

export declare class Author extends BaseModel {
  static description: string
  static api: { endpoint: string }
  static attributes: Record<string, AttributeDefinition>
  static get attributesConfig(): Record<string, AttributeDefinition>
}

// ── Module-level imports and locals: in scope only for a fence at this path ──

import type { AttributeDefinition } from '@mcp-rune/mcp-rune/models'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

export {}
