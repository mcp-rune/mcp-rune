/**
 * Checks a conformance run for what the suite's own exit code does not
 * catch: a run that checked no scenario, and a baseline entry naming a
 * scenario that never ran (misspelled, or renamed by a suite upgrade).
 *
 * The suite writes one directory per scenario into its output directory,
 * named `server-<scenario>-<timestamp>`. A baseline entry names a scenario,
 * or one check of it as `<scenario>:<check-id>`.
 */

import { readdirSync, readFileSync } from 'node:fs'

const RESULT_DIRECTORY = /^server-(.+)-\d{4}-\d{2}-\d{2}T[\d-]+Z$/

/** The scenario a baseline entry names: the whole entry, or what precedes `:<check-id>`. */
function scenarioOf(entry) {
  return entry.split(':')[0]
}

export function readBaseline(file) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => /^\s*-\s+(\S+)\s*$/.exec(line)?.[1])
    .filter(Boolean)
}

export function scenariosRun(outputDir) {
  return readdirSync(outputDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => RESULT_DIRECTORY.exec(entry.name)?.[1])
    .filter(Boolean)
}

/**
 * Returns one message per problem; an empty list means the run holds.
 * `singleScenario` skips the baseline check, since a run limited to one
 * scenario leaves every other baseline entry without a result.
 */
export function checkRun({ outputDir, baseline, singleScenario = false }) {
  const ran = new Set(scenariosRun(outputDir))
  if (ran.size === 0) return ['No scenario ran: the suite wrote no result.']
  if (singleScenario) return []
  return baseline
    .filter((entry) => !ran.has(scenarioOf(entry)))
    .map((entry) => `Baseline entry "${entry}" matches no scenario that ran.`)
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
