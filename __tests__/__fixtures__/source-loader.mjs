/**
 * Runs the framework's TypeScript sources in a plain Node process, so a test
 * that spawns a server exercises `src/`, as the in-process tests do, rather
 * than whatever `dist/` was last built. Load it with `node --import`.
 *
 * `#src/*` resolves to `src/*`, and an import of a `.js` file that does not
 * exist resolves to the `.ts` file beside it; Node strips the types.
 */

import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SRC = path.resolve(import.meta.dirname, '../../src')

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('#src/')) {
      specifier = pathToFileURL(path.join(SRC, specifier.slice('#src/'.length))).href
    }
    const isRelative = specifier.startsWith('.') || specifier.startsWith('file:')
    if (isRelative && specifier.endsWith('.js') && context.parentURL?.startsWith('file:')) {
      const url = new URL(specifier, context.parentURL)
      const file = fileURLToPath(url)
      if (!file.includes(`${path.sep}node_modules${path.sep}`) && !existsSync(file)) {
        const ts = file.replace(/\.js$/, '.ts')
        if (existsSync(ts)) return nextResolve(pathToFileURL(ts).href, context)
      }
    }
    return nextResolve(specifier, context)
  }
})
