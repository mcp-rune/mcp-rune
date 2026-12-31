# Apps

**Status:** Accepted · **Decision log:** #499

## Context

The MCP Apps extension has one dated revision, 2026-01-26; everything since is in its draft, which `@modelcontextprotocol/ext-apps` 2.x types. A host that renders views declares `extensions["io.modelcontextprotocol/ui"]` with `text/html;profile=mcp-app` in its client capabilities, hides a tool whose visibility lacks `model`, and enforces the content security policy a view's `resources/read` content item declares in `_meta.ui`, applying one with no `font-src` and `connect-src 'none'` when none is declared. Each view is a single-file bundle built at build time, with the built-in kinds baked in, and reaches the host only through data. This record states how the apps adapt to the host, what a view declares, and what it promises the user.

## Decisions

### The server is authoritative for kind behaviour, and the iframe degrades an unknown kind instead of crashing.

A deployer's kind registers its behaviour on the server, and its functions never reach the iframe, which executes no deployer code. `getKindRenderer` never throws: a kind the bundle does not know renders with string semantics and a one-time console warning naming it and both remedies, and every cell, form collect and form prefill path goes through it. Display crosses declaratively, through the `render` hints `AppRegistry({ kinds })` forwards, resolved like `getKind` (`kind:format`, then `format` as a kind, then the bare kind) and independently of the descriptor. A `kind:format` narrowing of a built-in is the path when form input should inherit the built-in's handling: the server applies the narrowed descriptor, and the iframe falls back to the base kind.

### The apps adapt to whether the host renders views, read from the capabilities each request declares.

`ClientIdentity.rendersViews` is `true` when the capabilities include the extension with the app MIME type, `false` when they were declared without it, and absent when none were seen, as for a 2025-11-25 request over HTTP; `createServer` hands it to the `AppRegistry`, and every handler's context carries it. A host known to render gets every app tool, the view, and a result saying the user sees the records, its payload marked `transient`. A host known not to render is listed no tool whose visibility lacks `model` and no app marked `listedWithoutViews: false` (the pickers, the forms and the workflow panel, whose outcome `find_records`, `create_model`, `update_model` and `suggest_workflow` reach), and gets a result telling the model to present the records, nothing `transient`. Only the list is filtered: a call to such a tool is served whatever the request declares, since on 2026-07-28 a host declares its capabilities per request and no host documents what it sends on a call it proxies for a view, so one that renders views may leave the Apps extension off it. The tool is registered with `listed: false`, which the protocol seam keeps out of `tools/list`; the scopes a caller is granted still decide what is registered, so serving it widens nothing; and a result whose tool declares an output schema still reaches that request as text, which a view reads through its fallback to the JSON in `content`. An unknown host gets every tool and the view, and a result saying the records may not have been shown, so the model gives the count and the ids; nothing is `transient`. App-only tools stay listed to an unknown host, since hiding them would take the pickers and forms from hosts that render them, VS Code over HTTP among them.

### An app result carries the view's data in `structuredContent` and a summary for the model in `content`.

Every app tool whose result a view renders declares an `outputSchema` (`AppDefinition.outputSchema`, passed through `AppToolRegistration` to the SDK) and returns the view's data in `structuredContent`, with the summary of `format-summary.ts` first in `content` and again as the `summary` of `structuredContent`, which `withSummary` declares, so a host that shows the model the structured content in place of `content` still gives it the next step; the forms word theirs with `formatFormSummary`, so the model is told not to list the fields and to wait for the user. A host known not to render views is listed the tool without the schema and gets the data as JSON text first in `content`, then the summary, since it has no view to hand `structuredContent` to and may not show it to the model; its list results carry whole records unless `columns` were asked for, as before, since the model reads them itself. Every error path is an `isError` result through `appError`, since the SDK answers a complete result without the declared structured content with its own validation error; `new_model_app` with unresolved required associations is one, and opens no form. `readToolResult` reads `structuredContent` and falls back to the JSON in `content`, so a new view reads an old-shape result, from a stored conversation or a deployer's server still on the old shape, and says which results failed (`failed`). The reverse does not hold: a host's cached copy of an earlier view cannot read a new result, and shows "The tool returned a result this view cannot read" until the host fetches the view again; the views are served cacheable for five minutes. The workflow panel's workflows ride in its own result, so it renders without a second call; its earlier view keeps working through `workflow_panel_app_data`, which stays for one release. Helper tools a view calls (the selection and form-data tools) keep their JSON text, and the `transient` mark stays where the host renders views.

