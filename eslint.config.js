import { readdirSync } from 'node:fs'
import path from 'node:path'

import js from '@eslint/js'
import globals from 'globals'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import unicorn from 'eslint-plugin-unicorn'
import n from 'eslint-plugin-n'
import tseslint from 'typescript-eslint'
import prettierConfig from 'eslint-config-prettier'

// Shared no-restricted-imports pattern groups for the projection-layer guards.
// The `**/` prefix matches both the `#src/...` subpath-import form and relative
// `../../` forms; a leading `#` (gitignore comment syntax) would silently match
// nothing. Regression-tested by `__tests__/lint/layer-guard.spec.ts`.
const MODEL_LAYER_GUARD = {
  group: [
    '**/model-layer/derived-fields*',
    '**/model-layer/field-names*',
    '**/model-layer/schema-derivation*',
    '**/model-layer/validators*'
  ],
  message:
    'Use the modelLayer factory (deps.modelLayer / context.modelLayer) instead of importing model-layer helpers directly.'
}
const ANALYSIS_LAYER_GUARD = {
  group: [
    '**/analysis-layer/edge-extraction*',
    '**/runtime/embedding-text*',
    '**/pgvector/graph-stratifiers*',
    '**/analysis-layer/multi-hop-fetch*'
  ],
  message:
    'Use the analysisLayer factory (deps.analysisLayer / context.analysisLayer) instead of importing analysis-layer helpers directly.'
}
// DataLayer adapter internals. Conventions (`BaseConvention`, `defaultConvention`)
// are deliberately NOT restricted — they are shared wire-format vocabulary, not
// adapters. Applied to apps, tools and prompts, not to the data-layer's
// api-extensions: those sit in the projection layer too, but compose the
// concrete adapters they extend.
const DATA_LAYER_ADAPTER_GUARD = {
  group: ['**/data-layer/model-service/*', '**/api-extensions/search/search-service*'],
  message:
    'Reach the backend through the DataLayer seam (this.dataLayer / context.dataLayer), not the concrete ModelService / EndpointResolver / SearchService adapter. Conventions are the exception — import them from api-conventions.'
}

// The MCP SDK and the MCP Apps packages are imported only by the protocol
// seams: `src/mcp/protocol/index.ts` for the server, and
// `src/mcp/apps/shared/apps-client.ts` for the view bundles. The pattern names
// the whole `@modelcontextprotocol/` scope, so a package of another SDK line
// is caught too. Dynamic imports are outside this rule; the guard test
// `only the protocol seam imports the MCP SDK packages` covers them.
const PROTOCOL_SEAM_GUARD = {
  group: ['@modelcontextprotocol/*'],
  message:
    'Import the MCP SDK and the MCP Apps packages through the protocol seam (src/mcp/protocol/index.ts, or src/mcp/apps/shared/apps-client.ts in a view), never directly.'
}
const PROTOCOL_SEAMS = ['src/mcp/protocol/index.ts', 'src/mcp/apps/shared/apps-client.ts']

