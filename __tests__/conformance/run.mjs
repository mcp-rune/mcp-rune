/**
 * Runs the official MCP conformance suite against `server.ts`.
 *
 * Starts the server from the framework's sources on a free port, waits for
 * its health route, runs every server scenario of the protocol revision the
 * framework speaks with `baseline.yml` as the expected failures, stops the
 * server and removes the suite's output. A scenario failing outside the
 * baseline fails the run, and so does a baseline entry that now passes, a
 * baseline entry no scenario result matches (unless one scenario was
 * requested), and a run in which no scenario ran.
 *
 * Usage: `npm run test:conformance` (extra arguments go to the suite's CLI,
 * e.g. `-- --scenario tools-list`).
 */

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { checkRun, readBaseline } from './check-run.mjs'

const PROTOCOL_REVISION = '2025-11-25'
const HERE = import.meta.dirname
const READY_TIMEOUT_MS = 15000
const BASELINE = path.join(HERE, 'baseline.yml')

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
    probe.on('error', reject)
  })
}

async function waitUntilHealthy(url, server) {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`The server exited with ${server.exitCode}`)
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`The server did not answer ${url} within ${READY_TIMEOUT_MS} ms`)
}

const port = await freePort()
const server = spawn(
  process.execPath,
  ['--import', path.join(HERE, '../__fixtures__/source-loader.mjs'), path.join(HERE, 'server.ts')],
  { env: { ...process.env, PORT: String(port), LOG_LEVEL: 'error' }, stdio: 'inherit' }
)

const suiteArgs = process.argv.slice(2)
const outputDir = mkdtempSync(path.join(tmpdir(), 'mcp-rune-conformance-'))
let exitCode = 1
try {
  await waitUntilHealthy(`http://localhost:${port}/health`, server)
  const suite = spawn(
    'npx',
    [
      '--no-install',
      'conformance',
      'server',
      '--url',
      `http://localhost:${port}/mcp`,
      '--spec-version',
      PROTOCOL_REVISION,
      '--expected-failures',
      BASELINE,
      '--output-dir',
      outputDir,
      ...suiteArgs
    ],
    { stdio: 'inherit' }
  )
  exitCode = await new Promise((resolve) => suite.on('exit', (code) => resolve(code ?? 1)))
  const problems = checkRun({
    outputDir,
    baseline: readBaseline(BASELINE),
    singleScenario: suiteArgs.some((arg) => arg === '--scenario' || arg.startsWith('--scenario='))
  })
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) exitCode = 1
} catch (error) {
  console.error(error.message)
} finally {
  server.kill()
  rmSync(outputDir, { recursive: true, force: true })
}
process.exit(exitCode)
