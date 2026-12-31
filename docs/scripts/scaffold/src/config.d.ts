// The scaffold's `src/config.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/config.ts.ejs` in the
// mcp-rune-cli repository, rendered with domain, apps and OAuth enabled, and
// declares exactly what that file exports, typed as the template types it.
// The models its registries hold stand for the reader's own models.
//
// Its imports and module-level locals follow the marker line; a fence whose file= is
// src/config.ts has them in scope, as a reader editing the file does.

export declare const config: AppConfig & { toString(): string }

export declare function createOAuthService({ redirectUri }: { redirectUri: string }): OAuthService

export declare const mcpConfig: {
  name: string
  promptRegistry: ReturnType<typeof createPromptCache>
  closeDatabase: typeof closeDatabase
  createServer(request: McpServerRequest): import('@mcp-rune/mcp-rune/server').McpServerHandle
}

// ── Module-level imports and locals: in scope only for a fence at this path ──

import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'
import { loadConfig, readPackageInfo, StartupTracker } from '@mcp-rune/mcp-rune/core'
import { createPromptCache } from '@mcp-rune/mcp-rune/prompts'
import {
  createServer as createServerFactory,
  type McpServerRequest
} from '@mcp-rune/mcp-rune/server'
import { OAuthService } from '@mcp-rune/mcp-rune/oauth2'
import { errorTracking, logger, tracing, vectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/integrations/pgvector'
import { assertMigrationsCurrent, type Feature } from '@mcp-rune/mcp-rune/db/migrations'

import { type BackendConfig, configSchema, requireBackend } from '../config/schema.js'
import { closeDatabase, initDatabase } from './db.js'
import { createDomainRegistry } from './domain/registry.js'
import { MODEL_CLASSES } from './models/index.js'
import { getProfile } from './profiles.js'
import { promptRegistry as basePromptRegistry } from './prompts/index.js'
import { createToolRegistry } from './tools/index.js'

interface AppConfig {
  api: { url: string }
  oauth: {
    serverUrl: string
    clientId: string
    clientSecret: string
    scopes: string
    backend: import('../config/schema.js').BackendConfig
  }
  database: { url: string | undefined }
  analysis: { enabled: boolean }
  domain: { enabled: boolean }
  profile: { name: string }
  transport: {
    local: { accessToken: string | undefined }
    remote: { port: number; baseUrl: string | undefined; pathPrefix: string }
  }
  http: { corsOrigins: string | undefined }
  logging: {
    level: string
    format?: 'text' | 'json'
    fileFormat?: 'text' | 'json'
    fileEnabled: boolean
  }
  runtime: { environment: string }
  errorTracking: { sentryDsn: string | undefined }
  tracing: { langfusePublicKey: string | undefined; langfuseSecretKey: string | undefined }
}
declare const startup: import('@mcp-rune/mcp-rune/core').StartupTracker
declare const SERVER_NAME: string
declare const SERVER_VERSION: string
declare const isProduction: boolean
declare const promptRegistry: ReturnType<
  typeof import('@mcp-rune/mcp-rune/prompts').createPromptCache
>
declare const domainRegistry: import('@mcp-rune/mcp-rune/domain').DomainRegistry | null
declare const serverContext: { name: string; namespace: string; description: string }
declare const profile: import('./profiles.js').Profile
declare const toolRegistry: import('@mcp-rune/mcp-rune/tools').ToolRegistry
declare const appRegistry: import('@mcp-rune/mcp-rune/apps').AppRegistry | undefined

export {}
