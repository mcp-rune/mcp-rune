/**
 * The conformance runner's own check of a suite run, over a stubbed output
 * directory. The suite exits 0 when it checked nothing and never reports a
 * baseline entry that matches no scenario, so without this check an empty
 * run, or an entry misspelled or renamed by a suite upgrade, passes silently.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { checkRun, readBaseline } from './check-run.mjs'

let outputDir

beforeEach(() => {
  outputDir = mkdtempSync(path.join(tmpdir(), 'check-run-'))
})

afterEach(() => {
  rmSync(outputDir, { recursive: true, force: true })
})

function scenarioRan(name) {
  mkdirSync(path.join(outputDir, `server-${name}-2026-12-08T17-17-12-703Z`))
}

describe('checkRun', () => {
  it('fails a run in which no scenario ran', () => {
    expect(checkRun({ outputDir, baseline: [] })).toEqual([
      'No scenario ran: the suite wrote no result.'
    ])
  })

  it('fails a run limited to one scenario that wrote no result', () => {
    expect(checkRun({ outputDir, baseline: [], singleScenario: true })).toHaveLength(1)
  })

  it('fails on a baseline entry that matches no scenario that ran', () => {
    scenarioRan('logging-set-level')
    scenarioRan('ping')

    expect(checkRun({ outputDir, baseline: ['logging-set-level', 'loging-set-level'] })).toEqual([
      'Baseline entry "loging-set-level" matches no scenario that ran.'
    ])
  })

  it('holds when every baseline entry matches a scenario that ran', () => {
    scenarioRan('logging-set-level')
    scenarioRan('ping')

    expect(checkRun({ outputDir, baseline: ['logging-set-level'] })).toEqual([])
  })

  it('leaves the baseline unchecked when one scenario was requested', () => {
    scenarioRan('ping')

    expect(checkRun({ outputDir, baseline: ['logging-set-level'], singleScenario: true })).toEqual(
      []
    )
  })
})

describe('readBaseline', () => {
  it('reads every listed scenario and skips the comments', () => {
    const file = path.join(outputDir, 'baseline.yml')
    writeFileSync(file, '# a reason\nserver:\n  # why\n  - ping\n  - tools-list\n')

    expect(readBaseline(file)).toEqual(['ping', 'tools-list'])
  })
})
