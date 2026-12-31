// The scaffold's `src/prompts/index.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/prompts/index.ts.ejs` in
// the mcp-rune-cli repository, rendered with domain, apps and OAuth enabled,
// and declares exactly what that file exports, typed as the template types
// it. The prompts it registers stand for the reader's own models.

import type { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'

export declare const promptRegistry: BasePromptRegistry
