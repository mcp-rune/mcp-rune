---
name: browser-walk
description: Use when a change touches a view of an MCP App (anything under `src/mcp/apps/*/ui/`, `src/mcp/apps/shared/`, an app's `ui` policy, or the theme injected into views), or when writing or fixing a spec under `__tests__/browser/`. States the walk — build, run the specs for the view touched, read the evidence, what a new spec must assert, the mutation check — and the one harness to use.
---

# Walking a view in the browser suite

The browser suite (`npm run test:browser`) proves in a real engine what happy-dom cannot: the bundle running as a module, the declared policy enforced, real layout and `size-changed`, Tab order and activation, rendered colour and contrast, the host theme followed, teardown. Behaviour and state stay in the happy-dom suite (`__tests__/lib/mcp/apps/views/`). Read the header of `__tests__/browser/harness/index.ts` before the first spec.

There is one configuration (`playwright.config.ts`) and one harness (`__tests__/browser/harness/`). Never write a second of either, never fix a port, never start a server of your own, and never download a browser: the suite runs on the installed Chrome, and `MCP_RUNE_BROWSER` names another channel or executable.

## The walk

1. **Build.** `npm run build:full`. A bundle built from other content than its sources is refused by content hash, whatever its timestamp; the message says what to run.
2. **Run the specs for the view touched.** `npx playwright test <view>` (for example `find-view`), then `policy`, `accessibility` and `lifecycle`, which cover every view. All of it before a push: `npm run test:browser`, part of `npm run verify`.
3. **Read the evidence.** A failure leaves a screenshot and a trace under `test-results/` (git-ignored, never committed): `npx playwright show-trace test-results/<test>/trace.zip`. The harness names each page error, console error and policy violation it caught, with the frame.
4. **Look by hand when a spec cannot say why.** `npm run test:browser:serve` serves the same host page and apps on a port; open the printed `?list` address, or `?tool=<tool>&args=<json>&theme=dark`.

## What a new spec asserts

- Use `test`, `expect` and `openApp` from `./harness/index.js`; configure the server with `test.use({ apps: … })` (the options of `bookshelfApps` in `__tests__/__fixtures__/bookshelf-apps.ts`).
- Find elements by role and accessible name through `view.frame`; poll with web-first assertions and `expect.poll`, never sleep.
- A journey is by keyboard alone: `view.tabTo(locator)`, then `Enter`, `Space` or typing. The first `tabTo` clears focus, so the journey starts at the top of the host page and every control is reached by Tab, never by a focus the view took on its own. Assert what the person sees and what the host received (`view.waitForToolCall`, `view.record()`), not the view's internals.
- Assert only what a browser can prove; what a view shows for a given result belongs in the happy-dom suite.
- Fixture data is saved real output, never hand-written; the server's records live in the in-memory data layer.
- A walk that fails where no committed test could have caught it earns one committed test.

## A defect the suite finds

Do not weaken a spec and do not change a view's behaviour to make it pass. Add the defect to `__tests__/browser/harness/findings.ts` (the views, the rule, the evidence, the axis that owns the fix) and, where it reproduces every time, turn the one assertion it breaks into an expected failure that goes red the day it is fixed, with a comment naming the owner. An entry matches its defect and nothing else: by the view, and by what the failure reports (a policy violation's source location, a console message's exact text). An axe result marked incomplete fails nothing; list it in `MANUAL_CHECKS` of the same file with its owner.

## The mutation check

A new spec is done when breaking the behaviour it covers turns it red: break the view (drop a listener, an accessible name, a declared origin), rebuild that view with `npm run build:all-apps -- <app>`, run the spec, see it fail for that reason, then restore the source and rebuild.
