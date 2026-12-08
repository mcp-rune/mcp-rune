/**
 * Optional packages load only when the consumer configures what needs them.
 *
 * The tracing, error-tracking and Postgres packages are optional peers: a
 * consumer who configures none of them does not install them, so importing a
 * published subpath must not load them. The subpaths are read from
 * `package.json` `exports`, so a new subpath is guarded without being listed
 * here. Every optional package is mocked with a factory that records the load;
 * a subpath that reaches one through a static import anywhere in its import
 * graph records it. A subpath that needs an optional package for its value is
 * a named exception with the packages it may load. Without this, one value
 * import of `@sentry/node` or `pg` in any module a subpath reaches breaks every
 * install that left the package out, and only a packed install would notice.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

const OBSERVABILITY_PACKAGES = [
  '@sentry/node',
  '@langfuse/otel',
  '@langfuse/tracing',
  '@opentelemetry/sdk-node'
]

const OPTIONAL_PACKAGES = [...OBSERVABILITY_PACKAGES, 'pg']

const ALLOWED_OPTIONAL_PACKAGES: Record<string, string[]> = {}

const repoRoot = path.resolve(import.meta.dirname, '../../..')

const packageExports: Record<string, { import: string }> = JSON.parse(
  readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
).exports

const sourceOf = (subpath: string) =>
  path.join(
    repoRoot,
    packageExports[subpath].import.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts')
  )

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

  it.each(Object.keys(packageExports))(
    'importing the %s subpath loads no optional package it is not allowed',
    async (subpath) => {
      await import(sourceOf(subpath))

      const allowed = ALLOWED_OPTIONAL_PACKAGES[subpath] ?? []
      expect(loaded.filter((name) => !allowed.includes(name))).toEqual([])
    }
  )

  it('importing the server entry point with no observability configured loads no tracing or error-tracking package', async () => {
    await import(sourceOf('./server'))

    expect(observabilityLoaded()).toEqual([])
  })

  it('every subpath allowed an optional package is still published', () => {
    expect(Object.keys(packageExports)).toEqual(
      expect.arrayContaining(Object.keys(ALLOWED_OPTIONAL_PACKAGES))
    )
  })

  it('starting tracing and error tracking without their keys loads neither package', async () => {
    const { tracing, errorTracking } = await import('#src/runtime.js')

    expect(await tracing.initTracing({ serviceName: 'bookshelf' })).toBe(false)
    expect(await errorTracking.initErrorTracking({ serviceName: 'bookshelf' })).toBe(false)

    expect(observabilityLoaded()).toEqual([])
  })
})
