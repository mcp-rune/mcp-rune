import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { beforeAll, describe, expect, it } from 'vitest'

import { frameworkTarball } from './lib/tutorial-harness'

/**
 * The packed package installed on its own, the way a consumer who configures
 * no database and no observability installs it.
 *
 * Contract: `pg`, `@sentry/node`, `@langfuse/otel`, `@langfuse/tracing` and
 * `@opentelemetry/sdk-node` are optional peers, so a plain install leaves them
 * out and a stdio server still starts; a consumer who configures tracing or
 * error tracking without the package gets a start-up error naming what to
 * install. A static import of any of them anywhere a server reaches fails the
 * first rule with ERR_MODULE_NOT_FOUND, which only a real install can show.
 */

const OPTIONAL_PEERS = [
  'pg',
  '@sentry/node',
  '@langfuse/otel',
  '@langfuse/tracing',
  '@opentelemetry/sdk-node'
]

const SERVER = `
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'
import { createServer, StdioServer } from '@mcp-rune/mcp-rune/server'
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

class Book extends BaseModel {
  static description = 'A book on the shelf'
  static api = { endpoint: 'books' }
  static attributes = { title: { type: 'string', required: true } }
  static get attributesConfig() {
    return this.attributes
  }
}

const promptRegistry = new BasePromptRegistry()
const toolRegistry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book },
  serverContext: { name: 'Bookshelf' },
  namespace: 'bookshelf',
  promptRegistry,
  createApiClient: () => {
    throw new Error('no backend')
  }
})

await new StdioServer({
  accessToken: 'demo-token',
  mcp: {
    name: 'bookshelf',
    createServer: ({ sessionId, transport, getAccessToken }) =>
      createServer({
        name: 'bookshelf',
        version: '0.0.0',
        sessionId,
        transport,
        toolRegistry,
        promptRegistry,
        getAccessToken
      })
  }
}).start()
`

function runNode(dir: string, source: string) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, VITEST: '' }
  })
}

describe('the packed package installed without its optional peers', () => {
  let dir: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mcp-rune-clean-install-'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'clean-install', private: true, type: 'module' })
    )
    writeFileSync(join(dir, 'server.mjs'), SERVER)
    execFileSync(
      'npm',
      ['install', '--no-audit', '--no-fund', '--omit=optional', frameworkTarball()],
      { cwd: dir, stdio: 'inherit' }
    )
  })

  it('installs none of the optional peers', () => {
    const present = OPTIONAL_PEERS.filter((name) => existsSync(join(dir, 'node_modules', name)))
    expect(present).toEqual([])
  })

  it('a server with no database configured starts without pg installed', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['server.mjs'],
      cwd: dir
    })
    const client = new Client({ name: 'clean-install', version: '0.0.0' }, { capabilities: {} })
    await client.connect(transport)
    try {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name)).toContain('list_models')
    } finally {
      await client.close()
    }
  })

  it('configuring error tracking without @sentry/node fails at start-up naming the package', () => {
    const run = runNode(
      dir,
      `import { errorTracking } from '@mcp-rune/mcp-rune/runtime'
await errorTracking.initErrorTracking({ dsn: 'https://key@o0.ingest.sentry.io/0' })`
    )

    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('npm install @sentry/node')
  })

  it('configuring tracing without the Langfuse packages fails at start-up naming them', () => {
    const run = runNode(
      dir,
      `import { tracing } from '@mcp-rune/mcp-rune/runtime'
await tracing.initTracing({ publicKey: 'pk-lf-test', secretKey: 'sk-lf-test' })`
    )

    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain(
      'npm install @langfuse/otel @langfuse/tracing "@opentelemetry/sdk-node@<0.300"'
    )
  })
})

/**
 * The packed package installed with the observability packages its start-up
 * errors name.
 *
 * Contract: once installed, each initialiser loads its package and reports it
 * started. It does not show that spans are exported when tracing and error
 * tracking are both enabled: nothing here receives a span or an event.
 */
describe('the packed package installed with the observability packages its errors name', () => {
  let dir: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mcp-rune-observability-install-'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'observability-install', private: true, type: 'module' })
    )
    execFileSync(
      'npm',
      ['install', '--no-audit', '--no-fund', '--omit=optional', frameworkTarball()],
      { cwd: dir, stdio: 'inherit' }
    )
    execFileSync(
      'npm',
      [
        'install',
        '--no-audit',
        '--no-fund',
        '@sentry/node',
        '@langfuse/otel',
        '@langfuse/tracing',
        '@opentelemetry/sdk-node@<0.300'
      ],
      { cwd: dir, stdio: 'inherit' }
    )
  })

  it('each initialiser loads its installed package and reports started', () => {
    const run = runNode(
      dir,
      `import { errorTracking, tracing } from '@mcp-rune/mcp-rune/runtime'
const traced = await tracing.initTracing({ publicKey: 'pk-lf-test', secretKey: 'sk-lf-test' })
const tracked = await errorTracking.initErrorTracking({ dsn: 'https://key@o0.ingest.sentry.io/0' })
await tracing.closeTracing()
await errorTracking.closeErrorTracking(100)
console.log(JSON.stringify({ traced, tracked }))`
    )

    expect(run.stderr).not.toContain('OptionalPackageMissingError')
    expect(JSON.parse(run.stdout.trim().split('\n').at(-1)!)).toEqual({
      traced: true,
      tracked: true
    })
  })
})

/**
 * The packed package installed into a project that already holds the latest
 * release of each optional peer, for its own use.
 *
 * Contract: npm checks an optional peer whenever the project already has the
 * package, so a peer range that excludes the package's latest release makes
 * the framework uninstallable there even with the feature unused; this fails
 * with ERESOLVE as soon as a peer publishes a major the range does not accept.
 * `@opentelemetry/sdk-node` is held below 0.300, the bound the tracing
 * exporter's peers impose, which the README states as a constraint.
 */
describe('the packed package installed into a project holding the latest optional peers', () => {
  let dir: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mcp-rune-latest-peers-'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'latest-peers', private: true, type: 'module' })
    )
    execFileSync(
      'npm',
      [
        'install',
        '--no-audit',
        '--no-fund',
        'pg@latest',
        '@sentry/node@latest',
        '@langfuse/otel@latest',
        '@langfuse/tracing@latest',
        '@opentelemetry/sdk-node@<0.300'
      ],
      { cwd: dir, stdio: 'inherit' }
    )
  })

  it('a project already on the latest release of each optional peer installs the framework', () => {
    const install = spawnSync(
      'npm',
      ['install', '--no-audit', '--no-fund', '--omit=optional', frameworkTarball()],
      { cwd: dir, encoding: 'utf8' }
    )
    expect(install.stderr).not.toContain('ERESOLVE')
    expect(install.status).toBe(0)

    const run = runNode(
      dir,
      `import { errorTracking, tracing } from '@mcp-rune/mcp-rune/runtime'
const traced = await tracing.initTracing({ publicKey: 'pk-lf-test', secretKey: 'sk-lf-test' })
const tracked = await errorTracking.initErrorTracking({ dsn: 'https://key@o0.ingest.sentry.io/0' })
await tracing.closeTracing()
await errorTracking.closeErrorTracking(100)
console.log(JSON.stringify({ traced, tracked }))`
    )
    expect(JSON.parse(run.stdout.trim().split('\n').at(-1)!)).toEqual({
      traced: true,
      tracked: true
    })
  })
})
