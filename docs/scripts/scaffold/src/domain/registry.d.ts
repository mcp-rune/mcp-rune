// The scaffold's `src/domain/registry.ts`, modelled for the guide fences
// marked check=scaffold: it mirrors `templates/advanced/__only_if_withDomain__/src/domain/registry.ts`
// in the mcp-rune-cli repository, and declares exactly what that file
// exports, typed as the template types it.

import type { DomainRegistry } from '@mcp-rune/mcp-rune/domain'

export declare function createDomainRegistry(): DomainRegistry

// ── Module-level locals: in scope only for a fence at this path ──

declare const domainModules: import('@mcp-rune/mcp-rune/domain').DomainModule[]

export {}
