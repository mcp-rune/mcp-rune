import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST_DIR = path.resolve(import.meta.dirname, '..', 'dist')

/**
 * A lazy, cached loader of a view's HTML file, for an app's `getHtml`: the
 * file is read on the first call and kept for the life of the process, so a
 * rebuilt file is served after a restart. `file` is an absolute path or a
 * `file:` URL, such as the one-file bundle a deployer's Vite build writes
 * beside its server:
 *
 *   getHtml: createHtmlLoader(new URL('./dist/booking-calendar.html', import.meta.url))
 *
 * A relative path is refused, since it would be read against the process's
 * working directory, not the server's code.
 */
export function createHtmlLoader(file: string | URL): () => string {
  const htmlPath = file instanceof URL ? fileURLToPath(file) : file
  if (!path.isAbsolute(htmlPath)) {
    throw new Error(
      `createHtmlLoader: ${JSON.stringify(htmlPath)} is relative; pass an absolute path or a file: URL, ` +
        "such as new URL('./dist/view.html', import.meta.url)."
    )
  }
  let cached: string | null = null
  return () => {
    if (cached === null) cached = fs.readFileSync(htmlPath, 'utf-8')
    return cached
  }
}

/**
 * The loader of a view the framework bundles, `dist/<name>.html` of
 * `src/mcp/apps/vite.config.js`'s build.
 */
export function bundledViewLoader(name: string): () => string {
  return createHtmlLoader(path.join(DIST_DIR, `${name}.html`))
}
