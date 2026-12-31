# Apps

**Status:** Accepted · **Decision log:** #499

## Context

The MCP Apps extension has one dated revision, 2026-01-26; everything since is in its draft, which `@modelcontextprotocol/ext-apps` 2.x types. A host that renders views declares `extensions["io.modelcontextprotocol/ui"]` with `text/html;profile=mcp-app` in its client capabilities, hides a tool whose visibility lacks `model`, and enforces the content security policy a view's `resources/read` content item declares in `_meta.ui`, applying one with no `font-src` and `connect-src 'none'` when none is declared. Each view is a single-file bundle built at build time, with the built-in kinds baked in, and reaches the host only through data. This record states how the apps adapt to the host, what a view declares, and what it promises the user.

## Decisions

### The server is authoritative for kind behaviour, and the iframe degrades an unknown kind instead of crashing.

A deployer's kind registers its behaviour on the server, and its functions never reach the iframe, which executes no deployer code. `getKindRenderer` never throws: a kind the bundle does not know renders with string semantics and a one-time console warning naming it and both remedies, and every cell, form collect and form prefill path goes through it. Display crosses declaratively, through the `render` hints `AppRegistry({ kinds })` forwards, resolved like `getKind` (`kind:format`, then `format` as a kind, then the bare kind) and independently of the descriptor. A `kind:format` narrowing of a built-in is the path when form input should inherit the built-in's handling: the server applies the narrowed descriptor, and the iframe falls back to the base kind.

### The apps adapt to whether the host renders views, read from the capabilities each request declares.

`ClientIdentity.rendersViews` is `true` when the capabilities include the extension with the app MIME type, `false` when they were declared without it, and absent when none were seen, as for a 2025-11-25 request over HTTP; `createServer` hands it to the `AppRegistry`, and every handler's context carries it. A host known to render gets every app tool, the view, and a result saying the user sees the records, its payload marked `transient`. A host known not to render gets no tool whose visibility lacks `model` and no app marked `listedWithoutViews: false` (the pickers, the forms and the workflow panel, whose outcome `find_records`, `create_model`, `update_model` and `suggest_workflow` reach), and a result telling the model to present the records, nothing `transient`. An unknown host gets every tool and the view, and a result saying the records may not have been shown, so the model gives the count and the ids; nothing is `transient`. App-only tools stay listed to an unknown host, since hiding them would take the pickers and forms from hosts that render them, VS Code over HTTP among them.

### An app result carries the view's data in `structuredContent` and a summary for the model in `content`.

Every app tool whose result a view renders declares an `outputSchema` (`AppDefinition.outputSchema`, passed through `AppToolRegistration` to the SDK) and returns the view's data in `structuredContent`, with the summary of `format-summary.ts` first in `content` and again as the `summary` of `structuredContent`, which `withSummary` declares, so a host that shows the model the structured content in place of `content` still gives it the next step; the forms word theirs with `formatFormSummary`, so the model is told not to list the fields and to wait for the user. A host known not to render views is listed the tool without the schema and gets the data as JSON text first in `content`, then the summary, since it has no view to hand `structuredContent` to and may not show it to the model; its list results carry whole records unless `columns` were asked for, as before, since the model reads them itself. Every error path is an `isError` result through `appError`, since the SDK answers a complete result without the declared structured content with its own validation error; `new_model_app` with unresolved required associations is one, and opens no form. `readToolResult` reads `structuredContent` and falls back to the JSON in `content`, so a new view reads an old-shape result, from a stored conversation or a deployer's server still on the old shape, and says which results failed (`failed`). The reverse does not hold: a host's cached copy of an earlier view cannot read a new result, and shows "The tool returned a result this view cannot read" until the host fetches the view again; the views are served cacheable for five minutes. The workflow panel's workflows ride in its own result, so it renders without a second call; its earlier view keeps working through `workflow_panel_app_data`, which stays for one release. Helper tools a view calls (the selection and form-data tools) keep their JSON text, and the `transient` mark stays where the host renders views.

### An app result carries only what its view shows.

