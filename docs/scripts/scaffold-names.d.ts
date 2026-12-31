// The names a project scaffolded by `@mcp-rune/create` owns, declared for
// the `ts` fences of the guides that say `check=scaffold`: check-fences.mjs
// compiles such a fence with this file in scope, and no other fence.
//
// Each name is typed as the scaffold's templates type it, in the
// mcp-rune-cli repository: `templates/advanced/src/config.ts.ejs`
// (`toolRegistry`, `promptRegistry`, `domainRegistry`, `appRegistry`,
// `mcpConfig`), `templates/advanced/src/tools/index.ts.ejs` (`apiUrl`,
// `createApiClient`), `templates/advanced/src/models/index.ts.ejs`
// (`MODEL_CLASSES`) and
// `templates/advanced/__only_if_hasHttp__/src/servers/remote.ts.ejs`
// (`oauth`). The file holds declarations only, so a fence still imports every
// package name it uses, and a wrong option passed to one of these is caught.

/** The models the scaffold generated, keyed by name, as `src/models/index.ts` exports them. */
declare const MODEL_CLASSES: {
  book: typeof import('@mcp-rune/mcp-rune').BaseModel
  author: typeof import('@mcp-rune/mcp-rune').BaseModel
}

/** The backend's base URL, `CreateToolRegistryDeps.apiUrl` in `src/tools/index.ts`. */
declare const apiUrl: string

/** Builds the backend client for one request's token, in `src/tools/index.ts`. */
declare function createApiClient(token: string): import('@mcp-rune/mcp-rune/core').ApiClient

/** The tool registry `src/config.ts` builds through `createToolRegistry`. */
declare const toolRegistry: import('@mcp-rune/mcp-rune/tools').ToolRegistry

/** The cached prompt registry `src/config.ts` builds with `createPromptCache`. */
declare const promptRegistry: ReturnType<
  typeof import('@mcp-rune/mcp-rune/prompts').createPromptCache
>

/** The domain registry `src/config.ts` builds when the domain module is enabled. */
declare const domainRegistry: import('@mcp-rune/mcp-rune/domain').DomainRegistry | null

/** The app registry `src/config.ts` builds when the profile enables apps. */
declare const appRegistry: import('@mcp-rune/mcp-rune/apps').AppRegistry | undefined

/** The `mcp` option `src/config.ts` exports for `HttpServer` and `StdioServer`. */
declare const mcpConfig: ConstructorParameters<
  typeof import('@mcp-rune/mcp-rune/server').HttpServer
>[0]['mcp']

/** The OAuth service `src/servers/remote.ts` hands to `HttpServer`. */
declare const oauth: import('@mcp-rune/mcp-rune/oauth2').OAuthService
