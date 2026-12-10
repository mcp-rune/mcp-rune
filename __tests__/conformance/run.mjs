/**
 * Runs the official MCP conformance suite against `server.ts`, once for each
 * protocol revision the framework serves.
 *
 * Starts the server from the framework's sources on a free port, waits for
 * its health route, then runs the server scenarios each revision requires
 * (`--requirements <revision>`, the requirement set frozen when the revision
 * shipped, run at that revision's wire version) with `baseline-<revision>.yml`
 * as the expected failures. It stops the server and removes the suite's
 * output. A scenario failing outside its revision's baseline fails the run,
 * a scenario the requirement set runs without scoring included (the
 * baseline's `not_scored` list), and so does a baseline entry that now
 * passes, a baseline entry no scenario result of its revision matches
 * (unless one scenario was requested), and a revision for which no scenario
 * ran. Every revision runs even when an
 * earlier one failed.
 *
 * Usage: `npm run test:conformance` (extra arguments go to the suite's CLI,
 * e.g. `-- --scenario tools-list`). The suite refuses `--scenario` together
 * with `--requirements`, so a run limited to one scenario selects it by
 * `--spec-version <revision>` instead.
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { checkRuns, readBaseline } from './check-run.mjs'

const PROTOCOL_REVISIONS = ['2025-11-25', '2026-07-28']
const HERE = import.meta.dirname
const READY_TIMEOUT_MS = 15000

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
const singleScenario = suiteArgs.some(
  (arg) => arg === '--scenario' || arg.startsWith('--scenario=')
)
const outputDir = mkdtempSync(path.join(tmpdir(), 'mcp-rune-conformance-'))

function runSuite(url, revision, revisionOutput, baseline) {
  const suite = spawn(
    'npx',
    [
      '--no-install',
      'conformance',
      'server',
      '--url',
      url,
      singleScenario ? '--spec-version' : '--requirements',
      revision,
      '--expected-failures',
      baseline,
      '--output-dir',
      revisionOutput,
      ...suiteArgs
    ],
    { stdio: 'inherit' }
  )
  return new Promise((resolve) => suite.on('exit', (code) => resolve(code ?? 1)))
}

let exitCode = 0
try {
  await waitUntilHealthy(`http://localhost:${port}/health`, server)
  const runs = []
  for (const revision of PROTOCOL_REVISIONS) {
    const baseline = path.join(HERE, `baseline-${revision}.yml`)
    const revisionOutput = path.join(outputDir, revision)
    mkdirSync(revisionOutput)
    console.log(`\n=== Protocol revision ${revision} ===`)
    const code = await runSuite(`http://localhost:${port}/mcp`, revision, revisionOutput, baseline)
    if (code !== 0) exitCode = 1
    runs.push({
      revision,
      outputDir: revisionOutput,
      baseline: readBaseline(baseline),
      notScored: readBaseline(baseline, 'not_scored'),
      singleScenario
    })
  }
  const problems = checkRuns(runs)
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) exitCode = 1
} catch (error) {
  exitCode = 1
  console.error(error.message)
} finally {
  server.kill()
  rmSync(outputDir, { recursive: true, force: true })
}
process.exit(exitCode)
