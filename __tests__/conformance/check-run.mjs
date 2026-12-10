/**
 * Checks a conformance run for what the suite's own exit code does not
 * catch: a run that checked no scenario, a baseline entry naming a scenario
 * that never ran (misspelled, or renamed by a suite upgrade), and the
 * scenarios a requirement set runs without scoring, which the suite reports
 * but never fails on. A baseline's `not_scored` list names those expected to
 * fail, each with its reason; one failing outside both lists, or a listed one
 * that passes, fails the run.
 *
 * The suite writes one directory per scenario into its output directory,
 * named `server-<scenario>-<timestamp>`. A baseline entry names a scenario,
 * or one check of it as `<scenario>:<check-id>`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const RESULT_DIRECTORY = /^server-(.+)-\d{4}-\d{2}-\d{2}T[\d-]+Z$/

/** The scenario a baseline entry names: the whole entry, or what precedes `:<check-id>`. */
function scenarioOf(entry) {
  return entry.split(':')[0]
}

/** The entries of one top-level list of a baseline file: `server` or `not_scored`. */
export function readBaseline(file, list = 'server') {
  let current
  const entries = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const key = /^([a-z_]+):\s*$/.exec(line)?.[1]
    if (key) current = key
    const entry = /^\s*-\s+(\S+)\s*$/.exec(line)?.[1]
    if (entry && current === list) entries.push(entry)
  }
  return entries
}

export function scenariosRun(outputDir) {
  return [...results(outputDir).keys()]
}

/** Each scenario that ran, and whether any of its checks failed or warned, as the suite counts a failure. */
function results(outputDir) {
  const ran = new Map()
  for (const entry of readdirSync(outputDir, { withFileTypes: true })) {
    const scenario = entry.isDirectory() && RESULT_DIRECTORY.exec(entry.name)?.[1]
    if (!scenario) continue
    const checksFile = path.join(outputDir, entry.name, 'checks.json')
    const checks = existsSync(checksFile) ? JSON.parse(readFileSync(checksFile, 'utf8')) : []
    ran.set(
      scenario,
      checks.some(({ status }) => status === 'FAILURE' || status === 'WARNING')
    )
  }
  return ran
}

/**
 * Returns one message per problem; an empty list means the run holds.
 * `singleScenario` skips the baseline check, since a run limited to one
 * scenario leaves every other baseline entry without a result.
 */
export function checkRun({ outputDir, baseline, notScored = [], singleScenario = false }) {
  const ran = results(outputDir)
  if (ran.size === 0) return ['No scenario ran: the suite wrote no result.']
  const listed = new Set([...baseline, ...notScored].map(scenarioOf))
  const problems = [...ran]
    .filter(([scenario, failed]) => failed && !listed.has(scenario))
    .map(([scenario]) => `Scenario "${scenario}" fails, and its baseline lists it nowhere.`)
  for (const entry of notScored) {
    if (ran.get(entry) === false) {
      problems.push(`Not-scored entry "${entry}" now passes: remove it from the baseline.`)
    }
  }
  if (singleScenario) return problems
  return [
    ...problems,
    ...[...baseline, ...notScored]
      .filter((entry) => !ran.has(scenarioOf(entry)))
      .map((entry) => `Baseline entry "${entry}" matches no scenario that ran.`)
  ]
}

/**
 * Checks each revision's run against that revision's own baseline; every
 * problem names the revision it belongs to.
 */
export function checkRuns(runs) {
  return runs.flatMap(({ revision, ...run }) =>
    checkRun(run).map((problem) => `${revision}: ${problem}`)
  )
}
