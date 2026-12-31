// The scaffold's `src/profiles.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/profiles.ts.ejs` in the
// mcp-rune-cli repository, rendered with domain, apps and OAuth enabled, and
// declares exactly what that file exports, typed as the template types it.

export interface Profile {
  tools: string[] | null
  toolsExclude: string[] | null
  apps: 'enabled' | 'disabled'
}

export declare const PROFILES: {
  readonly full: { readonly tools: null; readonly toolsExclude: null; readonly apps: 'enabled' }
  readonly chat: {
    readonly tools: null
    readonly toolsExclude: ['find_records', 'search_records', 'list_models']
    readonly apps: 'enabled'
  }
  readonly agent: { readonly tools: null; readonly toolsExclude: null; readonly apps: 'disabled' }
  readonly classify: {
    readonly tools: ['update_model']
    readonly toolsExclude: null
    readonly apps: 'disabled'
  }
}

export type ProfileName = keyof typeof PROFILES

export declare function getProfile(name: string): Profile

// ── Module-level imports and locals: in scope only for a fence at this path ──

export {}