### An app result carries only what its view shows.

The find and selection views' records carry `id` and their table's columns, for a host that renders views or may, and the find view sends the columns it was opened with on every page it fetches. The edit form's defaults carry the fields it renders and `id`, its association options read from the whole record, so a nested association's parent need not be a field. An ids-mode selection carries its count and not its ids, and shows its first 50 records with no pager; its summary says how many of how many it lists and names `get_selection` for every id. A find result carries the schema and filter definitions once per result, so on every page the view fetches. A form reads at most 1,000 association options in all, at most 200 for one field, so a form with up to five association fields offers each its 200 and a larger one shares the total; a field whose backend holds more says so.

### A view's first paint is a skeleton.

Each bundled view's HTML paints grey bars, `.mr-skeleton` in a `role="status"` container marked `aria-busy="true"` that says "Loading" to a screen reader only, where its content will be, and its own name as its title, until its tool result, or an error result, replaces them; no view shows "Loading…" text. The bars hold still under `prefers-reduced-motion`. Their contrast against the light host background, 1.04:1, is checked by no tool: a note at their style rule leaves it to a person, with the accessibility axes of #482 that own the views.

### A view declares what it loads, and the bundled views load nothing.

`AppDefinition.ui` (`AppResourcePolicy`, after the dated revision's `UIResourceMeta`) declares CSP domains, permissions, a border preference and a dedicated origin, served as `_meta.ui` on the `resources/read` content item; `domain` passes through as given, since each host sets its format. Every bundled view declares no CSP domains and `prefersBorder: true`, and a test over the built bundles fails on an origin a view's policy does not cover. Fonts are inherited: `--font-sans` and `--font-mono` fall back to the platform's system stacks, and a host that passes its own wins.

### A view takes its theme from the deployer, then the host, then the framework.

Every token in `shared/base.css` reads one host style variable, with the framework's light or dark value as its fallback, and the view stylesheets read only the tokens; the accent is the framework's, since hosts pass none. The token blocks sit in `:where()`, so a deployer's `themeOverrides` win over host and palette, and a host's theme change re-colours an open view through `ui/notifications/host-context-changed`.

### Views meet WCAG 2.2 AA.

Every control has an accessible name, every record and workflow opens from a native button, focus shows in the host's ring colour, each list announces a new page, refresh or filter through one polite live region, and a popover reports its state, closes on Escape and returns focus. Every text colour of both palettes meets 4.5:1 on every background and tint it is drawn on, held by a test computing each pair from `shared/base.css`.

### Each bundle stays within 275 kB.

A view carries its own copy of the Apps runtime and its schema library, since its policy loads nothing from elsewhere. The budget was set from the largest bundle measured on `@modelcontextprotocol/ext-apps` 2.0.4, rounded up to the next 25 kB; `__tests__/lib/mcp/apps/views/bundle-budget.spec.ts` fails a bundle over it, and it rises only with a new measurement.

### The views are TypeScript with no framework, and one declaration gives a tool its schema and its view its type.

Every file under `src/mcp/apps/*/ui` and `src/mcp/apps/shared` is TypeScript that builds its DOM by hand, after the Apps package's `basic-server-vanillajs` example: the view's HTML names its `.ts` entry, Vite compiles it into the bundle, and `tsc` checks it with a `tsconfig` of its own (`src/mcp/apps/tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noEmit`, the DOM library and no Node types), which `npm run build:check` runs after the server's. That `tsc` run is what refuses a Node global in a view, since its `tsconfig` loads no Node types; ESLint declares the browser's globals for the views and enforces none of it, `no-undef` being off for TypeScript. `src/mcp/apps/app-payloads.ts`, in the vocabulary layer, holds the `outputSchema` each app tool serves and derives from it the payload type the view reads `structuredContent` under: what a schema states, the type states. Where a schema says only "an object" or "an array", the interface is written beside the node and is TypeScript's alone, promised to no host; the compiler holds the node's kind to it. Each handler writes its payload `satisfies` that type, so the compiler holds the server to what the view reads, except `filterDefinitions` and a pick's `results`, which are the deployer's configuration and the backend's values as they come and are held by the view journeys. The views count toward the coverage thresholds as the rest of `src` does, so the view tests run each view's source as well as its served bundle. The Apps runtime with its schema library is most of every bundle; `apps-client.ts` imports the package's plain entry, as the examples do, and the bundler drops what no view uses.

### What two views share is written once.

The result row and selection bar of the pick and multi-pick views, the record table of the find and selection views, `humanize` (the kinds' own) and `escapeHtml` each have one definition under `shared/`. A failed tool call's text is read in one module, `shared/app-init.ts`, and in two ways, since the views show two things: a status bar shows the payload's `error` when that is text, otherwise the `message` of its `error` or of the payload, otherwise the text; a form that sends its own record marks the fields the payload names and shows a top-level `message` before `error`, a list of strings with its items joined, and never an object or a list of anything else, for which it shows the text, or "Submission failed" beside fields.

### The views have one build entry, and an app's name one source.

`npm run build:all-apps` runs `scripts/build-all.mjs`, which builds every `<app>/ui/index.html` it finds, or the apps named after `--`; `vite.config.js` builds the one view `BUILD_TARGET` names and refuses to run without it. An app's name is its view's directory. `APP_VIEW_NAMES` in `lib/app-view.ts` is the union of them, a factory names its view once, `appView('find-model-app')`, and takes both the bundle's loader and the `ui://` resource URI from it, and `__tests__/lint/app-names.spec.ts` holds the directories, the factories and the union to one another; `__tests__/lib/mcp/apps/app-views-served.spec.ts` holds each tool to the document of its own view, which the form factory, building two apps from two views, could otherwise cross.

### The stores bound what one entry holds, and how many principals they keep.

A selection's filters name at most `FILTERS_PER_SELECTION` (64) fields and take, with its text query, at most `FILTER_BYTES_PER_SELECTION` (16 KiB) as JSON; a collected form stores at most `FIELDS_PER_FORM` (256) fields and `FORM_DATA_BYTES` (256 KiB). A find view offers the filters a model's search declares, a handful, and a real selection's filters are well under a kilobyte; a form renders the fields its form class names, tens, and the byte bound leaves room for long text. A write past a bound is refused with `StoreBoundError`, which names the constant, its value and what the write would have stored, and the select and collect tools answer it as an error result with `code: 'store_bound'`, `bound` and `limit`; nothing of it is stored, never a part. Each in-memory store holds entries for at most `PRINCIPALS_PER_STORE` (10,000) principals: writing for one more first drops expired entries, then the whole partition of the principal written to least recently. That is safe because a dropped entry is answered as expired, which every tool reading a store already answers, and no handle reaches another principal's partition; its cost is that busy callers can push an idle caller's entries out before their thirty minutes. The constants are stated where a deployer reads them, in `selection-store.ts`, `app-form-data-store.ts` and `principal-entries.ts`, and a store over shared storage keeps the same rules.

### A view is served from a `ui://` resource, and any other URI is refused at registration.

A host loads a view only from a `ui://` resource, so an app naming another URI registered and never rendered, with nothing said. `AppRegistry` throws, naming the app and the URI, from its constructor and from `registerApp`.

### Every app tool has a title and says whether it writes.

A wrong read-only hint lets a host approve a write unasked, so a tool that stores, selects, collects or changes anything is marked `readOnlyHint: false`: the four select tools, `collect_form_data`, `add_to_selection`, `remove_from_selection`, `clear_selection` and `materialize_selection`, destructive except `add_to_selection` and `collect_form_data`, which only add. The views, the pickers, the forms and the get tools are read-only: a picker's choice is stored by its select tool, and a form's write is the `create_model`, `update_model` or `collect_form_data` call it makes, each with its own hints. A deployer's app that declares no hint is listed with the MCP defaults written out, not read-only and destructive, and its title defaults to its `name`.

### What a server build derives from the apps is derived once per process, by a key holding what it depends on.

A server is built per request; each build derived every app tool's registration again, the protocol seam built each strict input schema again, `tools/list` converted it to JSON again, and every `resources/read` injected the theme into the whole bundle again. Now the tool registrations are kept by whether the host renders views and the granted scopes, the view registrations by the granted scopes and lifetime (the cache scope is `private` exactly when scopes are granted, so the granted scopes, held as `null` when there are none, already part requests served under different cache scopes; a cache scope set any other way would join the key), at most `APP_PLANS_PER_REGISTRY` (64) sets each, the one used least recently derived again when next needed; a key that left out a facet would hand one caller another's tools or views, which `two requests that differ in view support, granted scopes or cache scope never share a derived schema or view` holds. A view's served HTML is kept by its resource URI, since it depends only on the bundle and the registry's theme and kinds, the same for every caller; the seam keeps an app's input schema and its JSON conversion by the shape object. A model's list, detail and form schema is derived on every call and not kept. `registerApp` drops everything derived and keeps a copy of the app's input shape, which the seam then keys a new schema by, so an app registered again under its tool name is listed, validated and served as it now is, even when its definition was changed in place; an app changed in place and not registered again keeps what was derived from it, as the file-level doc of `registry.ts` says. On the bookshelf fixture, with a server built per request, `tools/list` went from 1.27 to about 0.9 to 1.0 ms and a themed `resources/read` from 0.16 to 0.03 ms.

### The app seam types what it hands a handler.

`AppDefinition.handleToolCall` takes an `AppToolContext`, which names what the registry hands it and keeps an index signature for values a tool-flow extension provides; `visibility` is an `AppVisibility[]`; `AppToolContext`, `AppVisibility`, `FormSubmitMode` and `createHtmlLoader`, which reads a deployer's one-file view from an absolute path or a `file:` URL once, are exported from `./apps`. TypeScript that hands a handler a partial context, or builds a visibility as a `string[]`, needs a cast; JavaScript is unaffected.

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
- Cutting a stored selection's filters or a form's fields to the bound: the selection would stand for records the user did not choose, and the form would lose what the user typed, both without a word.
- Evicting another principal's entries one at a time, oldest first across the process: it costs a scan of every partition per write, and leaves every principal with fewer entries rather than dropping the one that is idle.
- Keying the memo on the model or the app alone: the registrations differ by view support, scopes and cache scope, and a value derived for one caller would reach another.
- Keeping a model's list, detail or form schema and handing each call a deep copy: copying costs more than deriving (a list schema 3.81 µs copied against 0.51 derived, a form 10.8 against 2.2), an attribute whose `default` or `validation` holds a function cannot be copied, and a model changed after a first call would never be read again.
- A per-process copy of the HTML for every facet set: the view is the same for every caller, and the copies would cost a bundle each.
- Marking the forms as writing: they write nothing, and the calls that do carry their own hints.
- Registering an app-only tool only for requests that declare the Apps extension: a host that renders views but leaves the extension off its view's calls cannot complete a journey, and no host documents what it sends.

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
- Bounds a deployer sets: the store bounds are constants; a deployer who needs others passes its own `SelectionStore` or `AppFormDataStore`. Reopens when one asks to tune them on the in-memory stores.

## References

`src/mcp/apps/lib/registry.ts`, `src/mcp/apps/lib/bounded-memo.ts`, `src/mcp/apps/lib/selection-store.ts`, `src/mcp/apps/lib/app-form-data-store.ts`, `src/mcp/apps/lib/principal-entries.ts`, `src/mcp/apps/lib/html-loader.ts`, `src/mcp/protocol/index.ts`, `src/mcp/apps/lib/format-summary.ts`, `src/mcp/apps/lib/helpers.ts`, `src/mcp/apps/lib/app-form-helpers.ts`, `src/mcp/apps/lib/app-view.ts`, `src/mcp/apps/app-payloads.ts`, `src/mcp/apps/tsconfig.json`, `src/mcp/apps/scripts/build-all.mjs`, `src/mcp/apps/shared/app-init.ts`, `src/mcp/apps/shared/kind-renderers.ts`, `src/mcp/apps/shared/base.css`, `src/mcp/apps/shared/apps-client.ts`; `__tests__/lib/mcp/apps/kind-renderers.spec.ts`, `__tests__/lib/mcp/apps/views/bundled-views.spec.ts`, `__tests__/lib/mcp/apps/views/palette-contrast.spec.ts`, `__tests__/lib/mcp/apps/views/bundle-budget.spec.ts`, `__tests__/lib/mcp/apps/app-results.spec.ts`, `__tests__/lib/mcp/apps/views/view-sources.spec.ts`, `__tests__/lint/app-names.spec.ts`, `__tests__/lib/mcp/apps/app-seam.spec.ts`, `__tests__/lib/mcp/apps/app-memo.spec.ts`, `__tests__/browser/pick-view.browser.spec.ts`.