The find and selection views' records carry `id` and their table's columns, for a host that renders views or may, and the find view sends the columns it was opened with on every page it fetches. The edit form's defaults carry the fields it renders and `id`, its association options read from the whole record, so a nested association's parent need not be a field. An ids-mode selection carries its count and not its ids, and shows its first 50 records with no pager; its summary says how many of how many it lists and names `get_selection` for every id. A find result carries the schema and filter definitions once per result, so on every page the view fetches. A form reads at most 1,000 association options in all, at most 200 for one field, so a form with up to five association fields offers each its 200 and a larger one shares the total; a field whose backend holds more says so.

### A view's first paint is a skeleton.

Each bundled view's HTML paints grey bars, `.mr-skeleton` in a `role="status"` container marked `aria-busy="true"` whose first line, "Loading" (`.mr-skeleton-label`), a person sees and a screen reader hears, where its content will be, and its own name as its title, until its tool result, or an error result, replaces them; no view shows a "Loading…" line in its place. A cancelled call, and a host that refuses or cannot answer `ui/initialize`, replace the bars with a line saying so in the same live region, as a status and as an alert. The bars hold still under `prefers-reduced-motion`. Their contrast against the light host background, 1.04:1, is checked by no tool; in every view they are judged outside WCAG 1.4.11, being hidden from assistive technology and standing for nothing the visible "Loading" of the live region does not say.

### A view declares what it loads, and the bundled views load nothing.

