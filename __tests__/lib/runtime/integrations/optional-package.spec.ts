import {
  importOptionalPackage,
  OptionalPackageMissingError
} from '../../../../src/runtime/integrations/optional-package.js'

function moduleNotFound(packageName: string): Error {
  return Object.assign(
    new Error(`Cannot find package '${packageName}' imported from /srv/app/dist/index.js`),
    { code: 'ERR_MODULE_NOT_FOUND' }
  )
}

describe('importOptionalPackage', () => {
  it('returns the loaded module when the package is installed', async () => {
    const sdk = { init: () => {} }

    await expect(
      importOptionalPackage('@sentry/node', 'Error tracking', ['@sentry/node'], async () => sdk)
    ).resolves.toBe(sdk)
  })

  it('a configured integration whose package is absent fails with an error naming the package to install', async () => {
    const attempt = importOptionalPackage(
      '@langfuse/otel',
      'Tracing',
      ['@langfuse/otel', '@langfuse/tracing', '@opentelemetry/sdk-node'],
      async () => {
        throw moduleNotFound('@langfuse/otel')
      }
    )

    await expect(attempt).rejects.toBeInstanceOf(OptionalPackageMissingError)
    await expect(attempt).rejects.toThrow(
      'Tracing is configured, but the package @langfuse/otel is not installed. ' +
        'Install it with: npm install @langfuse/otel @langfuse/tracing @opentelemetry/sdk-node'
    )
  })

  it('a missing dependency of an installed package is rethrown as it was', async () => {
    const nested = moduleNotFound('@opentelemetry/api')

    await expect(
      importOptionalPackage('@sentry/node', 'Error tracking', ['@sentry/node'], async () => {
        throw nested
      })
    ).rejects.toBe(nested)
  })
})
