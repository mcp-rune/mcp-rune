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

/**
 * The pickers: the pick view focuses its search input, and the multi-pick view
 * its filter input, on every tool result, without a user gesture. In a
 * cross-origin frame the browser refuses a focus the user did not cause (the
 * `focus-without-user-activation` permissions policy) and logs a console
 * error; a host that allowed it would have its own focus taken. Evidence:
 * `fillSearchInput` in `pick-model-app/ui/app.js` and the `focus()` in the
 * multi-pick view's `ontoolresult`. Recorded already in #482 under 6b as
 * "focusing the search input on every tool result may steal focus from the host".
 * Intermittent: Chrome refuses it in some runs of the policy spec, which opens
 * every view in turn, and not in others, and in no run of a picker's own
 * journey. An assertion that it happens would fail the runs where Chrome
 * allows the focus, and one that it does not would fail the others, so no
 * spec asserts it; the entry only keeps a run where it happens from failing,
 * and only in the pick and multi-pick views, where the defect is.
 */
export const FOCUS_WITHOUT_ACTIVATION: KnownFinding = {
  views: 'pick, multi-pick',
  rule: 'focus-without-user-activation: a cross-origin frame takes focus only from a user gesture',
  owner: 'axis 6b of #482 (lists and pickers)',
  matches: (failure) =>
    failure.kind === 'console error' &&
    (failure.view === 'pick-model-app' || failure.view === 'multi-pick-model-app') &&
    failure.message ===
      'Permissions policy violation: focus-without-user-activation is not allowed in this document.'
}

/**
 * The workflow panel: each card is a button named "Run <title>" by its
 * `aria-label`, while its visible text reads "<title> run workflow → …", so
 * the name does not contain the visible label (axe `label-content-name-mismatch`,
 * WCAG 2.5.3 Label in Name) and a person using speech input who says what
 * they see does not reach it. Evidence: `card.setAttribute('aria-label', …)`
 * in `workflow-panel-app/ui/app.js`, reported in light and dark, with and
 * without host style variables. Raises no failure the harness catches.
 */
export const WORKFLOW_CARD_NAME: KnownFinding = {
  views: 'workflow panel',
  rule: 'WCAG 2.5.3 Label in Name (axe label-content-name-mismatch)',
  owner: 'axis 6b of #482 (lists and pickers)',
  matches: () => false
}

export const KNOWN_FINDINGS: KnownFinding[] = [WORKFLOW_CARD_NAME, FOCUS_WITHOUT_ACTIVATION]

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
    'find: each row\'s "Open" arrow button',
    'label-content-name-mismatch (WCAG 2.5.3) and color-contrast (WCAG 1.4.3) of the "→" glyph',
    LISTS,
    /^find-model-app: (label-content-name-mismatch|color-contrast) at \["iframe","button\[aria-label=\\"Open /
  ),
  check(
    'show: the rating (`.mr-rating`)',
    'color-contrast (WCAG 1.4.3)',
    LISTS,
    /^show-model-app: color-contrast at \["iframe","\.mr-rating"\]$/
  ),
  check(
    'view-selection, showing a selection: each row\'s "×" Remove button',
    'label-content-name-mismatch (WCAG 2.5.3)',
    LISTS,
    /^view-selection-app: label-content-name-mismatch at \["iframe","tr\[data-id=.*\.btn-remove/
  ),
  // The skeleton's bars are 1.04:1 against the light host background; axe
  // checks text only, so a person judges them against WCAG 1.4.11, which a
  // bar that carries no information may not need to meet.
  check(
    "new and edit: the first paint's skeleton bars (`.mr-skeleton`)",
    'non-text contrast (WCAG 1.4.11): 1.04:1 against the light host background',
    FORMS,
    /^(new|edit)-model-app: .* at \["iframe",".*\.mr-skeleton/
  ),
  check(
    "find, show, pick, multi-pick, view-selection and the workflow panel: the first paint's skeleton bars (`.mr-skeleton`)",
    'non-text contrast (WCAG 1.4.11): 1.04:1 against the light host background',
    LISTS,
    /^(find|show|pick|multi-pick|view-selection|workflow-panel)-(model-)?app: .* at \["iframe",".*\.mr-skeleton/
  )
]
