import { configDefaults, defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  resolve: {
    alias: {
      '#src': path.resolve(import.meta.dirname, 'src')
    }
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['**/__tests__/**/*.spec.{js,ts}'],
    // The executable-docs suite is heavy (scaffolds, network installs, spawns
    // servers) and runs on its own config — keep it out of the fast unit run.
    // The browser suite runs in Playwright (`npm run test:browser`).
    exclude: [...configDefaults.exclude, '__tests__/docs/**', '**/*.browser.spec.ts'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        '**/__tests__/**',
        'vitest.config.js',
        'src/mcp/stdio-server.ts',
        'src/runtime/integrations/sentry/index.ts',
        'src/oauth2/index.ts',
        'src/mcp/tools/data/index.ts',
        'src/mcp/tools/domain/index.ts',
        'src/mcp/tools/memory/index.ts',
        'src/mcp/prompts/tools/index.ts',
        'src/oauth2-ref/**'
      ],
      // The project's one coverage bar, set below what the suite measures
      // so an unrelated change does not trip it; raise it as coverage grows, never lower it to pass.
      thresholds: {
        statements: 85,
        branches: 78,
        functions: 85,
        lines: 86
      }
    }
  }
})
