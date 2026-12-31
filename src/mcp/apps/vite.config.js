import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { viteSingleFile } from 'vite-plugin-singlefile'
import { defineConfig } from 'vite'

const isDevelopment = process.env.NODE_ENV === 'development'

// One invocation builds one view, the one BUILD_TARGET names, and
// `scripts/build-all.mjs` (`npm run build:all-apps`) is the one entry that
// sets it: for every view, or for the views named after `--`. The target maps
// directly to a sibling app directory: every app under src/mcp/apps/ ships
// its iframe entry at <app>/ui/index.html and bundles to dist/<app>.html. No
// per-app config map — a new app's build is a filesystem-only change.
const target = process.env.BUILD_TARGET
if (!target) {
  throw new Error(
    'vite-apps: BUILD_TARGET is not set. Build the views with `npm run build:all-apps`, ' +
      'or one of them with `npm run build:all-apps -- <name>`.'
  )
}
const targetRoot = path.resolve(import.meta.dirname, target, 'ui')
const targetIndex = path.join(targetRoot, 'index.html')
if (!fs.existsSync(targetIndex)) {
  const relative = path.relative(process.cwd(), targetIndex)
  throw new Error(
    `vite-apps: BUILD_TARGET="${target}" but ${relative} does not exist. ` +
      `Each app must ship its iframe entry at src/mcp/apps/<name>/ui/index.html.`
  )
}
const outFile = `${target}.html`
const repoRoot = path.resolve(import.meta.dirname, '../../..')

export default defineConfig({
  root: targetRoot,
  plugins: [
    viteSingleFile(),
    // Rename index.html → target-specific filename after singlefile inlining
    {
      name: 'rename-output',
      enforce: 'post',
      generateBundle(_, bundle) {
        if (bundle['index.html']) {
          bundle['index.html'].fileName = outFile
        }
      }
    },
    // The view tests compare each input a bundle was built from against the
    // hash recorded here, to refuse a bundle built from other content. The
    // inputs are every module bundled, the bundled dependencies' own files
    // included, so a dependency bump makes the bundle stale; this build
    // configuration; and the package manifests of the tools that build it.
    {
      name: 'inputs-manifest',
      generateBundle() {
        const modules = [...this.getModuleIds()]
          .filter((id) => !id.startsWith('\0'))
          .map((id) => id.split('?')[0])
          .filter((file) => path.isAbsolute(file) && fs.existsSync(file))
        const toolchain = ['vite', 'vite-plugin-singlefile'].map((name) =>
          path.join(repoRoot, 'node_modules', name, 'package.json')
        )
        const files = [...modules, import.meta.filename, ...toolchain]
        const inputs = Object.fromEntries(
          [...new Set(files)]
            .map((file) => [
              path.relative(repoRoot, file),
              crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
            ])
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        )
        this.emitFile({
          type: 'asset',
          fileName: `${target}.inputs.json`,
          source: `${JSON.stringify(inputs, null, 2)}\n`
        })
      }
    }
  ],
  resolve: {
    alias: {
      '#src': path.join(repoRoot, 'src')
    }
  },
  build: {
    sourcemap: isDevelopment ? 'inline' : undefined,
    cssMinify: !isDevelopment,
    minify: !isDevelopment,
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: process.env.SKIP_CLEAN !== '1'
  }
})
