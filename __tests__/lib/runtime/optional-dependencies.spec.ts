/**
 * Optional packages load only when the consumer configures what needs them.
 *
 * The tracing, error-tracking and Postgres packages are optional peers: a
 * consumer who configures none of them does not install them, so importing an
 * entry point must not load them. Every optional package is mocked here with a
 * factory that records the load; an entry point that reaches one through a
 * static import anywhere in its import graph records it. Without this, one
 * value import of `@sentry/node` or `pg` in any module an entry point reaches
 * breaks every install that left the package out, and only a packed install
 * would notice.
 */

const OBSERVABILITY_PACKAGES = [
  '@sentry/node',
  '@langfuse/otel',
  '@langfuse/tracing',
  '@opentelemetry/sdk-node'
]

const OPTIONAL_PACKAGES = [...OBSERVABILITY_PACKAGES, 'pg']

const loaded: string[] = []

const observabilityLoaded = () => loaded.filter((name) => OBSERVABILITY_PACKAGES.includes(name))

describe('optional dependencies', () => {
  beforeEach(() => {
    vi.resetModules()
    loaded.length = 0
    for (const name of OPTIONAL_PACKAGES) {
      vi.doMock(name, () => {
        loaded.push(name)
        return {}
      })
    }
  })

  it('importing the server entry point with no observability configured loads no tracing or error-tracking package', async () => {
    await import('#src/server.js')

    expect(observabilityLoaded()).toEqual([])
  })

  it.each([
    ['tools', () => import('#src/tools.js')],
    ['runtime', () => import('#src/runtime.js')],
    ['OAuth', () => import('#src/oauth2.js')],
    ['root', () => import('#src/index.js')]
  ])(
    'importing the %s entry point with no observability configured loads no tracing or error-tracking package',
    async (_name, importEntryPoint) => {
      await importEntryPoint()

      expect(observabilityLoaded()).toEqual([])
    }
  )

  it('starting tracing and error tracking without their keys loads neither package', async () => {
    const { tracing, errorTracking } = await import('#src/runtime.js')

    expect(await tracing.initTracing({ serviceName: 'bookshelf' })).toBe(false)
    expect(await errorTracking.initErrorTracking({ serviceName: 'bookshelf' })).toBe(false)

    expect(observabilityLoaded()).toEqual([])
  })

  it.each([
    ['server', () => import('#src/server.js')],
    ['tools', () => import('#src/tools.js')],
    ['runtime', () => import('#src/runtime.js')],
    ['OAuth', () => import('#src/oauth2.js')],
    ['db', () => import('#src/db.js')],
    ['pgvector', () => import('#src/runtime/integrations/pgvector/index.js')]
  ])('importing the %s entry point loads no pg', async (_name, importEntryPoint) => {
    await importEntryPoint()

    expect(loaded).not.toContain('pg')
  })
})
