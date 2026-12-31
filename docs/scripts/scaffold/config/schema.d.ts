// The scaffold's `config/schema.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/config/schema.ts.ejs` in the
// mcp-rune-cli repository, rendered with domain, apps and OAuth enabled, and
// declares exactly what that file exports, typed as the template types it.

export declare const configSchema: typeof frameworkConfigSchema & {
  api: {
    url: {
      env: string
      default: string
      doc: string
    }
  }
  oauth: {
    serverUrl: {
      env: string
      default: string
      doc: string
    }
    clientId: {
      env: string
      doc: string
    }
    clientSecret: {
      env: string
      sensitive: true
      doc: string
    }
    scopes: {
      env: string
      default: string
      doc: string
    }
    backend: {
      resource: {
        env: string
        doc: string
      }
      audience: {
        env: string
        doc: string
      }
      scope: {
        env: string
        doc: string
      }
    }
  }
  database: {
    url: {
      env: string
      sensitive: true
      doc: string
    }
  }
  analysis: {
    enabled: {
      env: string
      default: false
      type: 'boolean'
      doc: string
    }
  }
  domain: {
    enabled: {
      env: string
      default: true
      type: 'boolean'
      doc: string
    }
  }
  profile: {
    name: {
      env: string
      default: string
      doc: string
    }
  }
  transport: {
    local: {
      accessToken: {
        env: string
        sensitive: true
        doc: string
      }
    }
    remote: {
      port: {
        env: string
        type: 'integer'
        default: number
        doc: string
      }
      baseUrl: {
        env: string
        doc: string
      }
      pathPrefix: {
        env: string
        default: string
        doc: string
      }
    }
  }
  http: {
    corsOrigins: {
      env: string
      doc: string
    }
  }
  errorTracking: {
    sentryDsn: {
      env: string
      sensitive: true
      doc: string
    }
  }
  tracing: {
    langfusePublicKey: {
      env: string
      sensitive: true
      doc: string
    }
    langfuseSecretKey: {
      env: string
      sensitive: true
      doc: string
    }
  }
}
export interface BackendConfig {
  resource: string | undefined
  audience: string | undefined
  scope: string | undefined
}
export declare function requireBackend(backend: BackendConfig): BackendConfig

// ── Module-level imports and locals: in scope only for a fence at this path ──

import { frameworkConfigSchema, type ConfigSchema } from '@mcp-rune/mcp-rune/core'

export {}
