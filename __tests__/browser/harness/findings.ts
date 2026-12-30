/**
 * Defects the suite found in the views and that a later axis of #482 owns.
 * Each is an expected failure: the harness does not fail a test for it, and
 * the spec that found it asserts it still happens, where it happens every
 * time, so the spec goes red the day it is fixed and the entry is removed
 * with the fix. Never add an entry
 * to make a new failure pass: an entry names a defect in a view, the rule it
 * breaks, the evidence, and the axis that owns the fix.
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
 * Every view: the Zod copy bundled with the Apps client probes whether it may
 * compile validators by calling `Function('')` in a `try`; under a policy
 * without `'unsafe-eval'`, which the specification's default is, the browser
 * blocks it and reports a `script-src` violation the first time the view
 * validates a message. The view goes on working on the slower path, but a
 * host that reports violations sees one from every view. Evidence: the
 * minified bundle's `try{return Function(``),!0}catch{return!1}` behind
 * `jitless`. The fix configures Zod `jitless` in the view client.
 */
export const ZOD_EVAL_PROBE: KnownFinding = {
  views: 'every view',
  rule: "script-src without 'unsafe-eval' (the policy a host applies by default)",
  owner: 'axis 3 of #482 (the view client on its current API)',
  matches: (failure) =>
    (failure.kind === 'policy violation' && failure.message === 'script-src blocked eval') ||
    (failure.kind === 'console error' && /'unsafe-eval'/.test(failure.message))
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
 * every view in turn, and not in others, so no spec can assert it happens;
 * it is listed so a run where it happens is not failed for a known defect.
 */
export const FOCUS_WITHOUT_ACTIVATION: KnownFinding = {
  views: 'pick, multi-pick',
  rule: 'focus-without-user-activation: a cross-origin frame takes focus only from a user gesture',
  owner: 'axis 6b of #482 (lists and pickers)',
  matches: (failure) =>
    failure.kind === 'console error' && /focus-without-user-activation/.test(failure.message)
}

/**
 * Every view: the teardown handler `initApp` installs (`shared/app-init.js`)
 * answers `ui/resource-teardown` and does nothing else, so work a view has
 * pending goes on after it told the host it was ready to be unmounted.
 * Evidence: the pick view, torn down with its debounced search pending, sends
 * `pick_model_app` after answering (`a view stops its work when the host tears
 * it down`). It raises no failure the harness catches, so it matches none;
 * it is listed here so every finding of the suite is in one place.
 */
export const TEARDOWN_KEEPS_WORKING: KnownFinding = {
  views: 'every view (seen in pick)',
  rule: 'a view stops its work when the host tears it down (MCP Apps, ui/resource-teardown)',
  owner: 'axis 3 of #482 (the view client on its current API)',
  matches: () => false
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

export const KNOWN_FINDINGS: KnownFinding[] = [
  WORKFLOW_CARD_NAME,
  ZOD_EVAL_PROBE,
  FOCUS_WITHOUT_ACTIVATION,
  TEARDOWN_KEEPS_WORKING
]