// The layers of `src`, bottom first. A module imports from its own layer and
// the layers below it, never from one above, and no two modules import each
// other, directly or through others. A folder's entry covers its files and
// subfolders, unless a deeper path has an entry of its own; every folder
// directly under `src` and `src/mcp` has one, so a new folder names its layer
// before anything can import it. A file sitting in another layer than its
// folder is an entry of its own, with the reason. `src` and `src/mcp` stand
// for the files directly in them. `__tests__/lint/import-direction.spec.ts`
// reads this table, and the layer guard below is built from it.
export const LAYERS = [
  {
    name: 'foundation',
    paths: ['src/core', 'src/mcp/protocol']
  },
  {
    name: 'runtime',
    paths: ['src/runtime', 'src/db', 'src/oauth2', 'src/oauth2-ref']
  },
  {
    name: 'vocabulary',
    paths: [
      'src/mcp/models',
      'src/mcp/domain',
      'src/mcp/schema',
      'src/mcp/data-layer/api-conventions',
      {
        path: 'src/mcp/data-layer/types.ts',
        reason: 'the list envelope conventions return and the DataLayer passes on'
      },
      {
        path: 'src/mcp/data-layer/api-extensions/search/types.ts',
        reason: 'the search config a model declares, which the data layer validates filters against'
      },
      {
        path: 'src/mcp/data-layer/api-extensions/search/capabilities.ts',
        reason: "the readers of a model's declared search config"
      },
      {
        path: 'src/mcp/prompts/prompt-definitions.ts',
        reason: 'what a prompt is, read by the model layer as model-definitions.ts is'
      },
      {
        path: 'src/mcp/apps/app-payloads.ts',
        reason:
          'what each app result carries: the schema the tool declares and the type its view reads, from one declaration'
      }
    ]
  },
  {
    name: 'layers',
    paths: ['src/mcp/data-layer', 'src/mcp/model-layer', 'src/mcp/analysis-layer']
  },
  {
    name: 'projection',
    paths: [
      'src/mcp/prompts',
      'src/mcp/tools',
      'src/mcp/apps',
      'src/mcp/data-layer/api-extensions',
      {
        path: 'src/mcp/schema/validate-registries.ts',
        reason: 'the boot gate runs the app, prompt and model validators (the models record)'
      },
      {
        path: 'src/mcp/schema/index.ts',
        reason: 'the schema barrel exports the boot gate'
      }
    ]
  },
  {
    name: 'server',
    paths: ['src/mcp', 'src/mcp/middleware', 'src/mcp/extensions', 'src/extensions']
  },
  {
    name: 'entry',
    paths: ['src']
  }
]

// The layer guard: for each layer, a pattern per path of every layer above
// it, written as the import specifier names that path. A specifier names a
// folder by its last segment and a file by its folder and name, so every
// `#src/` import and a relative import that climbs out through a parent
// folder's name are caught. A file entry and a root folder each sit in one
// directory, so their block also refuses, by its exact relative specifier,
// every file above them that no name pattern catches. Elsewhere, a relative
// import that reaches a file above without naming its folder, a dynamic
// import and a cycle are left to the source guard, which resolves every
// specifier. Type-only imports are caught.
const LAYER_ROOTS = ['src', 'src/mcp']
const LAYER_ENTRIES = LAYERS.flatMap((layer, rank) =>
  layer.paths.map((entry) => ({
    path: typeof entry === 'string' ? entry : entry.path,
    layer: layer.name,
    rank
  }))
)
const isFile = (p) => /\.[cm]?[jt]s$/.test(p)
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const rootModules = (root) =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isFile(entry.name))
    .map((entry) => escapeRegex(entry.name.replace(/\.[cm]?[jt]s$/, '')))

function specifierRegex(entry) {
  if (entry.path === 'src') return `^#src/(${rootModules('src').join('|')})\\.js$`
  if (entry.path === 'src/mcp') {
    return `^(#src/mcp/|(\\.\\./)+)(${rootModules('src/mcp').join('|')})\\.js$`
  }
  const segments = entry.path.split('/')
  const name = segments.at(-1)
  if (isFile(entry.path)) {
    return `(^|/)${escapeRegex(segments.at(-2))}/${escapeRegex(name.replace(/\.ts$/, ''))}\\.js$`
  }
  const lowerInside = LAYER_ENTRIES.filter(
    (other) => other.rank < entry.rank && other.path.startsWith(`${entry.path}/`)
  ).map((other) => {
    const rest = escapeRegex(other.path.slice(entry.path.length + 1).replace(/\.ts$/, '.js'))
    return isFile(other.path) ? `${rest}$` : `${rest}/`
  })
  const exceptLower = lowerInside.length > 0 ? `(?!${lowerInside.join('|')})` : ''
  return `(^|/)${escapeRegex(name)}/${exceptLower}`
}

