// The scaffold's `src/db.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/db.ts.ejs` in the
// mcp-rune-cli repository, rendered with domain, apps and OAuth enabled, and
// declares exactly what that file exports, typed as the template types it.

export declare function initDatabase(url: string | undefined): Pool | null
export declare function getPool(): Pool | null
export declare function closeDatabase(): Promise<void>

// ── Module-level imports and locals: in scope only for a fence at this path ──

import pg from 'pg'
import { logger } from '@mcp-rune/mcp-rune/runtime'

type Pool = InstanceType<typeof import('pg').default.Pool>
declare let pool: Pool | null

export {}