`AppDefinition.ui` (`AppResourcePolicy`, after the dated revision's `UIResourceMeta`) declares CSP domains, permissions, a border preference and a dedicated origin, served as `_meta.ui` on the `resources/read` content item; `domain` passes through as given, since each host sets its format. Every bundled view declares no CSP domains and `prefersBorder: true`, and a test over the built bundles fails on an origin a view's policy does not cover. Fonts are inherited: `--font-sans` and `--font-mono` fall back to the platform's system stacks, and a host that passes its own wins.

### A view takes its theme from the deployer, then the host, then the framework.

Every token in `shared/base.css` reads one host style variable, with the framework's light or dark value as its fallback, and the view stylesheets read only the tokens; the accent is the framework's, since hosts pass none. The token blocks sit in `:where()`, so a deployer's `themeOverrides` win over host and palette, and a host's theme change re-colours an open view through `ui/notifications/host-context-changed`.

### Views meet WCAG 2.2 AA.

Every control has an accessible name that contains what it shows, every record and workflow opens from a native button, focus shows in the host's ring colour, each list announces a new page, refresh or filter through one polite live region, and a popover reports its state, closes on Escape and returns focus. The status bar is a live region from the first paint, empty and taking no room, so what it later says is announced. Every control in a list or picker is at least 44 by 44 points, the target Claude asks of a view, a checkbox drawing its box inside its target. Removing a row moves focus to its neighbour, and no view takes focus without a gesture of the person's. Every text colour of both palettes meets 4.5:1 on every background and tint it is drawn on, held by a test computing each pair from `shared/base.css`.

### A view opens a record by asking the conversation, on a host that takes messages.

A view cannot open another app: only the model calls a tool whose view the host renders. Opening a row in the find view sends a `ui/message` asking the conversation to show the record with `show_model_app`, naming its model and its id as JSON and nothing else, since the message is sent as the user and a title must not speak for the person. An id is named only when it is a plain identifier, 1 to 128 of `A-Za-z0-9._:@~+=%/-` (`PLAIN_IDENTIFIER` in `src/mcp/apps/shared/plain-identifier.ts`, the one place to widen it); a row whose record's id is not one offers no Open control and no click that opens it, and still selects; one such message is in flight at a time, and only on a host whose capabilities take a text message; on any other the view offers no Open control and no clickable row, rather than a control that does nothing. The workflow panel follows the same rule: launching a workflow sends a message that names the workflow's `name` as JSON, only when it is a plain identifier, and shows its title to the person, never in the message; a workflow whose name is not one is listed with no control that launches it.

### Dates are shown in the host's locale and time zone, and a date-only value in UTC.

The views read `locale` and `timeZone` from the host context, falling back to the browser's; a deployer's locale render hint keeps its locale. A `date` value is read as the calendar day it names, whatever shape it is stored in (`1965-08-01`, with a time and no zone, at UTC midnight, or `1965/08/01`), and formatted in UTC, so the day shown is the day stored in every zone; a `datetime` is formatted in the host's zone. A host that changes its locale or time zone after the first paint has every date the view shows redrawn in place.

### A list draws only the answer to the request it made last.

The find view's pages, the selection view's refreshes and the pick view's searches start their requests through one sequence (`shared/request-sequence.ts`), and an answer is drawn only while its request is still the latest; emptying a search drops the one in flight. While a request is in flight its list is marked busy, never a line in the status bar, which would change the view's height twice; a failed one leaves the list as it was and says why. A result that fails after one that rendered disables every control the view still shows.

### A form is used by keyboard, says where it was refused, tells the model what it saved, and keeps what its user typed.

A select of more than ten options is an editable combobox with list autocomplete after the WAI-ARIA pattern (`shared/model-form/combobox.ts`): the focus stays in the textbox and `aria-activedescendant` names the option a key moved to, so typing filters and the arrows move through the matches without leaving the field; Down, Up, Alt+Down, Alt+Up, Enter, Escape, and Home and End once a key is in the list. Its value is a hidden input that fires `input` and `change` when a person chooses or empties it, which the submit gate and `visibleWhen` listen for; a prefill fires nothing, and the form re-evaluates `visibleWhen` after every prefill. Before anything is sent the form refuses only what the model declared of a number field, a value below its `min` or above its `max`, and text a number input cannot read, with its own message; a browser's own verdict on a value (a step, a URL or an email it dislikes) is in the browser's language and refuses values the backend takes, so every number input takes any step and the rest is the backend's to refuse. A refused field, before sending or by the server after, marks each of its controls `aria-invalid` and describes them with its message, and the focus moves to the first refused field in reading order. While a submit is in flight, and for good once a create has succeeded, Done is off as `aria-disabled` with its click ignored, not `disabled`, which would drop the focus to the page: the focus stays on Done after a save, a refusal that names no field and a call that fails, and the status bar beside it says which. A group of checkboxes is a `role="group"` named by the field's label; a checkbox is named by the one label that wraps it. A direct save tells the model what it saved through `sendMessage` when the host's capabilities include `message`, through a model-context update when they include only `updateModelContext` or the host refuses the message (`isError`, as the workflow panel reads it) or fails the call, and through a log, which reaches no model, otherwise; then the status bar adds that the assistant was not told. Done does not wait for the host to take it. The text names the record's id only when it is a plain identifier (`shared/plain-identifier.ts`, the rule of every view that sends text as the user). A `date` input shows the calendar day its stored value names (`calendarDay`) and sends that day; a `datetime` input shows the stored moment's wall time in the host's time zone, the browser's when it names none, and sends the moment the typed wall time names there, as the lists display it; a host that changes its zone has each datetime input keep its moment. The zone is applied in the view (`shared/model-form/date-inputs.ts`), since the kinds' `toInput` and `fromInput`, which read and write UTC, are the server's too. A tool result delivered again for the call the form was drawn for, by the host context's `toolInfo.id` or, when the host gives none, any second result with the same model, redraws nothing: the fields the user changed keep their value and an edit keeps the stored value it diffs them against, and the others take the new values.

### Each bundle stays within 275 kB.

A view carries its own copy of the Apps runtime and its schema library, since its policy loads nothing from elsewhere. The budget was set from the largest bundle measured on `@modelcontextprotocol/ext-apps` 2.0.4, rounded up to the next 25 kB; `__tests__/lib/mcp/apps/views/bundle-budget.spec.ts` fails a bundle over it, and it rises only with a new measurement.

### The views are TypeScript with no framework, and one declaration gives a tool its schema and its view its type.

Every file under `src/mcp/apps/*/ui` and `src/mcp/apps/shared` is TypeScript that builds its DOM by hand, after the Apps package's `basic-server-vanillajs` example: the view's HTML names its `.ts` entry, Vite compiles it into the bundle, and `tsc` checks it with a `tsconfig` of its own (`src/mcp/apps/tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noEmit`, the DOM library and no Node types), which `npm run build:check` runs after the server's. That `tsc` run is what refuses a Node global in a view, since its `tsconfig` loads no Node types; ESLint declares the browser's globals for the views and enforces none of it, `no-undef` being off for TypeScript. `src/mcp/apps/app-payloads.ts`, in the vocabulary layer, holds the `outputSchema` each app tool serves and derives from it the payload type the view reads `structuredContent` under: what a schema states, the type states. Where a schema says only "an object" or "an array", the interface is written beside the node and is TypeScript's alone, promised to no host; the compiler holds the node's kind to it. Each handler writes its payload `satisfies` that type, so the compiler holds the server to what the view reads, except `filterDefinitions` and a pick's `results`, which are the deployer's configuration and the backend's values as they come and are held by the view journeys. The views count toward the coverage thresholds as the rest of `src` does, so the view tests run each view's source as well as its served bundle. The Apps runtime with its schema library is most of every bundle; `apps-client.ts` imports the package's plain entry, as the examples do, and the bundler drops what no view uses.

### What two views share is written once.

The result row and selection bar of the pick and multi-pick views, the record table of the find and selection views, `humanize` (the kinds' own) and `escapeHtml` each have one definition under `shared/`. A failed tool call's text is read in one module, `shared/app-init.ts`, and in two ways, since the views show two things: a status bar shows the payload's `error` when that is text, otherwise the `message` of its `error` or of the payload, otherwise the text; a form that sends its own record marks the fields the payload names and shows a top-level `message` before `error`, a list of strings with its items joined, and never an object or a list of anything else, for which it shows the text, or "Submission failed" beside fields.

### The views have one build entry, and an app's name one source.

`npm run build:all-apps` runs `scripts/build-all.mjs`, which builds every `<app>/ui/index.html` it finds, or the apps named after `--`; `vite.config.js` builds the one view `BUILD_TARGET` names and refuses to run without it. An app's name is its view's directory. `APP_VIEW_NAMES` in `lib/app-view.ts` is the union of them, a factory names its view once, `appView('find-model-app')`, and takes both the bundle's loader and the `ui://` resource URI from it, and `__tests__/lint/app-names.spec.ts` holds the directories, the factories and the union to one another; `__tests__/lib/mcp/apps/app-views-served.spec.ts` holds each tool to the document of its own view, which the form factory, building two apps from two views, could otherwise cross.

### Draft-only features stay out until a dated revision includes them.

Each is added, when it reopens, in the browser-side seam (`apps-client.ts`) and `AppDefinition`.

## Rejected

- Serializing a kind's functions into the iframe, or mirroring its scalars: the first executes arbitrary strings, the second duplicates what the form schema already carries.
- Throwing in the iframe on an unknown kind: boot validation cannot see the iframe's registry, so the throw only crashes the UI.
- Text-only tool variants per host: the data tools already are the text variants.
- Treating an unknown host as rendering, or as not rendering: the first claims a view the user may not have seen, the second hides views from hosts that render them.
- One `light-dark()` declaration per token: the light and dark blocks give the same result under the `data-theme` and `color-scheme` that `applyDocumentTheme` sets, and the test DOM evaluates them but not `light-dark()`.
- Bundling a font, declaring a font service in each policy, or loading the runtime from a CDN: blocked by the default policy, or a third-party request per view a host may block.

- The payload in both channels, JSON in `content` and `structuredContent`: the model is handed again what the user sees, which the channel split exists to stop.
- The payload in `_meta` or a resource the view reads: neither is the channel the dated revision gives a view's data, and a host may drop `_meta`.
- Leaving the error paths without `isError`: the SDK replaces their reason with its schema validation error.
- `structuredContent` for a host known not to render views: it has no view to read it, and a host may not show it to the model.
- Removing `workflow_panel_app_data` with this change: a host's cached panel calls it at connect time.
- A per-field option cap without a form total: a form with many associations multiplies it.
- A form total of 400 options: five associations of 300 records each offered 80 per field where they had offered 200.
- Versioned view resource URIs, so a host fetches the new view with the new result: a host that cached the tool listing holds the old URIs with it, so the cached view is what it opens either way.
- A spinner or "Loading…" text as first paint: a skeleton shows the shape of what is coming and changes the layout least when it arrives.
- One reading of a failed tool call for the status bar and the form: they order `error` and `message` differently, so either order changes what one of them shows its user.
- A UI framework in the views: the reference example does without one, and a framework's runtime would grow every bundle.
- The Apps package's `app-with-deps` entry: it is built for loading from a CDN, which a view's policy forbids, and is about a quarter larger than the plain entry.
- One npm script per app: eight scripts that differed only in `BUILD_TARGET`, and one more place for an app's name to be wrong.
- Type-checking the views with the server's `tsconfig`: it would give a view Node's globals and the server the DOM's.
- Roving focus into the combobox's options: the textbox would lose the focus each time a key moved, and typing to filter would need it back.
- A native `<datalist>` for a long select: it sends what the person typed, not an option's value, and its list is drawn and announced differently in every browser.
- Opening the searchable list on focus: a person tabbing through the form would open every list on the way.
- Telling the model through a log alone: a host adds no log to the conversation.
- Disabling Done while its call is in flight: a disabled button drops the focus to the page, and a person who pressed Done is left there after the save.
- Judging a value before sending by the browser's validity: it refuses a decimal in a number input with no step and values the backend takes, in the browser's language.
- Reading a form's datetime in the kind's UTC: the lists show the host's zone, so a person would type one time and the record would hold another.
- Holding Done until the host takes the message: the record is saved, and a host slow to answer would keep a second edit from being saved.
- Redrawing the form for a result delivered again: it silently drops what the user typed.
- Opening a row by calling `edit_model_app` or `show_model_app` from the view: a view gets the result of a tool it calls, not the view the host would render for it, so the record would have to be drawn a second time inside the list.
- Formatting a date-only value in the viewer's zone: west of UTC it shows the day before the one stored.
- A counter per view for its stale answers: three copies of one rule, one of which, the pick view's, forgot the emptied search.

## Left open

- Removing `workflow_panel_app_data`: in the release after the panel's result carries its workflows.
- Options beyond a form's cap: a field offers the first 200 at most and says how many there are; reaching the rest needs a search against the server from the field, as the pickers search.
- A content security policy without `'unsafe-inline'`: three things in the views would not survive one, and no change is assigned to them: the `onsubmit="return false"` attribute of the form in `new-model-app/ui/index.html` and `edit-model-app/ui/index.html`; the `style` attributes in the HTML of the pick, multi-pick, find, selection and both form views, which hide an element until the view shows it or space a toolbar (the styles the view sources set from script go through `element.style`, which such a policy allows); and the inline `<script>` and `<style>` blocks `AppRegistry.injectIntoHead` adds to a view's head for a deployment's kind render hints and theme overrides, beside the inline module and stylesheet every single-file bundle is. Reopens when a host is seen serving views under such a policy.

- View-provided tools (`appCapabilities.tools`), in the dated revision: reopen when a view has state the model should change, the find view's filters first.
- View state persistence, entrypoints, metadata on the `resources/list` entry, file download, the teardown request and sampling from a view: draft only, each reopens when a dated revision includes it and a view needs it.
- Display modes beyond inline: reopens if a host is seen clipping the find view's filter popover in an inline card.
- A content hash in a view's resource URI: reopens when a host is seen serving a stale view after a release; the view's cache hint is set as the protocol record states.
- A closed vocabulary of value transforms in `KindRenderHint`: reopens when a consumer needs display a top-level custom kind's hint cannot express, never as a function channel.
- The unknown case: reopens if 2025-11-25 is served over HTTP with a session, which would carry the `initialize` capabilities to later requests.

## References

`src/mcp/apps/lib/registry.ts`, `src/mcp/apps/lib/format-summary.ts`, `src/mcp/apps/lib/helpers.ts`, `src/mcp/apps/lib/app-form-helpers.ts`, `src/mcp/apps/lib/app-view.ts`, `src/mcp/apps/app-payloads.ts`, `src/mcp/apps/tsconfig.json`, `src/mcp/apps/scripts/build-all.mjs`, `src/mcp/apps/shared/app-init.ts`, `src/mcp/apps/shared/kind-renderers.ts`, `src/mcp/apps/shared/base.css`, `src/mcp/apps/shared/apps-client.ts`; `__tests__/lib/mcp/apps/kind-renderers.spec.ts`, `__tests__/lib/mcp/apps/views/bundled-views.spec.ts`, `__tests__/lib/mcp/apps/views/palette-contrast.spec.ts`, `__tests__/lib/mcp/apps/views/bundle-budget.spec.ts`, `__tests__/lib/mcp/apps/app-results.spec.ts`, `__tests__/lib/mcp/apps/views/view-sources.spec.ts`, `__tests__/lint/app-names.spec.ts`.