function layerOfPath(file) {
  return LAYER_ENTRIES.filter((entry) => file === entry.path || file.startsWith(`${entry.path}/`))
    .sort((a, b) => b.path.length - a.path.length)
    .at(0)
}

function layerGuard(layerName) {
  const rank = LAYERS.findIndex((layer) => layer.name === layerName)
  return LAYER_ENTRIES.filter((entry) => entry.rank > rank).map((entry) => ({
    regex: specifierRegex(entry),
    message: `The ${layerName} layer imports from its own layer and the ones below it; ${entry.path} is in the ${entry.layer} layer, above it. See LAYERS in eslint.config.js.`
  }))
}

const SOURCE_FILES = readdirSync('src', { recursive: true })
  .map((file) => path.posix.join('src', file.split(path.sep).join('/')))
  .filter(isFile)

function relativeGuard(entry) {
  const named = layerGuard(entry.layer).map((pattern) => new RegExp(pattern.regex))
  const dir = isFile(entry.path) ? path.posix.dirname(entry.path) : entry.path
  return SOURCE_FILES.filter((file) => layerOfPath(file).rank > entry.rank).flatMap((file) => {
    const relative = path.posix.relative(dir, file).replace(/\.ts$/, '.js')
    const specifier = relative.startsWith('.') ? relative : `./${relative}`
    if (named.some((regex) => regex.test(specifier))) return []
    return [
      {
        regex: `^${escapeRegex(specifier)}$`,
        message: `The ${entry.layer} layer imports from its own layer and the ones below it; ${file} is in the ${layerOfPath(file).layer} layer, above it. See LAYERS in eslint.config.js.`
      }
    ]
  })
}

// Projection code reaches model config, analysis and the backend only through
// the injected `modelLayer` / `analysisLayer` factories and the `DataLayer`
// seam. The data-layer's api-extensions compose the concrete adapters, so
// they carry every guard but the adapter guard. Boot-time validators run
// before any layer factory is constructed, and the tool registry is the
// composition root that constructs the default `ModelService` adapter: both
// are exempt from the abstraction guards, not from the protocol seam guard or
// the layer guard.
const ABSTRACTION_SCOPES = [
  {
    folders: ['src/mcp/apps', 'src/mcp/tools', 'src/mcp/prompts'],
    guards: [MODEL_LAYER_GUARD, ANALYSIS_LAYER_GUARD, DATA_LAYER_ADAPTER_GUARD]
  },
  {
    folders: ['src/mcp/data-layer/api-extensions'],
    guards: [MODEL_LAYER_GUARD, ANALYSIS_LAYER_GUARD]
  }
]
const ABSTRACTION_EXEMPT = [
  'src/mcp/apps/lib/app-form-validator.ts',
  'src/mcp/prompts/prompt-validator.ts',
  'src/mcp/tools/tool-registry.ts'
]
function abstractionGuards(file) {
  if (ABSTRACTION_EXEMPT.includes(file) || !file.endsWith('.ts')) return []
  const scope = ABSTRACTION_SCOPES.find((candidate) =>
    candidate.folders.some((folder) => file.startsWith(`${folder}/`))
  )
  return scope?.guards ?? []
}

const SOURCE_EXTENSIONS = ['ts', 'js', 'mjs']
function layerBlock(entry) {
  const files = isFile(entry.path)
    ? [entry.path]
    : SOURCE_EXTENSIONS.map((ext) =>
        LAYER_ROOTS.includes(entry.path) ? `${entry.path}/*.${ext}` : `${entry.path}/**/*.${ext}`
      )
  return {
    files,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...(isFile(entry.path) ? abstractionGuards(entry.path) : []),
            PROTOCOL_SEAM_GUARD,
            ...layerGuard(entry.layer),
            ...(isFile(entry.path) || LAYER_ROOTS.includes(entry.path) ? relativeGuard(entry) : [])
          ]
        }
      ]
    }
  }
}
const byDepth = (a, b) => a.path.split('/').length - b.path.split('/').length
const FOLDER_LAYER_BLOCKS = LAYER_ENTRIES.filter((entry) => !isFile(entry.path))
  .sort(byDepth)
  .map(layerBlock)
