/**
 * The conformance runner's own check of a suite run, over a stubbed output
 * directory. The suite exits 0 when it checked nothing and never reports a
 * baseline entry that matches no scenario, so without this check an empty
 * run, or an entry misspelled or renamed by a suite upgrade, passes silently.
 * Each protocol revision runs with its own baseline, and is checked against
 * that baseline only.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { checkRun, checkRuns, readBaseline } from './check-run.mjs'

let outputDir

beforeEach(() => {
  outputDir = mkdtempSync(path.join(tmpdir(), 'check-run-'))
})

afterEach(() => {
  rmSync(outputDir, { recursive: true, force: true })
})

function scenarioRan(name, directory = outputDir, statuses = ['SUCCESS']) {
  const result = path.join(directory, `server-${name}-2026-12-08T17-17-12-703Z`)
  mkdirSync(result, { recursive: true })
  writeFileSync(
    path.join(result, 'checks.json'),
    JSON.stringify(statuses.map((status, index) => ({ id: `check-${index}`, status })))
  )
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

  it('a baseline entry naming one check matches the scenario that ran it', () => {
    scenarioRan('server-stateless')

    expect(
      checkRun({
        outputDir,
        baseline: [
          'server-stateless:sep-2575-missing-capability-http-400',
          'server-stateles:sep-2575-missing-capability-http-400'
        ]
      })
    ).toEqual([
      'Baseline entry "server-stateles:sep-2575-missing-capability-http-400" matches no scenario that ran.'
    ])
  })

  it('leaves the baseline unchecked when one scenario was requested', () => {
    scenarioRan('ping')

    expect(checkRun({ outputDir, baseline: ['logging-set-level'], singleScenario: true })).toEqual(
      []
    )
  })
})

describe('scenarios the requirement set runs without scoring', () => {
  it('a scenario failing outside both lists of the baseline fails the run', () => {
    scenarioRan('json-schema-2020-12', outputDir, ['SUCCESS', 'FAILURE'])
    scenarioRan('tasks-lifecycle', outputDir, ['WARNING'])

    expect(checkRun({ outputDir, baseline: [], notScored: ['tasks-lifecycle'] })).toEqual([
      'Scenario "json-schema-2020-12" fails, and its baseline lists it nowhere.'
    ])
  })

  it('a not-scored entry fails the run once its scenario passes', () => {
    scenarioRan('json-schema-2020-12', outputDir, ['SUCCESS'])

    expect(checkRun({ outputDir, baseline: [], notScored: ['json-schema-2020-12'] })).toEqual([
      'Not-scored entry "json-schema-2020-12" now passes: remove it from the baseline.'
    ])
  })

  it('a not-scored entry that matches no scenario that ran fails the run', () => {
    scenarioRan('ping')

    expect(checkRun({ outputDir, baseline: [], notScored: ['tasks-lifecycle'] })).toEqual([
      'Baseline entry "tasks-lifecycle" matches no scenario that ran.'
    ])
  })
})

describe('checkRuns', () => {
  it("each revision's run is checked against its own baseline", () => {
    const legacy = path.join(outputDir, '2025-11-25')
    const modern = path.join(outputDir, '2026-07-28')
    scenarioRan('logging-set-level', legacy)
    scenarioRan('ping', legacy)
    scenarioRan('caching', modern)
    scenarioRan('tools-list', modern)

    expect(
      checkRuns([
        { revision: '2025-11-25', outputDir: legacy, baseline: ['logging-set-level'] },
        {
          revision: '2026-07-28',
          outputDir: modern,
          baseline: ['caching', 'logging-set-level']
        }
      ])
    ).toEqual(['2026-07-28: Baseline entry "logging-set-level" matches no scenario that ran.'])
  })
})

describe('readBaseline', () => {
  it('reads the not-scored list apart from the scored one', () => {
    const file = path.join(outputDir, 'baseline.yml')
    writeFileSync(file, 'server:\n  - ping\nnot_scored:\n  # why\n  - tasks-lifecycle\n')

    expect([readBaseline(file), readBaseline(file, 'not_scored')]).toEqual([
      ['ping'],
      ['tasks-lifecycle']
    ])
  })

  it('reads every listed scenario and skips the comments', () => {
    const file = path.join(outputDir, 'baseline.yml')
    writeFileSync(file, '# a reason\nserver:\n  # why\n  - ping\n  - tools-list\n')

    expect(readBaseline(file)).toEqual(['ping', 'tools-list'])
  })
})
