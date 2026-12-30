#!/usr/bin/env node
/**
 * The one build entry of the views (`npm run build:all-apps`).
 *
 * Discovers every MCP App under src/mcp/apps/<name>/ui/index.html and
 * builds them all. The first app cleans dist; the rest run with
 * SKIP_CLEAN=1 so they don't wipe each other's bundles. Builds after
 * the first run in parallel.
 *
 * With names after `--`, builds only those views and leaves the other
 * bundles in dist as they are:
 *
 *   npm run build:all-apps -- find-model-app
 *
 * Adding a new app is a filesystem-only change — drop in
 * src/mcp/apps/<new-app>/ui/index.html and it joins this build.
 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appsDir = path.resolve(scriptDir, '..')
const repoRoot = path.resolve(appsDir, '..', '..', '..')
const viteConfig = path.relative(repoRoot, path.join(appsDir, 'vite.config.js'))

const apps = readdirSync(appsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'dist' && d.name !== 'lib' && d.name !== 'shared')
  .map((d) => d.name)
  .filter((name) => existsSync(path.join(appsDir, name, 'ui', 'index.html')))
  .sort()

if (apps.length === 0) {
  console.error('No MCP apps discovered under src/mcp/apps/*/ui/index.html')
  process.exit(1)
}

const named = process.argv.slice(2)
const unknown = named.filter((name) => !apps.includes(name))
if (unknown.length > 0) {
  console.error(`No such app: ${unknown.join(', ')}. The apps are ${apps.join(', ')}.`)
  process.exit(1)
}
const targets = named.length > 0 ? named : apps

console.log(`Building ${targets.length} apps: ${targets.join(', ')}`)

function runVite(target, { skipClean }) {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['vite', 'build', '-c', viteConfig], {
      cwd: repoRoot,
      env: {
        ...process.env,
        BUILD_TARGET: target,
        ...(skipClean ? { SKIP_CLEAN: '1' } : {})
      },
      stdio: 'inherit'
    })
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`vite build failed for ${target} (exit ${code})`))
    })
  })
}

try {
  if (named.length > 0) {
    // Some views only: the bundles of the others stay.
    await Promise.all(targets.map((name) => runVite(name, { skipClean: true })))
  } else {
    const [first, ...rest] = targets
    await runVite(first, { skipClean: false })
    await Promise.all(rest.map((name) => runVite(name, { skipClean: true })))
  }
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