const FILE_LAYER_BLOCKS = LAYER_ENTRIES.filter((entry) => isFile(entry.path)).map(layerBlock)
const PROJECTION_LAYER_GUARD = layerGuard('projection')

export default [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node
      }
    },
    rules: {
      'no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          varsIgnorePattern: '^_'
        }
      ],
      'no-console': 'off',
      'prefer-const': 'error',
      'no-var': 'error'
    }
  },
  // TypeScript source and test files
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ['src/**/*.ts', '**/__tests__/**/*.ts', 'playwright.config.ts']
  })),
  {
    files: ['src/**/*.ts', '**/__tests__/**/*.ts', 'playwright.config.ts'],
    plugins: {
      'simple-import-sort': simpleImportSort,
      unicorn,
      n
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          varsIgnorePattern: '^_'
        }
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' }
      ],
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'n/prefer-node-protocol': 'error',
      'unicorn/filename-case': ['error', { case: 'kebabCase', ignore: [/^__tests__$/] }]
    }
  },
  // Test files — relax strict typing for mocks
  {
    files: ['**/__tests__/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off'
    }
  },
  // Layer guard and protocol seam guard, for every source file, one block per
  // folder of the layer table, deeper folders after the folders holding them.
  // The blocks below that set `no-restricted-imports` for narrower scopes list
  // both again.
  ...FOLDER_LAYER_BLOCKS,
  // Projection-layer abstraction guards, one block per scope of
  // ABSTRACTION_SCOPES.
  ...ABSTRACTION_SCOPES.map((scope) => ({
    files: scope.folders.map((folder) => `${folder}/**/*.ts`),
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...scope.guards, PROTOCOL_SEAM_GUARD, ...PROJECTION_LAYER_GUARD] }
      ]
    }
  })),
  // Boot-time validators run before any layer factory is constructed, and the
  // tool registry is the composition root that constructs the default
  // `ModelService` adapter — both are exempt from the abstraction guards, not
  // from the protocol seam guard or the layer guard.
  {
    files: ABSTRACTION_EXEMPT,
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [PROTOCOL_SEAM_GUARD, ...PROJECTION_LAYER_GUARD] }
      ]
    }
  },
  // A file the layer table places apart from its folder, after the folder
  // blocks above that would otherwise set its rule; it keeps the abstraction
  // guards of its folder.
  ...FILE_LAYER_BLOCKS,
  // The protocol seams import the MCP packages; the layer guard still holds.
  ...PROTOCOL_SEAMS.map((file) => ({
    files: [file],
    rules: {
      'no-restricted-imports': ['error', { patterns: layerGuard(layerOfPath(file).layer) }]
    }
  })),
  // A seam export left to inference has the SDK's inferred shape written into
  // its declaration, with no import of the SDK left for the public-types guard
  // to find.
  {
    files: ['src/mcp/protocol/**/*.ts'],
    rules: {
      '@typescript-eslint/explicit-module-boundary-types': 'error'
    }
  },
  // The views of the MCP Apps run in a host's iframe. This block declares the
  // browser's globals for them, for any rule that reads globals; it refuses
  // nothing, since `no-undef` is off for TypeScript. What refuses a Node
  // global in a view is `src/mcp/apps/tsconfig.json`, which type-checks the
  // views against the DOM library with no Node types (TS2591).
  {
    files: ['**/apps/*/ui/**/*.{ts,js}', '**/apps/shared/**/*.{ts,js}'],
    languageOptions: {
      globals: {
        ...Object.fromEntries(Object.keys(globals.node).map((name) => [name, 'off'])),
        ...globals.browser
      }
    }
  },
  prettierConfig,
  {
    ignores: ['node_modules/**', 'coverage/**', 'dist/**', 'src/oauth2-ref/**', '*.config.js']
  }
]
