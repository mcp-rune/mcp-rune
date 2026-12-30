/**
 * Both view suites refuse to run against a stale bundle: one built from
 * sources whose content has changed since. The check compares the hash of
 * each input the build recorded in `<app>.inputs.json` with the file's
 * content now, never timestamps, which a checkout, a merge or a copy sets
 * whatever the content.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { appsWithViews, assertBundleBuilt, bundleInputs } from './view-harness.js'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-freshness-'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex')

/** A built bundle of `app.js`, with its manifest, in a scratch repository. */
function build(source: string) {
  fs.mkdirSync(path.join(root, 'ui'))
  fs.mkdirSync(path.join(root, 'dist'))
  fs.writeFileSync(path.join(root, 'ui/app.js'), source)
  fs.writeFileSync(path.join(root, 'dist/app.html'), '<!doctype html>')
  fs.writeFileSync(
    path.join(root, 'dist/app.inputs.json'),
    JSON.stringify({ 'ui/app.js': sha256(source) })
  )
}

/** Sets a file's modification time, as a checkout or a copy does. */
function touch(file: string, at: Date) {
  fs.utimesSync(path.join(root, file), at, at)
}

const location = () => ({ bundleDir: path.join(root, 'dist'), root })

it('a bundle whose inputs changed is reported stale whatever its timestamp', () => {
  build('export const greeting = "hello"')
  fs.writeFileSync(path.join(root, 'ui/app.js'), 'export const greeting = "goodbye"')
  touch('ui/app.js', new Date('2020-01-01'))
  touch('dist/app.html', new Date('2030-01-01'))

  expect(() => assertBundleBuilt('app', location())).toThrow(
    /View bundle is stale: dist\/app\.html \(ui\/app\.js changed since it was built\)/
  )
})

it('a bundle whose inputs are unchanged is current, however old it is', () => {
  build('export const greeting = "hello"')
  touch('ui/app.js', new Date('2030-01-01'))
  touch('dist/app.html', new Date('2020-01-01'))

  expect(() => assertBundleBuilt('app', location())).not.toThrow()
})

it('a bundle whose input is gone is reported stale', () => {
  build('export const greeting = "hello"')
  fs.rmSync(path.join(root, 'ui/app.js'))

  expect(() => assertBundleBuilt('app', location())).toThrow(/View bundle is stale/)
})

it('a manifest from before inputs were hashed asks for a rebuild', () => {
  build('export const greeting = "hello"')
  fs.writeFileSync(path.join(root, 'dist/app.inputs.json'), JSON.stringify(['ui/app.js']))

  expect(() => assertBundleBuilt('app', location())).toThrow(/has no hashed inputs manifest/)
})

it('every view bundle records its bundled dependencies and its build configuration among its inputs', () => {
  const bundleDir = path.resolve(import.meta.dirname, '../../../../../src/mcp/apps/dist')
  for (const app of appsWithViews()) {
    const inputs = Object.keys(bundleInputs(bundleDir, app) ?? {})
    // A dependency bump changes the files the bundle inlined, so it makes the bundle stale.
    expect(inputs.some((input) => input.startsWith('node_modules/@modelcontextprotocol/'))).toBe(
      true
    )
    expect(inputs).toContain('src/mcp/apps/vite.config.js')
    expect(inputs).toContain('node_modules/vite/package.json')
  }
})
