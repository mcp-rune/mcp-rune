/**
 * Defects the suite found in the views and that a later axis of #482 owns.
 * Each is an expected failure: the harness does not fail a test for it, and
 * the spec that found it asserts it still happens, where it happens every
 * time, so the spec goes red the day it is fixed and the entry is removed
 * with the fix. Never add an entry to make a new failure pass: an entry names
 * a defect in a view, the rule it breaks, the evidence, and the axis that owns
 * the fix, and matches that defect and nothing else.
 */

import type { HarnessFailure } from './index.js'

export interface KnownFinding {
  /** The views it is seen in. */
  views: string
  /** The rule the view breaks. */
  rule: string
  /** The axis of #482 that owns the fix. */
  owner: string
  /** Whether a failure the harness caught is this finding. */
  matches(failure: HarnessFailure): boolean
}

/** None is open: the last two, the workflow cards' names and the pickers' focus, were fixed by axis 6b. */
export const KNOWN_FINDINGS: KnownFinding[] = []

/** An axe result a person must judge, with the axis of #482 that owns the view. */
export interface ManualCheck {
  /** The views and the elements axe could not decide on. */
  views: string
  rule: string
  owner: string
  /** Whether an incomplete result, as `<bundle>: <rule id> at <target>`, is this one. */
  matches(incomplete: string): boolean
}

const FORMS = 'axis 6a of #482 (forms)'
const LISTS = 'axis 6b of #482 (lists and pickers)'

const check = (views: string, rule: string, owner: string, pattern: RegExp): ManualCheck => ({
  views,
  rule,
  owner,
  matches: (incomplete) => pattern.test(incomplete)
})

/**
 * What axe reported as incomplete in the accessibility spec, in every host
 * theme unless said: it could not decide, and a person must. None fails a
 * test; each is attached to the spec's report as "needs a manual check".
 */
export const MANUAL_CHECKS: ManualCheck[] = [
  check(
    'new and edit: the Status select (`select#status`)',
    'color-contrast (WCAG 1.4.3): the select draws its own background',
    FORMS,
    /^(new|edit)-model-app: color-contrast at \["iframe","#status"\]$/
  ),
  check(
    'edit: the arrow in Done (`.arr`)',
    'color-contrast (WCAG 1.4.3)',
    FORMS,
    /^edit-model-app: color-contrast at \["iframe","\.arr"\]$/
  ),
  check(
    'new and edit: the Available checkbox (`#available`)',
    'form-field-multiple-labels (WCAG 3.3.2)',
    FORMS,
    /^(new|edit)-model-app: form-field-multiple-labels at \["iframe","#available"\]$/
  ),
  check(
    'show: the rating (`.mr-rating`), an image named "<n> of <max>"; axe cannot judge the star glyphs. ' +
      'Measured from the palette: 5.3:1 or more on the light hosts, 9.4:1 or more on the dark',
    'color-contrast (WCAG 1.4.3, 1.4.11)',
    LISTS,
    /^show-model-app: color-contrast at \["iframe","\.mr-rating"\]$/
  )
]
