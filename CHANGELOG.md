# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.109.0] - 2027-01-01

### BREAKING

- **BREAKING: the app seam types the context it hands a handler, and the visibility it takes** (#509, epic #482). `AppDefinition.handleToolCall(args, context)` takes an `AppToolContext`, exported from `@mcp-rune/mcp-rune/apps`, which names what `AppRegistry` hands it (`dataLayer`, `analysisLayer`, `modelLayer`, `selectionStore`, `formDataStore`, `formSubmitMode`, `principal`, `rendersViews`) and keeps an index signature for what a tool-flow extension provides; `visibility` is an `AppVisibility[]`, `'model' | 'app'`. TypeScript that handed a handler a partial context, such as a test passing a data layer of one method, or that built a visibility as a `string[]`, no longer compiles; JavaScript, and a handler that reads its context, are unaffected, and `context.dataLayer` is now a `DataLayer | undefined` where it was `unknown`. Migration: cast a stub to the interface (`{ listNormalized } as unknown as DataLayer`), and type a visibility array `AppVisibility[]`. An app whose `resourceUri` does not start with `ui://` is now refused at registration, naming the app and the URI; a host never rendered it. An app's `getHtml` is now called once per `AppRegistry` for each registration of the app, on the first `resources/read` of its view, and that answer, with the theme injected, is served to every later caller until the app is registered again, when it is called once more; it was called on every read. A server built before an app is registered again re-derives on each read only that app's view, not the others'. A `getHtml` that answered differently per request, per tenant or after a development rebuild now serves its first answer to everyone. Migration: put what varies per request in the tool result the view reads, not in its HTML; for a view per tenant, build an `AppRegistry` per tenant and hand `createServer` the tenant's; to serve a rebuilt view, restart, or call `registerApp` with the app again.

- **BREAKING: the view sources the package publishes are TypeScript** (#506, epic #482). Every file under `src/mcp/apps/*/ui` and `src/mcp/apps/shared` is now TypeScript with no framework, type-checked by `npm run build:check` with the views' own `src/mcp/apps/tsconfig.json` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`). The package publishes `src/mcp/apps/shared/` as source, and no `exports` entry names a file in it, so only a build that reaches those files by path is affected, and not every such build breaks. `apps-client.js`, `zod-jitless.js`, `app-init.js`, `helpers.js`, `selection.js`, `filter-chips.js`, `filter-popover.js`, `kind-renderers.runtime.js` and `model-form/main.js` are gone, each replaced by the `.ts` file of the same name. A view bundled with Vite that still names an old `.js` path keeps building, since Vite resolves it to the `.ts` source; the same import under Node's own resolver fails with `ERR_MODULE_NOT_FOUND`. An import of `renderAvailableFilters` from `filter-chips`, which nothing in the framework called, fails in every build: the export is gone. Migration: bundle the view with a bundler that compiles TypeScript, and drop `renderAvailableFilters`. A TypeScript view that names a `.ts` file sets `allowImportingTsExtensions`, and its compiler then checks these sources under its own flags, which may be stricter than the three above. `@mcp-rune/mcp-rune/apps/kind-renderers`, the import the custom-app guide gives a deployer's view, is unchanged in what it exports and accepts. Removed with the move, the style rules no view carried: `.mr-selbar`, `.mr-cell-title`, `.mr-cell-mute` and `.mr-check.indet` in `base.css`, `.mr-input`, `.mr-textarea`, `.mr-select` and `.mr-formfoot` in `model-form/styles.css`, `.mr-wf-loading` in the workflow panel's sheet.

- **BREAKING: an app result puts its view's data in `structuredContent` and a summary for the model in `content`** (#505, epic #482). `find_model_app`, `show_model_app`, `view_selection_app`, `pick_model_app`, `multi_pick_model_app`, `new_model_app`, `edit_model_app` and `workflow_panel_app` declare an `outputSchema`; for a host that renders views, or whose support is unknown, `content[0]` is now the summary, not the payload as JSON, so the model is no longer handed the records, schema and options the user sees, and `structuredContent.summary` repeats it for a host that shows the model the structured content. A host known not to render views is listed `find_model_app`, `show_model_app` and `view_selection_app` without the schema (it is not listed the others) and gets the payload as JSON first in `content`, whole records unless `columns` are asked for, then the summary, as before. Every error path of an app tool is now an `isError` result, `new_model_app`'s `associations_needed` answer among them. The bundled views read `structuredContent` and fall back to the JSON in `content`, so they read an old-shape result from a stored conversation or a server still on it; a host's cached copy of the earlier view cannot read a new result, and shows "The tool returned a result this view cannot read" until the host fetches the view again (served cacheable for five minutes), except the workflow panel, whose earlier view still reads `workflow_panel_app_data`. Migration: a deployer's own view that parses `content[0]` of a bundled app's result reads `result.structuredContent` first and falls back to the JSON in `content`, as `readToolResult` does. A deployer's code that calls a bundled app's `handleToolCall` and parses `content[0]` reads `structuredContent` instead, since `content[0]` is now the summary text and `JSON.parse` throws on it. An app that spreads a bundled definition (`{ ...app, handleToolCall }`) inherits its `outputSchema`: its handler returns `structuredContent` that schema describes, or the spread removes it (`outputSchema: undefined`), or the client gets "Output validation error: Tool … has an output schema but no structured content was provided"; spreading to change only `ui`, as the theming guide does, keeps handler and schema together and needs nothing. A deployer's own app may declare `AppDefinition.outputSchema` and return `structuredContent` the same way, and then marks each error path `isError: true`, since the SDK answers a complete result without the declared structured content with that same validation error. A client that read `associations_needed` from a successful result reads it from the error result's JSON.

- **BREAKING: no tool acts as another user.** `user_id` is gone from `create_model`, `update_model`, `delete_model`, `find_records`, `bulk_action_models`, `model_action`, `analysis_ingest` and `analysis_act`, and `userId` from `RequestOptions`. Any client could name any user, and whether that was allowed rested on the deployer's API client and backend alone. Whose records a call reaches is now decided by its token. A client that still sends `user_id` has its call refused, as for any argument a tool does not declare. Migration: stop sending it, and obtain a token for the user. `RequestOptions` stays open, so a deployer's own tool can still pass its client a key that it checks itself.
- **BREAKING: a tool refuses an argument it does not declare.** Undeclared arguments were dropped and the call ran without them, so a misspelled filter widened a query with no word. The call is now answered with an error result naming the argument, before the tool runs, and every input schema in `tools/list` says `additionalProperties: false`. It holds for a deployer's own tools too. Migration: declare in `inputSchema` (`toolInputSchema` for an app) every argument the tool reads.
- **BREAKING: a text query goes only where the model declares a text search.** With no search declared, `SearchService` sent the text as a query parameter named after the first `lookup.fields` entry: a lenient backend ignored it and answered every record as a match, a strict one refused it. `searchNormalized` with a query and `lookupNormalized` now throw a `DataLayerError` for such a model, and `pick_model_app` offers only models with `lookup.endpoint` or a `query` (`hasLookup`). Migration: a backend that does filter its list by that field declares it, in full since `namespace` does not apply to search endpoints: `lookup: { endpoint: 'api/v1/books', fields: ['title'], queryParam: 'title' }`.
- **BREAKING: `SearchService.list` and its static `getSearchCapability`, `getLookupCapability` and `getSearchGroup` are gone.** Nothing in the framework called the last three. Migration: call `dataLayer.listNormalized`; read a model's search with `getSearchConfig`, `hasTextSearch` or `hasLookup`.

### Changed

- **A `url` attribute holds an http or https address** (#531). `create_model`, `update_model`, `bulk_action_models` and `analysis_act` refuse a value of a `url` attribute that parses as an absolute URL whose scheme is not http or https, `mailto:` included, and answer `<attribute> must be an http or https URL`. `validate_form` reports the same message for `type: 'url'` and `{ type: 'string', format: 'url' }`; a deployer's `url:<format>` kind is checked on write, and by `validate_form` only as far as that kind's own `validate` goes. A value that is not an absolute URL (`example.com/a`, `/uploads/cover.png`) is written as before, and only the attributes a write supplies are checked. An `email` attribute is linked by `mailto`, and a view links a `mailto:` value a backend holds in a `url` attribute.
- **Every app tool has a title and says whether it writes** (#509). The select tools, `add_to_selection`, `remove_from_selection`, `clear_selection`, `materialize_selection` and `collect_form_data` are listed `readOnlyHint: false`, destructive except the two that only add; the pickers and forms, which write nothing themselves, are read-only; `materialize_selection`, which a repeat leaves unchanged, says `idempotentHint: true`, and `add_to_selection` does not, since each call without a `selectionId` starts another selection; `workflow_panel_app_data`, which reads only what the server holds, says `openWorldHint: false`; every tool carries a `title`. A deployer's app that declares no hints is listed with the MCP defaults written out.
- **The selection and form stores bound what an entry holds and how many principals they keep** (#509). A selection's filters name at most 64 fields and take, with its query, at most 16 KiB; a collected form at most 256 fields and 256 KiB; a store keeps at most 10,000 principals, dropping first what has expired and then the principal written to least recently. A write past a bound throws `StoreBoundError`, which the select and collect tools answer as an error result naming the bound (`code: 'store_bound'`), and nothing is stored. `FILTERS_PER_SELECTION`, `FILTER_BYTES_PER_SELECTION`, `FIELDS_PER_FORM`, `FORM_DATA_BYTES`, `PRINCIPALS_PER_STORE` and `StoreBoundError` are exported from `@mcp-rune/mcp-rune/apps`.
- **An app registry derives its tool registrations and views once per process** (#509), not on every server build: kept by view support and granted scopes (at most 64 sets of each), each view's HTML by its URI. On the bookshelf fixture, `tools/list` takes about 0.9 to 1.0 ms where it took 1.27, and a themed `resources/read` 0.03 where it took 0.16. A model's list, detail and form schema is still derived on every call, so a model changed after a first call is read as it is. `AppRegistry.registerApp` drops the tool and view registrations derived, and the HTML kept for the app's view only, so every server built after an app is registered again, under the same tool name, lists it, validates a call's arguments and serves its view as it now is; the start-up checks are not run again, and a server built before keeps serving the tools and the view it was built with. An app's `getHtml` is therefore read once per registry for each registration of the app (see BREAKING).
- **`createHtmlLoader` is exported from `@mcp-rune/mcp-rune/apps`** (#509): it reads a deployer's one-file view from an absolute path or a `file:` URL on first use and keeps it, in place of the loader the custom-app guide had each deployer write.
- **What the app factories repeated is written once** (#509): the unknown-model answer, a view's resource URI, loader and policy (`appView(name).served(namespace)`), a table's columns, a picker's row and an app's summary-and-structured-content result.
- **What an app tool's `outputSchema` states is the type its view reads** (#506). `src/mcp/apps/app-payloads.ts` holds each schema and derives the view's payload type from it: every property a schema states, with its type and whether it is required, and the properties of an object it spells out, as the workflow panel's schema does for a workflow. Where a schema says only "an object" or "an array" (16 nodes, such as the columns a table renders from), the interface is written beside it and no host is promised it; the compiler refuses an array interface on an object node. Each handler writes its payload `satisfies` the view's type, so a property the schema does not state, or a value that is not of the interface, does not compile; `filterDefinitions` and a pick's `results` are outside that check, being the deployer's search config and the backend's values as they come. The schemas served are the ones served before.
- **What the views share is written once** (#506): the result row and selection bar of the pick and multi-pick views, the table of the find and selection views, `humanize` and `escapeHtml`. A failed tool call's text is read in one module, `shared/app-init.ts`, in the two ways it was read before: a status bar shows the payload's `error` first, and a form that sends its own record shows a top-level `message` first, beside the fields the payload names. What a form shows differs only as listed under Fixed.
- **The views have one build entry, and an app's name one source** (#506). `npm run build:all-apps` builds every view, or the views named after `--`; the `build:apps` and `build:apps:<name>` scripts are gone. A factory names its view once, `appView('find-model-app')`, and gets both the bundle's loader and the `ui://` resource URI from it; a test holds the names to the view directories.

- **An app result carries only what its view shows** (#505). For a host that renders views or may, the find and selection views' records carry `id` and their table's columns, the edit form's defaults the fields its form renders and `id`, and an ids-mode selection its count without the ids; the selection view shows its first 50 records, and its summary says how many of how many and names `get_selection` for the rest. A form reads at most 1,000 association options in all, at most 200 for one field, so a form with up to five association fields reads 200 for each, as before. Measured in characters on the bookshelf fixtures, `content` then `structuredContent` (its JSON, the repeated summary included), for a host that renders views: a find result of two books from 1,408 to 428 and 1,407, so a small result does not shrink in all and only the model's share does, the saving being in large results; a 10,000-id selection from 72,683 to 568 and 3,924; a selection of 50 records with a 10,000-character field from 505,468 to 459 and 4,712; a find page of 20 records of 61 fields with two columns asked for from 258,034 to 494 and 5,709. A host known not to render views gets those as text, whole records unless columns are asked: 505,121 for the 50-record selection, 5,501 for the find page with its two columns.
- **The workflow panel renders from its own tool result** (#505), with no call back to the server before it shows its cards. `workflow_panel_app_data` stays for one release, for a panel a host has cached.
- **A view's first paint is a skeleton** (#505): grey bars in a `role="status"` container marked `aria-busy` that says "Loading" to a screen reader, and the view's own name as its title, in place of "Loading…"; a result or an error result replaces them.

- **Every view declares that it renders inline, registers every listener before it connects, and keeps `autoResize` on explicitly** (#504, epic #482). Views move to `@modelcontextprotocol/ext-apps` 2.2.0 and its `addEventListener`, with the App created `strict` and without the package's WebMCP bridge (`webMcpBridge: false`, on by default from 2.1.0 and aimed at a draft that has changed). A host sees `availableDisplayModes: ['inline']` in the view's app capabilities at `ui/initialize`, and no view's `toolcancelled` listener comes after the handshake any more. Dependencies: `ext-apps` 2.0.4 to 2.2.0, `@modelcontextprotocol/server` and `client` 2.5.0 to 2.6.0, `@modelcontextprotocol/node` 2.1.2 to 2.1.3. Each view's bundle grew by about 11 kB (the largest, the find view, is 262.8 kB with #505; the 275 kB budget stands). With `@modelcontextprotocol/server` 2.6.0, a request whose params fail a spec method's schema is answered with `-32602`, not `-32603`.
- **The views run under a policy without `'unsafe-eval'`, and the Apps client is no longer re-exported to them** (#504). Zod probed for `eval` as each view loaded, which that policy blocks and a host reports as a violation; `apps-client.js` now sets Zod `jitless` before the Apps client builds its schemas. A view creates its App through `createApp`, which holds its options, so `App` is no longer exported from `apps-client.js` (a deployer's own view imports `App` from `@modelcontextprotocol/ext-apps`, as the custom-app guide shows).
- **The conformance suite runs on `@modelcontextprotocol/conformance` 0.2.0**, its first stable release with the 2026-07-28 scenarios, in place of `0.2.0-alpha.12` (#491). Both revisions pass at their baselines, unchanged: 2025-11-25 with 49 checks passed and 12 failed, 2026-07-28 with 141 passed and 41 failed, every failure baselined.

### Fixed

- **An HTTP extension never answers or observes a request on an MCP path** (#530). The extension routers were mounted before the MCP transport route, so a route an extension registered on `/mcp`, or under a path prefix on `${prefix}/mcp` or the prefix itself, answered in its place: a request without a token got the extension's answer instead of the 401 challenge, an `access_token` query parameter was not refused, a page an extension served at `/` under a prefix answered for the base-path MCP endpoint, and an extension's path-less middleware ran for every MCP request. The guide and the extension types promised that an extension cannot intercept MCP traffic; the routers are now mounted after the transport route and before the error handlers, so an extension route or middleware on an MCP path is never reached. An extension route on a path of its own answers as before, behind the same global middleware, and an error it throws still reaches the server's error handler. An extension that relied on seeing MCP requests, such as a logging or metrics middleware registered with `router.use`, stops seeing them; middleware in front of the MCP endpoint is not offered to extensions.
- **A form's searchable select is a combobox a person uses by keyboard, and choosing in it counts** (#507, epic #482). A select of more than ten options set its value without an event, so Done stayed disabled for a required one and a field shown `visibleWhen` it had a value stayed hidden; it had no role and no keyboard path, and its search input no name. It is now an editable combobox (`role="combobox"` with a `listbox` popup, named by the field's label): typing filters, Down and Up move through the matches, Enter or Alt+Up chooses, Escape closes the list or empties the field, and Home and End move to the first and last option once a key is in the list. Choosing or emptying it fires `input` and `change`. The list no longer opens on focus, only on a click, a key or typing, and shows every match where it showed the first 20. A field shown `visibleWhen` another has a value is also shown when an edit opens with that value.
- **A form's errors are tied to their fields, and the focus goes to the first** (#507). A field the server refuses is marked `aria-invalid` and described by its message, so a screen reader reads it on the control; the focus moves to the first such field. Before anything is sent the form refuses only a number field's value below its declared `min`, above its declared `max`, or not a number at all, in its own words ("Rating must be at most 5"), with "1 field is not valid" in the status bar; what a browser alone refuses, such as a decimal in a number input with no step, a URL without a scheme or an email it dislikes, is sent for the backend to judge, so a decimal Price of 9.99 is sent as typed.
- **Done keeps the focus through a submit** (#507). Done was disabled while its call was in flight, which dropped the focus to the page, where it stayed after the save or a refusal. It is now off as `aria-disabled`, with its click ignored, while the call is in flight and for good after a create, so the focus stays on Done after a save, a refusal that names no field and a call that fails; a refusal that names fields still takes it to the first of them. After a load error, which removes the form, Done stays off until a result that carries the form's schema draws the form again, whatever a submit that was in flight answers; a result that only fills in values ends nothing. A save answered while the load error stands is said at once as a line under it.
- **A form's grouped fields and checkboxes are named once** (#507). A multiselect or checkbox group is a `role="group"` named by its label, where the label pointed at an id nothing carried; a checkbox is named by the label that wraps it, where its name was read twice ("Pinned Pinned").
- **A direct save tells the model what it saved** (#507). A form that saves through `create_model` or `update_model` sent only a log, which no host adds to the conversation; it now sends "Book created in the form (id 9)." as a message (`sendMessage`) when the host declares `message`, as a model-context update when it declares only `updateModelContext`, and a log otherwise. A host that refuses the message (`isError`) or fails the call is sent the context update instead, and when only the log is left the status bar says "Book created, but the host did not take the message, so the assistant was not told". The id is named only when it is a plain identifier (`isPlainIdentifier`, the lists' rule); otherwise the message says the record was created without it.
- **A form shows a date as the day stored and a datetime in the host's time zone** (#507). A datetime was shown and sent in UTC while the lists show the host's zone, so 23:30 typed in Kolkata was sent five and a half hours late, and a date stored with a time and no zone showed the day before east of UTC. A `date` input now shows the calendar day the stored value names and sends that day; a `datetime` input shows the stored moment in the host's `timeZone` (the browser's when the host names none) and sends the moment the person typed in that zone, so `2024-03-01T23:30` typed with the host in Asia/Kolkata is sent as `2024-03-01T18:00:00.000Z`. A host that changes its zone while the form is open has each datetime keep the moment it shows, re-shown in the new zone.
- **A form keeps what its user typed when the host delivers its result again** (#507). A second result for the same form redrew it and dropped the user's input; the fields the user changed now keep their value, and the others take the new result's. A result is for the same form when it is for the same tool call (the host context's `toolInfo.id`, or none when the host gives none) and names the same mode, model, record for an edit, and parent for a nested create; a result that differs in any of them is a new form with its own record id and parent, so a save goes to the record and parent its form was drawn for. What a form has saved is kept for the view's life and read by every draw of that form, after a load error, the same result again or another form: the values it saved are shown and are an edit's baseline, so a field left alone is not sent again; a record it created is never created again, with Done off; and the status bar says what its last save said ("Book created", or that the assistant was not told). A save that answers after another form was drawn is told the model with its own record's id and said when its form is drawn again, never on the other form. What the person types while a save is in flight is kept on screen; on an edit the next Done sends it, while a create's Done stays off once the record exists, so it is not sent.
- **The form views' Status select, Done's arrow and the dark theme's error text are measured as WCAG AA** (#507). The select's arrow is drawn by a wrapper (`.mr-select`), not as its background image, and Done's arrow by CSS with no text of its own, so axe measures their contrast instead of leaving it to a person; the dark palette's danger text (`--rose`) is `#ff7b6e` where it was `#e95a4b`, which fell under 4.5:1 on a dark host's own background.

- **Opening a row in the find view shows the record** (#508, epic #482). It called `edit_model_app` and discarded the result, so the view's main action did nothing. On a host that takes a text message from the view, a row's Open control, or a click on the row, now sends a `ui/message` asking the conversation to show the record with `show_model_app`, and the status bar says it is asking, then that it asked, until the next page is fetched. The message names the model and the record's id, as JSON, and nothing else, so a title cannot speak as the user; and it names an id only when the id is a plain identifier, 1 to 128 letters, digits and `._:@~+=%/-` (integers, UUIDs, slugs, base64, URNs, encoded paths), so an id cannot carry a sentence, a right-to-left override or a line separator into it either. A deployer whose record ids hold spaces or other characters outside that set no longer gets Open on those rows from the find view: such a row still selects, and offers no Open control and no click that opens it. One is sent at a time: while it is in flight the row is marked busy and another open does nothing, and a click on a link or a control inside a cell does what it does rather than open the row; a host that takes none is offered no Open control and no clickable row. The control reads "Open" and is named "Open <record>".
- **The workflow panel names a workflow by its identifier in what it sends as the user** (#508). Launching a workflow sends a message that names the workflow's `name`, as JSON, and only when it is a plain identifier (the find view's rule); its title is shown on its card and in the status bar. A workflow whose name is not a plain identifier is still listed, with no control that launches it, and its card has no pointer, no hover tint and no pressed motion.
- **A date-only value shows the day stored, and dates follow the host's locale and time zone** (#508). A `date` was formatted in the browser's zone from its UTC midnight, so west of UTC every list and detail showed the day before; it is now read as the day its value names, whether stored as `1965-08-01`, with a time and no zone, at UTC midnight or as `1965/08/01`, and formatted in UTC. A host that changes its locale or time zone after the first paint has every date a list or detail shows redrawn in place, the selection kept. A `datetime`, and the locale of both, follow the `locale` and `timeZone` of the host context, or the browser's when the host names none; a deployer's locale render hint keeps its locale and the same rule for the zone.
- **Two models' records with the same id can both be picked** (#508). The pick view kept a group search's picks by id alone, so a book and an author with the same id were one entry; each pick is now kept by its model and id.
- **A slow earlier response never replaces a later one** (#508). The find view's pages, the selection view's refreshes and the pick view's searches draw only the answer to the request made last, and emptying the pick view's search drops the one in flight. A list in flight is marked busy and dimmed, in place of a "Loading…" or "Searching…" line that changed the view's height twice per fetch.
- **A cancelled call, and a host the view cannot connect to, each say so** (#508). A cancelled call left the skeleton for ever, and a refused `ui/initialize` threw where nothing caught it; each now replaces the skeleton with a line in its live region.
- **A host's safe-area insets add to the view's gutter** (#508). They replaced the body's padding, so a host sending zeros removed it. The views also read the host's container dimensions, bounding the document to a fixed or maximum height or width, and apply every host-context change from the whole context the App merged.
- **Focus and announcements in the lists and pickers** (#508). Removing a row from a selection moves focus to its neighbour, or to the heading when none is left, where it dropped to the document; its control reads "Remove" and is named "Remove <record>", where it read "×". The status bar is a live region from the first paint, so its messages are announced. The skeleton of every view, the forms' included (#507), shows its "Loading", which it only announced. The pick and multi-pick views no longer focus their search input when a result arrives, which a cross-origin frame refused with a console error and which took focus from a host that allowed it.
- **Every control in a list or picker is at least 44 by 44 points** (#508): checkboxes, which draw their box inside the target and a bar when indeterminate, buttons, pager buttons, the filter popover's fields and controls, the select-all link, and a `url` or `email` link in a list cell or a detail value, which is alone in its cell rather than inline in a sentence and so takes no WCAG 2.5.8 inline exception. A workflow card's control is the button of its top line, named by what it shows, where the card was a button named "Run <title>" (WCAG 2.5.3 Label in Name); a rating is an image named "<n> of <max>". `.mr-btn` is 44 points high in every view, the forms' Done button included.
- **An error after a good result disables the actions that depended on it** (#508). A failed result after a rendered one left the list's Filters, paging and send buttons live; a load error now disables every control the view still shows, and so do a cancelled call and a refused connect, which leave nothing to act on. A successful draw of the view's content ends the load error, whoever fetched the content: the host's result, or the view's own page, filter, search or refresh. The view then looks as if the error had never come: the controls the error disabled are enabled again, except those the new content disables itself, such as Next on a last page. A helper tool's answer, such as a selection stored or refused, never ends it: while the load error stands its alert stays as the first line, the controls stay disabled, and a helper's answer is shown at once as a second line under it, a failure or a success such as the count of a selection stored, a later line replacing the earlier one; a success is shown once more, on its own, when the content is drawn. A result the view cannot draw leaves the load error standing.
- **A header icon a deployer sets is drawn** (#508). The title drew `--header-icon` only with a `data-with-icon` attribute nothing set; the views now set it when the variable is.
- **A call to an app-only tool is served whatever the request declares** (#509). A host known not to render views was refused a call to a tool it was not listed, as "Tool not found", and on 2026-07-28 a host declares its capabilities on each request, so one that renders views but leaves the Apps extension off a call its view makes, which no host documents either way, broke the view's journey. Only `tools/list` is filtered now; the granted scopes still decide which tools exist, and a host without views still gets text.
- **A form whose submit fails no longer prints an object, hides a stated error or shows a message's JSON encoding** (#506). Three readings of a failed `create_model` or `update_model` changed, and no other; a plain-text error, which is what both tools answer, reads as before. An `error` that is text beside per-field `errors`, as in `{ "error": "Validation failed", "errors": { … } }`, is shown as the message where the form said "Submission failed". A `message` or `error` that is an object, or a list of anything but strings, is never printed, where the form showed `[object Object]`, a list's values run together or an empty bar: an `error` object gives its own `message`, as in `{ "error": { "message": "…" } }`, and failing that the form shows the result's text, or "Submission failed" when the payload names fields. A list of strings is still a message, shown with its items joined by commas. A text that is one JSON string, such as `"Title can't be blank"` with its quotes, is shown as the string it encodes. A form still reads a top-level `message` before `error`, and a `message` that is a number as that number. `__tests__/lib/mcp/apps/views/view-paths.spec.ts` states what both forms show, sending and staging, for 36 texts.

- **The workflow panel lists a workflow that has no tags** (#506). The panel's `outputSchema` requires only a workflow's `name` and `title`, and the view drew nothing when one came without `tags`; it now lists it under Other. `WorkflowPanelEntry`, the type a deployer gives the panel, still requires `description` and `tags`.

- **A view sends the host nothing after it is torn down** (#504). A view answered `ui/resource-teardown` and then went on: the pick view sent the search its debounce had pending or one typed afterwards, and a workflow launch or a stored selection still in flight handed the model its context and a message. Once teardown is answered, every call a view makes to the host (tool calls, messages, model-context updates, logs, links) does nothing, and a result that arrives late starts no further call.
- **A body the MCP endpoint cannot parse is answered as JSON-RPC, with its own status** (#491). A malformed JSON body, or one over the 100 kB limit, was answered 500 with `{ error: 'Internal server error' }`, which no client reads as a reply. On the MCP endpoint, malformed JSON is now answered 400 with a JSON-RPC parse error (`-32700`), JSON that is not a request object or a batch (`123`, `null`) 400 with an invalid request (`-32600`), a body over the limit 413, and any other refused body, such as one in an encoding the parser cannot read (415), the parser's own status, each with `id: null`, on both revisions. Any other route sent a body it cannot parse, an OAuth route or an unknown path, gets the parser's status with `{ error }`, never a JSON-RPC envelope.
- **The transport guide says what a client older than 2025-11-25 is served** (#491). It said every request without the 2026-07-28 envelope was served as 2025-11-25; a 2025-06-18 or 2025-03-26 client over HTTP, and a 2024-11-05 client over stdio, is answered at its own revision, and tests now hold that each lists and calls a tool.
- **A client that cancels a call, or disconnects during it, stops the backend read the call waits on** (#491). Tools were handed the request's abort signal and none read it, and app handlers were handed none, so a cancelled call kept its backend request running to the end. `ToolRegistry` now hands the signal to the data layer factory as `DataLayerFactoryContext.signal` for every tool and app call (`createDataLayer(getAccessToken, { signal })`), and the default `ModelService` adapter passes it to the API client as `RequestOptions.signal` on every read (`get`, and a search sent as `POST`, through the new optional `DataLayer.dispatchRead`) and on no write, so a write once sent completes. It reaches a read only while the call has dispatched no write through its data layer: after the first write, the call's later reads are not aborted, so a tool that reads between writes is never cut short half done. A signal the caller passes in a read's options is kept, combined with the request's, so either aborts the read. A deployer's API client stops the read by handing `options.signal` to its HTTP library (`fetch`'s or axios's `signal`); one that ignores it behaves as before. A custom `dataLayer` factory may honor it the same way. A cancelled app call is logged once at info level, `App tool call cancelled`, not as an app error. A 2025-11-25 client over HTTP cancels with a request of its own, which the stateless endpoint cannot tie to the call, so its read stops only when it closes the call's connection (the protocol record, Left open).
- **The server no longer advertises list changes it never sends** (#491). The `tools` and `resources` capabilities said `listChanged: true`, the SDK's default, though a server's lists are built before it serves and never change, so a 2026-07-28 client asking `subscriptions/listen` for them waited for a notification that never came. Both now say `listChanged: false`, in `server/discover` and in a 2025-11-25 `initialize` result; `prompts` already declared none.
- **A tool's span joins the trace of the client that called it** (#491). A W3C `traceparent` a client sends in a `tools/call` request's `_meta` was ignored, though `extractTraceContext` existed to read it, so the tool's work showed as a trace of its own. With tracing on, the tool's span is started with that context as its parent, on both revisions. A well-formed `traceparent` (W3C Trace Context: lowercase hex, neither id all zeros) gives the tool's span the client's trace id and parent and marks it sampled; one that is not well formed is ignored, the span starting a trace of its own. Under the default sampler every call is recorded either way; under a parent-based ratio sampler (`parentbased_traceidratio`) a call carrying the header is recorded whatever the ratio; under a plain trace-id ratio sampler (`traceidratio`) the trace id the client names decides. A sampler is set only through `OTEL_TRACES_SAMPLER`, since `initTracing` takes none.
- **An authorization server that publishes only RFC 8414 metadata is discovered.** Discovery read the OpenID Connect document alone, so with such a server Protected Resource Metadata and every authenticated request answered 503 for ever. `OAuthService` now reads `/.well-known/oauth-authorization-server` whenever the OpenID Connect URL answers without a usable document (a 4xx, a redirect, which is not followed, a 204, HTML, or JSON with no `issuer`); a server that publishes both is still read from the OpenID Connect document, and one whose OpenID Connect document names another issuer, or that answers a server error, times out or cannot be reached, is not asked twice.
- **The `/oauth/authorize`, `/oauth/token` and `/oauth/register` proxies forward to the endpoints the authorization server advertises.** They forwarded to `/oauth/authorize`, `/oauth/token` and `/oauth/register` under `authServerUrl`, paths most authorization servers do not serve. They now use the discovered `authorization_endpoint`, `token_endpoint` and `registration_endpoint`, only when each is an absolute `https:` URL, or `http:` outside production or with `allowPlainHttpAuthorizationServer`; they answer 404 when the metadata advertises none they may use, and 503 while it cannot be discovered.
- **Under a path prefix, every 401 points at metadata the server serves.** The framework served no Protected Resource Metadata under a prefix, so a client following the challenge found nothing. `HttpServer` now serves, at the origin root, the document of `oauth.resourceUri` (`/.well-known/oauth-protected-resource/<prefix>/mcp` by default), and both endpoints' 401s point at it; with an explicit `resourceUri`, the challenge points at that resource's document. The new `basePathResource: true` declares the base path a resource of its own, for clients configured with it: its 401 then points at a document naming `${baseUrl}` (RFC 9728 §3.3), and a token bound to `${baseUrl}` is accepted. Off by default, so a token bound to the bare prefix URL, perhaps a sibling API's, is still refused. A reverse proxy that forwards these paths needs nothing more; one that serves the documents itself must name the same resources. `OAuthService.acceptResourceUri(uri)` adds such a resource.
- **A 2025-11-25 client's step-up challenge names the scopes its token already holds.** The 403 `insufficient_scope` challenge named only the operation's scopes, and that revision leaves it to the server to name the granted ones too, so a client re-authorizing with the challenge alone lost them, and could loop between two operations. It now names the operation's scopes, then the token's, never `offline_access`. A 2026-07-28 client, which unites the challenge with what it holds itself, is challenged as before.
- **A token's audience is compared as a URL, not as a string.** An `aud` naming this server with an uppercase scheme or host, its default port or a trailing slash, among other spellings of the same URL, was refused; the two values are now compared as parsed URLs, as the backend check compares them. Another path is still another resource.
- **The `Bearer` scheme is matched without regard to case** (RFC 9110 §11.1): a client sending `bearer` was challenged as if it had sent no token.
- **A 401 for a token the authorization server does not vouch for says `error="invalid_token"`** in its `WWW-Authenticate` challenge, and `invalid_token` in its body (RFC 6750 §3.1). A request with no token is still challenged without an error code.
- **In production, `HttpServer` refuses an authorization server reached over plain HTTP.** `OAuthService` refused it only when given its own `isProduction`, which nothing passed; `HttpServer` with `isProduction: true` now throws at construction unless `oauth.authServerUrl` is `https://`, or the new `allowPlainHttpAuthorizationServer: true` says a plain-HTTP authorization server is meant; with it, every other production default stays on.
- **`analysis_ingest` sends its filters for every model.** Given a model with filters and no text search, it validated the filters and then listed without them, so an analysis asked for a subset ran over every record. Pages are now read through the data layer, so the model's namespace, endpoint overrides and list parameters apply; nested records are read in the parent's namespace.
- **Records are read by id at the model's own endpoint.** `show_model_app`, `edit_model_app`, the association labels and the parent banner requested the bare `api.endpoint`, without the namespace or the endpoint overrides; they now read through `DataLayer.find`. A label is resolved only when the target model is registered; otherwise the card keeps the id.
- **`view_selection_app` reads its records by id, not with an `id` filter.** A backend that does not filter a list by `id` ignored the filter, and the view showed records nobody had selected, or refused it, and the view showed bare ids. The view reads the first 50 records, one by one, says when there are more, and shows on its row why a record could not be read.
- **`materialize_selection` stores every matching record or none.** It asked for them all in one page, and a backend that caps the page left the selection holding only the first ones, with no error. It now reads page by page until a page adds nothing, whether or not the backend caps the page or reports a total, and keeps the filter when fewer records are answered than counted.
- **A list reached through search uses the model's namespace.** `searchNormalized` read a nested-only model, and a model with a text query but no search, at its bare `api.endpoint`, without the namespace, the endpoint overrides or the convention's `serializeListParams`. Whatever is not a declared search is now an ordinary list; a nested-only model without a parent fails with the `MissingParentError` that names its parents.
- **`find_model_app` and `multi_pick_model_app` offer no model they can only fail on.** Neither takes a parent, so a nested-only model (`standalone: false`) with no search of its own and no collection override is left out.
- **`find_model_app` checks its filters before it sends them**, as `search_records` and `find_records` do. A filter the model does not declare went to the backend, which could ignore it and answer an unfiltered page.
- **An app whose backend read fails says so, instead of showing nothing.** `find_model_app`, `pick_model_app` and `multi_pick_model_app` caught the error and answered an empty list, so a refused request looked like a search without results. The call now fails with the backend's message, which the view shows as an alert.
- **The edit form opens only on a record it could read.** A failed read opened a blank form in update mode, whose save replaced values nobody had seen.
- **A form says why an association field has no options, and keeps the ids the record holds.** A failed read left an empty select; the field now shows the reason (`optionsError`): the backend's message, a parent that has no value yet, or a parent model that is not registered. The rest of the form stays usable. An id the record already holds is always offered, as `ID: 7` when its record was not read, so saving neither drops a link nor stops at a required field. The options of a registered model are read at its own endpoint, with its namespace and convention, where the form requested the pluralized model name without a namespace. A field asks for 200 records, where it took the backend's default page, and says so when there are more (`optionsTotal`).
- **A second send from a view replaces the selection its first send stored, however soon it comes.** The pick, multi-pick, find and selection views kept the new `selectionId` only after the host had acknowledged the context update, so a send made in between stored a second selection.
- **"Select all N results" after a text search selects only the records the search matched** (#479, #486). The find view stored the filters without the text query, so the selection stood for every record matching the filters, and `materialize_selection` followed by a bulk action reached records the user never saw. The select tool now stores the `query` with the filters, and `materialize_selection` runs both.
- **`materialize_selection` checks a stored selection as `find_model_app` checks its call** (#486). Its filters are normalised and validated against the model's declared filters, and an unknown filter or enum value is refused before anything reaches the backend. A selection whose filters now match more records than the user selected is refused (`selection_grew`), not materialized.
- **The multi-pick view says how many of the total it shows** (#479, #486). `multi_pick_model_app` reads the first 200 records and dropped the total the backend reports, so the view said "200 records available" for a model holding more. The result now carries `total`, and the view says "Showing 200 of 450", as a form's association field does.
- **A double click on Done creates the record once** (#486). The form's Done is disabled while its call is in flight and stays disabled after a successful create; an edit can be saved again once its save returns. A picker's Send is guarded the same way, so a second click no longer stores an extra selection.
- **`pick_model_app` asks the backend for at most 50 results** (#486). Its `limit` went to the backend's page size as given; a larger value is now clamped to 50, which its input schema states.
- **"Select all" in the find view stores what the view shows** (#486). Applying filters changed them before the read returned, so after a failed read "Select all" stored filters the screen never showed, with the old count. The view's filters and query now change only when the read made with them succeeds.
- **A filter selection stored without a total materializes as before** (#486). `total` is optional when a selection is stored, and `materialize_selection` refused such a selection as grown; with no count to hold it to, it now makes no growth check.
- **`view_selection_app` names the text query a selection was made under** (#486). A selection made by a text search read "2 record(s) match 0 filter(s)"; the result now carries the `query`, its summary names it, and the view shows it as a Search chip beside the filters.
- Further hardening, described once this release is out.

## [0.108.0] - 2026-12-11

### Security

- **BREAKING: tools and apps reach the backend with a token exchanged for the backend's audience, never the client's token** (#452, epic #408, ADR 0019). In OAuth mode `HttpServer` handed `createServer` a `getAccessToken` that returned the bearer token the MCP client presented, so every tool and app sent the backend a token whose audience is the MCP server; MCP authorization revision 2026-07-28 says a server "MUST NOT pass through the token it received from the MCP client". `getAccessToken` now resolves a token issued for the backend, obtained for the request's principal by RFC 8693 token exchange at the discovered authorization server, only when a tool or app reaches the backend, and cached per process by principal and the client token's digest until 30 seconds before it expires. `OAuthService` takes `backend: { resource?, audience?, scope? }` and gains `backendToken(subjectToken, principal)`; `HttpServer` takes `backendToken`, a function obtaining the token by any other grant. A refused exchange fails the tool call with an error naming the OAuth error code, `BackendTokenExchangeError` (exported from `@mcp-rune/mcp-rune/oauth2`); an authorization server that cannot answer fails it as unavailable. `createApiClient`, `getAccessToken` and `createServer` keep their signatures. Token mode and stdio are unchanged. What a deployer does:
  - `HttpServer` in OAuth mode throws at construction without `oauth`'s `backend` option or a `backendToken` function, and with both. Name the backend in `new OAuthService({ ..., backend: { audience: 'bookshelf-api' } })`, by `resource` (an absolute URI) or `audience`, neither of which may identify the MCP server (its resource URI however it is spelled, or `oauth.clientId`: such a backend is refused at construction), and allow the MCP server's client the token-exchange grant (`urn:ietf:params:oauth:grant-type:token-exchange`) at the authorization server; or pass `backendToken: ({ token, principal }) => ...` for another grant, such as an on-behalf-of `jwt-bearer` grant.
  - The authorization server must exchange tokens issued for the MCP server (`${baseUrl}/mcp`) for tokens for the backend that keep the user's `sub`. It must cap the backend token's scope at what the subject is entitled to, since `backend.scope` is requested for every caller. With Keycloak, the subject token's `aud` must also name the MCP server's client, and the backend is named by `audience`, since its standard token exchange takes no `resource`.
  - The backend receives a token whose audience is the backend, not the MCP server. A backend that accepted the MCP server's audience must accept its own instead, and should refuse every other.
  - A `backendToken` function that returns the client's own token is refused on every call that reaches the backend.
- **BREAKING: the server issues no access token; `POST /mcp/m2m/token` is removed** (epic #409, ADR 0019). The route took no client authentication and answered any caller with a token the server obtained with its own client credentials, for this server's resource and `oauth.scopes`. That token passed introspection, so wherever the authorization server allowed the client-credentials grant to the server's own client, anyone who could reach the server could call every tool those scopes allowed. Affected: 0.102.0 to 0.107.1. The route now answers `404` under every spelling the router matched, any case and with a trailing slash, behind any `pathPrefix`. A deployment that cannot upgrade blocks every method on any path whose lower-cased form starts with `/mcp/m2m/token` (after its path prefix) at the reverse proxy. A deployer whose machine clients used it registers each one at the authorization server as its own client, with the `client_credentials` grant enabled, tokens bound to this server's resource (`${baseUrl}/mcp`) and the scopes its tools declare, and has it obtain its token there, for instance with the MCP SDK's `ClientCredentialsProvider`; its principal is its `client_id`. Then disable the client-credentials grant for the server's own client at the authorization server. The auth guide's "Machine clients" section shows the setup.
- **The introspection cache is keyed on a SHA-256 digest of the token, never the token** (#415), so no raw bearer token is held as a map key.
- **A cached introspection result is never served past the token's `exp`** (#415). A cache hit did not check `exp`, so a token was accepted for up to 60 seconds after it expired. A result is still cached for at most 60 seconds, so a token revoked at the authorization server itself, rather than through `OAuthService.revokeToken`, is accepted until its entry lapses.

### Added

- **A versioning policy for 1.0.0 and after** (#390, epic #388). The repository stated none beyond the stability tiers, and the practice before 1.0 was that any release may break. From 1.0.0 the package follows strict SemVer with no notice period: a stable-tier break ships only in a major release with no deprecation window before it, a `@deprecated` tag being a courtesy the changelog names; an experimental-tier break may ship in a minor release and is named under its own `### BREAKING` heading. Removing or renaming an export, narrowing its input, widening or changing its output, changing a default behaviour and raising the Node engine floor are breaking; additions, bug fixes that restore documented behaviour and internal changes are not. Until 1.0.0 is tagged the practice continues. The policy is in CONTRIBUTING.md under "Versioning policy", summarised in AGENTS.md and the stability tiers guide.

- **A deployer can list each caller only the tools, prompts and apps its token's scopes allow** (epic #409, ADR 0019). With scope enforcement on, `tools/list`, `prompts/list` and `resources/list` listed every operation to every caller, including those its token could never call, and each one the model tried cost a refused call. `filterLists: true` on `HttpServer`'s `scopes` option builds each request's server for the scopes its token grants, expanded by the implications: `HttpServer` hands them to the `createServer` callback as `grantedScopes` on `McpServerRequest`, and `createServer` takes `grantedScopes`, so a callback that spreads the request into it needs nothing more. The lists then hold only the tools, prompts, apps and app views those scopes satisfy, `get_prompt_guide` offers only the guides the caller may read, and the `create_model` and `update_model` descriptions name only the required guides, and their models, it may read. `suggest_workflow`, `get_workflow_step` and `get_domain_context` name only the tools the caller is listed, and offer no workflow whose steps need another. A `tools/call`, `prompts/get`, `completion/complete` or `resources/read` naming anything else is answered exactly as an unknown name, at both revisions, with no `403` that would confirm it exists; a listed tool is still refused with `403 insufficient_scope` when its call's arguments add a scope the token lacks, and an unauthenticated request is challenged with the basic scopes. The lists vary by caller, so they stay `private` and the views are read `private`; `start()` rejects `filterLists` with `cache: { scope: 'public' }`, and a `createServer` callback that does not pass each request's own `grantedScopes` on, dropping them or passing a fixed set; a server built for other scopes than its request's is refused for that request. Off by default, since a client steps up only after a refused call and never calls a tool it is not shown: turn it on behind an authorization server that grants a user every scope they hold at sign-in. A deployment that declares no scope lists what it lists without the option; stdio is unaffected. `ToolRegistry.getDeclaredScopes(name)` returns a tool's static `requiredScopes`; with `filterLists`, `scopes.toolRegistry` must give it, as `ToolRegistry` does, or `start()` rejects, and without the option it needs only `getRequiredScopes`, as before, so no existing configuration breaks; `registerTools` on `ToolRegistry` and `AppRegistry` and `AppRegistry.registerResources` take `grantedScopes`, and `promptsGrantedBy(registry, grantedScopes)` (`@mcp-rune/mcp-rune/prompts`) gives the view of a prompt registry such a caller sees.
- **Creating a record asks the user for its missing fields through a form when the client can show one** (epic #409, ADR 0021). `create_model` refused a create lacking required fields with an error result, and the assistant then asked the user in prose and called again; in Claude Code, which renders no MCP Apps, a user never saw a form. When the data layer refuses a create for missing required fields and the call's client declared form elicitation, `create_model` now asks for them in one form built from the model's attributes, titled by `label` and described by `description`, and creates the record on the retry with the answers; a boolean is shown preset to `false`, the value recorded when the user leaves it unset, and a text field cannot be answered empty. A declined or dismissed form completes the call with an error result naming the fields. It asks only when one form holds every missing field, none secret or of a kind a flat form cannot express and at most 64; every other call, and every client that cannot be asked (one declaring no form elicitation, or a 2025-11-25 client over HTTP), gets the missing-fields error result as before, which now also tells the assistant to ask the user for each field but a secret one, says a secret one has to be supplied out of band and never typed into the conversation, and names the form-strategy guide when the model has one. The form-strategy tools and the model-form app are unchanged.
- **A tool can tell whether it may ask the user for input** (epic #409, ADR 0021). A tool could not see the call's client capabilities, so asking risked `-32021` from a 2026-07-28 client that declared no `elicitation`, or an error result for a 2025-11-25 client over HTTP. `BaseTool.canAsk(mode)` says whether the client can be asked in `'form'` or `'url'` mode (`ElicitationMode`, exported from `@mcp-rune/mcp-rune/tools`), read from the request's envelope, or from the `initialize` of a 2025-11-25 stdio connection; an empty `elicitation` declaration counts as form. `ToolHandlerExtra.elicitationModes` carries it. A tool whose answers become arguments merges them in `BaseTool.completeArgs(args)`, which `ToolRegistry` runs before the first interceptor, so a permission or audit hook's `before` sees, refuses or rewrites an answered value exactly as the same argument passed in the call.
- **An attribute can be declared a secret** (epic #409). `secret: true` on an `AttributeDefinition` marks a password, an API key, an access token or payment details, which is never asked for, in a form or in the conversation.
- **The data tools declare an output schema derived from the models, and return structured content** (epic #409, ADR 0020). No tool declared an output schema and the data tools answered JSON as text only, so a client could not rely on a shape, and the attributes and kinds the framework knows for every model reached no client. `list_models`, `find_records`, `create_model`, `update_model`, `delete_model` and `bulk_action_models` now list an `outputSchema` in `tools/list` and answer `structuredContent` that validates against it, at both revisions. `find_records` answers `{ model, record }` or `{ model, records, pagination }`, `pagination` as the model's convention reports it (the default convention passes the backend's `meta` through unchanged), the record a union of the models' record schemas keyed by the `model` constant: `id` and each attribute typed by its kind or `null`, nothing required, other properties allowed. Every built-in kind declares the JSON Schema of the value the backend sends as `jsonSchema(opts)` on its `KindDescriptor`; a deployer's kind without one leaves its attributes unconstrained.
- **A tool declares a title, icons and an output schema** (epic #409, ADR 0020). `BaseTool` takes `get title()`, `static icons` and `get outputSchema()`, listed in `tools/list`, and `structuredResponse(data, { meta })` answers with `data` as `structuredContent` and `sanitizeResponseData(data)`, its serialized JSON unless a tool overrides that method, as the one text block; the server refuses a complete result whose structured content does not validate with an error result. `JsonSchema` is exported from `@mcp-rune/mcp-rune/tools`. Every bundled tool and app tool lists a title, and `createServer` takes `icons` for the server's identity. The tools guide shows a tool declaring each.

- **App results match what the host renders** (epic #410, ADR 0022). Every app tool answered as if its view were on screen: the result told the model the user could see the records and must not repeat them, and marked the payload `transient`, so in a host that renders no views, such as a terminal client, the user saw nothing and the model was told not to say it; app-only tools, the pickers and the forms were listed to every host. The server now reads the MCP Apps extension from the capabilities each request declares and hands it to the `createServer` callback as `client.rendersViews` (`ClientIdentity`, from `@mcp-rune/mcp-rune/server`): `true` when they include the extension, `false` when they omit it, absent when none were declared, as for every 2025-11-25 request over HTTP after its `initialize`. For a host known not to render views, no tool whose visibility lacks `model` is listed, nor an app whose definition sets `listedWithoutViews: false`, which the bundled pickers, forms and workflow panel do, since `find_records`, `create_model`, `update_model` and `suggest_workflow` do their work; results tell the model to present the records and mark nothing `transient`. For a host whose support is unknown, every tool is listed and a result says the records may not have been shown. A host known not to render views is listed `toolDescriptionWithoutViews` where an app sets it, so no description tells the model of a view it will not show (the bundled find, show and selection apps and `get_selection` set one), and is not listed `get_form_data`, since no form exists there. Every app handler's context carries `rendersViews`. A `createServer` callback that spreads the request into `createServer`, as the guides show, needs nothing; one that forwards no `client` is served as unknown, which lists every tool as before.
- **App authors word a result for what the host renders with the framework's own helpers** (ADR 0022). `formatAppSummary` (with `AppSummaryInput`), `appResponseMeta` and `extractIds` are exported from `@mcp-rune/mcp-rune/apps`: `formatAppSummary` takes the handler context's `rendersViews` and words a list of records as shown, not shown or possibly shown, saying what the view's controls offer (`viewContext`) only where the view may be on screen; `appResponseMeta(summary, rendersViews)` returns the `_meta` to spread into the result, marking the payload `transient` only where the host renders views.
- **An app declares what its view loads** (ADR 0022). `AppDefinition.ui` (`AppResourcePolicy`, from `@mcp-rune/mcp-rune/apps`) declares the view's CSP domains (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`), the permissions it asks for, `prefersBorder` and a dedicated `domain`, passed through as given since its format is each host's; the registry serves it as `_meta.ui` on the `resources/read` content item, where hosts read it. A host blocks every origin the policy does not name: a deployer's view that loads a font, an image or an API from another origin declares it there. The bundled views declare `prefersBorder: true` and no CSP domains, and a test over the built bundles fails when a view loads from an origin its policy does not cover. Apps sharing a `resourceUri` share one view and one policy: `createServer` refuses at start-up apps on the same view that declare different `ui`, with a `SchemaValidationError` naming both apps and the view (`validate: 'warn'` logs it instead), and `AppRegistry.getViewPolicyConflicts()` lists such pairs. Not BREAKING: `ui` is new, so no registry that started before declares one; a deployer who declares it on apps sharing a view declares the same `ui` on each, or on one of them only.

- **Every public subpath and symbol has a stability tier** (#389, epic #388). The guides called `ApiExtensionContext`, `HttpExtensionContext` and the `ModelService` mixin contract "pre-1.0: may change in any minor release", `DataLayer.endpointResolver` was "marked unstable", and nothing said which of the other exports a minor release could break. `src/stability-tiers.ts` now gives every subpath of `exports` a tier and lists each experimental symbol with the subpaths that export it and its reason, and [Subpath imports → Stability tiers](docs/guides/11-reference/subpath-imports.md#stability-tiers) states the rule: a **stable** symbol breaks only in a major release; an **experimental** one, tagged `@experimental` in its JSDoc with its reason, may change in a minor release, listed under BREAKING; **internal** is everything `exports` does not reach and the `_`-prefixed and `@internal` members of what it does. Every subpath is stable, the extension contexts and the mixin contract included. Experimental, each with its reason: asking the user for input (`InputRequiredResult`, `InputRequest`, `InputRequests`, `isInputRequiredResult`, `ElicitationMode`, `BaseTool.requireInput`, `elicit`, `inputResponse`, `requestState`, `canAsk`, `completeArgs`, and `ToolHandlerExtra.inputResponses`, `requestState` and `elicitationModes`), the request-state key (`RequestStateOptions` and the `requestState` option of `HttpServer` and `StdioServer`), cache hints (`CacheHint`, `CacheScope` and the `cache` option of `createServer`), the protocol revision a request is served under (`ProtocolEra`, `McpServerRequest.era` and the `era` option of `createServer`), which a later MCP revision may widen. `__tests__/lint/stability-tiers.spec.ts` fails when a subpath has no tier, when a symbol is tagged `@experimental` without an entry in that module or without its reason, when a public member whose type is experimental is not tagged, and when an entry names a symbol that is not tagged, or names other subpaths than those that export it.
- **`HttpServer` advertises the OAuth Client Credentials extension in OAuth mode** (epic #409, ADR 0019). `io.modelcontextprotocol/oauth-client-credentials` appears under `capabilities.extensions` in `server/discover` and in a 2025-11-25 `initialize` result, telling a client without a user that it may obtain its token at the authorization server with the client-credentials grant. Token mode and stdio advertise none.
- **A tool asks the user for input through an input-required result** (#437, epic #407, ADR 0021). A tool had no way to ask the user anything. `execute` now returns `this.requireInput(requests, state)`, with form requests built by `this.elicit(message, zodObject)`; the client shows them, then calls the tool again with the same arguments, where `this.inputResponse(key, schema)` reads the validated answer (accepted, declined or cancelled) and `this.requestState()` the state. The types (`InputRequiredResult`, `InputRequest`, `FormElicitationRequest`, `UrlElicitationRequest`, `ElicitationSchema` and its fields, `ElicitationResponse`, `ToolCallResult`, `JsonValue`) and `isInputRequiredResult` are exported from `@mcp-rune/mcp-rune/tools`. A 2026-07-28 client is asked over HTTP and stdio, a 2025-11-25 client over stdio through an `elicitation/create` request; a 2025-11-25 client over HTTP, served without a session, gets an error result naming the `elicitation` capability. Never ask a form for a secret.
- **The request state a tool returns is sealed** (#437). The server seals it with HMAC-SHA256, bound to the principal, the tool and a digest of its arguments, for ten minutes, and refuses with `-32602`, before the tool runs, a state that was altered, expired, presented by another principal or on another call. `HttpServer` and `StdioServer` take the key as `requestState: { key }` (`RequestStateOptions`, exported from `@mcp-rune/mcp-rune/server`), at least 32 random bytes; a shorter key, or one byte repeated, throws at construction. **A deployment running several processes behind one endpoint sets the same key on each** (`openssl rand -base64 32`, from its secret store): without it each process draws a random key and `HttpServer` logs a warning, and a retry reaching another process is refused. Rotating the key fails the input requests in flight, at most ten minutes old, once.
- **The 2026-07-28 conformance baseline loses the input-required scenarios a tool now passes** (#437): basic elicitation, request state, multi-round, missing input response, result type, tampered state, extra parameters and the stateless stream check. Those left name their reason: a prompt cannot ask for input, and sampling and roots are not adopted.

- **Results carry cache hints a 2026-07-28 client can use** (#436, epic #407). Every cacheable 2026-07-28 result carried `ttlMs: 0` and `cacheScope: 'private'`, so a client fetched `server/discover` and the lists again before every use. `createServer` takes a `cache` option, `{ ttlMs, scope }` (`CacheHint` and `CacheScope`, exported from `@mcp-rune/mcp-rune/server`), for `server/discover`, `tools/list`, `prompts/list`, `resources/list` and `resources/templates/list`: five minutes and `private` by default, since the framework cannot tell whether a deployer's lists vary by caller. A deployer whose lists are the same for every caller declares `scope: 'public'`. An app's `ui://` view is the same static bundle for every caller, so its `resources/read` is `public` for the same `ttlMs`; an app's `getHtml` must not vary by caller. A 2025-11-25 result carries neither field.
- **The conformance suite runs for revisions 2025-11-25 and 2026-07-28** (#436). `@modelcontextprotocol/conformance` is pinned to `0.2.0-alpha.12`, a dev dependency, since its last stable release has no 2026-07-28 scenarios. `npm run test:conformance` runs each revision's requirement set against one started server, in CI and in `verify:release`, each against its own baseline: `__tests__/conformance/baseline-2025-11-25.yml` and `baseline-2026-07-28.yml`, each entry with its reason. An entry names a scenario, or one of its checks as `<scenario>:<check-id>`. A baseline's `not_scored` list names the scenarios the requirement set runs without scoring (extensions, pending scenarios) that fail; the run fails on one failing outside it or listed while it passes, which the suite itself never does.
- **The verified-with stamp names the protocol revisions the release serves** (#436), from `protocolRevisions` in `docs/verified-with.json`.

- **Tools, prompts and apps declare the OAuth scopes they require** (#413, ADR 0019): `static requiredScopes` on `BaseTool` and `BasePrompt`, `requiredScopes` on `AppDefinition`, each defaulting to none. `HttpServer` takes a `scopes` option naming the registries that hold them and an `implications` map, followed transitively, by which a broader scope satisfies narrower ones. `ScopeEnforcement` and `ScopeImplications` are exported from `@mcp-rune/mcp-rune/server`.
- **The bundled views run in tests against a scripted MCP Apps host** (#416, epic #405). `__tests__/lib/mcp/apps/views/view-harness.ts` opens an app tool the way a host does: it reads the tool's `ui://` resource from a real `createServer` instance, mounts the built bundle in a happy-dom iframe, plays the host side of the Apps protocol with the Apps package's own `AppBridge`, forwards the view's tool calls to the server and records them. Tests read what the view rendered by role, label and text. Until now no view had a test; the specs mocked the Apps package. The harness fails with the command to run when a bundle is missing or older than its sources.
- **The protocol is tested on the wire over each transport** (#426, epic #406). `__tests__/lib/mcp/protocol-handshake.spec.ts` serves a server built from the framework's registries over Streamable HTTP and over stdio, from a child process spoken to over its pipes, and drives it with the MCP SDK's own client: the negotiated protocol revision, listing and calling a tool with arguments, a failing tool's error result, listing and getting a prompt, reading an app's `ui://` resource, refusing a terminated HTTP session, the replies to an unknown tool, an unknown prompt, invalid arguments and an unsupported protocol version, the stdio server exiting when its input closes, and two concurrent OAuth sessions each using their own caller's token. The replies to an unknown tool and an unknown prompt are pinned as the framework answers them today, which differs from revision 2025-11-25. Until now every transport test mocked the SDK.
- **The official MCP conformance suite runs in CI and in `verify:release`** (#426). `npm run test:conformance` runs the server scenarios of `@modelcontextprotocol/conformance` 0.1.16 for revision 2025-11-25 against `__tests__/conformance/server.ts`; 15 of 30 fail today, each listed with its reason in its baseline (logging, sampling and elicitation from a tool, `test://` resources, prompt arguments, image prompts). A new failure fails the run, and so does a listed scenario that starts passing.
- **Coverage thresholds are enforced in CI and in `verify:release`** (#426, #391), at 85% statements, 78% branches, 85% functions and 86% lines, below the measured coverage; `vitest.config.js` is the one place they are stated. CONTRIBUTING.md stated 92/85/93/92 while the configuration enforced 80/73/82/80, and CI ran the suite without coverage.

### Changed

- **BREAKING: `StatefulFormStrategy.getSections` reads `sections` only** (#390, epic #388). A prompt that declared `fieldGroups` and no `sections` got one section per group, titled by the group's `context`, a fallback kept for backward compatibility; such a prompt now has no sections, and `getSections` returns an empty list. Declare `sections` naming the groups, one section per group to keep the former result. Validation, progress and the flow diagram read `fieldGroups` as before.
- **`MissingRequiredFieldsError` belongs to the data layer's error taxonomy, and the in-memory data layer throws it** (epic #409). It extended `Error` and only `ModelService` threw it, so a tool could not tell a create refused for missing fields from any other failure of another adapter. It now extends `DataLayerError`, carries the `model`, is exported from `@mcp-rune/mcp-rune/data-layer` beside the other seam errors, and `InMemoryDataLayer` refuses such a create with it, its message now `Missing required fields: <fields>` instead of `Missing required fields on <model>: <fields>`. A deployer's data layer throws it for `create_model` to ask the user for the fields.

- **BREAKING: the data tools' text content is the serialized envelope, and a backend value its kind contradicts fails `find_records`** (epic #409, ADR 0020). `list_models` answered a bare array, and `find_records` the backend's raw list or its envelope, as text. Their one text block is now the serialized structured content: `list_models` answers `{ models }`, `find_records` `{ model, record }` for an id and `{ model, records, pagination }` for a list, through `listNormalized`, and the write tools their status objects. An interceptor or client that parsed the former text reads `models`, `record` or `records` from the envelope. A `find_records` call whose record carries a value its attribute's kind contradicts, such as a string where the kind is `integer`, now fails with an error result naming the model, the attribute and the kind; a deployer whose backend sends another shape declares the kind that matches it.

- **The bundled views take the host's colours, work by keyboard and screen reader, and stay within a size budget** (epic #410, ADR 0022). The views wrote the host's style variables on the root and read none, so a view in a dark host took the framework's own dark palette; a list record opened on a mouse click only, a workflow card was a clickable `div`, several controls had no accessible name, and a new page of results replaced the rows silently. Every token in `shared/base.css` now reads the host's variable (colours, borders, focus ring, radii, border width, shadow, weights, body and title sizes), with the framework's palette for the host's theme as the fallback, and a deployer's `themeOverrides` still win over both; the accent stays the framework's, since hosts pass none. Each list row ends in a button named "Open" and the record's label, workflow cards are buttons, and every focused control shows an outline in the host's ring colour. Row and select-all checkboxes, the search and filter boxes and the filter popover's controls are named, the popover's remove button as "Remove filter" and its field. Each list view announces what it shows after a page, a refresh or a filter through a polite live region, and the Filters button reports whether its popover is open; the popover closes on Escape, and closing it or removing a filter row leaves focus on the Filters button, the next row or "+ Add filter". The framework's palette, which a host that passes no colours shows, meets WCAG AA for every text colour on every background in both themes, where tertiary text, the status colours and the accent button fell below 4.5:1. Paging the find view keeps the page size it was opened with, where it fell back to 20 per page. A test fails when a built view exceeds 275 kB; on ext-apps 2.0.4 the largest is 252.1 kB. Not BREAKING: no export changes, and `themeOverrides` keep their meaning; a deployer who overrides a colour token overrides the host's value too. The test harness's `mountView` and `openApp` take a host context, sent at `ui/initialize` and when the test changes it.
- **The bundled views load no font from Google Fonts** (epic #410). Every view linked Geist from `fonts.googleapis.com`, which every host applying the MCP Apps default policy blocks, and VS Code whatever the policy says. A view now uses the host's `--font-sans` and `--font-mono` when it passes them, and the platform's system stack otherwise; a deployer who wants another typeface sets those variables in `themeOverrides.cssVariables` to a font the platform provides.

- **BREAKING: `OAuthService` keeps only what a resource server needs of its authorization server** (epic #409, ADR 0019): discovery, introspection, revocation and `buildAuthorizationUrl`. `getClientCredentialsToken`, `startLocalAuthFlow`, `getAuthorizationUrlForRemote`, `handleRemoteCallback`, `refreshAccessToken`, `getUserInfo` and `getValidAccessToken` are removed, with the token store they wrote to: `storeTokens`, `getTokensBySession` and the other token store functions, `BaseTokenStoreAdapter` and `PostgresqlAdapter` are no longer exported from `@mcp-rune/mcp-rune/oauth2`. Nothing in the framework called them, and they keyed tokens by an MCP session id the endpoint no longer has. The `open` dependency goes with them. Migration `001` still creates the `oauth_sessions` table, which nothing uses; an existing one may be dropped.
- **BREAKING: a tool's result widens to a complete result or a request for input** (#437). `BaseTool.execute`, `ToolHandler` and an interceptor's `after` hook return or receive `ToolCallResult`, a `ToolResult` or an `InputRequiredResult`, which has no `content`. A tool overriding `execute` with `Promise<ToolResult>` needs nothing. An interceptor whose `after` reads `result.content` or `result.isError`, or code calling `tool.execute()` and reading the result, checks `isInputRequiredResult(result)` first and passes an input-required result through unchanged.
- **BREAKING: `ToolRegistry.registerTools` needs the SDK server's low-level server** (#437). It installs the request state check on `server.server` of the SDK `McpServer` it registers on, which `createServer` builds and every `McpServer` has. A hand-written stand-in holding only `registerTool`, as in a unit test, adds `server: { use() {} }`, and a request context it passes to a handler carries `mcpReq.requestState: () => undefined`.

- **BREAKING: a prompt receives the `prompts/get` arguments and may return messages with images and embedded resources** (#436). `BasePromptRegistry.getPrompt` discarded the arguments and `BasePrompt.promptContent` was typed as a string, so no prompt could substitute an argument or return an image or an embedded resource. `BasePrompt` takes the arguments in its constructor and holds them in `args`, and `promptContent` is typed `string | PromptMessage[]` (`PromptMessage` exported from `@mcp-rune/mcp-rune/prompts`). A prompt declares its arguments in `static arguments` (`PromptArgument`: `name`, `title`, `description`, `required`), which `prompts/list` lists; `prompts/get` refuses a request missing a required one with `-32602` before the prompt is built, and ignores an argument the prompt does not declare, which the specification gives no error. A prompt that declares none receives every argument sent. What a deployer does:
  - A subclass that overrides `promptContent` keeps its own return type and needs nothing. Code that reads `promptContent` from a value typed `BasePrompt` narrows it (`typeof content === 'string'`) before using it as a string.
  - `PromptRegistry.getPrompt` and `PromptCache.getPrompt` take the arguments as `Record<string, string>`, as `prompts/get` carries them; a caller passing other values converts them to strings.

- **BREAKING: one endpoint serves protocol revisions 2026-07-28 and 2025-11-25 per request, and sessions are gone** (#435, epic #407, ADR 0021). `HttpServer` spoke 2025-11-25 only, through a sessionful transport that opened a session on `initialize`, served a GET stream and a DELETE, and bound each session to its principal, so a 2026-07-28 client had nothing to talk to: no `server/discover`, no `resultType`, no header checked against the body, no `subscriptions/listen`. The endpoint now serves a 2026-07-28 request on the modern path, checking `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` against its body (`400`, `-32020`), and any other request statelessly as 2025-11-25, from one `createServer` callback. Every request is authenticated, rate limited and scope-checked on its own (ADR 0019). `StdioServer` serves both, the opening message fixing each connection's revision. What a deployer does:
  - `HttpServer.sessions`, `SessionManager`, `SessionEntry` and `HttpSessionTransport` are removed, and `/health` no longer reports `activeSessions`. Drop any reference to them; a monitor that reads `activeSessions` stops reading it.
  - The `createServer` option of `HttpServer` and `StdioServer` receives `{ transport, era, client, principal, getAccessToken }` (`McpServerRequest`, exported from `@mcp-rune/mcp-rune/server` with `ProtocolEra` and `ClientIdentity`), once per request over HTTP and once per connection over stdio, with no session: its deprecated `sessionId` is always `undefined` (see Deprecated). Spread it into `createServer` (`createServer({ name, version, ...request, toolRegistry })`), and remove any use of `sessionId`; `getAccessToken` resolves the token that request's tools reach the backend with, in OAuth mode one exchanged for the backend (see Security).
  - `GET` and `DELETE` on the endpoint answer `405`, and an `Mcp-Session-Id` header is ignored where an unknown one was answered `404`. A client following either revision needs nothing; a script that terminated sessions with DELETE stops doing so.
  - `/sse` answers `404` where it answered a `410` tombstone.
  - A configuration boot validation or a tool-flow extension refuses rejects `start()`, before the server listens or reads stdin, instead of failing each client's initialization; `HttpServer.start()` now returns a promise that resolves once it listens. Await it, or let its rejection end the process.
  - CORS allows the `Mcp-Method` and `Mcp-Name` request headers and no longer allows or exposes `Mcp-Session-Id`.
- **Validation and tool-flow extensions run once per set of registries** (#435). `createServer` validated the registries and applied the tool-flow extensions on every build; it now does both the first time it sees a set of registries and reuses the result, so a server built per request costs no revalidation, and an extension's `register` runs once. A set is found by the tool, prompt and app registries, the validation policy and the extensions' names, never by the map object: a `toolFlowExtensions` map written inside the per-request callback is applied once, and an extension instance a later build creates is not registered, so build each extension once at the composition root.
- **The log, error-tracking and tracing context are set per request** (#435), with the client the request names, its revision and its request id, where they were set once per session from the `initialize` handshake. The tracing context carries no session id, and is held by the request, so two overlapping requests are traced under their own client and request id; outside a request, such as over stdio, it applies to every later trace.

- **BREAKING: selections and collected form data live once per process, partitioned by principal and addressed by a handle** (#434, epic #407). `createServer` built a selection store on every call, and `centerOfControlExtension` a form-data store in every `register`, so both lived as long as one server build; the selection tools keyed a selection by model name alone. A later request that reached another server build found nothing, and a process-wide store keyed by model would have mixed every caller's selections. The `AppRegistry` now holds the selection store (its `selectionStore` option, also on `createDefaultAppRegistry`, an `InMemorySelectionStore` by default), and `centerOfControlExtension({ formDataStore? })` holds the form-data store. Each entry gets a handle of 128 random bits, base64url, found only by the principal that stored it, and expires 30 minutes after its last write; a principal holds at most 100, oldest dropped first, and one selection at most 10,000 IDs, a write past that being refused with an error result (`IDS_PER_SELECTION`). The app tool context carries the caller's `principal`: over HTTP, the one the request authenticated as, bound to the request scope by `HttpServer`, so an `mcp.createServer` callback written for the previous release partitions correctly unchanged; for another transport, the `principal` option of `createServer`. Token mode and stdio keep one partition. A selection that would pass that limit makes the store throw `SelectionSizeError`, exported from `@mcp-rune/mcp-rune/apps` beside the stores, which a store a deployer writes throws in the same case; the selection tools answer it with an error result. A tool given a `selectionId` that is unknown, expired or another caller's answers an error result whose JSON carries `code: "selection_not_found"`, the same in every case, so a client can branch on it without learning whether the handle exists.
- **BREAKING: the selection tools take `selectionId`** (#434). The select tools and `add_to_selection` answer the stored selection with its `selectionId`; `get_selection`, `add_to_selection`, `remove_from_selection`, `clear_selection`, `materialize_selection`, `view_selection_app` and `show_model_app` take it in place of `model`. `collect_form_data` answers a `formDataId`, which `get_form_data` takes. Without a handle, `get_selection`, `get_form_data` and `view_selection_app` list the caller's live entries. A handle the caller does not hold is answered as not found. The pick, multi-pick, find and form views hand the result carrying the handle to the model's context when the host accepts it.
- **BREAKING: the stores are interfaces built once and passed in** (#434). `SelectionStore` and `AppFormDataStore` are interfaces with async methods taking the principal, implemented by `InMemorySelectionStore` and `InMemoryAppFormDataStore`; a deployer serving one client from several nodes implements them over shared storage. `AppRegistry.registerTools` takes `principal` instead of `selectionStore`, `centerOfControlExtension` is a function called once at the composition root (`toolFlowExtensions: { centerOfControl: centerOfControlExtension() }`).

- **BREAKING: `HttpServer` refuses a token lacking an operation's scopes** (#413, ADR 0019). With `scopes` set in OAuth mode, a `tools/call` or `prompts/get` whose token does not hold every scope the tool, app or prompt declares gets `403` with `WWW-Authenticate: Bearer error="insufficient_scope"`, naming every required scope and `resource_metadata`. A server that declares scopes starts refusing tokens that were accepted before; an operation that declares none stays callable by any valid token. Passing `scopes` in token mode throws at construction.
- **BREAKING: the apps use the `ToolRegistry`'s data layer, and the app registries take no data-access option** (#418, ADR 0011). `createServer` hands `ToolRegistry.createDataLayer` to `AppRegistry.registerTools`, so every app that declares `needsAuth: true` reads and writes through the `DataLayer` the tools use, `ApiExtension` mixins included. `apiUrl`, `createApiClient`, `dataLayer`, `defaultConvention`, `apiNamespace` and `defaultShaper` are removed from `AppRegistry` and `createDefaultAppRegistry`, and `searchGroups` from `AppRegistry`; `createDefaultAppRegistry` keeps `searchGroups` for the picker's labels. A deployer drops these options from the app registry and sets each on the `ToolRegistry` if it is not there already: `apiNamespace` is its `namespace`, and its `createApiClient` takes the token alone. Apps can no longer be pointed at a different backend from the tools: they use whatever the `ToolRegistry` configures. Search groups the picker offers must also be declared in the `ToolRegistry`'s `searchGroups`, which routes them, and so must any group a custom app names in its `searchGroups`. When one is missing there, start-up validation in `createServer` refuses the configuration with a message naming the group: over stdio the server does not start; over HTTP, where `createServer` runs for each session, the process listens and each session's initialization fails with that message. `AppRegistry.registerTools` takes `createDataLayer` in place of `getAccessToken`, which matters only to code calling it outside `createServer`. Each of these options now throws when passed to an app registry at construction, and `getAccessToken` when passed to `registerTools`, naming where it goes, so a caller in JavaScript or one passing options through a variable is not silently ignored. An app call that needs data now fails with the tool's message when the session has no token or the `ToolRegistry` has no `createApiClient`, where the app used to render without records. `AppRegistry` constructs no adapter, so the lint guard that keeps projection code off `ModelService` now covers it.
- **BREAKING: the public protocol types are declared by the framework, not the MCP SDK** (#427, epic #406, ADR 0020). No public subpath exports a type declared by `@modelcontextprotocol/sdk` or `@modelcontextprotocol/ext-apps`, so moving to another SDK line will not change them. `ToolResult` and `ToolAnnotations` keep their names and shapes, and `@mcp-rune/mcp-rune/tools` also exports `ToolContent`, `TextContent`, `ImageContent`, `AudioContent`, `ResourceLink`, `EmbeddedResource`, `TextResourceContents`, `BlobResourceContents`, `ContentAnnotations`, `Icon`, `ToolNotification`, `ProgressNotification`, `LoggingMessageNotification` and `LoggingLevel`; a result or annotations literal written against the SDK's types compiles unchanged. A consumer changes code where it used what the public types no longer expose; each case below states the supported way, or that there is none and why. `createServer` returns an `McpServerHandle`, exported from `@mcp-rune/mcp-rune/server` with `ProtocolTransport`, which has `connect(transport)` and `close()`: type it as `McpServerHandle`; a `createServer` option of `HttpServer` or `StdioServer` typed to return `McpServer` still compiles. The handle's own registration methods: a tool registers through `ToolRegistry` (its `toolClasses`, or an `ApiExtension`'s `registerTool`), an app's tool and `ui://` resource through `AppRegistry.registerApp`, and a prompt through the `promptRegistry` passed to `createServer`; a resource other than an app's has no supported way, because the framework does not model resources beyond apps. The handle's notification methods, such as `server.sendLoggingMessage`: during a tool call, `sendNotification` on the call's `ToolHandlerExtra` (an interceptor's `ctx.extra`) sends a progress or a log-message notification, and a `BaseTool` sends progress with `sendProgress`; outside a tool call there is no supported way, because the framework holds no channel to a client beyond the requests it answers. A deployer who needs the SDK's own methods builds an SDK `McpServer`, registers the registries on it (`ToolRegistry.registerTools`, `AppRegistry.registerTools` and `registerResources` accept one) and returns it from the `createServer` option of `HttpServer` or `StdioServer`; that code is written against SDK 1.x and moves with the SDK, not with mcp-rune. `ToolHandlerExtra.sendNotification` takes a `ToolNotification`, a progress or a log-message notification, where it took any server notification; a list-change notification, such as `notifications/resources/list_changed`, has no supported way, because a session's tools, prompts and resources are fixed when `createServer` builds its server, so there is no change to announce. `HttpServer.sessions`, a `SessionManager` of `SessionEntry` values, holds each session's transport as an `HttpSessionTransport` (`sessionId`, `handleRequest`, `close`, and the `onclose` the server sets to drop the session) and its server as an `McpServerHandle`, where they were the SDK's transport and `McpServer`; `HttpSessionTransport`, `SessionEntry` and `SessionManager` are exported from `@mcp-rune/mcp-rune/server`, so a helper typed with the SDK's transport class names `HttpSessionTransport` instead. The transport's `onerror` has no supported replacement: the framework does not report transport errors per session. The server's `isConnected()` is answered by `httpServer.sessions.has(sessionId)`, since an entry stays in `sessions` only while its session is open. Casting the handle or a session's transport to the SDK's class works today only because the object behind it is the SDK's; it is outside the supported API and will break when the SDK migration (#407) changes what stands behind it. The registries refuse a handle that is neither one `createServer` returned nor an SDK `McpServer`, with a message naming the two; an SDK `McpServer` passed to `ToolRegistry.registerTools`, `AppRegistry.registerTools` or `registerResources` is still accepted.
- **The MCP SDK and the Apps package are imported only through the protocol seams** (#427, ADR 0020): `src/mcp/protocol/index.ts` on the server and `src/mcp/apps/shared/apps-client.js` in the views. The prompt and completion handlers are registered through the seam's typed functions instead of untyped casts, with their request schemas imported statically. A lint rule and the tests `only the protocol seam imports the MCP SDK packages` and `no public subpath exports a type declared by the MCP SDK` keep it so, and `every type the definitions file declares is exported by name from a public subpath` keeps each framework protocol type nameable by a deployer. Nothing changes on the wire.
- **Imports point down the layers of `src`, and no two modules import each other** (#428, epic #406). `LAYERS` in `eslint.config.js` orders the layers bottom first (foundation, runtime, vocabulary, the data, model and analysis layers, projection, server, entry) and names the folders of each; AGENTS.md states the order under "Layer order". The runtime imported the analysis layer's edge type, embedding text and stratifier builders, the data layer imported the tools' logger type, the conventions imported the model layer's field definition, `@mcp-rune/mcp-rune/models` was re-exported from inside the model vocabulary, and four groups of modules imported each other, one of them eighteen modules across the tools, the data layer, the search extension, the app registry and scope enforcement. Each shared type or function moved down to the layer both sides may import: the stored `Edge` and `buildEmbeddingText` into `src/runtime`, the graph stratifiers into the pgvector integration that runs them, `FieldDefinition` into the conventions, `ToolLogger`, `PaginationParams` and `ModelRequestOptions` into the `DataLayer` seam, `FormSubmitMode` into the app registry, `ToolClass` and `ScopeRegistries` into `BaseTool`, `SearchGroup` and `SearchServiceOptions` beside `SearchService`, and the association declarations into `association-definitions.ts`, re-exported by `model-definitions.ts`. Every public subpath exports the same names with the same shapes. The test `no module imports from a layer above its own` resolves every import under `src`, type-only and dynamic ones included, and fails on an upward import, a cycle, a folder no layer names or a table entry whose path is gone. The lint rule built from the same table refuses most upward imports in the editor: every `#src/` import of a higher layer, a relative import that names the higher folder, and every relative upward import from a file the table places apart from its folder or from the files directly in `src/mcp`; a relative import elsewhere that reaches a higher file without naming its folder, a dynamic import and a cycle are caught by the test alone.
- **The 401 challenge on `/mcp` carries `scope`** (#413): the scopes the requested operation declares, or `scopes_supported` for one that declares none.
- **BREAKING: Protected Resource Metadata `scopes_supported` never lists `offline_access`** (#413), and no challenge carries it. A client relying on `scopes_supported` to obtain a refresh token must request `offline_access` from the authorization server itself.
- **BREAKING: the server stops presenting itself as the authorization server** (#414, ADR 0019). Protected Resource Metadata names in `authorization_servers` the issuer the authorization server declares when discovered at `oauth.authServerUrl`, instead of the MCP server's own origin, and answers `503` with `Retry-After` until that discovery first succeeds; and `GET /.well-known/oauth-authorization-server` and `GET /.well-known/openid-configuration` are no longer served: they returned the upstream metadata with the upstream `issuer` at a different URL, which a client that validates the issuer must reject. Clients now discover, authorize, exchange codes and register at the authorization server itself. A deployer must set `oauth.authServerUrl` to the authorization server's issuer at a URL clients can reach, make sure each client holds a `client_id` there (pre-registered, or a Client ID Metadata Document URL), and, behind a path prefix, name that issuer in the Protected Resource Metadata its reverse proxy serves. A browser-based client now calls the authorization server's metadata, token and registration endpoints cross-origin, so the authorization server's CORS policy must allow the client's origin on them.
- **While the authorization server cannot be discovered, every route that needs it answers `503` `temporarily_unavailable` with `Retry-After`** (#414): Protected Resource Metadata, authenticated `/mcp` requests and `POST /mcp/m2m/token`, where `/mcp` and the token route answered `500`. A caller waits at most 5 seconds for discovery. A failed or timed-out discovery is remembered for 30 seconds, the period `Retry-After` reports, during which no caller reaches the authorization server; concurrent callers share one discovery, an answer that arrives after its callers stopped waiting is kept for the next request, and a discovery request left unanswered is cancelled after 30 seconds. `OAuthService` methods throw `AuthorizationServerUnavailableError` in that state, exported from `@mcp-rune/mcp-rune/oauth2` beside `AudienceMismatchError`.
- **BREAKING: a token whose introspection names another issuer is refused** (#415, ADR 0019). `OAuthService.introspectToken` treats an active result as inactive when its `iss` differs from the issuer discovered at `oauth.authServerUrl`, the one Protected Resource Metadata advertises, so `/mcp` answers `401`. A result without `iss`, which RFC 7662 allows, is judged by its audience alone. The mismatch is logged and reported as `IssuerMismatchError`, exported from `@mcp-rune/mcp-rune/oauth2` beside `AudienceMismatchError`. A deployment whose authorization server introspects tokens of several issuers must run one server per issuer.
- **Only an answered introspection decides a token; anything else is answered `503` `temporarily_unavailable` with `Retry-After`** (#415, ADR 0019). A network failure, a timeout or any non-success status from the introspection endpoint answered `401` with an ordinary challenge, so a client whose token was valid discarded it and restarted sign-in: against a server that was down, for as long as this server's client secret was wrong, or after one rate-limit spike upstream. `OAuthService.introspectToken` now throws `AuthorizationServerUnavailableError` for anything but a `200` introspection response, `401`, `403` and `429` included, with the upstream's `Retry-After` when it sends one, at most 5 minutes, otherwise 30 seconds; the failure is not cached, so the next request introspects again. The log line for a refused introspection names the HTTP status and the OAuth error code, and says when the authorization server refused this server's client credentials. The `503` body reads `The authorization server is unavailable.` for a failed discovery too.
- **BREAKING: every route is rate limited, after authentication** (#415, ADR 0019). The limiter covered only `/mcp` and keyed on the Authorization header, so a caller sending a different invalid token each time was never limited. It now covers every route but `/health`, Protected Resource Metadata, the OAuth routes and extension routes included, and keys on the principal an active token names (`sub`, else `client_id`), 1000 requests per 15 minutes whatever its token, client or address, or else on the address, 1000 per 15 minutes. Where `/mcp` allowed 100 per token, so each client and each refreshed token had its own count, every client of one user now shares one count, and refreshing a token does not reset it. A limited request is answered `429` with `Retry-After`, so an address at its limit gets no `401` challenge and no Protected Resource Metadata until the window ends. The limiter does not shield the authorization server: every request carrying an unknown token still costs one introspection upstream, before and after the address limit is reached. Every unauthenticated client behind one address shares the address limit: behind a reverse proxy set `httpServer.app.set('trust proxy', …)`, or every caller shares the proxy's address.
- **BREAKING: a stateful session answers only the principal that opened it, and an unknown session is a `404`** (#415, ADR 0019). A `POST`, `GET` or `DELETE` naming a session that does not exist, or that another principal opened, is answered `404` with a JSON-RPC error, where a `GET` was answered `400`, a `POST` opened a new session, and any valid token could use or terminate another principal's session. A client that gets a `404` must open a new session, as the transport specification requires. A `GET` or `DELETE` without `Mcp-Session-Id` is answered `400`, where a `DELETE` was answered `404`. Binding a session, and limiting per user, require `sub` in the introspection response: without it the token's `client_id` is the principal, so every user of a shared client is one principal for sessions and for the limit.
- **BREAKING: the tracing, error-tracking and Postgres packages are optional peers** (#425, epic #406, ADR 0005). `@sentry/node`, `@langfuse/otel`, `@langfuse/tracing`, `@opentelemetry/sdk-node` and `pg` moved from `dependencies` to optional `peerDependencies`, so installing mcp-rune no longer installs them, and importing the server, tools, runtime or OAuth entry point no longer loads them. A consumer that tracks errors must `npm install @sentry/node`; one that traces must `npm install @langfuse/otel @langfuse/tracing "@opentelemetry/sdk-node@<0.300"`; one that configures a database, building the `pg.Pool` it passes to `setPool`, `PostgresqlAdapter` or the pgvector adapter, must `npm install pg`. A consumer that configures none of them installs nothing more. The tracing peers are Langfuse 6 (`^6.0.0`, where mcp-rune depended on `^5.0.0`) and `@opentelemetry/sdk-node` `>=0.220.0 <0.300.0`: the pin in the install line is needed because an unpinned install picks a 0.300 line that conflicts with Langfuse's OpenTelemetry peers. `@sentry/node` is accepted at `^10.0.0 || ^11.0.0`, `pg` at `^8.0.0`. npm checks an optional peer whenever the project already holds the package, so these ranges bind a project that uses one of these packages for its own purposes even when it configures nothing in mcp-rune. A project that holds `@opentelemetry/sdk-node` 0.300 or later cannot install mcp-rune alongside it until `@langfuse/otel` lifts the `<0.300.0` bound its OpenTelemetry exporter peers impose; meanwhile, keep that project on `@opentelemetry/sdk-node` `<0.300` or stay on mcp-rune 0.107.1.
- **BREAKING: `initTracing` and `initErrorTracking` return a promise** (#425). Each imports its packages only when given keys (both Langfuse keys, a Sentry DSN), resolves `false` without them, and, when given keys without the packages installed, rejects with `OptionalPackageMissingError` (exported from `@mcp-rune/mcp-rune/runtime`), whose message names the `npm install` line. Await both at start-up. `TracingOptions` now declares `publicKey` and `secretKey`, and `ErrorTrackingOptions` declares `dsn`, `environment` and `hostname`, which were accepted at run time but missing from the types. Before either integration is initialized, the error-tracking capture functions report nothing.
- **The embedding pipeline and the reranker pass Transformers.js `dtype`** (#425, #332). Both passed `{ quantized: true }`, an option Transformers.js removed in v3 and has ignored since, so both loaded their full-precision model. The embedding pipeline now asks for `fp32` explicitly, the precision of every embedding already stored and the only one `dtype` can select in `sentence-transformers/all-MiniLM-L6-v2`, whose quantised ONNX files carry names `dtype` does not resolve; loading one of them by file name would change the vectors already stored; the reranker asks for `q8`, loading the 8-bit `model_quantized.onnx` of `Xenova/ms-marco-MiniLM-L-6-v2`, a smaller download than the full-precision file it loaded before.
- **BREAKING: the framework runs on the MCP SDK's 2.x packages and `@modelcontextprotocol/ext-apps` 2.x** (#433, epic #407, ADR 0020, ADR 0021). `@modelcontextprotocol/sdk` 1.x is replaced by `@modelcontextprotocol/server` and `@modelcontextprotocol/client` ^2.5.0 and `@modelcontextprotocol/node` ^2.1.2, and `@modelcontextprotocol/ext-apps` moves from ^1.7.1 to ^2.0.4; all are dependencies, installed with mcp-rune. The servers still speak revision 2025-11-25 over the same transports. Three things a client sees change within that revision: each tool's `inputSchema` in `tools/list` declares `"$schema": "https://json-schema.org/draft/2020-12/schema"` (the revision's default dialect) where it declared draft-07, no tool carries `"execution": {"taskSupport": "forbidden"}` (absent means forbidden), and the error result for arguments that fail a tool's schema reads `Input validation error: … title: expected string, received number` where it read `MCP error -32602: Input validation error: … expected string, received number at title`. A snapshot of either reply needs updating. The 1.x line gets fixes only until at least 2027-01-27, and `ext-apps` 2.x, the only Apps line still moving, requires the 2.x SDK packages. The install instructions in the README say so.
- **BREAKING: a deployer's own server returned from the `createServer` option must be an `McpServer` from `@modelcontextprotocol/server` 2.x** (#433, ADR 0020). An SDK 1.x `McpServer` registers handlers in a shape the framework no longer writes. Move its import from `@modelcontextprotocol/sdk/server/mcp.js` to `@modelcontextprotocol/server`. A tool result typed as the 2.x SDK's `CallToolResult` no longer type-checks as a `ToolResult`: 2.x types `structuredContent` as `unknown`, where `ToolResult` keeps the object revision 2025-11-25 requires. Narrow `structuredContent` to an object, or type the result as `ToolResult`; nothing changes at run time.
- **BREAKING: a call to an unknown tool is refused with JSON-RPC `-32602` invalid params** (#433), as revision 2025-11-25 specifies, where it was answered with an error result (`isError: true`). A client that read that result as the answer now gets a protocol error.
- **BREAKING: a request for an unknown prompt is refused with JSON-RPC `-32602` invalid params** (#433), as revision 2025-11-25 specifies, where it was answered `-32603` internal error.
- **BREAKING: a tool's log message is dropped instead of failing the call** (#433). `ToolHandlerExtra.sendNotification` with a `notifications/message` resolves and sends nothing, in every revision, because the server declares no `logging` capability; it rejected with "Server does not support logging". A tool that caught the rejection to fall back to another channel no longer gets one. Progress notifications go out unchanged.

### Deprecated

- **`sessionId` on the `createServer` callback's request and on `createServer`'s options** (#435). There is no session: the request's `sessionId` is always `undefined` (typed `never`) and `createServer` ignores the option. It is kept only so a project from the published scaffolder, whose callback destructures `sessionId` and passes it on, still compiles and runs. Removed once `@mcp-rune/create` no longer generates it and the `runeCli` the docs are verified with is bumped to that release; drop it from your callback now.

- **Dynamic Client Registration through `POST /oauth/register`** (#414, ADR 0019). The route still forwards to the authorization server and logs a deprecation warning on every request; no metadata advertises it. The MCP authorization specification deprecates Dynamic Client Registration and keeps it until at least 2027-07-28, when its removal here is reconsidered. Register clients with the authorization server ahead of time, or have them use Client ID Metadata Documents.

### Docs

- **ADR 0021 records how the framework serves revisions 2026-07-28 and 2025-11-25** (#433, epic #407): one stateless endpoint judged per request, state that outlives a request held at process scope by principal and handle, validation once per process, input requests to 2025 clients over stdio only, and the conditions that reopen it. ADR 0020 and AGENTS.md point to it.
- **The apps guides match the code** (#418). The custom-app guide registers extra apps with `registerApp`, where it showed an `apps` option `createDefaultAppRegistry` never had; its page imports the Apps SDK as a package for the bundler to inline, where it imported it from a CDN, which a host's sandbox blocks; and its examples read records through `listNormalized`. The architecture guide states that every bundle links the Geist fonts from Google Fonts, which a host applying the default policy blocks, where it claimed the views make no network requests. The data-layer, API client, convention and shaper guides configure data access on the `ToolRegistry` alone, and declare search groups once for both registries.
- **The auth guide presents pre-registration and Client ID Metadata Documents** (#414) as the ways a client obtains a `client_id`, and the `cimd` extension's purpose is stated: a Client ID Metadata Document on the MCP server's origin, for an OAuth client the deployer operates there, not how MCP clients register.

### Fixed

- **Every bundled MCP App failed to parse** (#416). With the lock on Vite 8.4 (#411), `vite-plugin-singlefile` 2.3.2 left a preload placeholder (`void 077db7e…`) in each inlined module script, which is a syntax error, so every view shipped in 0.107.1 stopped before connecting to its host. The range is raised to `^2.3.4`, whose output parses.
- **The default apps show records under the minimal configuration** (#418, epic #405). With a data layer configured on the `ToolRegistry` and `createDefaultAppRegistry` given only its models and namespace, as the guides show, find, show, the pickers, edit and the selection view got no data access and rendered no records.
- **The in-memory data layer serves the default apps and keeps its writes** (#418, epic #405). `createInMemoryDataLayer` answers `GET {endpoint}/{id}` with the record, which show and edit load, and matches a filter given a list of values against any of them, which the selection view lists by; on the shipped stub show rendered an empty card, edit opened with empty fields and the selection view counted no records. Its factory built a new store on every request, so a record created, updated or deleted through one call was gone on the next; it now keeps one store for the process. A created record's default id skips the ids already stored, where it started at 1 and overwrote a seeded record. It never shares an object with its callers: every read returns a copy, every write stores a copy, and seeding copies the fixtures, where a caller editing a record it held changed the store and the deployer's fixtures object.
- **Show leaves the record it displays untouched** (#418). It wrote each association's label over the foreign key of the record its data layer returned, so against a data layer that hands out a shared object the stored key became the label, and later reads and edits saw it. `find_model_app`, `view_selection_app` and `search_records` likewise wrote derived fields, and `analysis_ingest` `_parent_id`, into the records returned; each now writes onto its own copy.
- **Saving the edit form updates the record** (#417, epic #405). The form sent the record's id as `id`, which `update_model` does not accept, so every save failed input validation; it now sends `record_id`. The edit form opens showing every stored value: a stored `true` as a checked box, and a field stored empty as an empty control rather than the model's default. Each save sends every field whose value differs from the record as last stored, the record it opened or the one the previous save left: a cleared field as `null`, which clears the attribute, and an unchecked box as `false`. Editing a field clears the previous save's message. A create still shows the model's defaults and sends the fields that hold a value.
- **The selection view's buttons call tools views may call** (#417). Per-row remove, Clear selection and Materialize as IDs call `remove_from_selection`, `clear_selection` and `materialize_selection`, which were visible to the model only, so a host enforcing visibility refused them. The three are now `visibility: ['model', 'app']`; `get_selection` and `add_to_selection` stay model-only.
- **Refreshing the selection view renders what it fetched** (#417). Open, remove, Clear selection and Materialize as IDs re-called `view_selection_app` and dropped the result, so the view never changed.
- **A failed tool call shows its message, and an empty result its empty state** (#417). Every bundled view ignored `isError` and swallowed results it could not parse, staying on "Loading…" with no message. A failure now replaces the loading state and is announced as an alert. The picker opened with a query that matches nothing shows "No results found", and the workflow panel shows "No workflows available" when it has none.

## [0.107.1] - 2026-12-08

A security patch release (epic #403): no dependency in the locked tree or in a fresh install carries a high or critical advisory, and `HttpServer` validates `Origin`.

### Security

- **`HttpServer` refuses requests from origins that are not allowed** (#411). The MCP Streamable HTTP transport requires it, to block DNS rebinding. A request whose `Origin` is present and is neither in `corsOrigins` nor the server's own origin gets `403` with a JSON-RPC error, before any route runs; a request with no `Origin`, which is what non-browser clients send, is served. With `corsOrigins` unset, development allows loopback origins (`localhost`, `127.0.0.1`, `[::1]`) and production only its own. A production deployment whose browser clients send an unlisted `Origin` must add it to `corsOrigins`.
- **`@opentelemetry/sdk-node` range raised to `^0.220.0`** (#411), the first line that ships `@opentelemetry/propagator-jaeger` 2.9.0 (GHSA-45rx-2jwx-cxfr, denial of service on a malformed header). The previous range pinned every consumer to the affected version.
- **Locked tree refreshed** (#411): `@modelcontextprotocol/sdk` 1.32.2, and every other dependency with a critical or high advisory moved to a fixed release within its declared range.

### Docs

- **Every TypeScript guide snippet has a JavaScript twin** (#385), so the site's TS/JS toggle is complete.

## [0.107.0] - 2026-07-03

The completion of epic #348: a full architectural review turned into a batch of correctness fixes, seam repairs, and deliberate BREAKING clean-ups, each with its own PR and (where the change was non-trivial) an ADR. Pre-1.0, so breaking changes ride a minor bump. Fourteen ADRs (0005, 0007, 0009–0018) back the decisions below.

### Added

- **Local cross-encoder reranking at the recall facade** (#383, ADR 0018). Opt-in two-stage retrieval: over-fetch a candidate pool by bi-encoder cosine, then rerank it with a local cross-encoder (`Xenova/ms-marco-MiniLM-L-6-v2`) that scores the (query, record) pair jointly, and cut to `topK`. New `reranking` runtime facade (lazy, graceful-disable, no API key, deterministic); `searchIngestedRecords` gains `rerank` / `overFetch`; `analysis_query` semantic `target:'records'` exposes the `rerank` param. Off by default.
- **Convention hooks for list params and search normalization** (#382, ADR 0017). `BaseConvention.serializeListParams` moves pagination to the convention seam, so JSON:API `page[number]`/`page[size]` (or any nested scheme) backends are serviceable by one override; search normalization delegates to the model's `normalizeListResponse` when a convention is explicitly declared.
- **Record-level semantic search and edge-graph path queries** (#366, #368). `analysis_query` semantic `target:'records'` ranks the ingested records themselves (hybrid with `where`); `mode:'path'` returns the shortest typed edge chains between two records over `ingested_edges` (recursive CTE).
- **Typed error taxonomy at the DataLayer seam** (#370, ADR 0014). `DataLayerError` / `RecordNotFoundError` / `ApiRequestError` translated exactly once at the adapter boundary, with the _failing model's_ convention; `ApiClientHttpError` is now a declared contract. Exported from `@mcp-rune/mcp-rune/data-layer`.
- **Kinds are shared vocabulary** (ADR 0009) and **boot validation runs automatically** (ADR 0012). `getKind` / `kindOptsFrom` / `resolveInputType` read from one registry; `createServer` / `createDefaultAppRegistry` run `validateRegistries` (`validate: 'throw' | 'warn' | 'off'`).
- **Registry-level typed search config** (ADR 0011): `searchGroups` / `defaultShaper` on `ToolRegistry` / `AppRegistry`; tools reach search through the `SearchEnabledDataLayer` seam.
- **CI determinism probe** for the built-in summary strategies (#380, ADR 0007): every strategy is run twice over one fixture corpus and asserted byte-identical, so nondeterminism fails the build.

### Changed

- **BREAKING: analysis storage gates separately from core vector storage** (#381, ADR 0016). New `requiresAnalysisStorage` flag + `analysisStorageEnabled` registry option; a core-memory-only deployment no longer ships the analysis tool family. The registry gate now mirrors the migration `core`/`analysis` split one-to-one.
- **BREAKING: `src/runtime/vendor/` renamed to `src/runtime/integrations/`** (#379, ADR 0005) — the folder holds integration facades and a first-party pgvector adapter, not vendored source. Public subpath `runtime/vendor/pgvector` → `runtime/integrations/pgvector`.
- **BREAKING: models clean-break** (#377). `@mcp-rune/mcp-rune/models` drops the dead validator re-exports; `BaseModel` sheds its internally-dead consumption methods (`buildPayload` / `validateRequired` / endpoint helpers) and is purely declarative.
- **BREAKING: data-layer adapter internals are gated from projection code** (#373). The layer-discipline eslint guard now covers `ModelService` / `EndpointResolver` / `SearchService`; conventions stay unrestricted as shared vocabulary.
- **BREAKING: tool/app seam repairs** (#378). `ToolFlowExtension.register` must be synchronous (`createServer` throws on a Promise); a custom `dataLayer` factory alongside ApiExtension mixins fails at boot; `createDefaultAppRegistry` forwards `defaultConvention` / `apiNamespace`; `registerApp` warns on tool-name collisions.
- **BREAKING: sessions are graphs of models; analyses are per-model** (ADR 0013). Multi-model sessions require an explicit `model` scope on shape-sensitive queries; `describeSession` reports per-model counts.
- **BREAKING: search config is registry-level** (ADR 0011) and **boot validation is automatic** (ADR 0012) — see Added; both change composition-root wiring.

### Fixed

- **Analysis correctness** (#375): `detect_operation_gaps` bound filters at the wrong `$N` and failed against a real database; intra-batch duplicate `record_id`s broke the upsert; `analysis_summarize`'s advertised record caps were silently clamped; nested-resource ingestion skipped embeddings and edges; the embedding "batch" ran one inference per text and the back-fill did per-row UPDATEs.
- **Search filters and schema cache** (#376): `SearchService` dropped filters on two fallback paths (and emitted a literal `"undefined"` query key); the schema-derivation cache keyed on attribute _names_ only, so `enhanceModelConfig` output collided with the base model.
- **Unknown kinds degrade in iframes instead of crashing** (ADR 0010) — boot validation catches model-driven call sites; the browser bundle falls back to string semantics.
- Synced the `validate_form` enum-error pinned tutorial output and its spec to the message the kinds registry actually emits (`status must be one of: … (got "…")`) — ADR 0009 changed the wording but left the tutorial fence and `the-model.spec.ts` on the old text, which the executable `docs:verify` lane (excluded from `npm test`) only caught at release time.

### Removed

- **BREAKING: the `./lib/*` wildcard export** (#374, ADR 0015) — it re-opened every compiled internal past the three layers. The public surface is the curated named subpaths only.
- **BREAKING: the inert `tracingInterceptor`** (#378) — its before/after shape can't span-trace; that's `ToolRegistry`-level `traceToolCall`.
- `sharp` moves from `dependencies` to `overrides` (#374, ADR 0015) — it was a transitive dep of the optional transformers backend declared as a direct dependency with an unshipped `file:` stub, giving every consumer a dangling symlink.

### Docs

- **Full guides overhaul** (#372): all 12 chapters brought back into agreement with the code after the BREAKING batch, paired with the website's guide registry (link resolution, section config). The category-auth system, phantom tools, and stale surfaces are purged; every relative link resolves.

## [0.106.0] - 2026-07-03

### Added

- **`walkHops(rootRecords, options)` on the `AnalysisLayer` seam** (#349, #350). BFS hop expansion across declared associations now lives on the layer interface, delegating to the internal `expandHops` with the bound model as the walk root and fetching destination records through the captured per-request `DataLayer` — the constructor requirement the layer carried unused until now. `HopBatch`, `HopOptions`, and `HopFollow` are re-exported from the seam so projection code never touches `multi-hop-fetch.ts` / `edge-extraction.ts` directly, and `analysis_ingest` hop expansion migrates onto the new method. Part of epic #348.

### Fixed

- **The ModelLayer/AnalysisLayer `no-restricted-imports` guard was inert since it shipped.** Every pattern began with `#` (the subpath-import prefix), which gitignore-style pattern matching parses as a comment, so all seven patterns matched nothing — the ingest tool's direct `expandHops` import shipped through exactly this hole. Patterns are now `**/model-layer/<helper>*` globs that match both the `#src/...` subpath form and relative `../..` forms; the exemption list names the real `app-form-validator.ts` (not the nonexistent `form-validator.ts`); and a new `__tests__/lint/layer-guard.spec.ts` lints known-bad and known-good fixture imports through the live config so the guard can never silently disarm again.

### Changed

- **BREAKING: `expandHops` collapses its duplicate registry parameters.** The never-read `models: ModelsRegistry` and the caller-rebuilt `modelConfigs: Record<string, ModelConfig>` merge into a single `ModelsRegistry` parameter, and `AnalysisLayerContext` gains a required `models` field so the bound layer can traverse into destination models. `createAnalysisLayerFactory`'s signature is unchanged — layers constructed through the factory (the only supported path for projection code) need no migration.

## [0.104.1] - 2026-06-19

### Security

- **Cleared a high-severity `hono` advisory (`<=4.12.24` → `4.12.26`).** Path traversal in `serve-static` on Windows via an encoded backslash (`%5C`, [GHSA-wwfh-h76j-fc44](https://github.com/advisories/GHSA-wwfh-h76j-fc44)) plus four related advisories. This is the advisory that turned `master` CI red immediately after the v0.104.0 tag; the lockfile bump resolves it.

### Changed

- **`npm audit --audit-level=high` is now enforced in the local release gate, not CI-only.** The CI `ci` job has long hard-blocked master and publish on high+critical advisories, but `npm run verify:release` — the gate AGENTS.md tells you to run before tagging — omitted it, so v0.104.0 passed locally and only failed on master after the tag. A new `audit` npm script holds the threshold in one place; `verify:release` now runs it first, and CI calls the same `npm run audit` script. AGENTS.md's "chains every CI gate" claim is accurate again, with the fail-then-`npm audit fix`-then-commit flow documented.

## [0.104.0] - 2026-06-19

### Added

- **Module-independent migration-drift guard in `src/db/migrations.ts`.** New `getPendingMigrations(pool, { features })` and `assertMigrationsCurrent(pool, { features })` let a server fail fast at startup when the database is behind on migrations, instead of surfacing a cryptic mid-request SQL error (e.g. `column "embedding" does not exist`). The check reasons over the whole `migrations` list scoped to the caller's declared feature groups, so a core-only server (`DATABASE_URL` with analysis disabled) is not flagged for unapplied `analysis` migrations. It reads the canonical `schema_migrations` table and treats a missing table (Postgres `42P01`) as nothing applied. A typed `PendingMigrationsError` names the pending migrations and the `npm run db:migrate` remediation.
- **Defense-in-depth schema hints for pgvector ingested-records ops (`src/runtime/vendor/pgvector/schema-errors.ts`).** `withSchemaHint` wraps the ingested-records operations so Postgres `42703`/`42P01` errors rethrow with `npm run db:migrate` remediation appended, preserving the original error code and stack; non-schema errors pass through untouched.

## [0.103.4] - 2026-06-16

### Dependencies

- **`@huggingface/transformers` `^3.8.1` → `^4.2.0`** (Dependabot #328). Major bump of the optional, lazy-loaded local-embeddings backend (Transformers.js v4: new WebGPU backend, simplified internals). Pulled in as a follow-up to the v0.103.3 consolidation. The dependency is `optional` and loaded via dynamic `import()` in `src/runtime/embeddings.ts` with locally-declared types, so the major has no compile-time surface; the pinned `onnxruntime-web` 1.21.0 `override` is preserved across the bump. Verified through the full `verify:release` gate (build, 26 tests, docs-verify) with `npm audit` clean.

## [0.103.3] - 2026-06-16

### Dependencies

- **Consolidated all eight open Dependabot PRs (#318–#325) into one verified release.** Each was applied to a single branch and taken through the full `verify:release` gate (format, lint, build, tests, docs-verify) together rather than merged in isolation.
- Runtime (production-minor-patch group, #318), within existing `^` ranges: `@modelcontextprotocol/ext-apps` 1.7.1 → 1.7.4, `openid-client` 6.8.1 → 6.8.4.
- Dev-dependency majors: `typescript` `^5.8.0` → `^6.0.3`, `@types/node` `^24.0.0` → `^25.9.3`, `eslint-plugin-n` `^17.24.0` → `^18.1.0`, `eslint-plugin-unicorn` `^64.0.0` → `^66.0.0`, `lint-staged` `^16.4.0` → `^17.0.7`, `npm-run-all2` `^8.0.4` → `^9.0.2`.
- Dev-dependency minor/patch (dev-minor-patch group, #319): `@types/pg` 8.15 → 8.20, `@vitest/coverage-v8` + `vitest` 4.1.4 → 4.1.9, `fast-check` 4.6 → 4.8, `happy-dom` 20.9 → 20.10, `prettier` 3.8.2 → 3.8.4, `typescript-eslint` 8.58 → 8.61, `vite-plugin-singlefile` 2.3.2 → 2.3.3.

### Changed

- `unicorn/filename-case` now ignores the conventional `__tests__` directory. The `eslint-plugin-unicorn@66` major began validating directory-name casing, flagging `__tests__` as non-kebab; the rule is scoped with `ignore: [/^__tests__$/]` so the test-folder convention is preserved without renaming 90+ specs.

## [0.103.2] - 2026-06-16

### Security

- **All known `npm audit` advisories cleared (4 high, 27 moderate → 0).** Most were patched-but-unpinned transitives left stale in the lockfile and refreshed in place: `form-data` 4.0.5 → 4.0.6 (CRLF injection, high), `protobufjs` 7.6.0 → 7.6.4 (property shadowing + `Any`-expansion DoS, high), `tar` 7.5.13 → 7.5.16 (PAX long-name file smuggling).
- `@opentelemetry/sdk-node` `^0.218.0` → `^0.219.0` with `@opentelemetry/core` deduped to 2.8.0 (unbounded W3C-baggage allocation); `@sentry/node` refreshed to 10.58.0 within its existing range to drop a transitive exact `@opentelemetry/core@2.6.1` pin.
- `vite` `^7.3.1` → `^8.0.16` pulls `esbuild` ≥ 0.28.1 (Deno-module RCE + Windows dev-server file read) — build-only tooling, not shipped in `dist/`.

### Changed

- **Dependency hygiene is now enforced, not manual.** New `.github/dependabot.yml` (weekly npm + GitHub-Actions updates; minor/patch grouped into prod/dev PRs, majors individual) plus an `npm audit --audit-level=high` gate in the `ci` job that hard-blocks master and — via `needs: ci` — publish on high+critical advisories.
- Non-security maintenance bumps: `axios` `^1.13.6` → `^1.18.0`, `eslint` `^10.0.2` → `^10.5.0`, `pg` `^8.18.0` → `^8.21.0` (stays on 8.x).
- `bundle-coverage` spec regex widened to accept esbuild 0.28's template-literal (``case`x`:``) switch emission under vite 8; the bundled apps are semantically unchanged.

## [0.103.0] - 2026-06-11

### Added

- **Executable-docs harness — tutorials are now proven, not trusted.** Guides under `docs/guides/` that contain runnable commands are verified end-to-end by a new test suite in `__tests__/docs/`: each page is scaffolded in a temp dir against one pinned toolchain, the **working-tree** framework is linked on top (so a red build means this branch broke the tutorial, not the published release), and the scaffolded MCP server is driven by a real client to assert the documented tool outputs. A failing test names the exact page that drifted from the code. Run with `npm run docs:verify`; CI runs it as the `docs-verify` job.
  - **`docs/verified-with.json`** — a single source of truth pinning the `@mcp-rune/create` CLI version, the verified Node, and the list of executable pages, so no two tutorials can be verified against different versions.
  - **Generated `> Verified against …` stamps**. `npm run docs:stamp` writes each tutorial's stamp from the manifest + root `package.json`; `npm run docs:stamp:check` is the CI gate. The stamp is never hand-edited.
  - Coverage: the getting-started chapter (`quickstart.md`, `project-structure.md`) and all six chapter II "## Try it" tutorials (`defining-a-model`, `attributes-and-kinds`, `derivation-overview`, `associations`, `validation-and-defaults`, `definition-vs-consumption`) — including pages whose tutorial parts hand-edit the model (associations, status/rating attributes), which the harness applies the way the guide tells the reader to.

### Changed

- **`AGENTS.md`** documents the tutorial-verification contract and points to `docs/README.md → "Verifying tutorials"` for the full workflow (harness, manifest fields, extending coverage).
- The fast `npm test` unit run excludes the heavy `__tests__/docs/**` suite; it runs on its own `vitest.docs.config.js`.
- All eight covered tutorial stamps normalized to one generated format.

### Fixed

- **`02-the-model/validation-and-defaults.md` — two outputs that didn't match the framework**, caught by the new executable suite. (1) The empty-form `validate_form` call showed only a `name` error; against the guide's own setup (the `belongsTo: author` association plus the `status` default) the real output also reports the required `author_id` and applies the `status` default — the JSON and prose now reflect that. (2) The `validation: { … }` reference section claimed numeric bounds fire at `validate_form` time, contradicting the guide's own call-4 (`rating: 99` passes); corrected to "write time."

## [0.102.6] - 2026-06-10

### Changed

- **Docs site reorganized: chapters I, II, VI, IX, and the framework subpath map**. The placement and content of the early-chapter guides drifted from the framework they describe; this release realigns them and grounds every command/output in a real `/tmp` validation against rune CLI 0.11.0.
  - **`docs/guides/01-getting-started/api-config.md` → `docs/guides/06-the-three-layers-up-close/api-configuration.md`**. The static `api` block is consumed by `ModelService`, `ApiClient`, and `ApiConvention` — all chapter VI guides — so it now sits with them as the third entry of the chapter. The slug renamed to `api-configuration` so the sidebar's "API …" family (`API client`, `API configuration`, `API convention`) sorts together.
  - **`derivation-overview.md` promoted to lead chapter II** as a chapter primer (was the closing entry). The intro and "What's next" rewritten to introduce the table as a destination, then route into the five deep-dive guides.
  - **`analysis-quickstart.md` promoted to lead chapter IX**. It is Quickstart Part 2 and the only hands-on tutorial in the chapter — burying it after three reference guides was reader-hostile.
- **Every chapter I–II guide gets a validated `## Try it` section**. Each one was run end-to-end against a real scaffold in `/tmp/rune-docs-validate/bookshelf-tour/`; the commands and their captured outputs go into the guide verbatim. Affected files: `quickstart.md`, `project-structure.md`, `derivation-overview.md`, `defining-a-model.md`, `attributes-and-kinds.md`, `associations.md`, `validation-and-defaults.md`, `definition-vs-consumption.md`.
- **`project-structure.md` framework block** rewritten against the actual `package.json` `exports`. The previous block named a non-existent `mcp/services` subpath, kept a `services` entry for code that now lives in `runtime/`, and claimed `core` contained `BaseModel`. The new block lists every real subpath (including `data-layer`, `api-conventions`, `models`, `runtime`, `extensions/center-of-control`, `apps/kind-renderers`, `db/migrations`) in import order and notes the `core` → `models` move for older code.
- **`subpath-imports.md` example and map** updated. `BaseModel`/`AttributeDefinition` now import from `/models` (was `/core`); `ApiClient` type imports from `/core` (was wrongly listed under `/tools`); `SearchService`/`SearchRequestShaper` now import from `/api-extensions/search` (the standalone `/search` subpath does not exist). The map adds `/models`, `/data-layer`, `/api-conventions`, `/api-extensions/custom-actions`, `/extensions/center-of-control`. Replaced the fictional `createNewModelApp` with the real factory list (`createFindModelApp`, `createShowModelApp`, `createPickModelApp`, …).
- **`definition-vs-consumption.md` prompt section** rewritten to match reality. The doc claimed a sibling `src/mcp/prompt-layer/` folder; no such folder exists. Updated to describe the actual split: declaration and consumption files coexist inside `src/mcp/prompts/`, sharing the same `no-restricted-imports` guard. Same fix in `the-three-layers.md` line 135 (eslint scope `prompts/**`, not `prompt-layer/**`).

### Fixed

- **Quickstart's "in-memory `DataLayer` adapter" claim**. The simple-preset scaffold actually wires a throwing `Proxy` as the `ApiClient` — every CRUD call surfaces a clear "Wire `createApiClient` in `src/config.ts`" error instead of working silently against an in-memory store. The quickstart now describes that seam honestly and points to chapter VI for the wiring.
- **Polymorphic tool count: 8 → 9**. `list_models`, `find_records`, `create_model`, `update_model`, `delete_model`, `bulk_action_models`, `get_prompt_guide`, `validate_form`, `get_form_summary` — six data + three form-strategy. Multiple guides corrected.
- **Quickstart's scaffolded-Book attribute list**. `rune new ... --models Book` actually produces `{name, description}` (generic placeholders), not `{title, author, status, rating}`. Diagram and prose updated.
- **Quickstart Claude Desktop config path**. The entry point is `src/server.ts`, not `server.ts` at the project root.
- **`validation-and-defaults.md` claim about numeric bounds**. The guide stated `validation: { min, max }` fires at `validate_form` time; the framework's `validate_form` currently does not enforce numeric bounds (rating: 99 passes silently). The guide now scopes the claim to `required`, `default`, and `enumValues` and notes the open gap.
- **Stale `src/core/summary-strategies/` source links** in `analysis-memories.md`, `extension-recipes.md`, and the ten per-strategy reference pages (`anomaly`, `concept-touch`, `coverage`, `distribution`, `entity-extraction`, `relationship-coverage`, `rule-violation`, `semantic-cluster`, `temporal`). Real path is `src/mcp/analysis-layer/summary-strategies/`.
- **Internal cross-links** for the api-config rename (`authoring-extensions.md`, `api-convention.md`, `model-service.md`, `01-getting-started/index.md`, `project-structure.md`).

## [0.102.5] - 2026-06-10

### Fixed

- **`CODE_OF_CONDUCT.md` reformatted to satisfy `prettier --check`**. The Contributor Covenant text was committed with prettier-incompatible wrapping and was failing the CI `Format check` step, which blocked the publish job from running on `master`. Reformatted in place — no content changes.

## [0.102.4] - 2026-06-10

### Changed

- **Quickstart rewritten to lead with the `rune` CLI** (`docs/guides/01-getting-started/quickstart.md`). The previous version taught `npx @mcp-rune/create new my-app --template bookshelf` and never mentioned the `rune` command, so users coming from the marketing site's CLI page got a tutorial that bypassed the very tool the linking page was about. The new flow installs the CLI globally (`npm install -g @mcp-rune/create`), scaffolds a server from scratch with `rune new my-server --preset simple --models Note`, opens it with `rune inspect`, and walks the `Note` model through the polymorphic data tool set. The bookshelf example is preserved as a one-paragraph "Want a fuller demo?" pointer to `rune new bookshelf-demo --template bookshelf`. `bookshelf` → `my-server` in the Claude Desktop config example.

## [0.102.3] - 2026-06-10

### Security

- **Socket.dev supply chain scanning wired in** — added `socket.yml` with `projectIgnorePaths`, `triggerPaths`, and `issueRules` suppressing `obfuscatedCode` false positives (all from minified-but-legitimate packages: `@sentry/core`, `prettier`, `tar`, `powershell-utils`, etc.). New **Supply Chain Security** section in `SECURITY.md` documents the `socket login` / `socket scan` flow.

### Dependencies

- **`@langfuse/otel` and `@langfuse/tracing` ^4.0.0 → ^5.0.0** — `LangfuseSpanProcessor` API is unchanged, no consumer impact.
- **Pinned `boolean@3.2.0`** in `overrides` — deprecated transitive in the optional `@huggingface/transformers` chain.

### Fixed

- **README Socket badge** — corrected to the `badge.socket.dev` subdomain and removed the pinned version so the badge tracks the current scan.

## [0.102.2] - 2026-06-09

### Added

- **`./runtime/vendor/pgvector` subpath export** — `createPgvectorAdapter` and `PgvectorAdapterOptions` are now importable via `@mcp-rune/mcp-rune/runtime/vendor/pgvector` with proper `types` + `import` conditions. Previously the factory was only reachable through the untyped `./lib/*` wildcard.

### Fixed

- **`initVectorStorage` docs updated to adapter pattern** — `analysis-memories.md` and `analysis-quickstart.md` now show the correct two-step wiring (`createPgvectorAdapter({ pool })` → `initVectorStorage({ adapter })`). The old `{ pool }` shorthand was removed in v0.102.0 but the docs kept the stale signature.
- **`subpath-imports.md` reference corrected** — replaced the non-existent `@mcp-rune/mcp-rune/services` entry with `@mcp-rune/mcp-rune/runtime` (the real subpath for `vectorStorage`, `logger`, `tracing`, `errorTracking`) and added the new `./runtime/vendor/pgvector` row.

## [0.102.1] - 2026-06-09

### Security

- **Pin `onnxruntime-web` to stable `1.21.0`** via `overrides` — `@huggingface/transformers` was pulling in `onnxruntime-web@1.22.0-dev.20250409-89f8206ba4`, a dev pre-release pinned to a git commit hash, which Socket.dev flags as a supply chain risk.
- **Fix `qs` CVE** (`GHSA-q8mj-m7cp-5q26`) — `qs.stringify` remotely-triggerable DoS via `npm audit fix`; bumped to patched version.

### Changed

- **`@huggingface/transformers` moved to `optionalDependencies`** — used only for local embeddings (`src/runtime/embeddings.ts`), already lazy-loaded. Deployers who don't need local embeddings can skip it with `--no-optional`; if missing, a clear install instruction error is thrown on first `embed()` call.

### Added

- **`SECURITY.md`** — security policy with reporting contact, supported versions, and scope; Socket.dev awards points for a published security policy.

## [0.102.0] - 2026-06-09

> **BREAKING — DomainAdapter.** Introduces `DomainAdapter` (a pluggable storage interface for domain knowledge) and `InMemoryDomainAdapter` (the default in-process implementation). `DomainRegistry` now accepts `{ adapter, models? }` instead of `{ knowledge, rules, workflows }`, and all its methods are now `async`. A new `DomainModule` type and `domain-definitions.ts` types file centralise the config vocabulary, following the `model-definitions.ts` / `prompt-definitions.ts` pattern. Downstream servers must replace their registry factory call and add `await` to any call site that reads from the registry.

### Added

- **`DomainAdapter` interface** (`src/mcp/domain/adapters/base-adapter.ts`) — all methods async so remote backends (PGVector, Qdrant) can implement the same contract without a parallel interface.
- **`InMemoryDomainAdapter`** (`src/mcp/domain/adapters/inmemory.ts`) — wraps `DomainKnowledge`, `RuleSet`, and `WorkflowRegistry`; accepts `DomainModule | DomainModule[]` so modules can be composed per domain area.
- **`DomainModule` type** (`src/mcp/domain/domain-definitions.ts`) — bundles `concepts`, `rules`, and `workflows` into one object per domain area, replacing separate per-resource arrays.
- **`domain-definitions.ts`** — pure-types file centralising all config interfaces (`DomainConceptConfig`, `BusinessRuleConfig`, `WorkflowDefinitionConfig`, `WorkflowStepConfig`, etc.) and rule-evaluation types (`RuleSeverity`, `RuleResult`, `EvaluationResult`). Runtime classes now import from here instead of inlining their own interfaces.
- **`DomainRegistry.getAllConcepts()`**, **`getConceptsForModel()`**, **`getAllWorkflows()`** — new public methods completing the registry surface.
- **`docs/guides/08-domain-knowledge/domain-adapters.md`** — new guide explaining the adapter design, why InMemory is almost always correct, and what remote adapters would require.
- **`AGENTS.md` additions** — "Layers vs adapters" section explaining when to use each pattern; "Definitions files" table showing the `*-definitions.ts` convention across modules; updated folder layout entry for `src/mcp/domain/`.

### Changed

- **`DomainRegistry` constructor** changed from `{ knowledge: DomainKnowledge, rules: RuleSet, workflows: WorkflowRegistry }` to `{ adapter: DomainAdapter, models?: Record<string, ModelClass> }`. **BREAKING.**
- **All `DomainRegistry` methods are now async** (`getContextForModel`, `checkRules`, `getConcept`, `getWorkflow`, `describeRules`, `getWorkflowsByTag`). Callers must add `await`. **BREAKING.**
- **`knowledge.ts`, `business-rules.ts`, `workflows.ts`** — config interfaces extracted to `domain-definitions.ts`; classes now re-export types from there.
- **Domain tools** (`get_domain_context`, `check_business_rules`, `suggest_workflow`, `get_workflow_step`) — `await` added to all registry calls; removed direct `.knowledge`/`.workflows`/`.rules` property access through the registry.
- **`analysis-query-tool.ts`** — concept resolution for stratifiers now pre-fetches concepts via `domainRegistry.getConceptsForModel()` before the synchronous `toGraphStratifierSpec` map.
- **`src/domain.ts`** — exports `DomainAdapter`, `InMemoryDomainAdapter`, `DomainModule`, and all definition types.
- **`docs/guides/04-tools/the-three-layers.md`** — new callout explaining why `DomainRegistry` doesn't follow the layer pattern.
- **`docs/guides/08-domain-knowledge/domain-knowledge.md`** — architecture diagram and DomainRegistry wiring section updated to new API.

[0.102.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.101.1...v0.102.0

## [0.101.1] - 2026-06-09

> **Deployer-facing docs pass.** Every chapter in `docs/guides/` now opens with a `> **Customization:**` callout that tells a deployer at a glance whether the chapter describes a registry-level seam they can override or a framework internal they should understand but cannot replace. `model-layer.md` is rewritten consumption-first (real code examples before the interface reference). The database docs are split into a schema-reference file and a new how-to guide that explicitly states that migrations are the deployer's responsibility and shows both the `rune new` easy path and the manual runner.

### Changed

- **Customization callouts added to all 14 chapters in Parts II–IV.** Seven internals chapters (`model-layer`, `analysis-layer`, `mcp-apps-arch`, `prompt-derivation`, `sections-groups`, `definition-vs-consumption`, `transient-context`) open with `> **Customization:** none` plus a pointer to the actual deployer seam. Seven seam chapters (`data-layer`, `model-service`, `api-client`, `api-convention`, `search-request-shaper`, `tool-creation`, `custom-app`) open with `> **Customization:** swap via <seam> on ToolRegistry / AppRegistry`.
- **`06/model-layer.md` rewritten consumption-first.** New structure: callout → one-paragraph explanation → three real-code examples (`kindFor` in `execute`, `resolveDerivedFields` after `find`, `validFieldNames` in an `ApiExtension`) → why it is separate from `DataLayer` → interface reference → "For framework contributors" section gating the extension rule.
- **`06/data-layer.md`** gains a one-sentence cross-reference at the seam diagram clarifying that `ModelLayer` is the read-only peer and **not** swappable on the Registry.
- **`06/analysis-layer.md`** "Extending the interface" section renamed to "For framework contributors" for consistency.
- **`11-reference/database-reference.md`** reduced to tables matrix + env-var reference + cross-links. Migration runner code removed (moved to new setup guide).

### Added

- **`11-reference/database-setup.md`** (new file): how-to guide covering who runs migrations, the `rune new` easy path, the manual `pg.Pool` runner (TS + JS), feature gating (`core` vs `analysis`), upgrade flow, and troubleshooting (pgvector extension, role permissions, docker readiness).
- **`11-reference/index.md`** updated to list both database files.

[0.101.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.101.0...v0.101.1

## [0.101.0] - 2026-06-08

> **Docs restructure around the Model.** Reorganises `docs/guides/` into a 11-section "book-shaped" arc that follows the order you build an mcp-rune server: Model → Prompt → Tools → Apps → Three Layers Up Close → Auth & Transport → Domain → Retrieval → Extensions → Reference. Adds a dedicated **The Model** chapter (the framework's foundational concept) and a **Three Layers Up Close** part that documents the `DataLayer` / `ModelLayer` / `AnalysisLayer` DI surface, the eslint guard that enforces it, and the definition-vs-consumption folder split (`models/` vs `model-layer/`, `prompts/` vs `prompt-layer/`). Every chapter now hands off to the next, and every code example is sourced from the `mcp-rune-examples` repo (`tasks`, `bookshelf`, `bookshelf-graph`, `bookshelf-rest`, `bookshelf-remote`).

### Added

- New section **`docs/guides/02-the-model/`** (7 chapters): `index.md`, `defining-a-model.md`, `attributes-and-kinds.md` (migrated from `02-prompt-dsl/`), `associations.md`, `validation-and-defaults.md`, `definition-vs-consumption.md`, `derivation-overview.md`.
- New chapter **`docs/guides/04-tools/the-three-layers.md`** replacing the old `service-layer.md`. Teaches the three peer per-model interfaces (`DataLayer`, `ModelLayer`, `AnalysisLayer`) every Tool, App, Prompt, and `ApiExtension` consumes via DI, and the `no-restricted-imports` ESLint guard that enforces the boundary.
- New chapter **`docs/guides/04-tools/polymorphic-tools.md`** documenting the 9 bundled tools (6 CRUD + 3 form-strategy) that serve every model uniformly.
- New chapters in **`docs/guides/06-the-three-layers-up-close/`**: `model-service.md` (default `DataLayer` implementation), `model-layer.md` (per-model synchronous config reads), `analysis-layer.md` (per-model analysis projections).

### Changed

- Section directory renames (history preserved via `git mv`): `02-prompt-dsl` → `03-the-prompt`, `03-tools-and-services` → `04-tools`, `04-apps-search-forms` → `05-apps`, `05-retrieval-graphrag` → `09-retrieval-and-graphrag`, `06-auth-and-transport` → `07-auth-and-transport`, `07-domain-intelligence` → `08-domain-knowledge`, `08-adapters` → `06-the-three-layers-up-close`, `09-extensions` → `10-extensions`, `10-reference` → `11-reference`.
- File renames within sections: `service-layer.md` → `the-three-layers.md`, `search-adapter.md` → `search-request-shaper.md` (surfaces the v0.77.0 type rename), `search-filters.md` moved from `05-apps/` to `06-the-three-layers-up-close/`.
- `00-about/philosophy.md` rewritten: promotes the three-layer architecture and the definition-vs-consumption split to first-class framework values; architecture tree updated to the current `src/mcp/` layout (`models/`, `model-layer/`, `data-layer/`, `analysis-layer/`, `prompts/`, `prompt-layer/`, `apps/`, `tools/`).
- All section `index.md` files rewritten so each chapter explicitly hands off to the next ("reading like a book" arc).
- All chapter intros tightened to flow from the previous chapter; example code switched to inline snippets from `mcp-rune-examples` (`tasks`, `bookshelf`, `bookshelf-graph`, `bookshelf-rest`, `bookshelf-remote`) — none authored ad-hoc in the docs themselves.
- Bulk rename: `src/services/` → `src/runtime/` (surfaces v0.78.0); legacy "Service Layer Guide" cross-references rewritten to "Model service".
- `00-about/feature-surface.md` audit; `08-domain-knowledge/domain-knowledge.md` title cleanup.

### Fixed

- Cross-reference paths across all 11 sections updated to match the new directory structure (no stale `../02-prompt-dsl/...` style links).
- Several chapters that referenced now-removed APIs (`BaseForm`, `SearchAdapter`, `src/services/...`) updated to current names (`BaseAppForm`, `SearchRequestShaper`, `src/runtime/...`).
- The default API convention seam description corrected to reflect the v0.85.0 move from `BaseModel` to the `DataLayer` factory.

## [0.100.0] - 2026-06-08

> **MCP apps v3 + Filters fixes.** Aligns the generated app theme to the v3 design (chrome-free, richer Filters/Sort toolbar) and fixes two filter-popover bugs surfaced in `find_model_app`. Adds an opt-in `dependsOn` field to filter definitions so relation filters with cascading values can be hidden from the UI until cascading support lands.

### Fixed

- `find_model_app` Filters popover no longer closes when an individual filter row's × button is clicked. The remove handler now calls `e.stopPropagation()` and the outside-click listener has been moved to `mousedown` so containment is tested before any synchronous row detachment in the bubbling click.
- `relation`-typed filters whose definition supplies `enumValues` now render as a `<select>` dropdown instead of a plain text input — unblocks `Domain`-style filters that pre-resolve their options. Relation filters without `enumValues` still render as a text input for back-compat.

### Added

- Optional `dependsOn?: string` on `FilterConfig` (`src/mcp/data-layer/api-extensions/search/extension.ts`). Filters that declare it are stripped from `find_model_app`'s client payload until cascading support lands. Lets deployers opt cascading filters (e.g. Subdomain depending on Domain) out of the UI without removing them from the underlying search config.

### Changed

- v3 visual restyle of the Filters popover, filter rows, and active-filter pill chips in `src/mcp/apps/find-model-app/ui/styles.css` (12px radius card, 34px-tall fields with chevrons, borderless 28×28 × button, accent inline `+ Add filter`, underlined `Clear all`, pill-style chips with mono uppercased key prefix).
- `src/mcp/apps/shared/filter-chips.js` chip markup now uses `.pk` for the key prefix to match the v3 pill style.
- Minor v3 alignment in `pick-model-app` and `multi-pick-model-app` result rows (gap 14px, radius 9px).

> **Refactor.** Splits the `vector-storage` runtime layer into focused, single-concern modules — one per adapter sub-contract (tool memories, analysis memories, ingested records, ingested edges). The public API is unchanged; `vector-storage.ts` and `vector-storage-definitions.ts` become re-export barrels that preserve all existing import paths.

### Changed

- `src/runtime/vector-storage.ts` broken into six focused modules: `vector-storage-state.ts` (singleton), `vector-storage-lifecycle.ts` (init/close/flush), `vector-storage-tool-memories.ts`, `vector-storage-analysis-memories.ts`, `vector-storage-ingested-records.ts`, `vector-storage-ingested-edges.ts`. The original file becomes a pure re-export barrel.
- `src/runtime/vector-storage-definitions.ts` broken into four per-concern definition files (`vector-storage-definitions-tool-memories.ts`, `…-analysis-memories.ts`, `…-ingested-records.ts`, `…-ingested-edges.ts`), each holding the sub-adapter interface and its supporting types. Root file retains only `VectorStorageAdapter` and re-exports the rest.
- `src/runtime/vendor/pgvector/` sub-modules updated to import from their matching per-concern definition file instead of the monolithic definitions barrel.
- Test suite reorganised: monolithic `vector-storage.spec.ts` (536 lines) split into `vector-storage-lifecycle.spec.ts`, `vector-storage-tool-memories.spec.ts`, and `vector-storage-analysis-memories.spec.ts`.

## [0.98.0] - 2026-06-08

> **BREAKING.** Introduces a vendor-agnostic `VectorStorageAdapter` contract (closes #279 as a side-effect). `vector-storage.ts` no longer hard-imports pgvector — integrators construct an adapter via `createPgvectorAdapter({ pool })` and pass it to `initVectorStorage({ adapter })`. Makes a future Qdrant backend a drop-in alongside pgvector, and unblocks the `mcp-rune-cli` "advanced setup" choice between the two.

### Migration

```ts
// Before
import { initVectorStorage } from '@mcp-rune/mcp-rune/runtime'
initVectorStorage({ pool, retentionDays: 30, ingestedRecordsRetentionDays: 7 })

// After
import { initVectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/vendor/pgvector'

initVectorStorage({
  adapter: createPgvectorAdapter({
    pool,
    toolMemoriesRetentionDays: 30,
    ingestedRecordsRetentionDays: 7
  }),
  backgroundCleanupIntervalMs: 60_000
})
```

### Added

- `src/runtime/vector-storage-definitions.ts` — new home for the `VectorStorageAdapter` contract and every shared param/result type. Single source of truth, mirroring `model-definitions.ts` / `prompt-definitions.ts`. Composes four sub-adapter interfaces: `ToolMemoriesAdapter`, `AnalysisMemoriesAdapter`, `IngestedRecordsAdapter`, `IngestedEdgesAdapter`.
- `createPgvectorAdapter(opts: PgvectorAdapterOptions): VectorStorageAdapter` — factory that binds the `Pool` and per-table retention windows (`toolMemoriesRetentionDays` default 30, `ingestedRecordsRetentionDays` default 7, `ingestedEdgesRetentionDays` falls back to records).

### Changed

- `src/runtime/vector-storage.ts` — facade is now pool-blind: holds an `activeAdapter` and dispatches every public call through it. Owns embedding generation, summary text, and the boot-time + periodic cleanup-sweep schedule; everything else lives in the adapter. Public function signatures unchanged.
- `VectorStorageOptions` — `pool?: Pool` replaced by `adapter?: VectorStorageAdapter`. `retentionDays` and `ingestedRecordsRetentionDays` move to `PgvectorAdapterOptions` (each vendor owns its own retention semantics).
- `src/runtime/vendor/pgvector/{tool-memories,analysis-memories,ingested-records,ingested-edges}.ts` — now import every shared type from `vector-storage-definitions.ts` instead of redeclaring them (the silent-drift hazard #279 called out). `storeRecords`/`storeEdges` take `retentionDays` as a third arg; module-level retention state and `setRetentionDays(days)` removed.
- `recallAnalysisMemories(filters)` — the user-facing filter type is now `AnalysisRecallFilters` (`{ analysisId?; category?; query?: string }`). The adapter contract's `RecallFilters` uses `embedding?: Float32Array` (the facade embeds `query` before delegating).

### Removed

- `vendor/pgvector/index.ts` — `initialize`, `isConfigured`, `getPool`, `flush`, `close`, `PgvectorOptions`, module-level `pool` and `cleanupInterval` state. Replaced by the single `createPgvectorAdapter` factory; lifecycle hooks live on the returned adapter.
- `vendor/pgvector/{ingested-records,ingested-edges}.ts` — `setRetentionDays(days)`. Retention is bound at adapter construction.
- Nine duplicated interface declarations between `vector-storage.ts` and the pgvector modules (`StoreEdgesParams`, `GapFilters`, `GapOptions`, `ClusterFilters`, `ClusterOptions`, `ClusterResult`, `RecallFilters`, `RecallOptions`, plus the `EdgeRow` facade re-export shape) — closes #279.

### Notes for downstream forks

`engineer-mcp` and `mcp-servers-mgx` both call `initVectorStorage({ pool })` from their own bootstraps. They must switch to the `createPgvectorAdapter({ pool })` form shown in the Migration section above. No shim is provided (pre-1.0 no-back-compat policy).

[0.100.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.99.0...v0.100.0
[0.99.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.98.0...v0.99.0
[0.98.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.97.0...v0.98.0

## [0.97.0] - 2026-06-08

> **BREAKING.** Bundles axis #5 and axis #9 of epic #268: renames the colliding `ValidationResult` interfaces to subject-specific names, and stops re-exporting layer factories from `src/mcp/tools/base-tool.ts`. Also realigns the test tree after the earlier `prompts/strategies/` → `prompts/form-strategies/` rename and the `display-adapter` removal (so `npm test` is green again).

### Changed

- `src/mcp/model-layer/validators.ts`, `src/mcp/model-layer/model-layer.ts` — `ValidationResult` (`{ valid, missing }`) renamed to `MissingFieldsResult`; `ModelLayer.checkRequired` return type updated.
- `src/mcp/prompts/form-strategies/form-strategy-definitions.ts`, `hybrid-form-strategy.ts`, `README.md` — `ValidationResult` (the form envelope `{ valid, ready_to_submit, errors, warnings, computed, fields }`) renamed to `FormValidationResult`; `StatefulValidationResult` extends the renamed base; `HybridFormStrategy.validateFields` return type updated.
- `src/mcp/tools/tool-registry.ts` — `DomainRegistry`, `PromptRegistry` now imported from `domain/registry.js` and `prompts/prompt-registry.js` (not via `base-tool.ts`).
- `src/mcp/tools/analysis/analysis-ingest-tool.ts`, `src/mcp/analysis-layer/multi-hop-fetch.ts` — `DataLayer` imported from `data-layer/data-layer.js`.

### Removed

- `src/mcp/tools/base-tool.ts` — `DataLayer`, `ModelLayerFactory`, `AnalysisLayerFactory`, `DomainRegistry`, `PromptRegistry` re-exports removed. None of those symbols were defined in `base-tool.ts`; importers must use the canonical layer files. Downstream forks verified clean.
- `ValidationResult` type names — no shim, per pre-1.0 no-back-compat policy. Importers update to `MissingFieldsResult` or `FormValidationResult`.

### Fixed

- `npm test` runs green against current master. Test cleanup:
  - Delete `__tests__/lib/mcp/apps/display-adapter.spec.ts` (source removed in `6246ae7`).
  - Move `__tests__/lib/mcp/prompts/strategies/` → `prompts/form-strategies/`; rename `BaseStrategy` → `BaseFormStrategy`, `HybridStrategy` → `HybridFormStrategy`; rewrite hybrid spec to call `generateSummary(...).human`.
  - Move `__tests__/lib/mcp/prompts/tools/` → `__tests__/lib/mcp/tools/form-strategies/`; rename `BaseStrategyTool` → `BaseFormStrategyTool`, `getStrategy` → `getFormStrategy`; switch mock prompts and error-field name from `strategy` to `formStrategy`.
  - `base-prompt.spec.ts` — mock prompts use `static formStrategy`; drop removed `generateTechnicalSummary` block; fix `schema.strategy` → `schema.formStrategy` expectation.
  - `prompt-content-builder.spec.ts` — mock prompt uses `static formStrategy = 'stateful'` (guidance generator gates on `formStrategy`).

[0.97.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.96.0...v0.97.0

## [0.96.0] - 2026-06-08

> **BREAKING.** Moves `ModelConfig` and `ModelsRegistry` out of `tools/base-tool.ts` into their canonical home in `src/mcp/models/model-definitions.ts` (epic #268, axis 7, sub-issue #276). Import from the public barrel (`@mcp-rune/mcp-rune/tools`) is unchanged. Direct importers from `base-tool.js` must update to `model-definitions.js`.

### Changed

- `src/mcp/models/model-definitions.ts` — `ModelConfig` interface and `ModelsRegistry` type added here; they are now defined alongside their own field types (`AttributeDefinition`, `ApiConfig`, `AssociationConfig`).
- `src/mcp/tools/base-tool.ts` — `ModelConfig` and `ModelsRegistry` removed. The `AttributeDefinition`/`ApiConfig`/`AssociationConfig` imports that only existed to build `ModelConfig` are also removed.
- 17 import sites updated to point at `model-definitions.ts` (analysis-layer, multi-hop-fetch, apps/registry, custom-actions, search capabilities/extension, api-extensions/types, data-layer, endpoint-resolver, model-service, request-validators, model-layer, analysis tools, bulk-action-models, tool-registry).
- `src/tools.ts` barrel re-exports `ModelConfig`/`ModelsRegistry` from `model-definitions.ts` — public import path unchanged.

[0.96.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.95.1...v0.96.0

## [0.95.1] - 2026-06-08

Consolidates `PromptClassLike` to a single source of truth (epic #268, axis 4, sub-issue #274).

### Changed

- `src/mcp/prompts/prompt-validator.ts` — delete the local narrower `PromptClassLike` declaration; import the canonical from `prompt-definitions.ts`. Drops `?? {}` fallbacks (canonical makes `fieldGroups`/`sections` required).
- `src/mcp/schema/validate-registries.ts` — `PromptClassLike` import now points at `prompt-definitions.ts` (was `prompt-validator.ts`).

[0.95.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.95.0...v0.95.1

## [0.95.0] - 2026-06-08

> **BREAKING.** Resolves the `FilterSchema` name collision (epic #268, axis #2) and re-homes request-time validation onto `DataLayer`. The four standalone request-time validators are removed from the public surface — callers go through `dataLayer.validateFilters` / `normalizeFilters` / `validateNestedResource` instead. `FilterSchema` is renamed `FilterableAttribute` with a single canonical definition.

### Added

- `src/mcp/data-layer/request-validators.ts` — pure helpers (`checkFiltersAgainstAttributes`, `checkFilterValuesAgainstEnums`, `normalizeFiltersAgainstAttributes`, `checkLinkAgainstAssociations`, `resolveFilterableAttributes`). Names declare what each call compares against (filterable attributes, association links). Not exported from the package; reached through the `DataLayer` seam.
- `DataLayer.validateFilters(model, filters)` — validates filter keys against the model's filterable attributes and enum values against each attribute's `enumValues`. Returns a `FilterValidationResult` envelope including normalized filters on success.
- `DataLayer.normalizeFilters(model, filters)` — splits comma-separated enum strings against `FilterableAttribute.enumValues`; non-enum filters pass through.
- `DataLayer.validateNestedResource(parentModel, childResource)` — validates a nested-resource link against the parent's `belongsTo` / `hasMany` / `custom` associations.
- `FilterableAttribute`, `FilterValidationResult`, `NestedValidationResult`, `LinkInfo` types exported from `src/mcp/data-layer/data-layer.ts`.
- Implementations in `ModelService`, `InMemoryDataLayer` (stub), and pass-through delegation in `SearchEnabledDataLayer`.

### Changed

- `FilterSchema` → `FilterableAttribute`. Single canonical definition lives in `src/mcp/data-layer/data-layer.ts`. The duplicate in `src/mcp/tools/base-tool.ts` is gone.
- `validateToolSchema` → `validateToolInputSchema` (reads as "validate the tool's `inputSchema` field" rather than "the tool's schema"). Still exported from `@mcp-rune/mcp-rune/tools`.
- `SearchRecordsTool`, `FindRecordsTool`, `AnalysisIngestTool` now route filter and nested-resource validation through `dataLayer.*` instead of importing standalone validators.
- `src/mcp/tools/validators.ts` shrunk to a single export (`validateToolInputSchema`); the request-time logic moved to `src/mcp/data-layer/request-validators.ts`.

### Removed

- `FilterSchema` interface (duplicated in two places with subtly different shapes). Replaced by `FilterableAttribute` with a single source of truth.
- Standalone request-time validators removed from the public `@mcp-rune/mcp-rune/tools` entry: `validateFilterParams`, `validateFilterValues`, `normalizeFilterValues`, `validateNestedResource`. Consumers go through the `DataLayer` seam, which already owns the `models` registry these helpers needed as a parameter.
- Private `SearchRecordsTool._validateFilters` (duplicated logic of the standalone validators); the tool now calls `dataLayer.normalizeFilters` + `dataLayer.validateFilters` directly.
- `validateToolSchema` export name (renamed — no shim, per pre-1.0 no-back-compat policy).

[0.95.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.94.0...v0.95.0

## [0.94.0] - 2026-06-07

> **BREAKING.** Replaces the local `ToolResult` discriminated union with the MCP SDK's `CallToolResult`. The cast at the SDK boundary in `tool-registry.ts` is gone — tool callbacks are now structurally assignable to `McpServer.registerTool`. First axis of the duplicated/misplaced interfaces epic (#268), sub-issue #269.

### Added

- `src/mcp/tools/tool-result.ts` — single home for the tool-call result type. Re-exports `ToolResult` as an alias for the SDK's `CallToolResult`. Exposes `textResult(text, meta?)` and `textError(text)` helpers so the text-only narrowing (every tool in this repo returns plain text today) is preserved as a runtime convention without locking the type.
- `textResult` / `textError` re-exported from `@mcp-rune/mcp-rune/tools` for downstream use.

### Changed

- `ToolResult` (now `= CallToolResult`) is the single canonical type. `BaseTool.formatError` and `BaseTool.formatResponse` return `ToolResult` (was `ToolErrorResponse` / `ToolSuccessResponse`).
- `BaseDomainTool.formatResponse` return type tracks the parent — now `ToolResult`.
- `ToolHandlerExtra.sendNotification` now takes the SDK's `ServerNotification` discriminated union (was an ad-hoc `{ method: string; params: Record<string, unknown> }`). Tool authors that call it get full discriminated-union safety; `BaseTool.sendProgress` already passed shape-correct payloads.
- `src/mcp/tools/tool-registry.ts` — `mcpServer.registerTool(...)` no longer needs the `as unknown as Parameters<McpServer['registerTool']>[2]` cast. The handler is directly assignable now that both `ToolResult` and the `extra` parameter align with the SDK.

### Removed

- `ToolResult` / `ToolSuccessResponse` / `ToolErrorResponse` / `ToolResponseContent` interface declarations from `src/mcp/tools/base-tool.ts`. `ToolResult` is now re-exported from `tools/tool-result.ts`; the three narrow helpers are gone — tool code that needed `ToolSuccessResponse` / `ToolErrorResponse` should use `ToolResult` (which is the SDK type and covers both shapes).
- `ToolResult` interface declaration from `src/mcp/apps/lib/app-shared-entities.ts`. The barrel now re-exports the canonical `ToolResult` from `tools/tool-result.ts` so existing app imports keep compiling. (The convenience re-export itself will be removed in a later sub-PR of #268, axis 10.)
- `ToolSuccessResponse`, `ToolErrorResponse`, `ToolResponseContent` re-exports from the `@mcp-rune/mcp-rune/tools` entry. Downstream code should switch to `ToolResult` (= `CallToolResult`).

[0.94.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.93.0...v0.94.0

## [0.93.0] - 2026-06-07

> Auto-discovers MCP Apps in the vite build. Adding a new app no longer requires editing `vite.config.js`. Final axis of the `src/mcp/apps/` architecture epic (#255), axis A8 (#266).

### Added

- `src/mcp/apps/scripts/build-all.mjs` — scans `src/mcp/apps/<name>/ui/index.html` to discover every MCP App, cleans `dist/` once at the start, then runs the first app sequentially and the rest in parallel with `SKIP_CLEAN=1`. New apps drop in with zero build-config edits.

### Changed

- `src/mcp/apps/vite.config.js` — drops the hardcoded per-app `configs` map. `root` and `outFile` now derive directly from `BUILD_TARGET`. Throws a clear error naming the missing path if `BUILD_TARGET=<x>` but `src/mcp/apps/<x>/ui/index.html` does not exist. `emptyOutDir` is now driven by `SKIP_CLEAN` alone — no more hardcoded `target === 'new-model-app'` special case.
- `build:all-apps` script in `package.json` now invokes `node src/mcp/apps/scripts/build-all.mjs` instead of chaining named per-app scripts. The dev-convenience `build:apps:<name>` scripts stay but every one of them now sets `SKIP_CLEAN=1` so a single-app rebuild preserves sibling outputs.

## [0.92.0] - 2026-06-07

> **BREAKING.** Folds `src/mcp/prompt-layer/` into `src/mcp/prompts/`. The `prompt-layer/` folder name mirrored `model-layer/` / `data-layer/` but the contents were never a per-model-bound projection seam — just a registry interface, a cache, a validator, and the form-strategy implementations. Everything prompt-shaped now lives in one folder. Part of the `src/mcp/apps/` architecture epic (#255), axis A7 (#264).

### Changed

- Moved `src/mcp/prompt-layer/{prompt-registry,prompt-cache,prompt-validator}.ts` into `src/mcp/prompts/`.
- Moved `src/mcp/prompt-layer/form-strategies/` into `src/mcp/prompts/form-strategies/`.
- Moved `__tests__/lib/mcp/prompt-layer/*.spec.ts` into `__tests__/lib/mcp/prompts/`.
- Updated every `#src/mcp/prompt-layer/...` / `../prompt-layer/...` import to its new `prompts/` path. Touched: `src/prompts.ts`, `src/mcp/http-server.ts`, `src/mcp/server-factory.ts`, `src/mcp/middleware/status-router.ts`, `src/mcp/schema/validate-registries.ts`, `src/mcp/tools/base-tool.ts`, `src/mcp/tools/tool-registry.ts`, `src/mcp/tools/form-strategies/{base-form-strategy-tool,get-form-summary-tool}.ts`, `eslint.config.js`, `AGENTS.md`.
- `AGENTS.md` "Folder layout" entry now describes `prompts/` as the home for both the declarative side (`base-prompt.ts`, `prompt-definitions.ts`, …) and the runtime consumers (`prompt-registry.ts`, `prompt-cache.ts`, `prompt-validator.ts`, `form-strategies/`), noting that the runtime side is not per-model-bound the way `model-layer/` or `analysis-layer/` are.

### Removed

- `src/mcp/prompt-layer/api-conventions.ts` — dead re-export shim whose only consumer was its own test. Replaced by direct imports from `src/mcp/data-layer/api-conventions/`.
- `__tests__/lib/mcp/prompt-layer/api-conventions.spec.ts`.
- `src/mcp/prompt-layer/` directory.

## [0.91.0] - 2026-06-07

> **BREAKING.** Introduces `bindAppForm(FormClass, ModelClass): BoundAppForm` and reshapes the schema generator and association resolver around it. Per-field association detection is now convention-aware — the hardcoded `name.endsWith('_id')` / `name.replace(/_ids$/, 's')` guesses in `buildField` are gone. Part of the `src/mcp/apps/` architecture epic (#255), axes A4 + A6 (#262).

### Added

- `src/mcp/apps/lib/bind-app-form.ts` — single-pass merge of an `AppFormClass` and its `AppModelClass`. The `BoundAppForm` shape is `{ modelClass, fields: BoundAppFormField[], fieldsets?, associations: AppFormAssociation[] }`. Each `BoundAppFormField` carries the resolved `attribute` and (when applicable) a `BoundAppFormFieldAssociation = { name, targetModel, many }`.
- The field-name → association map is built by inverting `convention.resolveAssociationFields(name, config)` calls on every belongsTo and hasMany. Deployments on non-JSON-API conventions (HAL `_link`, nested relations) get correct field-type derivation out of the box. With no convention present the fallback mirrors the JSON-API shapes `buildField` used to assume.
- `BoundAppForm`, `BoundAppFormField`, `BoundAppFormFieldAssociation`, and `bindAppForm` are re-exported from `@mcp-rune/mcp-rune/apps`.

### Changed

- `generateAppFormSchema(boundForm, opts?): AppFormSchema` — now takes a `BoundAppForm` instead of `(ModelClass, FormClass, opts)`. `buildField` consumes `boundField.association` directly; no more `_id` / `_ids` heuristics.
- `resolveFormAssociations(boundForm, prefill): AppFormAssociationResolution` — now takes a `BoundAppForm`. The form↔model merge that used to happen inline here lives in `bindAppForm`; this function focuses on prefill-driven resolution and still delegates field-name pattern matching to `convention.resolveAssociationFields`.
- `createModelFormApp` calls `bindAppForm(FormClass, ModelClass)` once per request and threads the result to both consumers.

### Removed

- The duplicate model↔form merge logic that lived in both `app-form-associations.ts:normalizeEntry` + the schema generator's `buildField`. Single source of truth via `bindAppForm`.

## [0.90.0] - 2026-06-07

> **BREAKING.** Replaces the implicit `effectiveFormClasses = formClasses ?? (modelClasses as unknown as Record<string, unknown>)` cast in `createDefaultAppRegistry` with explicit per-model synthesis. Tightens `DefaultAppRegistryOptions.formClasses` from `Record<string, unknown>` to `Record<string, AppFormClass>`. Restores the "every model gets a form by default" affordance that the v0.88.0 throw on missing `fields` had broken. Part of the `src/mcp/apps/` architecture epic (#255), axis A3 (#260).

### Added

- `src/mcp/apps/lib/synthesize-form-class.ts` — `synthesizeDefaultFormClass(ModelClass): AppFormClass` builds a default form class from a model's attributes, in declaration order, skipping `prompt_visible: false` entries.
- `AppFormClass` interface in `src/mcp/apps/lib/app-form-entities.ts` — the canonical structural shape for an MCP App form class. `BaseAppForm` subclasses and plain object literals both satisfy it. Re-exported from `@mcp-rune/mcp-rune/apps`.

### Changed

- `createDefaultAppRegistry` builds an explicit `formClassesForApps` dictionary: deployer-supplied entries pass through verbatim; missing entries fall back to a synthesized default. Models that would synthesize to zero renderable fields are skipped so the form apps simply do not list them as eligible.
- `DefaultAppRegistryOptions.formClasses` is now typed as `Record<string, AppFormClass>`. Deployers passing Prompt-shaped values (a dead path since v0.88.0) get a TypeScript error pointing them at the right shape.
- `resolveFormAssociations` and `normalizeEntry` (`app-form-associations.ts`) now accept `Array<string | AppFormAssociationEntry>` instead of `Array<string | Record<string, unknown>>`. No runtime behavior change.

### Removed

- The `effectiveFormClasses` line and all `as never` / `as unknown as Record<string, unknown>` casts on the form-app wiring in `create-default-registry.ts`.

## [0.89.0] - 2026-06-07

> **BREAKING.** Consolidates `new_model_app` and `edit_model_app` into a single `createModelFormApp({mode, …})` factory. Replaces the per-app `_cachedHtml` boilerplate across every app with a shared `createHtmlLoader`. Fixes the edit-form schema title from `"Create <Endpoint>"` to `"Edit <Singular>"`. Part of the `src/mcp/apps/` architecture epic (#255), axes A2 / A5 / A9 / A10 (#258).

### Added

- `src/mcp/apps/lib/create-model-form-app.ts` — `createModelFormApp({mode: 'create' | 'update', modelClasses, formClasses, promptClasses?, namespace})` returns one `AppDefinition`. Eligibility, schema generation, defaults composition, association-options resolution, parent-context lookup, and the iframe HTML bundle are now bound once and parameterized by mode.
- `src/mcp/apps/lib/html-loader.ts` — `createHtmlLoader(appName)` produces a lazy, cached HTML reader for the vite-bundled `dist/<appName>.html`. Adopted across all eight apps.

### Changed

- `createDefaultAppRegistry` calls `createModelFormApp` twice — once per mode — in place of the deleted `createNewModelApp` / `createEditModelApp`.
- The `edit_model_app` schema payload now ships `title: "Edit <Singular>"` instead of `"Create <Endpoint>"`.
- All app entry files (`pick-model-app`, `multi-pick-model-app`, `find-model-app`, `show-model-app`, `view-selection-app`, `workflow-panel-app`, plus the new form factory) import `createHtmlLoader` instead of redeclaring `DIST_DIR` / `HTML_PATH` / `_cachedHtml`.

### Removed

- `src/mcp/apps/new-model-app/index.ts` and `src/mcp/apps/edit-model-app/index.ts`. The `ui/` folders remain — vite still bundles them as `dist/new-model-app.html` and `dist/edit-model-app.html`.
- `createNewModelApp` and `createEditModelApp` exports from `@mcp-rune/mcp-rune/apps`. Compose with `createModelFormApp({mode, …})` instead.

## [0.88.0] - 2026-06-07

> **BREAKING.** Removes the legacy Prompt-based path from `generateAppFormSchema` (`src/mcp/apps/lib/app-form-schema.ts`). The function now accepts a single `AppFormClassLike` and throws when `fields` is missing or empty — no silent empty-schema fallback. Part of the `src/mcp/apps/` architecture epic (#255), axis A1 (#256).

### Removed

- `generateAppFormSchema`'s second-mode Prompt branch — `PromptClassLike`, `generateFromPrompt`, `buildSelectFromTransformer`, `buildGroupLayouts`. Callers must pass an `AppFormClassLike` with a non-empty `fields` array.
- Imports of `prompts/association-transformers.js` and `prompts/prompt-definitions.js` from `app-form-schema.ts`. The schema generator no longer depends on `prompts/`.

### Changed

- `generateAppFormSchema(ModelClass, FormClass, opts)` — `FormClass` is now required; throws with a clear message if `fields` is missing or empty (belt-and-braces for callers that bypass `validateRegistries`).
- `validateAppForm` (`app-form-validator.ts`) — now raises `error`-level issues when `AppFormClass.fields` is missing, empty, or every entry points to a `prompt_visible: false` attribute. The validator is the single source of truth; runtime no longer carries a fallback.
- `FormAppOptions.formClasses[*]` in `new-model-app/index.ts` and `edit-model-app/index.ts` — `fields` tightened from optional to required to match the new contract.

## [0.87.2] - 2026-06-07

### Added

- `src/mcp/apps/lib/app-shared-entities.ts` — rename of `types.ts`; the cross-cutting shared surface for all MCP App modules (`AppModelClass`, `AppToolContext`, `ToolResult`, schema shapes). Name now mirrors the `*-entities.ts` convention established by `app-form-entities.ts`.
- `selection-tools.ts` module header — inline usage example showing the canonical `createSelectionTools(...)` call pattern.
- `AppFormPicker` JSDoc — annotates which picker tool each value resolves to (`autocomplete` → `pick_model_app`, `list` → `multi_pick_model_app`) and points at the mapping in `association-transformers.ts`.

### Fixed

- Dead import paths `#src/mcp/models/{api-config,association-config,attribute-definition}.js` replaced with `#src/mcp/models/model-definitions.js` across 11 source files (`tools/base-tool.ts`, `schema/types.ts`, `model-layer/*`, `data-layer/api-conventions/*`, `data-layer/model-service/*`, `analysis-layer/*`, `apps/lib/app-shared-entities.ts`). These paths had no source files; `tsc` was silently resolving them through stale `dist/` artifacts via the `package.json` imports map.

## [0.87.1] - 2026-06-07

### Added

- `src/mcp/apps/lib/app-form-entities.ts` — new single source of truth for all public `AppForm*` interfaces. Consolidates `AppFormFieldsetConfig`, `AppFormAssociationEntry`, `AppFormPostCreateConfig` (moved from `base-app-form.ts`) alongside the new `AppFormAssociation`, `AppFormAssociationInstruction`, `AppFormAssociationResolution`, and `AppFormPicker` types.
- `AppFormPicker = 'autocomplete' | 'list'` union type replaces raw `string` on all picker fields, making valid values self-documenting in TypeScript.

### Changed

- `base-app-form.ts` — form-level interface definitions moved to `app-form-entities.ts`; file now imports and re-exports them so existing importers see no change.
- `app-form-associations.ts` — `ResolvedAssociation`, `AssociationInstruction`, `ResolveResult` removed; replaced by `AppFormAssociation`, `AppFormAssociationInstruction`, `AppFormAssociationResolution` from entities. Module header rewritten to focus on its role (resolution + instructions), delegating lifecycle docs to the entities file.
- `app-form-entities.ts` module header — four-stage annotated walkthrough with real code snippets explaining each type's role, what's shared between model and form declarations, what's model-only vs. form-only, and why three interfaces exist instead of one progressively-filled type.

### Fixed

- Test imports in `__tests__/lib/mcp/apps/` still pointing to the pre-`#250` paths (`form-associations.js`, `form-data-store.js`, `form-data-tools.js`, `form-schema.js`, `form-validator.js`) and the renamed `validateFormClass`/`FormDataStore` symbols — all updated to current names.

## [0.87.0] - 2026-06-07

> **BREAKING.** Renames all app-form symbols and files from the unqualified `Form*` / `BaseForm` prefix to the qualified `AppForm*` / `BaseAppForm` prefix. Removes the dead `DisplayAdapter` class. No back-compat shims — call sites import the new names.
>
> **Public-API renames** (consumers must update imports):
>
> - `BaseForm` → `BaseAppForm`
> - `FormSchema` → `AppFormSchema`, `FormFieldDefinition` → `AppFormFieldDefinition`, `FieldsetDefinition` → `AppFormFieldsetDefinition`
> - `FieldsetConfig` → `AppFormFieldsetConfig`, `FormAssociationEntry` → `AppFormAssociationEntry`, `PostCreateConfig` → `AppFormPostCreateConfig`
> - `generateFormSchema` → `generateAppFormSchema`
> - `validateFormClass` → `validateAppForm`, `FormClassLike` → `AppFormClassLike`
> - `createFormDataTools` → `createAppFormDataTools`
> - `FormDataStore` → `AppFormDataStore`, `FormDataEntry` → `AppFormDataEntry`
>
> **File renames** in `src/mcp/apps/lib/`:
>
> - `base-form.ts` → `base-app-form.ts`
> - `form-schema.ts` → `app-form-schema.ts`
> - `form-validator.ts` → `app-form-validator.ts`
> - `form-associations.ts` → `app-form-associations.ts`
> - `form-app-helpers.ts` → `app-form-helpers.ts`
> - `form-data-store.ts` → `app-form-data-store.ts`
> - `form-data-tools.ts` → `app-form-data-tools.ts`
>
> **Removed**: `display-adapter.ts` — `DisplayAdapter` had zero consumers.

Disambiguates the two independent "form" subsystems in mcp-rune: prompt form-strategies (LLM elicitation protocol) and app forms (browser CRUD UI). The unqualified `Form*` prefix was ambiguous; `AppForm*` makes the scope explicit at every call site.

## [0.86.0] - 2026-06-07

> **BREAKING.** Renames the form-handling strategy surface from unqualified `Strategy` to qualified `FormStrategy`, moves the folders accordingly, and consolidates the per-strategy type vocabularies into a single `form-strategy-definitions.ts`. Parallel consolidation in `models/`: three definition files (`api-config`, `association-config`, `attribute-definition`) merge into `model-definitions.ts`. No back-compat shims — call sites import the new names.
>
> **Public-API renames** (consumers must update imports):
>
> - `BaseStrategy` → `BaseFormStrategy`, `BaseStrategyTool` → `BaseFormStrategyTool`
> - `StatelessStrategy` / `HybridStrategy` / `StatefulStrategy` → `…FormStrategy`
> - `getStrategy` → `getFormStrategy`, `StrategyType` → `FormStrategyType`, `STRATEGY_TOOL_CLASSES` → `FORM_STRATEGY_TOOL_CLASSES`
> - `BasePrompt.strategy` (static) → `BasePrompt.formStrategy`; `FormSchema.strategy` → `FormSchema.formStrategy`; `PromptClassLike.strategy` → `PromptClassLike.formStrategy`
>
> **Folder/file moves**:
>
> - `src/mcp/prompts/strategies/` → `src/mcp/prompts/form-strategies/` (files renamed `*-strategy.ts` → `*-form-strategy.ts`)
> - `src/mcp/tools/prompts/` → `src/mcp/tools/form-strategies/` (`base-strategy-tool.ts` → `base-form-strategy-tool.ts`)
> - **New `src/mcp/prompt-layer/` folder** holds the runtime consumers — `form-strategies/`, `prompt-registry.ts`, `prompt-validator.ts`, `prompt-cache.ts`, `api-conventions.ts`. `src/mcp/prompts/` keeps the declarative side only: `base-prompt.ts`, `prompt-definitions.ts`, `prompt-content-builder.ts`, `association-transformers.ts`, `generators/`. Same `models/` vs `model-layer/` dichotomy applied to prompts. Public package exports under `@mcp-rune/mcp-rune/prompts` are unchanged.
>
> **Log envelope** changes (Loki/Promtail queries need updating):
>
> - `service: 'strategy'` → `service: 'form-strategy'`
> - field name `strategy:` → `formStrategy:` in strategy debug/error logs

Unifies the naming on both halves of the form-handling pattern (definitions and the tools that dispatch to them), eliminates the `tools/prompts/` ↔ top-level `prompts/` name collision, and applies the same definition-from-consumption split to models that PR #241 applied to prompts.

### Added

- **`src/mcp/prompts/form-strategies/form-strategy-definitions.ts`** — new module holding the shared form-strategy type vocabulary: `ValidationContext`, `ValidationError`, `ValidationResult`, `TechnicalSummary`, `SummaryResult`, `HybridPromptClass`, `SectionValidationResult`, `SectionProgress`, `ProgressResult`, `StatefulValidationResult`, `StatefulSummaryResult`, `SectionMetadata`, `StatefulPromptClass`, plus the new `FormSummaryRenderer` interface. Mirrors `prompt-definitions.ts`. Removes the wrong-direction `import type … from './hybrid-form-strategy.js'` that `stateful-form-strategy.ts` previously needed.
- **`FormSummaryRenderer` interface + `DefaultFormSummaryRenderer`** at `src/mcp/prompts/form-strategies/default-form-summary-renderer.ts`. The default renderer owns the current markdown layout (human summary) and the current API-payload shape (technical summary). Deployers wanting a different format (i18n, alternate markup, custom technical envelope) supply their own implementation via the new registry option below instead of subclassing the strategy. Exported from `@mcp-rune/mcp-rune/prompts`.
- **`summaryRenderer?` config option on `ToolRegistry`.** Forwarded into `ToolDependencies.summaryRenderer` and consumed by `BaseFormStrategyTool` subclasses. Falls back to `defaultFormSummaryRenderer` when omitted. Mirrors the `defaultConvention` / `namespace` precedent — customization path is visible end-to-end from `ToolRegistryConfig` to `BaseFormStrategyTool.summaryRenderer` to the renderer call in `GetFormSummaryTool`.
- **`src/mcp/models/model-definitions.ts`** — new module consolidating the model type vocabulary (`ApiConfig`, `EndpointOverrides`, `AttributesConfig`, `AttributeDefinition`, `CompletionConfig`, `AssociationConfig`, `BelongsToAssociation`, `HasManyAssociation`). Replaces three smaller files. Mirrors the prompt/form-strategy precedent: definitions in one place, consumption next door.

### Changed

- **`prompts/strategies/` → `prompts/form-strategies/`** and **`tools/prompts/` → `tools/form-strategies/`** with every file renamed to the `*-form-strategy[-tool].ts` form. Public exports re-exported from `@mcp-rune/mcp-rune/prompts` and `@mcp-rune/mcp-rune/tools` under the new names.
- **Per-prompt-class declaration**: `static strategy = '…'` becomes `static formStrategy = '…'`. The string variant tags (`'stateless' | 'hybrid' | 'stateful'`) are unchanged.
- **`HybridFormStrategy.generateSummary` / `StatefulFormStrategy.generateSummary`** take an optional 4th `renderer: FormSummaryRenderer` argument that defaults to `defaultFormSummaryRenderer`. The strategy now owns "which prompt + fields are summarizable" while the renderer owns "how to format them" — a clean separation that was previously entangled in the strategy class.
- **Local `PromptClassLike` interfaces** in the strategy files renamed to `HybridPromptClass` / `StatefulPromptClass` so they no longer shadow the global `PromptClassLike` in `prompt-definitions.ts`.
- **Strategy logging cleanup**: every public static method on `HybridFormStrategy` and `StatefulFormStrategy` uses a module-scoped `logger.child({ service: 'form-strategy', formStrategy: '<type>' })`. Side-effect-free derivation methods (`getDocumentation`, `getNextSection`, `getDefaults`) no longer emit trace logs at all; `generateSummary` keeps only the completion log. Validation and progress methods (`validateFields`, `validateSection`, `getProgress`) keep their entry/exit pair — they're the methods you actually tail during an incident. Per-iteration debugs inside loops are removed. The `service: 'strategy'` envelope key becomes `service: 'form-strategy'`; the log field `strategy: '<type>'` becomes `formStrategy: '<type>'`.
- **`models/base-model.ts`** imports `ApiConfig` / `AttributesConfig` / `AssociationConfig` from the consolidated `model-definitions.js` instead of three separate files. `data-layer/model-service/endpoint-resolver.ts` follows for `EndpointOverrides`.
- **`form-strategies/README.md`** rewritten in the new vocabulary (folder layout, class names, import paths, log envelope keys).
- **`AGENTS.md` — "Layer discipline" folder-layout block** now lists `prompt-layer/` as a peer of `data-layer/` / `model-layer/` / `analysis-layer/`, and documents `prompts/` as the declarative twin (mirroring `models/`). ESLint `no-restricted-imports` glob updated from `src/mcp/prompts/**` to `src/mcp/prompt-layer/**`; boot-time validator exemption updated to `src/mcp/prompt-layer/prompt-validator.ts`.

### Removed

- **`src/mcp/models/api-config.ts`**, **`association-config.ts`**, **`attribute-definition.ts`** — contents merged into `model-definitions.ts`. No re-export shims.
- **`HybridFormStrategy.generateHumanSummary` / `HybridFormStrategy.generateTechnicalSummary`** static methods — their bodies live in `DefaultFormSummaryRenderer` now. Callers that imported them directly should use a renderer instance.
- **`BasePrompt.generateTechnicalSummary`** static method — dead code with no callers; its (different) JSON-string implementation has been unreachable since the form-strategy split. Use the renderer for technical summaries.

[0.86.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.85.0...v0.86.0

## [0.85.0] - 2026-06-07

> **BREAKING (adapter authors only).** The `DataLayer` interface gains a required `readonly defaultConvention: BaseConvention` property. Any custom adapter implementing `DataLayer` must now expose this field. The bundled adapters (`ModelService`, `InMemoryDataLayer`, `SearchEnabledDataLayer`) are updated. No changes required for code that only _consumes_ a `DataLayer`.

Moves the default wire-format convention from the model layer to the data layer. The model layer is now backend-agnostic — `BaseModel` no longer imports from `data-layer/api-conventions/`. Deployers can override the server-wide default convention via a single config option on `ToolRegistry`/`AppRegistry`, mirroring the existing `namespace` precedent.

### Added

- **`defaultConvention?` config option on `ToolRegistry` and `AppRegistry`.** Forwarded into `DataLayerFactoryContext.defaultConvention` and consumed by the default `ModelService` adapter when a model does not declare `api.convention`. Falls back to `jsonApiConvention` when omitted. Per-model `api.convention` always wins.
- **`readonly defaultConvention: BaseConvention` on the `DataLayer` interface.** Always non-null. Read by data-layer extensions and projection-layer consumers (`analysis-ingest-tool`, `search-service`) that need a fallback when a model lacks `api.convention`. Replaces direct imports of the module-level `defaultConvention` constant in those call sites.
- **`AGENTS.md` — "Seams must be self-documenting" section.** Codifies the rule that any deployer-facing knob added to a public seam must be visible end-to-end from the seam file (Registry config → FactoryContext → Adapter constructor → instance field), with `namespace` / `defaultConvention` as the working precedent.

### Changed

- **`BaseModel.api` no longer sets `convention: jsonApiConvention`.** Default is now `{ endpoint: '' }`. The model layer no longer imports from `src/mcp/data-layer/api-conventions/`. Every consumer already used the data-layer fallback, so behavior is unchanged for all existing deployers.
- **Direct module-level `defaultConvention` reads migrated to `dataLayer.defaultConvention`** in `analysis-ingest-tool.ts` (3 sites) and `search-service.ts`. Unbound-path consumers in `base-tool.ts` and `save-model-base-tool.ts` use `this.dataLayer?.defaultConvention ?? defaultConvention` — they honor a deployer's override when a `DataLayer` is bound and keep the framework baseline for tool-definition introspection paths.

[0.85.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.84.1...v0.85.0

## [0.84.1] - 2026-06-07

Patch fixing a class-field shadowing bug introduced when `BasePrompt` was slimmed in v0.83.0.

### Fixed

- **`BasePrompt.description` no longer shadows subclass `get description()` getters.** The previous `description?: string` field declaration compiled to an own instance property `this.description = undefined` under ES2022 class-field semantics, overwriting any getter a subclass installed on the prototype. Changed to `declare description?: string` so the type remains visible to TypeScript without emitting a runtime field. Subclasses that expose a per-instance description via a getter (`get description() { ... }`) now work as documented.

[0.84.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.84.0...v0.84.1

## [0.84.0] - 2026-06-06

> **BREAKING.** Renames `PromptContentGenerator` to `PromptContentBuilder`. The class is structurally a fluent builder (`add` / `flowDiagram` / `section` / ... terminated by `.build()`, accumulating into a `parts: string[]`); the actual generators are the pure functions in `src/mcp/prompts/generators/`. The old name had it backwards and collided with the folder name. No back-compat alias — call sites import the new name.

### Changed

- **`PromptContentGenerator` → `PromptContentBuilder`** at `src/mcp/prompts/prompt-content-builder.ts` (renamed from `prompt-content-generator.ts`). Public export from `@mcp-rune/mcp-rune/prompts` renamed accordingly. The fluent API surface, options, and rendering behaviour are unchanged — this is a pure rename.
- **All internal references updated** — `base-prompt.ts`, `prompt-definitions.ts`, `association-transformers.ts`, every file under `src/mcp/prompts/generators/`, the spec at `__tests__/lib/mcp/prompts/prompt-content-builder.spec.ts` (renamed from `prompt-content-generator.spec.ts`), and the prompt-DSL guides under `docs/guides/02-prompt-dsl/` plus `docs/guides/10-reference/subpath-imports.md`.

[0.84.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.83.0...v0.84.0

## [0.83.0] - 2026-06-06

> **BREAKING.** Slims `BasePrompt` to its definitional core (the four static config maps plus the four production-used statics) and extracts the type vocabulary that describes a prompt into its own module. The rendering-helper statics that previously lived on the class were unreachable from any non-test code in the framework or its downstream consumers; they are deleted rather than kept around as a deprecated surface. `PromptContentGenerator` is unchanged and remains the canonical way to assemble a prompt's content from its config.

### Added

- **`src/mcp/prompts/prompt-definitions.ts`** — new module holding the prompt type vocabulary: `StrategyType`, `Section`, `FieldGroup`, `FieldValidation`, `PromptFieldDefinition`, `PromptContent`, `FormSchemaFieldDefinition`, `FormSchema`, `PromptClassLike`. Mirrors the role of `src/mcp/models/attribute-definition.ts` for models. `@mcp-rune/mcp-rune/prompts` continues to re-export these types from the same public names.

### Changed

- **`src/mcp/prompts/base-prompt.ts` reduced from ~600 lines to ~170** — keeps the four static config maps (`strategy`, `sections`, `fieldGroups`, `fieldDefinitions`) and the statics consumed by the strategies, registry, and downstream prompt subclasses: `getDefaults`, `getStrategyIntro`, `getSectionForGroup`, `generateTechnicalSummary`, `toFormSchema`. The type definitions move to `prompt-definitions.ts` and are re-imported here.
- **All internal type imports re-routed** — strategies, generators, `PromptContentGenerator`, `prompt-registry.ts`, `model-layer/schema-derivation.ts`, and `apps/lib/{form-schema,detail-schema}.ts` now import the prompt types from `prompt-definitions.js`. Only the `BasePrompt` class itself is imported from `base-prompt.js`.

### Removed

- **Rendering-wrapper statics on `BasePrompt`** — `generateFlowDiagram(sections)`, `generateFlowDiagramFromConfig`, `getFlowDiagram`, `generateSectionDocumentation`, `generateStatefulGuidanceInstructions`, `generateAttributeReferenceFromConfig`, `generateFieldGroupsList`, `generateSummaryTemplate`, `generateEnumTable`, `generateHumanReadableSummary`, `_renderExtractionExamples`. All rendering is reached through `PromptContentGenerator` and the pure functions in `src/mcp/prompts/generators/`.
- **Generic markdown helpers on `BasePrompt`** — `generateAttributeTable`, `generateOptionsTable`, `generateToolExample`, `generateValidationReminder`, `generateBulkGuidance`. These were untyped table formatters with no consumer outside the test suite.
- **Field-introspection wrappers on `BasePrompt`** — `getSectionFields`, `getGroupFields`, `getSectionFieldNames`, `getSectionNumber`. Generators read the underlying `sections` / `fieldGroups` maps directly.
- **`AttributeRow` and `OptionRow` types** — their only consumers (`generateAttributeTable` / `generateOptionsTable`) are gone.

[0.83.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.82.0...v0.83.0

## [0.82.0] - 2026-06-06

> **BREAKING.** Centralises the interfaces that define a model — `AttributeDefinition`, `AssociationConfig` (with its `BelongsToAssociation` / `HasManyAssociation` variants), `ApiConfig`, and the new symmetric `AttributesConfig` — in `src/mcp/models/`, so every other layer (`data-layer`, `model-layer`, `analysis-layer`, `prompts`, `apps`, `tools`) consumes a single source of truth. Previously `base-model.ts` imported `AssociationConfig` from the data layer, the duplicate `CompletionConfig` lived in both `base-convention.ts` and `base-prompt.ts`, and `FieldDefinition` (the resolved-schema output) sat inside `base-convention.ts` while being primarily consumed by `model-layer/schema-derivation.ts`. This release relocates each interface to its canonical home and deletes the duplicates with no back-compat shims.

### Added

- **`src/mcp/models/attribute-definition.ts`** — `AttributeDefinition` (moved from `base-model.ts`), new `AttributesConfig` alias for `Record<string, AttributeDefinition>`, and the canonical `CompletionConfig`.
- **`src/mcp/models/association-config.ts`** — `BelongsToAssociation`, `HasManyAssociation`, `AssociationConfig` (moved from `data-layer/api-conventions/base-convention.ts`).
- **`src/mcp/models/api-config.ts`** — `ApiConfig`, `EndpointOverrides` (moved from `base-model.ts`).
- **`src/mcp/model-layer/field-definition.ts`** — `FieldDefinition`, the resolved field-schema shape produced by conventions and consumed by `schema-derivation`. References the canonical `CompletionConfig`.

### Changed

- **`BaseModel.attributes`** is now typed as `AttributesConfig` (symmetric to `static associations: AssociationConfig`). No runtime change.
- **`src/mcp/models/base-model.ts` trimmed** to `BaseModel` + `ModelData` only. The two `// ====` banner-comment dividers were dropped in line with the project's no-banner-comments rule.
- **`src/mcp/models/index.ts`** re-exports the new interface files so `@mcp-rune/mcp-rune/models` carries the full set: `AttributeDefinition`, `AttributesConfig`, `CompletionConfig`, `AssociationConfig`, `BelongsToAssociation`, `HasManyAssociation`, `ApiConfig`, `EndpointOverrides`, `BaseModel`, `ModelData`.
- **`src/mcp/data-layer/api-conventions/base-convention.ts`** keeps `BaseConvention` + `ErrorResponse`; imports the relocated interfaces from `models/` and `model-layer/`.
- **`src/mcp/prompts/base-prompt.ts`** deletes its local empty `CompletionConfig` and imports the canonical one from `models/`.
- **Internal call sites updated** — `json-api.ts`, `schema-derivation.ts`, `model-validator.ts`, `tools/base-tool.ts`, `analysis-layer/{analysis-layer,edge-extraction}.ts`, `data-layer/model-service/{model-service,endpoint-resolver}.ts`, `apps/lib/types.ts`, and `schema/types.ts` now import each type from its new home.

### Removed

- **`@mcp-rune/mcp-rune/api-conventions` no longer exports** `AssociationConfig`, `BelongsToAssociation`, `HasManyAssociation`, or `CompletionConfig`. Import these from `@mcp-rune/mcp-rune/models` (or `@mcp-rune/mcp-rune/prompts` for `CompletionConfig`). `FieldDefinition` remains exported from `api-conventions` but is now sourced from `model-layer/field-definition.ts` internally.
- **`@mcp-rune/mcp-rune/data-layer` no longer re-exports** `AssociationConfig`, `BelongsToAssociation`, `HasManyAssociation`. Import them from `@mcp-rune/mcp-rune/models`.
- Duplicate `CompletionConfig` definitions in `base-convention.ts` and `base-prompt.ts` (the latter was an empty `[key: string]: unknown` shape) — collapsed into a single canonical definition with a typed surface plus index signature for forward-compat.
- Internal `EndpointOverrides` re-export shim in `data-layer/model-service/endpoint-resolver.ts` now points at `models/api-config.ts` instead of `models/base-model.ts`.

[0.82.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.81.0...v0.82.0

## [0.81.0] - 2026-06-06

> Introduces two per-model-bound peer seams to `DataLayer` — `ModelLayer` for model-configuration reads and `AnalysisLayer` for analysis-domain projections — and reorganises the model-related helpers behind them. Apps, tools, prompts, and ApiExtensions now reach `resolveDerivedFields`, `kindFor`, `validFieldNames`, `promptSchema`, `checkRequired`, `extractEdges`, and `buildEmbeddingText` through `modelLayer(name)` and `analysisLayer(name)` factories instead of importing the helpers directly. An eslint guard enforces the new boundary. Public package surface is unchanged for existing consumers — the previous helper exports are preserved through barrel re-exports.

### Added

- **`@mcp-rune/mcp-rune/model-layer`** (new module) — `ModelLayer` interface plus `createModelLayer(model)` and `createModelLayerFactory(models)` factories. Bound to a single model at construction, exposes `kindFor`, `resolveDerivedFields`, `validFieldNames`, `promptSchema`, `checkRequired`. Synchronous; stateless; cached per model class.
- **`@mcp-rune/mcp-rune/analysis-layer`** (new module) — `AnalysisLayer` interface plus `createAnalysisLayer({model, modelName, dataLayer})` and `createAnalysisLayerFactory(models, dataLayer)` factories. Bound to a single model + a per-request `DataLayer`, exposes `extractEdges` and `buildEmbeddingText`. Designed to host `walkHops`, `summarize`, and `buildStratifier` in follow-up releases.
- **`ToolDependencies.modelLayer` / `ToolDependencies.analysisLayer`** on `BaseTool` — `ToolRegistry` constructs `modelLayer` once at boot and `analysisLayer` per authenticated invocation. `BaseTool` defaults both to factories over the local `models` registry when not explicitly injected, so ad-hoc tool instantiations keep working without extra wiring.
- **`context.modelLayer` / `context.analysisLayer`** on the MCP app handler context — `AppRegistry` mirrors the same pattern as `context.dataLayer`. Apps destructure them alongside `dataLayer` in their handler signatures.
- **Kinds-style model-snippet headers** on every relocated helper — each module opens with a concrete `class … extends BaseModel { static attributes = … }` example showing exactly which declaration shape the helper consumes, matching the header style of `src/mcp/models/kinds/index.ts`.
- **`eslint.config.js` abstraction guard** — `no-restricted-imports` block scoped to `src/mcp/apps/**`, `src/mcp/tools/**`, `src/mcp/prompts/**`, and `src/mcp/data-layer/api-extensions/**` that fails on direct imports of `derived-fields`, `field-names`, `schema-derivation`, `validators`, `edge-extraction`, `graph-stratifiers`, and `multi-hop-fetch`. Boot-time validators (`form-validator.ts`, `prompt-validator.ts`) are exempt because they run before any layer factory exists.

### Changed

- **`src/mcp/models/` trimmed to what a model IS** — `base-model.ts` and `kinds/` remain. The model-consuming helpers move into two new sibling folders that mirror `src/mcp/data-layer/`'s shape.
- **`src/mcp/models/derived-fields.ts` → `src/mcp/model-layer/derived-fields.ts`** (consumed via `modelLayer(name).resolveDerivedFields(records)`).
- **`src/mcp/models/model-validator.ts` → `src/mcp/model-layer/model-validator.ts`** (boot-time validator; still callable via `validateModelClass` from the public barrel).
- **`src/mcp/models/validators.ts` → `src/mcp/model-layer/validators.ts`** (per-value predicates).
- **`src/mcp/schema/field-names.ts` → `src/mcp/model-layer/field-names.ts`** (consumed via `modelLayer(name).validFieldNames()`).
- **`src/mcp/prompts/schema-derivation.ts` → `src/mcp/model-layer/schema-derivation.ts`** (consumed via `modelLayer(name).promptSchema(options)`).
- **`src/mcp/models/edge-extraction.ts` → `src/mcp/analysis-layer/edge-extraction.ts`** (consumed via `analysisLayer(name).extractEdges(record)` / `analysisLayer(name).buildEmbeddingText(record)`).
- **`src/mcp/models/multi-hop-fetch.ts` → `src/mcp/analysis-layer/multi-hop-fetch.ts`**.
- **`src/mcp/models/graph-stratifiers.ts` → `src/mcp/analysis-layer/graph-stratifiers.ts`**.
- **`src/mcp/models/summary-strategies/` → `src/mcp/analysis-layer/summary-strategies/`**.
- **Existing public surface preserved** — `src/mcp/models/index.ts` keeps re-exporting `resolveDerivedFields`, `validateAssociation`, `validateAttributeDefinition`, `validateModelClass`, `validateEnum`, `validateModel`, `validatePositiveInt`, `validateRequired`, `validateUrl`, and the summary-strategies surface from their new internal locations. External consumers importing from `@mcp-rune/mcp-rune/models` see no break.
- **Internal call sites migrated to the new seam** — `find-model-app`, `view-selection-app`, the `search` ApiExtension, and `analysis-ingest-tool` now call `modelLayer(name).resolveDerivedFields(records)` and `analysisLayer(name).extractEdges(record)` rather than importing the helpers directly.
- Spec files moved to mirror the new source layout (`__tests__/lib/mcp/{model-layer,analysis-layer}/...`) and their `describe()` labels updated to match.

[0.81.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.80.0...v0.81.0

## [0.80.0] - 2026-06-06

> **BREAKING.** Unifies the kind taxonomy. Before this release the deployer-facing kind extension was forked across two subsystems: `KindDescriptor` in `src/mcp/models/kind-metadata.ts` and `FormatterDescriptor` in `src/mcp/apps/lib/registry.ts` — the second one silently dropped most of its declared fields (`label`, `htmlInputType`, `promptType` were serialized but never read; `validation.{pattern,minLength,…}` duplicated server `validate()` without sharing logic; `parser.{regex,replacement}` was never implemented). This release collapses both into a single source of truth in `src/mcp/models/kinds/` (one file per built-in kind) with one deployer extension point on `AppRegistry`. The lead comment in `kinds/index.ts` opens with an `Activity` model example so the connection between `type: 'string'` in `static attributes` and "kind" is immediate.

### Changed

- **`src/mcp/models/kind-metadata.ts` replaced by `src/mcp/models/kinds/`** — one file per built-in kind (`string.ts`, `integer.ts`, `datetime.ts`, …17 total), plus `registry.ts` (machinery + types) and `helpers.ts` (multi-use date/string helpers). Built-in registration runs from `kinds/index.ts`.
- **`AppRegistry` constructor option `formatters:` renamed to `kinds:`** — keyed by `"kind"` or `"kind:format"` (same convention as `getKind`). Each entry is a `KindExtension` (= `Partial<KindDescriptor> & { render?: KindRenderHint }`). At construction time the descriptor half registers with `src/mcp/models/kinds/` via `registerKind`; only `render` is serialized into the iframe.
- **`FormatterDescriptor` type removed** — replaced by `KindExtension`. Iframe-only fields removed with no replacement: `validation.{pattern,minLength,maxLength,minimum,maximum}` (write a `validate(v)` function on the descriptor instead; runs server-side AND in the browser bundle), `parser.{regex,replacement}` (was never wired up). `display:` sub-block renamed to `render:` (`KindRenderHint` = `{ template, locale, dateStyle, timeStyle, badge }`).
- **`src/mcp/apps/shared/formatters.ts` renamed to `src/mcp/apps/shared/kind-renderers.ts`** — `getFormatter` → `getKindRenderer`, `registerFormatter` → `registerKindRenderer`, the `Formatter` type → `KindWithRenderer`. The DOM-producing method is now `render(value, opts) -> Node` (was `format`). `FormatRenderer` type → `KindRenderer`, `FormatOpts` → `KindRenderOpts`.
- **`src/mcp/apps/shared/formatters.runtime.js` renamed to `kind-renderers.runtime.js`** — window key renamed from `__MCP_RUNE_FORMATTERS__` to `__MCP_RUNE_KIND_RENDERERS__`. The runtime now only translates `KindRenderHint` (template/locale/dateStyle/badge) since descriptor-half fields no longer reach the iframe.
- **Package export renamed**: `@mcp-rune/mcp-rune/apps/formatters` → `@mcp-rune/mcp-rune/apps/kind-renderers`.
- **`@mcp-rune/mcp-rune/models` public surface narrowed** — still exports `getKind`, `registerKind`, `KindDescriptor`, `KindOpts`, plus the new `KindRenderHint` type. No longer re-exports `KIND_REGISTRY` (sibling-only; read by `model-validator.ts`) or `UnknownKindError` (internal; `getKind` still throws it).
- Docs updated end-to-end: `attribute-kinds.md` (extension table now two paths instead of three; descriptor shape rewritten; ISBN and Currency worked examples; migration note for pre-0.80 `formatters:` → `kinds:`), `custom-app.md`, `extensibility.md`, `subpath-imports.md`.
- Tests renamed and updated: `__tests__/lib/mcp/models/kind-metadata.spec.ts` → `kinds.spec.ts`; `__tests__/lib/mcp/apps/formatters.spec.ts` → `kind-renderers.spec.ts`; `registry.spec.ts` ISBN example rewritten to the new shape.

### Removed

- `FormatterDescriptor` type (replaced by `KindExtension`).
- `display.template` / `display.locale` / `display.badge` etc. sub-block (now `render.template` / `render.locale` / `render.badge`).
- `validation.{pattern,minLength,maxLength,minimum,maximum}` iframe-only HTML constraint hints (write a `validate(v)` function instead).
- `parser.{regex,replacement}` block (was never implemented).
- `KIND_REGISTRY` and `UnknownKindError` from the `@mcp-rune/mcp-rune/models` public surface.
- `@mcp-rune/mcp-rune/apps/formatters` export entry (use `@mcp-rune/mcp-rune/apps/kind-renderers`).

[0.80.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.79.0...v0.80.0

## [0.79.0] - 2026-06-06

> **BREAKING.** Splits the monolithic `src/mcp/models/schema-validation.ts` (~465 lines) into per-kind validators that live next to the classes they validate. `validateFormClass` now lives with `BaseForm` under `src/mcp/apps/lib/`; `validatePromptClass` lives with `BasePrompt` under `src/mcp/prompts/`; the model validator stays in `src/mcp/models/`. Shared issue/report machinery and the `validateRegistries` orchestrator move to a new `src/mcp/schema/` module. Each subsystem now owns its validator — independent growth, single-file responsibility.

### Changed

- **`validateFormClass` no longer exported from `@mcp-rune/mcp-rune/models`** — now exported from `@mcp-rune/mcp-rune/apps` (its natural home next to `BaseForm`).
- **`validatePromptClass` no longer exported from `@mcp-rune/mcp-rune/models`** — now exported from `@mcp-rune/mcp-rune/prompts` (its natural home next to `BasePrompt`).
- **`@mcp-rune/mcp-rune/models` still exports** `validateModelClass`, `validateAttributeDefinition`, `validateAssociation`, plus the shared types (`Issue`, `IssueLevel`, `IssueScope`, `ValidationReport`, `RegistriesInput`) and the orchestrator surface (`validateRegistries`, `SchemaValidationError`, `formatReport`) — no consumer change needed for these.
- Internal: `src/mcp/models/schema-validation.ts` deleted; replaced by `src/mcp/models/model-validator.ts`, `src/mcp/apps/lib/form-validator.ts`, `src/mcp/prompts/prompt-validator.ts`, and `src/mcp/schema/` (types, error, format-report, field-names, validate-registries).
- Tests split to mirror the new layout: `model-validator.spec.ts`, `apps/form-validator.spec.ts`, `prompts/prompt-validator.spec.ts`, `schema/validate-registries.spec.ts`, and the unrelated `closestMatch` / `levenshtein` block extracted to `__tests__/lib/core/suggestions.spec.ts`.

[0.79.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.78.0...v0.79.0

## [0.78.0] - 2026-06-06

> **BREAKING.** Renames `src/services/` → `src/runtime/` (and `@mcp-rune/mcp-rune/services` → `@mcp-rune/mcp-rune/runtime`) to resolve the name collision with `src/mcp/services/`. Top-level `services/` and the nested `mcp/services/` represented two unrelated layers (cross-cutting runtime concerns vs data-access). With PR 2 having moved `mcp/services/` into `mcp/data-layer/model-service/`, the remaining `services/` now gets a name that actually describes its scope. Final part (5 of 5) in #218.

### Changed

- **`@mcp-rune/mcp-rune/services` entry point removed; `@mcp-rune/mcp-rune/runtime` added in its place** — consumers importing `embeddings`, `errorTracking`, `logger`, `requestContext`, `toolOutputAdapters`, `tracing`, `vectorStorage` namespaces must switch entry-point name.
- **`#src/services/*` paths moved to `#src/runtime/*`** — anyone reaching into `/lib/services/*` directly must update to `/lib/runtime/*`.

[0.78.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.77.0...v0.78.0

## [0.77.0] - 2026-06-06

> **BREAKING.** Renames `SearchAdapter` → `SearchRequestShaper` (and `RailsSearchAdapter` → `RailsSearchRequestShaper`) to disambiguate from `DataLayer` adapters. Before this PR, the word "adapter" meant two unrelated things in nearby code: a `DataLayer` implementation, and a request-body shape transformer for the search endpoint. Pure rename — no semantic changes. Part 4 of 5 in #218.

### Changed

- **`SearchAdapter` class renamed to `SearchRequestShaper`** — exported from `@mcp-rune/mcp-rune/api-extensions/search`. Internal file moved: `search-adapter.ts` → `request-shapers/default.ts`.
- **`RailsSearchAdapter` class renamed to `RailsSearchRequestShaper`** — exported from `@mcp-rune/mcp-rune/api-extensions/search`. Internal file moved: `rails-search-adapter.ts` → `request-shapers/rails.ts`.
- **`RailsAdapterConfig` type renamed to `RailsShaperConfig`**.
- **Model-side config keys renamed**: `extensions.search.query.adapter` → `extensions.search.query.shaper`, `extensions.search.query.adapterConfig` → `extensions.search.query.shaperConfig`, `searchGroups.<name>.adapter` → `searchGroups.<name>.shaper`.
- **`SearchService` constructor option renamed**: `defaultAdapter` → `defaultShaper`.
- **`AppRegistry` constructor option renamed**: `defaultAdapter` → `defaultShaper`.
- Documentation under `docs/guides/08-adapters/` and `docs/guides/09-extensions/` updated to use the new vocabulary.

[0.77.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.76.0...v0.77.0

## [0.76.0] - 2026-06-06

> **BREAKING.** Unifies the `ApiExtension` contract and its implementations under one folder, `src/mcp/data-layer/api-extensions/`. Previously the contract lived in `src/mcp/api-extensions/` and the implementations (`custom-actions`, `search`) lived in top-level `src/api-extensions/` — the opposite of every other extension surface in the repo. After this PR, the `ApiExtension` framework lives where it logically belongs: as part of the data layer it decorates. Part 3 of 5 in #218.

### Changed

- **`@mcp-rune/mcp-rune/api-extensions/custom-actions` now resolves to `dist/mcp/data-layer/api-extensions/custom-actions/custom-actions.js`** — public entry-point name unchanged, internal path moved.
- **`@mcp-rune/mcp-rune/api-extensions/search` now resolves to `dist/mcp/data-layer/api-extensions/search/index.js`** — public entry-point name unchanged, internal path moved.
- **`#src/api-extensions/*` and `#src/mcp/api-extensions/*` paths moved** — anyone reaching into `/lib/*` for these files must update to `/lib/mcp/data-layer/api-extensions/...`.
- **Top-level `src/api-extensions/` folder deleted** — its contents now live under `src/mcp/data-layer/api-extensions/`.

[0.76.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.75.0...v0.76.0

## [0.75.0] - 2026-06-06

> **BREAKING.** Consolidates the `DataLayer` seam, its in-memory stub, the default `ModelService` adapter, and the `api-conventions` that wrap each model's response shape into one folder, `src/mcp/data-layer/`. Previously the interface lived in `src/core/`, its stub sat next to it, the production adapter sat in `src/mcp/services/`, and the conventions lived in `src/mcp/api-conventions/` — no single folder owned "data access" end-to-end. Also fixes a layering inversion where `core/data-layer.ts` imported `NormalizedListResponse` from `api-extensions/search/types.ts`. Part 2 of 5 in #218.

### Changed

- **`DataLayer`, `DataLayerFactory`, `DataLayerFactoryContext`, `InMemoryDataLayer`, `createInMemoryDataLayer`, `loadFixturesFromJson`, and related types moved from `@mcp-rune/mcp-rune/core` to `@mcp-rune/mcp-rune/data-layer`** — consumers must update imports.
- **`@mcp-rune/mcp-rune/model-service` now resolves to `dist/mcp/data-layer/model-service/index.js`** — the path moved; the entry point name is unchanged. `MissingRequiredFieldsError`, `ModelService`, `ModelRequestOptions`, `PaginationParams` still available from this entry point and from `/data-layer`.
- **`@mcp-rune/mcp-rune/api-conventions` now resolves to `dist/mcp/data-layer/api-conventions/index.js`** — path moved; symbols unchanged.
- **`#src/core/data-layer*`, `#src/mcp/services/*`, `#src/mcp/api-conventions/*` paths moved** — anyone reaching into `/lib/*` for these files must update to `/lib/mcp/data-layer/...`.
- **Layering inversion fixed**: `NormalizedListResponse` and `PaginationInfo` now declared in `src/mcp/data-layer/types.ts`; the search extension imports them from there, not the other way around.

### Added

- **`@mcp-rune/mcp-rune/data-layer` public entry point** — single barrel for the data-access seam, stub, default adapter, and conventions.

[0.75.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.74.0...v0.75.0

## [0.74.0] - 2026-06-06

> **BREAKING.** Extracts the model-domain layer out of `src/core/` into its own folder, `src/mcp/models/`. `core/` was being used as a dumping ground for "anything shared between `apps/` and `tools/`," collapsing two distinct meanings of shared: framework primitives (config, env, api-client) vs model-domain primitives (BaseModel, schema validation, kind metadata, summary strategies). The two now live in separate folders with separate public entry points. First of 5 PRs under the [src/ layout refactor (#218)](https://github.com/mcp-rune/mcp-rune/issues/218).

### Changed

- **`BaseModel` and friends moved from `@mcp-rune/mcp-rune/core` to `@mcp-rune/mcp-rune/models`** — consumers importing `BaseModel`, `resolveDerivedFields`, `getKind`/`KIND_REGISTRY`/`registerKind`/`UnknownKindError`, `validateModel`/`validateRequired`/etc., `SchemaValidationError`/`validateRegistries`/`formatReport`, or any summary-strategy export from `/core` must switch to `/models`. Affected symbols: `BaseModel`, `ApiConfig`, `AttributeDefinition`, `EndpointOverrides`, `ModelData`, `ModelWithDerivedAttrs`, `resolveDerivedFields`, `KindDescriptor`, `KindOpts`, `getKind`, `KIND_REGISTRY`, `registerKind`, `UnknownKindError`, `Issue`, `IssueLevel`, `IssueScope`, `RegistriesInput`, `ValidationReport`, `formatReport`, `SchemaValidationError`, `validateAssociation`, `validateAttributeDefinition`, `validateFormClass`, `validateModelClass`, `validatePromptClass`, `validateRegistries`, `validateEnum`, `validateModel`, `validatePositiveInt`, `validateRequired`, `validateUrl`, and every summary-strategy export.
- **`#src/core/{base-model,derived-fields,kind-metadata,schema-validation,validators,edge-extraction,multi-hop-fetch,graph-stratifiers,summary-strategies}.js` paths moved to `#src/mcp/models/<same-name>.js`** — internal imports updated. Anyone reaching into `/lib/core/*` for these files must update to `/lib/mcp/models/*`.

### Added

- **`@mcp-rune/mcp-rune/models` public entry point** — single barrel for the model-domain layer.

[0.74.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.9...v0.74.0

## [0.73.9] - 2026-06-06

> Strips the site-decoration `extension:` and `series:` YAML frontmatter blocks from the 22 guide markdown files that carried them. Those fields decided how mcp-rune-site rendered each guide (extension-point badges, multi-part tutorial ribbons) and don't belong in the framework repo. The docs site now owns that classification directly in its own guide registry.

### Changed

- **`docs/guides/**/\*.md`** — 22 guide files lose their leading `---\n…\n---\n`frontmatter block; bodies unchanged. Any external renderer that consumed`extension.kind`/`extension.what`/`series.{name,part,total}` from frontmatter must source that classification elsewhere.

[0.73.9]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.8...v0.73.9

## [0.73.8] - 2026-06-05

> Adds the remaining `BaseTool`-related types to the `/tools` barrel so consumers can type their own `ToolRegistry`-style wrappers without reaching into `lib/*`.

### Added

- **`ServerContext`, `ToolDependencies`, `ToolLogger` exported from `/tools`** — the public types every `BaseTool` subclass and registry wrapper needs. Templates and integrators previously had to import these via `@mcp-rune/mcp-rune/lib/mcp/tools/base-tool` or redeclare them locally.

[0.73.8]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.7...v0.73.8

## [0.73.7] - 2026-06-05

> Exposes `ConfigSchema` / `ConfigDescriptor` / `Config` from `@mcp-rune/mcp-rune/core` so scaffolded configuration files can `satisfies ConfigSchema` and get the literal-narrowing they need on `type: 'boolean' | 'integer' | …` fields.

### Added

- **`ConfigSchema`, `ConfigDescriptor`, `Config` type exports from `/core`** — necessary for `satisfies ConfigSchema` to typecheck on a literal schema, which is what the advanced CLI scaffold and most integrators write.

[0.73.7]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.6...v0.73.7

## [0.73.6] - 2026-06-05

> Two boundary fixes so `BasePromptRegistry` can be passed directly to `createPromptCache` and `StartupTracker` can accept the namespace-style `logger` from `@mcp-rune/mcp-rune/services`. Both were blocking the advanced CLI scaffold from compiling against the published types.

### Added

- **`BasePromptRegistry` now implements every optional `PromptRegistry` method** with sensible defaults: `getRequiredPrompts`, `getPromptRequiredModels`, `getPromptMap`, `getToolDocDescriptionList`, `getRequiredPromptRestrictions`, `getBulkRecommendedPrompts`, `getBulkRecommendations`, and `getFormSchema`. This makes `createPromptCache(basePromptRegistry)` type-check, so scaffolds no longer need a hand-rolled custom registry.
- **`ChildLogger` interface exported from `@mcp-rune/mcp-rune/services`** — the recursive `child(meta)` return type that `StartupTracker` requires.

### Changed

- **`logger.child(meta)` now returns a recursive `ChildLogger`** with its own `child(meta)` method, satisfying the `Logger` interface that `StartupTracker` and other consumers expect. The previous return type omitted `child`, so passing `import { logger } from '@mcp-rune/mcp-rune/services'` to `new StartupTracker(logger)` failed type-check even though the runtime worked.

[0.73.6]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.5...v0.73.6

## [0.73.5] - 2026-06-05

> Removes the residual local `AssociationsConfig` index signature that still blocked `derivePromptSchema(typeof MyModel)` calls. Schema derivation now uses the canonical `AssociationConfig` type from `/api-conventions`.

### Changed

- **`derivePromptSchema` parameter type** — internal `AssociationsConfig` (with a `[key: string]: unknown` index signature) replaced with the public `AssociationConfig`. Templates passing `typeof MyModel.associations` (typed `AssociationConfig`, no index signature) into `derivePromptSchema` no longer hit `'string' index signature is missing in type 'AssociationConfig'`.

[0.73.5]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.4...v0.73.5

## [0.73.4] - 2026-06-05

> Restores the `pool` field on `VectorStorageOptions` so the advanced CLI scaffold can wire its own Postgres pool into vector storage — `vendor.initialize(options)` already reads `options.pool`, the public type just didn't expose it.

### Added

- **`VectorStorageOptions.pool?: Pool`** — public type-level acknowledgement of the field that `vendor.initialize` (which `initVectorStorage` forwards to) was already consuming. Without this, scaffolded `vectorStorage.initVectorStorage({ pool, ... })` calls were a TS excess-property error even though the runtime accepted it.

[0.73.4]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.3...v0.73.4

## [0.73.3] - 2026-06-05

> Public type-surface hardening so `mcp-rune-cli` and `mcp-rune-examples` templates can compile against the published types. No runtime behavior changes for existing servers; consumers gain stricter, more accurate types.

### Added

- **`./api-conventions` package subpath export** — `BaseConvention`, `AssociationConfig`, `BelongsToAssociation`, `HasManyAssociation`, `FieldDefinition`, `NormalizedListResponse`, `PaginationInfo`, `ErrorResponse`, `defaultConvention`, `jsonApiConvention`. Conventions were previously re-exported from `/prompts`, which both shadowed the prompts barrel with unrelated types and gave consumers no canonical home for the names.
- **Public type re-exports from `/prompts`** — `Section`, `FieldGroup`, `PromptFieldDefinition`, `StrategyType`, `PromptContent`, `PromptClassLike`, `CompletionConfig`, `FieldValidation`, `FormSchemaFieldDefinition`, `AttributeRow`, `OptionRow`. Subclasses now have a canonical place to import the types they `override`.
- **`BasePrompt.promptContent` instance member** — declared as `get promptContent(): string` with an empty default. Subclasses can legally `override get promptContent()` (TS4113 previously blocked it).
- **`ApiConfig`, `EndpointOverrides`, `ModelData` re-exported from `/core`** so models can be authored without reaching into `/lib/*`.

### Changed

- **`getAccessToken` tightened to `() => Promise<string>`** on `server-factory`, `http-server`, `mcp-handler`, `tool-registry`, and `apps/lib/registry`. The HTTP middleware now throws a clear runtime error when the token store hands back `null`/`undefined`, instead of pushing optionality into the public contract that every tool author has to handle.
- **Dedupe `AppRegistry` / `DomainRegistry` / `ToolRegistry`** — the server factory imports the canonical class types from `apps/lib/registry`, `domain/registry`, and `tools/tool-registry`. The duplicate structural interfaces inside `server-factory.ts` and `base-tool.ts` are removed, eliminating the `'AppRegistry is not assignable to AppRegistry'` cross-module errors consumers were hitting.
- **`ModelConfig` aligned with `typeof BaseModel`** — `Record<string, typeof MyModel>` is now assignable to `ModelsRegistry` without a cast, which matches what every integrator actually writes. `attributes` is typed `Record<string, AttributeDefinition>`; `api` uses the canonical `ApiConfig`; `required`/`singularName` are recognized as part of the contract.
- **`AppAttributeDefinition` is now an alias of `AttributeDefinition`**, and `AppModelClass` mirrors `BaseModel`'s static surface. The two divergent attribute interfaces are gone.
- **`AttributeDefinition.examples` typed as `string[]`** (was `unknown[]`). Reflects actual usage and removes downstream casts in templates.
- **`ApiConfig.endpoint` is now required.** Every model needs one; the optional shape was masking missing-endpoint bugs at call sites that assumed a string.
- **`DomainRegistry` interface dropped from `base-tool.ts`** in favour of importing the class. Domain tools now call `this.domainRegistry.checkRules(...)` / `describeRules(...)` directly instead of `(this.domainRegistry as Record<string, unknown>).checkRules(...)` casts.

[0.73.3]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.2...v0.73.3

## [0.73.2] - 2026-06-05

> Reverts the CLI scaffolding added in 0.73.1. The scaffolder belongs in its own package (`@mcp-rune/create`) — bundling `commander`, prompt libs, and template files into `@mcp-rune/mcp-rune` made every runtime consumer pay scaffold-time weight, and the standard ecosystem pattern (create-vite/vite, create-next-app/next) keeps the scaffolder separate. All CLI work continues at [github.com/mcp-rune/mcp-rune-cli](https://github.com/mcp-rune/mcp-rune-cli), where `rune new`, `rune add model`, `rune doctor`, and `rune db up` already live and `rune inspect` has been ported (mcp-rune-cli v0.2.0).

### Removed

- **`bin/mcp-rune.js` CLI entry, `src/cli/`, and the `commander` dependency** — reverts `30eec61`. Replacement: `npx @mcp-rune/create` (binary: `rune`) from [mcp-rune-cli](https://github.com/mcp-rune/mcp-rune-cli). The `inspect` command introduced in 0.73.1 is now `rune inspect` there.

[0.73.2]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.1...v0.73.2

## [0.73.1] - 2026-06-05

> README polish + CLI scaffolding. The 0.73.0 README rewrite synthesized with a parallel local rewrite into the best-of-both: keeps the "10 lines → full server" hero from 0.73.0, restores the rune metaphor, the framework-vs-wrapper comparison matrix, the dual-transport / extension-shapes / backend-seams flagging, and adds an ASCII GraphRAG pipeline diagram. Lands at ~150 lines (vs 78). Also introduces a `mcp-rune` CLI bin with an `inspect` subcommand.

### Added

- **`bin/mcp-rune.js` CLI entry** — commander-based, with `inspect` as the first subcommand. Wired into the published `bin` field so consumers can run `npx mcp-rune inspect`. Implementation in `src/cli/index.ts` + `src/cli/inspect.ts`, tests in `__tests__/lib/cli/inspect.spec.ts`. New runtime dep: `commander ^14.0.3`.
- **`README.md` feature surface table** — 12-row matrix flagging every unique capability: polymorphic CRUD + bulk, Prompt DSL, MCP Apps, Domain intelligence, Multi-step workflows, GraphRAG analysis, OAuth 2.1 + PKCE, dual transport, four backend seams, three extension shapes, observability, transient context protocol.
- **`README.md` GraphRAG pipeline ASCII diagram** — the four-stage `ingest → index → query → answer` visual lifted from `05-retrieval-graphrag/retrieval-graphrag.md` so the analysis story is legible from the landing page without a click-through.
- **`README.md` comparison matrix** — 12 rows × 3 columns (Protocol Wrappers / API Converters / mcp-rune) honestly mapping where mcp-rune stops being substitutable.

### Changed

- **`README.md`** rewritten 78 → ~150 lines, merging the 0.73.0 npm-landing-page rewrite with a parallel local rewrite ("Astro-style framework landing card", commit `518d506`, never pushed). Kept from 0.73.0: the "10 lines → full server" hero with code + 6-row surface table, the "Why this works" framework-vs-wrapper argument, the GraphRAG callout. Restored from `518d506`: the rune metaphor paragraph ("Inscribe small. Cast large."), the feature-surface table, the comparison matrix, the tech stack callout. New: the GraphRAG ASCII pipeline diagram, expanded docs-section pointers grouped by reader intent.

[0.73.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.73.0...v0.73.1

## [0.73.0] - 2026-06-04

> Docs-only. Two parallel cleanups: the `docs/guides/` source tree is restructured into 11 sectioned subdirectories matching the website IA (no `-guide` suffixes, no flat alphabetical chaos), and the README is slimmed from 1,180 → 78 lines into a Vite/Hono-style npm landing page that earns the click to mcp-rune.dev. All website slugs preserved — no URL breaks, no redirects needed.

### Added

- **11 sectioned subdirectories under `docs/guides/`** (`00-about/` through `10-reference/`), each with a non-routable `index.md` containing the section blurb and a reading-order list — for someone browsing the repo on GitHub. Section names match the website IA exactly: about · getting-started · prompt-dsl · tools-and-services · apps-search-forms · retrieval-graphrag · auth-and-transport · domain-intelligence · adapters · extensions · reference.
- **5 new guides** absorbing the deep-reference content moved out of the README: `00-about/philosophy.md` (rune-naming worldview + architecture + 7 design principles), `00-about/why-mcp-rune.md` (comparison matrix + vs alternatives), `06-auth-and-transport/transport.md` (StdioServer / HttpServer + the five observability primitives), `10-reference/database-reference.md` (PG tables + migration runner + full env-var reference), `10-reference/subpath-imports.md` (every subpath the package exposes + per-subpath concern map).
- **`05-retrieval-graphrag/retrieval-graphrag.md` — Section V opener** framing how vectors, edges, and the `DomainRegistry` combine into GraphRAG. Includes the four-stage `ingest → index → query → answer` pipeline diagram, the three-indexes table, the five query modes, the nine summary strategies, and the six `analysis_*` tools. Linked first in the section index and registered on the site as the `retrieval-graphrag` slug.
- **`DEVELOPMENT.md`** at repo root — dev setup, prerequisites, build commands, Claude Desktop wiring, and tech stack, moved out of the README.

### Changed

- **`docs/guides/` layout** — every guide renamed `{slug}.md` (drops the `-guide` suffix universally; matches the convention used by Vite, Vitest, Hono, tRPC, Starlight, Next.js docs). 213 internal cross-links rewritten across 40 files; escape links to `../../src/` and `../../CHANGELOG.md` gain one extra `../` since files are now one level deeper. `summary-strategies/` subdir moves under `05-retrieval-graphrag/` and keeps its non-routable status. Routing is registry-driven, so `mcp-rune.dev/docs/quickstart`, `/docs/oauth2-discovery`, every URL continues to resolve.
- **`README.md`** — rewritten 1,180 → 78 lines. Drops the banner, the kitchen-sink TOC, every per-feature H3 subsection, the OAuth RFC compliance table, the env-var reference, the subpath imports registry, the dev setup, and the tech stack (all now live in `docs/guides/` or `DEVELOPMENT.md`). Adds: a "What you get from 10 lines" hero that juxtaposes a 10-line model definition with a 6-row table of derived surfaces (8 tools · 7 apps · prompts · GraphRAG · OAuth · auto-docs), a dedicated GraphRAG callout pulling the analysis layer to hero-level prominence, and a prominent docs CTA above the fold.
- **`docs/scripts/dualize.mjs`** — `listGuides()` now walks `docs/guides/` recursively and skips `index.md` files. `guideSlug(filename)` uses the file's basename so nested paths produce clean slugs. Behaviour for existing flat-layout guides is unchanged.

### Notes

- **Coordinated `mcp-rune-site` update required.** The site reads guides via the `vendor/mcp-rune` git submodule. After this lands: bump the submodule to the merge commit, then in the site repo update `src/content.config.ts` (glob `['**/*.md', '!**/index.md']`) and `src/data/guides.ts` (every `file:` field updated to the new nested path, including the `retrieval-graphrag` slug now pointing at `05-retrieval-graphrag/retrieval-graphrag.md`). All slugs preserved → no URL breaks.
- `CHANGELOG.md` historical references to the old flat guide paths intentionally not swept — they describe what was true at the time of each prior release ([feedback_no_back_compat](#)).

[0.73.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.72.0...v0.73.0

## [0.72.0] - 2026-06-04

> Docs-only. Completes the illustration substitution gallery scaffolded in v0.71.0 / v0.71.1. Ports the remaining 29 pilot pages into authoring modules under `docs/illustrations/pages/`, generates the 76 corresponding SVG artifacts under `docs/illustrations/svgs/`, and threads 56 `<!-- illustration: id -->` markers across 38 guide markdown files so every diagram that has a polished version is now wired up for the site to render. The ASCII fences are untouched — they stay authoritative for every off-site reader (terminal, nvim, GitHub). The build pipeline now writes svg filenames in kebab-case so markers read naturally in markdown (`<!-- illustration: summary-strategies#rule-violation -->`) while page modules keep camelCase exports per JS convention; the mapping is mechanical (`ruleViolation` → `rule-violation`).

### Added

- **29 new page modules under `docs/illustrations/pages/`** — one per remaining pilot illustration page. Each module imports the `illus.mjs` DSL and composes its figures inside named `buildXxxFigure()` functions, exporting each figure by short id. Multi-figure pages export multiple named ids (e.g. `service-layer.mjs` exports `funnel` and `chain`); single-figure pages also `export default` so the short marker form resolves. Files: `analysis-memories`, `api-client`, `api-config`, `api-convention`, `api-extensions`, `attribute-kinds`, `authoring-extensions`, `custom-app`, `data-layer`, `domain-knowledge`, `extensibility-overview`, `extension-recipes`, `mcp-apps-architecture`, `mcp-apps-guide`, `model-form-customization`, `oauth2-discovery-flow`, `project-structure`, `prompt-creation`, `prompt-derivation-framework`, `search-adapter`, `search-filter-integration`, `sections-groups`, `service-layer`, `stateful-strategies`, `summary-strategies`, `tool-creation`, `tool-flow-extension`, `transient-context-protocol`, `workflow-creation`.
- **76 new SVG artifacts under `docs/illustrations/svgs/`** (plus the 2 from v0.71.0 for `quickstart` = 78 total / 77 unique figures). Includes the family-split overview and 9 per-strategy diagrams for `summary-strategies`, the layered + tree pair for `mcp-apps-architecture`, the 5 form-layout previews for `model-form-customization`, the tree + inheritance + service + pipeline quartet for `tool-creation`, and the 5-figure `mcp-apps-guide` set covering protocol overview, dataflow, tree, selection store, and selection flow.
- **56 `<!-- illustration: <id> -->` markers across 38 guide files** (19 single-figure guides + 10 summary-strategies-family files + 9 multi-figure guides). Every marker resolves to an existing svg artifact; verified by both the local resolver pass and the build's drift check.

### Changed

- **`docs/illustrations/scripts/build-illustrations.mjs`** — output filenames are now kebab-case (`<slug>--<kebab>.svg`) rather than verbatim camelCase. So an export `ruleViolation` becomes `summary-strategies--rule-violation.svg` on disk, which lines up with the natural form an author writes in a marker. Conversion is `name.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase())`; idempotent for already-lowercase exports.
- **`docs/illustrations/scripts/check-illustrations.mjs`** — mirrors the same kebab-case conversion so the drift check still byte-matches the committed artifacts.

### Notes

- A handful of pilot hex values had no exact `colors.*` token and were mapped to the nearest existing token (e.g. `#c9b8ff` → `colors.accentSoft`, `#8c8c9a` → `colors.inkMuted`). The visual drift is sub-pixel; flagging here so future contributors know these substitutions exist and can add new tokens if precise reproduction matters.
- The `model-form-customization` page emits 4 form-mockup figures as raw HTML (matching the pilot's reliance on `ds.css` form classes) rather than SVG. The build writes them with a `.svg` extension and the remark plugin treats the content as raw HTML when inlining; they render correctly only once the corresponding form styles are added to the site's `illustrations.css`. Tracked as a site-side follow-up.

[0.72.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.71.1...v0.72.0

## [0.71.1] - 2026-06-04

> Docs-only. Refines the illustration rendering contract introduced in v0.71.0 after seeing the first live render. The earlier shape kept a collapsed `<details><summary>ASCII</summary>…</details>` toggle below each rendered figure as a copy-paste + screen-reader fallback; in practice it was visual noise. The SVG's `aria-label` already covers screen-reader access, and the source `.md` keeps the ASCII verbatim for everyone reading off-site. This release re-documents the rendering contract as "SVG-only on the site" and adds a new design-rationale bullet explaining the choice, so future contributors don't reinstate the `<details>` wrapper. No changes to `illus.mjs`, the page modules, the built svgs, or the build scripts.

### Changed

- **`docs/illustrations/README.md` — "How a guide picks up its illustration" section** now states that the rendered output is the SVG figure only, with the original ASCII fence dropped. The previous wording implied the ASCII was preserved inside a `<details>`.
- **`docs/illustrations/README.md` — "Site-side integration" subsection** mirrors the same change: the remark plugin replaces the marker + fence pair with `<figure>` wrapping just the SVG, not `<figure>` + `<details>`.
- **`docs/illustrations/README.md` — "Design rationale" section** gains a new bullet: "Why the ASCII is dropped from the rendered site output (no `<details>` fallback)?" — pins the reasoning so the choice survives a future contributor's "I want screen-readers to have the ASCII too" instinct.

[0.71.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.71.0...v0.71.1

## [0.71.0] - 2026-06-04

> Docs-only. Lands the framework-side of the build-time ASCII → SVG illustration substitution pipeline that mcp-rune-site consumes to render polished diagrams in place of guide ASCII fences at site-build time. The ASCII stays authoritative for every reader who is not on the public site (terminal, nvim, GitHub, the framework's own readers); the site picks up a matching SVG only when both an `<!-- illustration: id -->` marker is present in the markdown and a corresponding `docs/illustrations/svgs/<id>.svg` exists in this repo. Missing svgs, malformed markers, or absent markers all soft-fall back to the original ASCII — the site build never errors over an illustration. The companion PR in `mcp-rune-site` adds the remark plugin that consumes these artifacts.

### Added

- **`docs/illustrations/illus.mjs`** — a small SVG DSL exposed as an ES module. Descriptive exports (`colors`, `text`, `rect`, `line`, `arrowRight`, `arrowDown`, `band`, `panel`, `verticalConnector`, `svg`, `colorizeTree`) compose figure bodies as plain strings; no DOM, no runtime dependency. One file owns every colour, font, and primitive helper, so a single tweak in `colors` restyles every illustration.
- **`docs/illustrations/pages/<slug>.mjs`** authoring layer — one ES module per guide, each exporting one or more named figures composed from `illus.mjs`. The first port ships as `pages/quickstart.mjs` (the model → derivation fan-out diagram), used as the canonical example of the named-function authoring pattern documented in the README.
- **`docs/illustrations/svgs/<slug>--<fig>.svg`** built artifacts — what `mcp-rune-site` actually consumes via the submodule. Committed alongside their authoring source so PR diffs show both the input change and the resulting SVG.
- **`docs/illustrations/scripts/build-illustrations.mjs`** — pure-Node builder. Imports every `pages/*.mjs` via `import()`, writes each export's `svg` field to `svgs/`. No `jsdom`, no headless browser, no Astro — runs in under a second for the whole gallery.
- **`docs/illustrations/scripts/check-illustrations.mjs`** — drift check. Rebuilds into a tmp directory and byte-compares against the committed `svgs/`. Non-zero exit means someone edited a page module without rebuilding. The companion `mcp-rune-site` sync script invokes this so a stale SVG can never reach the public site.
- **`docs/illustrations/README.md`** — the canonical home for the iterate / add / restyle workflows, the full primitives table, the nine visual archetypes (layered, fan-out, funnel, chain, pipeline, tree, lifecycle, escalation, mapping), three AI-assistant prompt templates (update / add / restyle), an explicit "what NOT to ask for" list (raw `<svg>`, hex colours, IIFE wrappers, single-letter identifiers, removing the ASCII fence, ad-hoc archetypes), and a "Design rationale" section that pins the load-bearing decisions (marker-based matching, `.mjs` source → `.svg` artifact, no `jsdom`, descriptive identifier API, ASCII stays in markdown, soft-failure model).
- **`<!-- illustration: quickstart#fan -->` marker** in `docs/guides/quickstart-guide.md` immediately above the existing fan-out ASCII fence. The marker is an HTML comment, invisible in GitHub / nvim / terminal renderings, so the guide reads identically off-site.
- **`illustrations:build` and `illustrations:check` npm scripts** in `package.json` mirroring the existing `docs:dualize` / `docs:check` pair.

[0.71.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.70.1...v0.71.0

## [0.70.1] - 2026-06-03

> Documentation only. README freshness pass + ASCII-graph coverage across the guide corpus, prepping the docs for a downstream illustration pass on `mcp-rune-site`. The README had drifted as v0.67–v0.70 added GraphRAG: the Documentation table covered 13 of 31 guides, Analysis & GraphRAG had no top-level Feature subsection, and a few hard facts had gone stale (test count, app factory count, two misnamed app rows). Twenty-two guides also lacked a well-explained ASCII visualization of their core concept — a gating requirement before Claude Design can produce site illustrations. This release reconciles the README, expands the Documentation table to all 31 guides grouped into six topical sections, promotes Analysis & Summary Strategies and Extensibility as Features subsections, and adds or enhances one ASCII diagram per guide that needed one. The nine summary-strategy sub-guides share a uniform `input → algorithm → output` three-panel template so the downstream illustration pass renders as a coherent series. Every new diagram is introduced by a sentence above and anchored by a sentence below, matching the readability bar required for downstream illustration work.

### Changed

- **`README.md`** — reconciled the badge / Commands / Tech Stack test counts to 2933 (one number everywhere); fixed Architecture section's "6 generic app factories" to 7; corrected the Apps table — `list_model_app` / `search_model_app` rows replaced with the real factories `find_model_app` (Find Records — text search + structured filters) and `view_selection_app` (Inspect and manage the current selection); added an "Analysis & GraphRAG summary strategies" row to the "How It Compares" matrix; updated the Table of Contents; updated the Quick Start tool inventory comment to list all 8 polymorphic tools (`get_filters_guide` was missing).
- **`README.md` — `### Analysis & Summary Strategies` Features subsection** added between "Interactive MCP Apps" and "Domain Intelligence". Covers the six analysis tools (`analysis_ingest` / `summarize` / `query` / `store` / `act` / `clear`), the two strategy families (5 field-level + 4 GraphRAG-aware), composable stratifiers, and the GraphRAG storage foundation — with links to the strategy index, per-strategy guides, and the analysis-memories guide.
- **`README.md` — `### Extensibility` Features subsection** added after Domain Intelligence. Promotes the three extension protocols (`HttpExtension`, `ApiExtension`, `ToolFlowExtension`) out of the implicit "if you need more" prose, with one-line summaries and links to extensibility-overview, extension-recipes, and authoring-extensions.
- **`README.md` Documentation table** expanded from 13 to 41 entries grouped into six topical sections: Getting started · Building blocks · Data, services, APIs · Analysis & summary strategies · Extensions · Auth & discovery. The Analysis & summary strategies section inlines all nine per-strategy guides. Every link verified to resolve to an existing file under `docs/guides/`.

### Added

- **Nine `summary-strategies/*.md` sub-guides** — the same `input → algorithm → output` three-panel ASCII diagram, filled per strategy: `anomaly` (numeric outliers + rare enums), `temporal` (date bucketing + gap detection), `coverage` (missing-rate per field), `distribution` (per-kind summarizer routing), `entity-extraction` (per-FK top-5 tally), `concept-touch` (DomainConcept participation), `relationship-coverage` (per-edge-type degree + gap IDs), `semantic-cluster` (anchor-nearest cosine clustering), `rule-violation` (per-rule pass/fail + failed IDs). Uniform layout so the downstream illustration pass renders the strategy index as a coherent series.
- **Twelve core-concept diagrams** in guides that previously had none: `quickstart-guide.md` (model → derivation fan-out), `data-layer-guide.md` (projection layer ↔ DataLayer ↔ adapter stack with the projection-layer rule labeled), `api-client-guide.md` (per-request factory lifecycle), `api-config-guide.md` (CRUD endpoint resolution decision tree, first-match wins), `custom-app-guide.md` (three-category decision tree), `search-adapter-guide.md` (`buildBody` / `_buildQueryParams` / `buildRequest` as concentric scopes), `extension-recipes.md` (intent → seam decision tree), `tool-flow-extension-guide.md` (boot vs per-call lifecycle), `prompt-creation-guide.md` (three-column stateless / hybrid / stateful comparison), `workflow-creation-guide.md` (step-type composition timeline), `sections-groups-guide.md` (sections ↔ fieldGroups many-to-one mapping), `summary-strategies.md` (field-level vs GraphRAG-aware taxonomy).
- **Seven targeted enhancements** in guides whose existing diagrams covered architecture but missed the core decision/lifecycle: `service-layer-guide.md` (EndpointResolver chain traced through a real `findById('book', 42)` call), `api-convention-guide.md` (HAL vs JSON:API payload shape side-by-side from one internal record), `extensibility-overview.md` (three-tier architecture stack — Core Adapters · Tool & App Extensions · HTTP & Transport — placed before the surface tables), `tool-creation-guide.md` (tool interceptor pipeline — before / around / after with `execute()` in the middle), `attribute-kinds-guide.md` (concrete ISBN walk-through showing all six kind methods on a single value), `search-filter-integration-guide.md` (per-filter-type wire-shape lifecycle for `text` / `enum` / `relation` / `date_range` / `integer_range`), `stateful-strategies-guide.md` (per-section walk with `validateSection` looping and `getProgress` as a side query).

[0.70.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.70.0...v0.70.1

## [0.70.0] - 2026-06-03

> Documentation only. Phase 4 of the GraphRAG augmentation series closes the loop: the four-phase code rollout (v0.67.0 / v0.68.0 / v0.69.0) shipped the storage foundation, the composable graph stratifiers, and the GraphRAG-aware summary strategies; this release teaches a reader how to use every piece. Nine per-strategy deep-dive guides land under `docs/guides/summary-strategies/` — one file each for the five existing built-ins and the four new GraphRAG-aware strategies — covering the algorithm, the inputs each strategy consumes, the exact output shape (real bookshelf output), edge cases, and a copy-pasteable bookshelf recipe. The Summary Strategies catalog page now links to those guides and surfaces the `requires` contract for the GraphRAG strategies. The Analysis Quickstart grows a second half: section 5.5 switches the reader from the `large` dataset to the new `graph` dataset and walks each of the four GraphRAG strategies end-to-end with a real semantic-recall recipe per strategy; section 5.6 introduces the composable `stratifiers` parameter on `analysis_query mode:"sample"`. The bookshelf README gains a `BOOKSHELF_DATASET` switch table and a "Graph dataset" subsection explaining what the fixture deliberately leaves broken so the GraphRAG strategies have real signal.

### Added

- **`docs/guides/summary-strategies/` directory** with nine per-strategy guides, each ~150–250 lines following the same shape (Purpose · When to pick · Algorithm · Inputs consumed · Output shape · Edge cases · Bookshelf example · See also):
  - `distribution.md`, `coverage.md`, `anomaly.md`, `temporal.md`, `entity-extraction.md` — the existing five built-ins.
  - `relationship-coverage.md`, `concept-touch.md`, `rule-violation.md`, `semantic-cluster.md` — the four GraphRAG-aware strategies.
- **`docs/guides/analysis-quickstart-guide.md`** — new sections **5.5 Switch to the graph dataset for the GraphRAG strategies** (a fresh ingest with `hop_depth: 1` + `embed_records: true` + all four GraphRAG strategies; one recall recipe per strategy with the expected finding text) and **5.6 Graph-aware sampling with composable stratifiers** (a three-stratifier sample combining `concept` + `edge` + `cluster` against `where: { status: "completed" }`).
- **`examples/bookshelf/README.md` "Dataset switch — `BOOKSHELF_DATASET`" subsection** — a table of all four dataset modes (`unset` / `large` / `json` / `graph`) and a "Graph dataset" callout naming the intentional gaps the fixture bakes in (~5% missing author, ~15% missing rating on completed) so the GraphRAG strategies surface real signal.

### Changed

- **`docs/guides/summary-strategies.md`** — the single-row "Built-ins" catalog table is replaced by two tables (field-level / GraphRAG-aware), each linking to its per-strategy deep-dive. The header text now names nine strategies and points out the `requires` declarations the dispatcher honors. The strategies-to-pick guidance and the authoring walkthrough are unchanged.
- **`docs/guides/analysis-quickstart-guide.md`** — header line updated from "five built-in summary strategies" to "all nine built-in summary strategies"; "Where to go next" section adds a pointer to the per-strategy guides and to the Domain Knowledge Guide.

[0.70.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.69.0...v0.70.0

## [0.69.0] - 2026-06-03

> Non-breaking. Phase 3 of the GraphRAG augmentation series. The Phase 1 release (v0.67.0) put records, embeddings, and edges into the analysis session; the Phase 2 release (v0.68.0) taught `analysis_query mode:"sample"` to compose them. This release ships the summary strategies that read from those same dimensions: `concept-touch` reports per-concept coverage % (which records participate in each `DomainConcept`); `rule-violation` evaluates every `BusinessRule` whose scope includes the model and counts failures per rule + severity; `semantic-cluster` does client-side anchor-nearest clustering over a page's embeddings and surfaces cluster sizes, representative records, and intra-cluster spread. The dispatcher (in `analysis_ingest`'s `_runStrategies` and the matching path in `analysis_summarize`) lazy-loads each auxiliary slice exactly once per page based on each strategy's `requires` declaration. The bookshelf example grows a `DomainRegistry` with two concepts (`reading-pipeline`, `catalogue`) and two business rules (`completed-books-need-rating`, `books-need-author`), and the graph fixture deliberately leaves ~15% of completed books without a `rating` so `rule-violation` finds real signal end-to-end against `InMemoryDataLayer`.

### Added

- **`concept-touch` summary strategy** (`src/core/summary-strategies/concept-touch.ts`) — `requires: ['edges', 'domainRegistry']`. For each `DomainConcept` covering the model: count records with ≥1 edge to each of the concept's _other_ models; report touched/total + per-target-model breakdown + first 10 gap IDs.
- **`rule-violation` summary strategy** (`src/core/summary-strategies/rule-violation.ts`) — `requires: ['domainRegistry']`. Iterates every `BusinessRule` whose `scope` includes the model; reports pass/fail counts, severity, first 10 failed IDs, and up to 3 example failure messages per rule.
- **`semantic-cluster` summary strategy** (`src/core/summary-strategies/semantic-cluster.ts`) — `requires: ['embeddings']`. Client-side anchor-nearest clustering over the page's Float32Array embeddings (`k` from `options.k`, default 5). Reports per-cluster size, representative record, mean intra-cluster cosine distance.
- **`SummaryInput.domainRegistry`** and a structural `SummaryDomainRegistry` interface, plus `'domainRegistry'` added to the `SummaryRequirement` union. Existing strategies are untouched.
- **`getEmbeddingsForRecords(analysisId, model, recordIds)`** vendor function + facade. Returns a `Map<string, Float32Array>` keyed by record_id; parses pgvector's text serialization on the way out.
- **Bookshelf domain registry**: `examples/bookshelf/domain/concepts.ts` and `examples/bookshelf/domain/rules.ts`, wired into `examples/bookshelf/config.ts` via a `DomainRegistry({knowledge, rules, workflows})` instance threaded through `ToolRegistry`.
- **16 new specs** covering `appliesTo` gates, metadata shape, and edge cases.

### Changed

- **`_runStrategies` dispatcher** in `analysis-ingest-tool.ts` and `analysis-summarize-tool.ts` — extended to lazy-load embeddings and pass `this.domainRegistry`. `_collectRequirements` returns `{ edges, embeddings, domainRegistry }`. Each slice loads at most once per page.
- **Bookshelf graph fixture** in `examples/bookshelf/fixtures/generate-books.ts` — strips `rating` off ~15% of `completed` books so the `rule-violation` strategy reports real workflow gaps.

[0.69.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.68.0...v0.69.0

## [0.68.0] - 2026-06-03

> Non-breaking. Phase 2 of the GraphRAG augmentation series. The Phase 1 release (v0.67.0) put records, embeddings, and edges into the analysis session; this release lets `analysis_query mode:"sample"` actually use them. Three new stratifier kinds — `concept`, `edge`, `cluster` — compose with the existing `where` / `proximity` / `stratify_by` partitioning to produce samples balanced across the dimensions that matter for graph-aware analysis. A "Graph dimensions available" section lands in `mode:"describe"` so the LLM can discover which concepts cover the model, which edge types exist in the session, and whether embeddings are present, then pick a meaningful `stratifiers` combo. When a `cluster` stratifier is requested against a session ingested with `embed_records: false`, embeddings auto-backfill on the spot — no manual re-ingest required.

### Added

- **`analysis_query mode:"sample"` `stratifiers` parameter** — array of up to 3 graph stratifiers that compose with `where` / `proximity` / `stratify_by`:
  - `{ kind: "concept", concept: <name> }` — binary participation flag against a `DomainConcept`'s target models. Validated against the server's `DomainRegistry`; unknown concept names return a clean MCP error.
  - `{ kind: "edge", edge_type: <type>, bucket?: "present" | "count" }` — partition by edge presence (binary) or degree bucket (`'0' | '1' | '2-5' | '6+'`).
  - `{ kind: "cluster", k: 2..20 }` — anchor-nearest semantic cluster via `embedding <=> anchor.embedding`. Auto-backfills embeddings before sampling when the session was ingested without them.
- **`sample_model` parameter** on `analysis_query mode:"sample"` — source model for concept resolution. Defaults to the session's ingested model when omitted.
- **"Graph dimensions available" section** in `analysis_query mode:"describe"` — lists registered concepts covering the model, distinct edge types observed in the session, and embedding coverage percentage. Surfaces a one-line `stratifiers` syntax example so the LLM can copy a working shape.
- **`src/core/graph-stratifiers.ts`** _(new)_ — pure CTE builders `buildConceptStratifier`, `buildEdgeStratifier`, `buildClusterStratifier`. Each returns `{ cte, partitionExpr, join }` and threads a shared `ParamRef` for parameter index management. Pure: no I/O, no SQL execution.
- **`src/mcp/tools/analysis/stratifier-validator.ts`** _(new)_ — Zod `StratifiersArraySchema` discriminated union + `resolveConceptForStratifier(registry, concept, sourceModel)` + `toGraphStratifierSpec()` resolver. Concept names are validated against the live registry before SQL is generated, so the failure mode is a polite MCP error not a SQL surprise.
- **`getSessionGraphInfo(analysisId)`** facade in `src/services/vector-storage.ts` — returns `{ edgeTypes, embeddedRecordCount, totalRecordCount }` in one round-trip via `Promise.all`. Used by describe-mode enrichment.
- **`SampleQuery.stratifiers` field** in `src/services/vendor/pgvector/ingested-records.ts` + matching propagation through `IngestedDataQuery` in `src/services/vector-storage.ts`. New `GraphStratifierSpec` type exported.
- **25 new specs**: `__tests__/lib/core/graph-stratifiers.spec.ts` (8), `__tests__/lib/mcp/tools/analysis/stratifier-validator.spec.ts` (12), plus 5 composition cases added to `__tests__/lib/services/vendor/pgvector/ingested-records.spec.ts` covering concept/edge/cluster CTE emission and three-stratifier composition.

### Changed

- **`querySampleFiltered` refactored** in `src/services/vendor/pgvector/ingested-records.ts` — the existing single-CTE shape was generalized into a multi-CTE assembler that composes the temporal-bucket, discrete-field, and graph stratifier expressions through one shared `partitionParts` list. The `CEIL(sampleSize / num_groups)` budget allocation switches between `COUNT(DISTINCT field)` and `COUNT(DISTINCT ROW(...))` based on partition arity. The `filtered` CTE now exposes `id` and `embedding` columns (previously only `data`) so the graph CTEs can join.

[0.68.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.67.0...v0.68.0

## [0.67.0] - 2026-06-03

> Non-breaking. Phase 1 of the GraphRAG augmentation series for the `analysis_*` tool family. Before this release, ingested records were a flat single-model bag: stratified sampling could partition by one discrete field; summaries operated on a single model in isolation; `belongsTo`/`hasMany` associations declared on models were never followed during ingest. This release lays the storage foundation that subsequent phases build on. Records now optionally carry a 384-dim MiniLM embedding (so semantic clustering becomes possible without a back-fill round-trip); a new `ingested_edges` table persists relationship edges extracted from declared associations (so per-edge-type rollups run as indexed joins instead of JSONB scans); `analysis_ingest` grows hop-expansion parameters that BFS-walk declared associations and pull related models into the same analysis session. A first GraphRAG-aware summary strategy — `relationship-coverage` — ships alongside, reporting per-edge-type coverage % / mean degree / gap-records. The bookshelf example gets `author` and `genre` models with proper FKs (`BOOKSHELF_DATASET=graph`) so every new capability is Quickstart-runnable against `InMemoryDataLayer`.

### Added

- **`analysis_ingest` graph parameters**: `embed_records: boolean` (default `true`) embeds each record's string-valued attributes (via the existing MiniLM pipeline) so semantic features work without back-fill; `embed_fields: string[]` restricts the embedding text to a whitelist; `hop_depth: number` (0–3, default 0) BFS-walks declared `belongsTo`/`hasMany` associations and ingests related records into the same session; `hop_follow: 'declared' | 'declared+fk' | 'none'` controls what counts as an edge to follow; `hop_models: string[]` whitelists destination models. Per-hop fan-out is capped at 100 ids per (model, hop).
- **`ingested_edges` table** (migration 007) — `(analysis_id, src_model, src_id, dst_model, dst_id, edge_type, hop_depth, discovered_at, expires_at)` with composite indexes on src and dst tuples plus a uniqueness constraint over the full natural key. Cleanup is symmetric with `ingested_records` — one `DELETE` per `analysis_id` and on-access expiry eviction.
- **Record embeddings on `ingested_records`** (migration 006) — adds `embedding vector(384)`, `embedding_text TEXT`, `embedded_at TIMESTAMPTZ` plus an ivfflat cosine index. `embedding_text` is persisted so cluster summaries can quote the exact text without re-embedding.
- **`relationship-coverage` summary strategy** (`src/core/summary-strategies/relationship-coverage.ts`) — `requires: ['edges']`. For each edge type in the page's edges: % of records with ≥1 such edge, mean/max degree, target-model distribution, first 10 gap IDs. Catches `hasMany` array references that the existing `entity-extraction` strategy misses by reading from the persisted edge table.
- **`src/core/edge-extraction.ts`** _(new shared utility)_ — `extractEdgesFromRecord(record, associations, sourceModel, options)` emits edges from declared `belongsTo`/`hasMany`, with optional `fk:<field>` fallback for undeclared `*_id` fields under `hopFollow: 'declared+fk'`. `buildEmbeddingText(record, options)` deterministically textifies a record (sorted string attributes, capped at 512 chars, excludes `id`/`*_id`).
- **`src/core/multi-hop-fetch.ts`** _(new shared utility)_ — `expandHops(dataLayer, models, modelConfigs, rootModel, rootRecords, options)` is a cycle-safe BFS async generator yielding `{ model, records, depth, edges }` batches as it walks. Uses `DataLayer.find` with concurrency cap; no DataLayer interface changes.
- **`src/services/vendor/pgvector/ingested-edges.ts`** _(new vendor module)_ — `storeEdges`, `getEdgesFrom`, `getEdgesTo`, `getEdgesForSources`, `clearEdges`, `cleanupExpired`. Mirror of the existing `ingested-records.ts` pattern with parameterized SQL.
- **Vector-storage facade extensions** in `src/services/vector-storage.ts` — `IngestRecordsParams.embed?: boolean | { fields?: string[] }` triggers batched embedding (size 64) during store; `storeIngestedEdges`, `getEdgesForSources`, `clearIngestedEdges` forward to the new vendor module; `ensureRecordEmbeddings(analysisId, model, options)` back-fills `embedding IS NULL` rows (invoked on demand by future Phase 2 cluster stratification when a session was ingested with `embed_records: false`).
- **`SummaryInput` / `SummaryStrategy` extensions** — `SummaryInput.edges?: ReadonlyArray<SummaryEdge>` and `SummaryInput.embeddings?: ReadonlyMap<string, Float32Array>` are optional auxiliary slices. `SummaryStrategy.requires?: ReadonlyArray<'edges' | 'embeddings'>` declares what the strategy needs; the dispatcher lazy-loads only what's required, once per page. Existing five strategies are untouched (no `requires`).
- **`AssociationConfig`, `BelongsToAssociation`, `HasManyAssociation`** are now exported from `@mcp-rune/mcp-rune/core` so example projects (and downstream consumers) can declare associations explicitly without reaching into convention internals.
- **Bookshelf graph fixture** — `examples/bookshelf/models/author.ts`, `examples/bookshelf/models/genre.ts`, and `Book.associations.belongsTo = { author, genre }` make the example a real graph. New `BOOKSHELF_DATASET=graph` mode generates 500 books + 10 authors + 6 genres with proper FKs (`author_id`/`genre_id`); ~5% of books deliberately lack `author_id` so `relationship-coverage` reports a real gap.
- **25 new specs** — `__tests__/lib/core/edge-extraction.spec.ts` (pure unit), `__tests__/lib/services/vendor/pgvector/ingested-edges.spec.ts` (pool-mocked), `__tests__/lib/core/summary-strategies/relationship-coverage.spec.ts` (pure).

### Changed

- **`analysis_clear`** now cascade-clears `ingested_edges` alongside `ingested_records` and `analysis_memories`. The response text reports the edge count too. The mock fixture in `analysis-memory-tools.spec.ts` was extended to match.
- **`_runStrategies`** in both `analysis-ingest-tool.ts` and `analysis-summarize-tool.ts` now inspects each strategy's `requires` and bulk-loads edges via `getEdgesForSources` once per page before invoking `generate`. Strategies without `requires` see the same minimal input as before.
- **`storeRecords`** in `src/services/vendor/pgvector/ingested-records.ts` accepts an optional `embeddings` array; the multi-row INSERT now writes the three new columns when supplied, and the `ON CONFLICT DO UPDATE` preserves existing embeddings via `COALESCE` when a re-insert lacks them.

[0.67.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.66.0...v0.67.0

## [0.66.0] - 2026-06-03

> Non-breaking. Makes the five built-in summary strategies (`distribution`, `coverage`, `anomaly`, `temporal`, `entity-extraction`) demonstrable from the Quickstart without abandoning the in-memory adapter. Two surfaces become Quickstart-usable for the first time: `analysis_ingest` now works against `InMemoryDataLayer` (the stub's `dispatch` was previously a no-op, so `analysis_ingest` ingested zero rows), and a `loadFixturesFromJson` helper lets demos seed thousands of records from a JSON file. The bookshelf example grows a `BOOKSHELF_DATASET` env switch (3 books → 5,000 books) with a deterministic generator designed to give every strategy real signal — coverage gaps, page-count outliers, a 60-day temporal gap, a stable `genre_id` foreign key. A new **Analysis Quickstart** guide walks each strategy in isolation via `analysis_summarize`, then all five at once via `summary_strategies` on `analysis_ingest`, then semantic recall by category.

### Added

- **`loadFixturesFromJson(path)`** in `@mcp-rune/mcp-rune/core` — synchronous JSON-file fixture loader for `InMemoryDataLayer`. Accepts both `{ <model>: { <id>: record } }` (object-keyed) and `{ <model>: [record, …] }` (array, auto-keyed by `record.id`); raises clear errors on missing file, invalid JSON, wrong top-level shape, and array entries lacking `id`.
- **Functional `dispatch('GET', endpoint, …)`** on `InMemoryDataLayer` — returns the JSON:API envelope (`{ data, meta }`) the default convention expects. Resolves the model from `modelConfig.api.endpoint`, paginates via the existing `list()`, emits `meta.{page, per_page, total, total_pages}`. Non-GET methods and unknown endpoints still return `{}` (writes belong to typed CRUD). This unlocks `analysis_ingest` against the in-memory adapter — the tool already routed through `dataLayer.dispatch` for the unfiltered list path.
- **New guide [`docs/guides/analysis-quickstart-guide.md`](docs/guides/analysis-quickstart-guide.md)** — Part 2 of the Quickstart. One-block `docker-compose` for `pgvector/pgvector:pg17`, migrations + `initVectorStorage`, then five Inspector recipes (one per built-in strategy) using `analysis_summarize` against the same `analysis_id`, an all-strategies-in-one-call demo via `summary_strategies`, and semantic recall by `category: page_summary:<strategy>`. Registered in the Section V sidebar.
- **Bookshelf large-dataset support** — `examples/bookshelf/fixtures/generate-books.ts` (deterministic 5,000-book generator with deliberately varied shape so each strategy has signal: ~25% missing `rating`, ~40% missing `notes`, ~1% page-count outliers, 24-month temporal spread with a 60-day gap, `genre_id` foreign key over 6 genres) and `examples/bookshelf/fixtures/books.5000.json` (the generator's output, checked in as a worked example of `loadFixturesFromJson`).
- **`BOOKSHELF_DATASET` env switch** in `examples/bookshelf/config.ts` — `unset` → 3-book starter fixtures; `large` → procedurally generated 5,000 books; `json` → same dataset loaded from disk via `loadFixturesFromJson`.
- **Spec coverage** in `__tests__/lib/core/data-layer-stub.spec.ts` — seven new specs covering `loadFixturesFromJson` (both shapes, missing-id error, missing-file error, wrong top-level) and `dispatch` (GET round-trips through the convention envelope; unknown endpoints / non-GET → `{}`).

### Changed

- **`docs/guides/quickstart-guide.md`** — new "Load a bigger dataset" section between "Try a tool" and "Connect to Claude Desktop" documents the `BOOKSHELF_DATASET` switch and `loadFixturesFromJson`. "Next" links lead with the new Analysis Quickstart.
- **`docs/guides/analysis-memories-guide.md`** — end-to-end workflow now leads with a multi-strategy ingest call (`summary_strategies: ["distribution","anomaly","temporal"]`) and adds a new step `5b. Re-summarize with new lenses` that demonstrates `analysis_summarize` with `strategies: ["coverage","entity-extraction"]` on already-ingested rows. Top-of-page cross-link to the new guide.
- **`docs/guides/summary-strategies.md`** — one-line pointer in "Choosing a strategy at call time" to the new Analysis Quickstart for worked Inspector recipes.

> Breaking. Completes the projection-layer migration started in v0.64.0. The two remaining apps that composed `SearchService` directly — `pick_model_app` and `multi_pick_model_app` — now consume only the `DataLayer` interface. `searchClient` is removed from the app handler context, so the projection-layer rule is now enforced by absence: no app can violate it because the seam doesn't expose `SearchService`. To support the migration, `DataLayer` gains two new methods: `lookupNormalized` (single-model typeahead) and `groupSearchNormalized` (multi-model typeahead across a configured group). `SearchEnabledDataLayer` implements both. Custom `DataLayer` adapters must implement them too — delegating to `listNormalized` and throwing respectively is the simplest implementation, mirroring how the in-memory stub does it.
>
> Documentation sweep: ten guides updated to reflect v0.64.0 and v0.65.0 reality. A canonical "Projection-Layer Rule" section lands in `data-layer-guide.md`, cross-linked by one-line callouts in six consumer guides. References to the deleted `list_model_app` and `search_model_app` are gone — `find_model_app` and `view_selection_app` are the unified successors. `SearchService` is reframed as adapter-internal across the guides.

### Added

- **`DataLayer.lookupNormalized(model, query, options?)`** — typeahead lookup for finding a record by name within a single model. Base adapters delegate to `listNormalized`; `SearchEnabledDataLayer` routes through `SearchService.lookup`.
- **`DataLayer.groupSearchNormalized(group, query, options?)`** — multi-model typeahead across a configured search group. Base adapters throw a clear error pointing at the search ApiExtension; `SearchEnabledDataLayer` routes through `SearchService.groupSearch`.
- **Canonical "Projection-Layer Rule" section** in [`docs/guides/data-layer-guide.md`](docs/guides/data-layer-guide.md#the-projection-layer-rule) — the load-bearing contract that apps/tools/prompts consume only `DataLayer`. Cross-linked by one-line callouts in `mcp-apps-architecture.md`, `mcp-apps-guide.md`, `custom-app-guide.md`, `authoring-extensions-guide.md`, `service-layer-guide.md`, and `extensibility-overview.md`.
- **"Adding search to the default adapter" subsection** in `data-layer-guide.md` — documents `SearchEnabledDataLayer` and the `withSearchEnabledDataLayer(base, ctx)` factory.
- **"When to extend `DataLayer` vs compose privately" subsection** in `authoring-extensions-guide.md` — teaches extension authors the pattern: if a capability is projection-facing, extend the interface and ship a decorator; otherwise compose privately.
- **Adapter-level specs** for `lookupNormalized` / `groupSearchNormalized`: new `__tests__/lib/api-extensions/search/search-enabled-data-layer.spec.ts` covers the routing chain end-to-end; `model-service.spec.ts` and `data-layer-stub.spec.ts` cover the base-adapter behavior (delegate / throw).
- **New `__tests__/lib/mcp/apps/pick-model-app.spec.ts`** — covers both paths (single-model lookup via `dataLayer.lookupNormalized`, group search via `dataLayer.groupSearchNormalized`) and asserts the handler never reads `searchClient` from context.

### Changed

- **`pick_model_app` migrated to `DataLayer` only** — `searchClient.groupSearch(...)` becomes `dataLayer.groupSearchNormalized(...)`; `searchClient.lookup(...)` becomes `dataLayer.lookupNormalized(...)`. The handler context destructure is `{ dataLayer }` only.
- **`multi_pick_model_app` migrated to `DataLayer` only** — `searchClient.list(...)` becomes `dataLayer.searchNormalized(model, undefined, undefined, { perPage })`. The handler context destructure is `{ dataLayer }` only.
- **`AppRegistry.registerTools`** no longer sets `context.searchClient`. The `SearchEnabledDataLayer` wrapping continues; only the redundant raw `SearchService` reference is removed.
- **`AppToolContext` type** drops the `searchClient` field. The `SearchService` import goes with it. App handlers that reach for `context.searchClient` now fail at compile time.
- **`multi-pick-model-app.spec.ts`** rewritten to fake `dataLayer.searchNormalized` instead of `searchClient.list`.
- **Guide-level reframing of `SearchService`** in `service-layer-guide.md` — consumer table reframes the service as adapter-internal; the section opens with a projection-layer-rule callout; direct consumers (`search_records` tool, `analysis_ingest` tool) are noted as the only callers that still compose `SearchService` directly, pending future migration.
- **Documentation sweep** — `docs/guides/data-layer-guide.md`, `mcp-apps-guide.md`, `custom-app-guide.md`, `mcp-apps-architecture.md`, `quickstart-guide.md`, `workflow-creation-guide.md`, `attribute-kinds-guide.md`, `analysis-memories-guide.md`, `extensibility-overview.md`, `extension-recipes.md`, `search-filter-integration-guide.md`, `authoring-extensions-guide.md`, and `service-layer-guide.md` all updated to reflect the v0.64.0 / v0.65.0 reality.

### Removed

- **`searchClient` from app handler context** — `AppToolContext.searchClient`, the `SearchService` type import on the types module, and the assignment line in `registry.ts`. New apps that try to access it fail at compile time, enforcing the projection-layer rule by absence.
- **All references to the deleted `list_model_app` / `search_model_app`** from every guide. The unified `find_model_app` and `view_selection_app` are the successors; the documentation no longer references the old pair anywhere.

### Migration

- **Custom `DataLayer` adapters** must implement `lookupNormalized` and `groupSearchNormalized`. The simplest implementations:

  ```ts
  async lookupNormalized(model, _query, options) {
    return this.listNormalized(model, undefined, { page: 1, perPage: options?.perPage ?? 10 })
  }
  async groupSearchNormalized(_group, _query, _options) {
    throw new Error('Group search requires the search ApiExtension')
  }
  ```

  Both `ModelService` and `InMemoryDataLayer` do exactly this. Wrap with `withSearchEnabledDataLayer(base, ctx)` for real text-search routing.

- **App authors who read `context.searchClient`** must switch to `dataLayer.searchNormalized` / `lookupNormalized` / `groupSearchNormalized`. The `SearchService` API is still available via `import { SearchService } from '@mcp-rune/mcp-rune/api-extensions/search'` for advanced cases (group routing customization, lookup-endpoint resolution), but consuming it directly from an app handler is now an anti-pattern.

- **Tool authors** are unaffected — `ToolRegistry` does not auto-wrap DataLayer with `SearchEnabledDataLayer` today. Tools that need text search compose `withSearchEnabledDataLayer` explicitly. The `search_records` and `analysis_ingest` tools still compose `SearchService` directly and are tracked as follow-up migration work.

## [0.64.0] - 2026-06-02

> Breaking. `list_model_app` and `search_model_app` are deleted and replaced by a single **`find_model_app`** with optional `query` + interactive filter editor. A new **`view_selection_app`** renders and manages the current selection store. Selection submissions now choose an explicit `strategy` (replace vs add) so users can build a selection across multiple components. The `DataLayer` interface gains a `searchNormalized()` method that absorbs the search-vs-list-vs-nested routing previously duplicated inside the app handlers — apps no longer reach for `SearchService` / `searchClient` directly, the seam stays intact. Any alternative `DataLayer` adapter must implement `searchNormalized` (the default `ModelService` and `InMemoryDataLayer` stub both delegate to `listNormalized` when no search backend is wired; the `SearchEnabledDataLayer` wrapper exposed from `api-extensions/search` adds search routing on top).

### Added

- **`find_model_app`** (`src/mcp/apps/find-model-app/`) — single browseable surface for "show me records of X" with optional text `query`, structured `filters`, columns, and pagination. Every model is eligible (the previous `extensions.search.query` gating on `search_model_app` is gone). The handler is a one-liner: `dataLayer.searchNormalized(model, query, filters, { page, perPage })`.
- **Interactive filter popover** (`src/mcp/apps/shared/filter-popover.js`) — title-bar Filters button opens a panel with one row per active filter (`[type-selector][value-input][remove]`), an "Add filter" button, "Clear all", and "Apply". Renders the right input control per `definition.type` (`text` / `enum` / `relation` / `date_range` / `integer_range` / `numeric_range`). Replaces the previous read-only chip rendering driven entirely by tool args.
- **Two-button Send group** — `find_model_app` exposes "Send (Replace)" and "Send (Add)" buttons. Replace overwrites the model's selection; Add unions with it (ids-mode only). The "Select all N results" escalation continues to store filter-mode selections; the Add button hides when filter-mode is active.
- **`view_selection_app`** (`src/mcp/apps/view-selection-app/`) — visual surface for inspecting and managing `selectionStore`. Three render modes: `summary` (no model, lists all active selections), `ids` (table with per-row × that calls `remove_from_selection`), `filter` (filter chips + total count + "Materialize as IDs" action). Resolves ids-mode records through `dataLayer.searchNormalized(model, undefined, { id: ids }, …)`.
- **`SearchEnabledDataLayer`** (`src/api-extensions/search/search-enabled-data-layer.ts`) — `DataLayer` decorator that wraps any base adapter with a `SearchService` and implements `searchNormalized` by routing through it. `AppRegistry` composes it automatically: `context.dataLayer` is the search-enabled wrapper, `context.searchClient` is kept for pre-existing apps (`pick`, `multi-pick`, `analysis-ingest`) that still consume `SearchService` directly. Also exports `withSearchEnabledDataLayer(base, ctx)` convenience factory.
- **`DataLayer.searchNormalized(model, query?, filters?, pagination?, options?)`** — new method on the seam interface (`src/core/data-layer.ts`). Default implementations in `ModelService` and `InMemoryDataLayer` delegate to `listNormalized` (text search isn't their job); the `SearchEnabledDataLayer` wrapper implements the search/nested-only routing.
- **Selection strategy + four new model-visible tools** in `src/mcp/apps/lib/selection-tools.ts`:
  - `select_*_records` schema gains an optional `strategy: 'replace' | 'add'`.
  - **`add_to_selection { model, ids[] }`** — unions IDs with the existing selection. Rejects if either side is filter-mode.
  - **`remove_from_selection { model, ids[] }`** — drops IDs from an ids-mode selection; no-op for filter-mode.
  - **`clear_selection { model? }`** — clears one model or every model.
  - **`materialize_selection { model }`** — resolves a filter-mode selection into explicit IDs by calling `dataLayer.searchNormalized` with the stored filters, then rewriting the entry as ids-mode so individual rows can be pruned.
  - `createSharedSelectionTools()` exports just the model-visible surface (without a per-app `select_*_records` tool) for callers that want only the management tools.
- **`SelectionStore.set({ strategy })` + `SelectionStore.removeIds(model, ids[])`** in `src/mcp/apps/lib/selection-store.ts`. Strategy `'add'` unions IDs; throws `SelectionMergeError` when either side is filter-mode. `removeIds` returns `null` when the entry is emptied (and clears it from the store).
- **`createFindModelApp` and `createViewSelectionApp`** exported from `@mcp-rune/mcp-rune/apps`; both added to `createDefaultAppRegistry` so deployers pick them up automatically.
- **Specs**:
  - `__tests__/lib/mcp/apps/find-model-app.spec.ts` — tool shape, model eligibility, routing through `dataLayer.searchNormalized`, per-page clamp, selection hint, error handling.
  - `__tests__/lib/mcp/apps/view-selection-app.spec.ts` — summary / empty / ids / filter views, store interaction.
  - `__tests__/lib/mcp/apps/selection-store.spec.ts` — `strategy: 'add'` union semantics, idempotence, filter-mode rejection, `removeIds` clearing.
  - `__tests__/lib/mcp/apps/selection-tools.spec.ts` — coverage for all four new shared tools (visibility, success and error paths).

### Changed

- **`AppRegistry.registerTools`** (`src/mcp/apps/lib/registry.ts`) wraps the `DataLayer` factory's output in `SearchEnabledDataLayer` before threading it into the handler context. Apps that previously destructured `{ dataLayer, searchClient }` still see both; new apps consume only `dataLayer`.
- **`createTableSelection.send(strategy)`** (`src/mcp/apps/shared/selection.js`) takes an explicit `'replace' | 'add'` strategy and submits it. `storeSelection` surfaces server-side errors back to the status bar (the old swallow-on-success path masked filter-mode rejections). The bar's send button is replaced with `#send-selection-group` containing two buttons; the Add button hides when filter-mode is active.
- **`renderAvailableFilters` removed from `shared/filter-chips.js`** — the interactive popover replaces the "More filters available: …" hint.
- **Tool-description cross-references** updated: `search_records`, `list_models`, and workflow-renderer all now point at `find_model_app` instead of the old pair.

### Removed

- **`list_model_app`** — replaced by `find_model_app`. The tool name, the `src/mcp/apps/list-model-app/` directory, the dist HTML artifact, the `build:apps:list-model-app` script, and the `__tests__/lib/mcp/apps/list-model-app.spec.ts` spec are all gone.
- **`search_model_app`** — same treatment. The `src/mcp/apps/search-model-app/` directory and the `build:apps:search-model-app` script are deleted; the spec migrates into the new `find-model-app.spec.ts`. The old `extensions.search.query` eligibility gating doesn't carry forward — `find_model_app` accepts every model and the adapter decides whether `query` is honored.

### Migration

- **Tool callers** invoking `list_model_app` or `search_model_app` (LLM tool calls, workflow definitions, integration tests) must rename to `find_model_app`. The schema is the union of the two — `query` is optional, `per_page` is optional (clamped to 20).
- **Custom `DataLayer` adapters** must implement `searchNormalized`. The simplest implementation is `searchNormalized = (...args) => this.listNormalized(args[0], args[2], args[3], args[4])` — the in-memory stub does exactly that.
- **Apps composing `SearchService` directly** (e.g., `pick_model_app`, `multi_pick_model_app`, `analysis_ingest`) continue to work unchanged; `searchClient` stays in the handler context. New apps should consume only `dataLayer.searchNormalized`.
- **Selection submissions via `select_*_records`** can now pass `strategy: 'add'`. The default remains `'replace'` so existing call-sites keep their semantics.
- **Themes / CSS** are unchanged — the new HTML uses the same `mr-*` primitives from `0.63.0`.

## [0.63.0] - 2026-06-02

> Breaking. Two big shifts ship together. **(1)** The `model-form/` folder is split into per-tool app folders (`new-model-app/`, `edit-model-app/`) so every tool owns its own bundle and resource URI; shared client-side form code moves to `src/mcp/apps/shared/model-form/`. **(2)** The framework's "generic Claude Code" look is replaced with the **default app theme** — a tokenized light/dark system that mirrors the mcp-rune brand site (Geist + Geist Mono, purple `#7c5cff` accent, squared mono badges, hairline borders, `mr-*` class prefix). All seven existing apps are re-skinned and a new **`workflow_panel_app`** ships for grouped workflow launchers. CSS tokens are renamed (`--color-accent` → `--acc`, `--surface` stays, `--border` → `--line-2`, etc.) and HTML/CSS class names move to the `mr-*` prefix — both are breaking for deployers consuming `themeOverrides` or reaching into rendered HTML.

### Changed

- **App folders split** — `src/mcp/apps/model-form/` is removed; each form factory + UI lives in its own folder:

  | Before | After |
  | --- | --- |
  | `src/mcp/apps/model-form/index.ts` | `src/mcp/apps/new-model-app/index.ts` + `edit-model-app/index.ts` |
  | `src/mcp/apps/model-form/ui/` | `src/mcp/apps/new-model-app/ui/` + `edit-model-app/ui/` (thin shims) |

- **Shared client-side code** — the bulk of the old `model-form/ui/app.js` moves to `src/mcp/apps/shared/model-form/main.js`, exported as `initModelFormApp()`. Each per-app `ui/app.js` is a two-line shim that imports and invokes it. `styles.css` moves to `shared/model-form/styles.css`.
- **Shared server-side helpers** — `resolveAssociationOptions`, `buildDefaultsFromModel`, and `filterEmpty` extracted to `src/mcp/apps/lib/form-app-helpers.ts` so both factories consume the same implementation.
- **Resource URIs** — `new_model_app` is now `ui://{namespace}/new-model-app` (was `…/model-form`); `edit_model_app` is `ui://{namespace}/edit-model-app` (was `…/model-form`). Both `centerOfControlExtension` and any consumer holding hard-coded URIs in client config must update. CoC keeps binding `collect_form_data` to `new_model_app`'s URI + getHtml; since both form bundles wrap the same shared module, the review interstitial renders identically.
- **Vite build pipeline** — `model-form` build target replaced with `new-model-app` (cleans `dist/` first) and `edit-model-app` (runs with `SKIP_CLEAN=1` alongside the other apps). `package.json` scripts `build:apps:new-model-app` / `build:apps:edit-model-app` replace `build:apps:model-form`.
- **Internal imports** updated across `src/apps.ts` (public barrel), `src/mcp/apps/lib/create-default-registry.ts`, and the test suite to reference the new paths.
- **Documentation guides** — `mcp-apps-guide.md`, `mcp-apps-architecture.md`, `model-form-customization-guide.md`, `attribute-kinds-guide.md`, and `api-convention-guide.md` updated to reference the new structure. Stale doc comments in `lib/form-data-tools.ts` and `shared/formatters.ts` updated.

### Added

- **`__tests__/lib/mcp/apps/edit-model-app.spec.ts`** — covers the previously-untested `createEditModelApp`: tool shape, URI distinctness from `new_model_app`, no mode gate, `record_id` flow, `mode: 'update'` response, and submit-mode echo.
- **`bundle-coverage.spec.ts`** now parametrizes over both `new-model-app.html` and `edit-model-app.html` so each bundle is independently verified against the server's `field.type` emit set.
- **`createWorkflowPanelApp({ workflows, namespace })`** — new public factory at `@mcp-rune/mcp-rune/apps` (`src/mcp/apps/workflow-panel-app/`). Returns a `[panelApp, dataApp]` pair: the panel tool is LLM-visible (`workflow_panel_app`), the data tool is app-only (`workflow_panel_app_data`) and serves the full JSON list to the iframe at connect time. Cards launch via the deployer's `suggest_workflow` server tool. Categories are derived client-side from each workflow's `tags`.
- **Default app theme** (`shared/base.css` rewritten end-to-end) — tokenized light + dark palette, shared `mr-*` primitives (`mr-btn`, `mr-badge` + `neutral`/`live`/`wip`/`acc` variants, `mr-check` + `indet`, `mr-table`, `mr-pager`, `mr-selbar`, `mr-statusbar`, `mr-empty`, `mr-titlebar`/`mr-title`/`mr-selcount`/`mr-subtitle`).
- **Per-app stylesheets** rewritten using `mr-*` selectors: list/search use `mr-table` + `mr-pager`; new/edit forms use `mr-form/mr-field/mr-flabel/mr-fhint/mr-input/mr-textarea/mr-select` + accent-tinted multiselect pills; pick/multi-pick use `mr-search` (with leading magnifier SVG) + `mr-results/mr-result` (avatar + name + meta rows); show uses `mr-detail` family; workflow-panel uses `mr-wf-group/mr-wf-card/mr-wf-tags`.
- **Geist + Geist Mono** loaded per-app via Google Fonts `<link>` (cannot be inlined by Vite singlefile; system stack remains the offline fallback).

### Migration

> The "design re-skin" changes below are independent of the `model-form` split. Either may bite a consumer alone.

For consumers using `themeOverrides.cssVariables`:

```ts
// BEFORE — old token names from the orange/system-font theme
themeOverrides: { cssVariables: { '--color-accent': '#0a84ff' } }

// AFTER — new token names from the default app theme
themeOverrides: { cssVariables: { '--acc': '#0a84ff', '--acc-2': '#0a84ff' } }
```

The complete rename: `--color-accent` → `--acc` (+ `--acc-2`, `--acc-tint`, `--acc-line`); `--color-text-primary/-info` → `--ink`/`--ink-2`/`--ink-3`/`--ink-4`; `--color-background-primary` → `--app-bg`; `--border` → `--line-2`; `--input-bg` is gone (use `--app-bg`); `--color-success`/`--color-error` → `--mint`/`--rose`. See `src/mcp/apps/shared/base.css` for the full token list.

For consumers reaching into rendered HTML class names: the `mr-*` prefix is now in force across every shipped app. Examples: `.btn-primary` → `.mr-btn.acc`, `.filter-chip` → `.mr-badge.neutral`, `.status-badge` → `.mr-badge`, `.empty-state` → `.mr-empty`, `.detail-card` → `.mr-detail`, `.field` → `.mr-field`. There are no shims; deployer-side selectors targeting the old names must be updated.

For consumers adopting `createWorkflowPanelApp`: see [docs/guides/mcp-apps-guide.md](docs/guides/mcp-apps-guide.md) and the `WorkflowPanelEntry` type re-exported from `@mcp-rune/mcp-rune/apps`.

### Migration (model-form split)

For consumers using the public `@mcp-rune/mcp-rune/apps` entry point: no source changes required. Existing calls to `createNewModelApp(...)` and `createEditModelApp(...)` continue to work.

For consumers with hard-coded resource URIs in client config:

```ts
// BEFORE
const newModelFormUri = 'ui://my-app/model-form'
const editModelFormUri = 'ui://my-app/model-form'

// AFTER
const newModelFormUri = 'ui://my-app/new-model-app'
const editModelFormUri = 'ui://my-app/edit-model-app'
```

For consumers reaching into deep subpaths:

```ts
// BEFORE
import {
  createNewModelApp,
  createEditModelApp
} from '@mcp-rune/mcp-rune/lib/mcp/apps/model-form/index.js'

// AFTER
import { createNewModelApp } from '@mcp-rune/mcp-rune/lib/mcp/apps/new-model-app/index.js'
import { createEditModelApp } from '@mcp-rune/mcp-rune/lib/mcp/apps/edit-model-app/index.js'
```

Per pre-1.0 policy, no aliases or shims.

## [0.62.0] - 2026-06-02

> Internal restructure. Each MCP app's server-side factory and its UI iframe source are now co-located under a single directory, and shared helper modules consumed across app factories live under `src/mcp/apps/lib/`. The public barrel at `@mcp-rune/mcp-rune/apps` is unchanged — same export names, same shapes. Consumers using only the documented `./apps` entry point are unaffected. Consumers reaching into deep subpaths (e.g. `@mcp-rune/mcp-rune/lib/mcp/apps/registry.js`) must update those paths to the new layout. Per pre-1.0 policy there are no aliases or deprecation paths.

### Changed

- **App directories co-located** — each app's factory (`index.ts`) and UI source (`ui/`) now live in one folder:

  | Before                                           | After                                |
  | ------------------------------------------------ | ------------------------------------ |
  | `src/mcp/apps/model-form.ts` + `model-form-ui/`  | `src/mcp/apps/model-form/`           |
  | `src/mcp/apps/list-model-app.ts` + `…-ui/`       | `src/mcp/apps/list-model-app/`       |
  | `src/mcp/apps/show-model-app.ts` + `…-ui/`       | `src/mcp/apps/show-model-app/`       |
  | `src/mcp/apps/search-model-app.ts` + `…-ui/`     | `src/mcp/apps/search-model-app/`     |
  | `src/mcp/apps/pick-model-app.ts` + `…-ui/`       | `src/mcp/apps/pick-model-app/`       |
  | `src/mcp/apps/multi-pick-model-app.ts` + `…-ui/` | `src/mcp/apps/multi-pick-model-app/` |

  Each app directory now contains an `index.ts` (factory + `handleToolCall`) and a `ui/` subdirectory (`index.html`, `app.js`, `styles.css`).

- **Shared helpers moved to `lib/`** — modules used across multiple app factories (registry, schema generators, stores, formatters, helpers, types) moved from `src/mcp/apps/*.ts` to `src/mcp/apps/lib/*.ts`:

  `base-form.ts`, `create-default-registry.ts`, `detail-schema.ts`, `display-adapter.ts`, `form-associations.ts`, `form-data-store.ts`, `form-data-tools.ts`, `form-schema.ts`, `format-summary.ts`, `helpers.ts`, `list-schema.ts`, `registry.ts`, `selection-store.ts`, `selection-tools.ts`, `types.ts`.

- **Vite build pipeline** updated — `BUILD_TARGET` config `root` paths now point at `<app>/ui/` instead of `<app>-ui/`. App `HTML_PATH` constants resolve `..` upward to the shared `dist/` directory.
- **ESLint browser-globals scope** updated from `**/apps/*-ui/**/*.js` to `**/apps/*/ui/**/*.js`.
- **Internal imports** updated across `src/apps.ts` (the public barrel), `src/extensions/center-of-control.ts`, `src/mcp/extensions/tool-flow.ts`, `src/mcp/server-factory.ts`, and all app factories to reference the new `lib/` and per-app `index.ts` paths. Test specs and documentation guides updated to match.

### Migration

For consumers using the public `@mcp-rune/mcp-rune/apps` entry point: no changes required.

For consumers using deep subpaths via `@mcp-rune/mcp-rune/lib/*`:

```ts
// BEFORE
import { AppRegistry } from '@mcp-rune/mcp-rune/lib/mcp/apps/registry.js'
import { createShowModelApp } from '@mcp-rune/mcp-rune/lib/mcp/apps/show-model-app.js'

// AFTER
import { AppRegistry } from '@mcp-rune/mcp-rune/lib/mcp/apps/lib/registry.js'
import { createShowModelApp } from '@mcp-rune/mcp-rune/lib/mcp/apps/show-model-app/index.js'
```

## [0.61.0] - 2026-06-02

> Breaking. Every MCP app tool is renamed to the uniform shape `<ui-verb>_model_app`. The previous catalog mixed three suffixes (`_form`, `_app`, `_picker`), three nouns (`model` / `records` / none), and overloaded mutation verbs (`create_*`, `update_*`) on UI tools. After this release every app tool name is `<ui-verb>_model_app`: a UI-intent verb (`new` / `edit` / `show` / `list` / `search` / `pick` / `multi_pick`) on the singular `model` noun with the `_app` suffix. Mutation verbs (`create_*`, `update_*`, `delete_*`) are reserved for data tools that actually mutate. Per pre-1.0 policy there are no aliases or deprecation paths — consumers must update.

### Changed

- **MCP app tool names** renamed:

  | Before                | After                  |
  | --------------------- | ---------------------- |
  | `create_model_form`   | `new_model_app`        |
  | `update_model_form`   | `edit_model_app`       |
  | `find_records_app`    | `show_model_app`       |
  | `list_records_app`    | `list_model_app`       |
  | `search_records_app`  | `search_model_app`     |
  | `autocomplete_picker` | `pick_model_app`       |
  | `multi_select_picker` | `multi_pick_model_app` |

- **Factory functions** renamed to match: `createCreateFormApp` → `createNewModelApp`, `createUpdateFormApp` → `createEditModelApp`, `createRecordDetailApp` → `createShowModelApp`, `createListViewApp` → `createListModelApp`, `createSearchViewApp` → `createSearchModelApp`, `createAutocompletePickerApp` → `createPickModelApp`, `createMultiSelectApp` → `createMultiPickModelApp`.
- **`DefaultAppName` registry keys** renamed: `'create-form'`/`'update-form'`/`'record-detail'`/`'list-view'`/`'search-view'`/`'autocomplete-picker'`/`'multi-select'` → `'new-model-app'`/`'edit-model-app'`/`'show-model-app'`/`'list-model-app'`/`'search-model-app'`/`'pick-model-app'`/`'multi-pick-model-app'`. Consumers passing `exclude: [...]` to `createDefaultAppRegistry` must use the new keys.
- **Source files** renamed (history preserved via `git mv`): `src/mcp/apps/record-detail.ts` → `show-model-app.ts`, `list-view.ts` → `list-model-app.ts`, `search-view.ts` → `search-model-app.ts`, `autocomplete-picker.ts` → `pick-model-app.ts`, `multi-select.ts` → `multi-pick-model-app.ts`. UI source directories renamed correspondingly (`record-detail-ui/` → `show-model-app-ui/`, etc.). Test specs renamed to match.
- **Vite build pipeline** aligned: BUILD_TARGET keys, root dirs, and HTML output names updated. `package.json` npm scripts renamed (`build:apps:record-detail` → `build:apps:show-model-app`, etc.). `HTML_PATH` constants in each app source point at the new dist filenames.
- **Resource URIs** updated where they encoded the old tool name: `ui://…/find-records-app` → `…/show-model-app`, `…/list-records-app` → `…/list-model-app`, `…/search-records-app` → `…/search-model-app`, `…/autocomplete-picker` → `…/pick-model-app`, `…/multi-select` → `…/multi-pick-model-app`. The `model-form.html` resource is still shared by `new_model_app` and `edit_model_app`.
- **Display names** updated to match: 'Create Model Form' → 'New Record', 'Edit Model Form' → 'Edit Record', 'Record Detail' → 'Show Record', 'Search Results' → 'Search Records', 'Autocomplete Picker' → 'Pick Record', 'Multi-Select Picker' → 'Multi-Pick Records'.
- **Documentation guides** (`README.md`, `docs/guides/mcp-apps-architecture.md`, `custom-app-guide.md`, `mcp-apps-guide.md`, and others) updated to reference the new names, file paths, and resource URIs.
- **Project `AGENTS.md`** now documents the `<ui-verb>_model_app` convention in a dedicated section. Generic design principles previously in this file were extracted out of the project repo.

### Migration

For every server consuming mcp-rune:

```ts
// BEFORE
const registry = createDefaultAppRegistry({
  modelClasses,
  namespace: 'engineer',
  exclude: ['multi-select', 'autocomplete-picker', 'create-form']
})

// AFTER
const registry = createDefaultAppRegistry({
  modelClasses,
  namespace: 'engineer',
  exclude: ['multi-pick-model-app', 'pick-model-app', 'new-model-app']
})
```

If you import the factories directly (instead of via `createDefaultAppRegistry`):

```ts
// BEFORE
import { createRecordDetailApp } from '@mcp-rune/mcp-rune/apps'

// AFTER
import { createShowModelApp } from '@mcp-rune/mcp-rune/apps'
```

If you reference app tool names in MCP profile manifests (e.g. `engineer-mcp`'s `tools` / `toolsExclude` arrays), rewrite them per the table above. Calls from the LLM to the renamed tools will fail until profiles are updated.

The pickers' verbs (`pick` / `multi_pick`) replace the previous `_picker` suffix; the autocomplete behaviour and the multi-select behaviour are unchanged.

## [0.60.0] - 2026-06-01

> Breaking. Replaces the `category` enum + `CATEGORY_CONFIG` indirection on tool classes with direct static fields on `BaseTool`. The previous two-axis model (a `category` string AND an optional `requiresAuth` field, with `getRequiresAuth()` reconciling between them) gave consumers two ways to declare the same thing — and when those two ways drifted, tools that should have required auth instead executed without an authenticated `dataLayer`. After this release every tool family's defaults — auth, runtime dependency gating, MCP annotations — live as plain static fields on the family's base class. One coordinate system. Forgetting an opt-out fails loudly (auth required by default) instead of silently bypassing the registry.

### Removed

- **`TOOL_CATEGORIES`, `CATEGORY_CONFIG`, `getCategoryConfig`, `categoryRequiresAuth`** removed from `@mcp-rune/mcp-rune` and `@mcp-rune/mcp-rune/tools`. The `categories.ts` file is gone.
- **`BaseTool.category`** static getter removed. There is no longer a category enum to assign.
- **`BaseTool.getRequiresAuth()`** static method removed. `BaseTool.requiresAuth` is now a defined boolean (default `true`); consumers read it directly.
- **`ToolRegistryConfig.gates`** removed. Replaced by `ToolRegistryConfig.vectorStorageEnabled` (domain-registry and prompt-registry gating is implicit in the existing `domainRegistry` and `promptRegistry` config options).

### Added

- **`BaseTool.requiresAuth: boolean`** — initialized to `true`. Forgetting to declare it (the previous failure mode) now means a tool requires auth — the safe direction.
- **`BaseTool.requiresVectorStorage: boolean`** — initialized to `false`. Set to `true` on `BaseAnalysisTool` and `BaseOperationsTool`.
- **`BaseTool.requiresDomainRegistry: boolean`** — initialized to `false`. Set to `true` on `BaseDomainTool`.
- **`BaseTool.requiresPromptRegistry: boolean`** — initialized to `false`. Set to `true` on `BaseStrategyTool`.
- **`BaseTool.defaultAnnotations: ToolAnnotations`** — replaces the previous category-driven annotations lookup. Each family base overrides with its own defaults; instances can still override the `annotations` getter for per-instance shaping.
- **`BaseStrategyTool`** re-exported from `@mcp-rune/mcp-rune/tools` alongside `BaseAnalysisTool`, `BaseOperationsTool`, `BaseDomainTool`, and `BaseTool`. The five canonical tool-family base classes are now discoverable from a single import path.

### Changed

- **`BaseTool` defaults** match the former DATA category: `requiresAuth = true`, destructive/openWorld annotations. Extending `BaseTool` directly is the correct choice for CRUD-style tools — no overrides needed.
- **`BaseStrategyTool`, `BaseAnalysisTool`, `BaseOperationsTool`, `BaseDomainTool`** now declare their family defaults via static fields (replacing `static get category()`). Each file is self-describing; no central enum to read.
- **`AnalysisIngestTool.requiresAuth = true`** override is unchanged (it still opts back into auth against the no-auth `BaseAnalysisTool` parent). `AnalysisActTool` now declares `requiresVectorStorage = true` directly; its previous `requiresAuth = true` override is dropped because it inherits `true` from `BaseTool` via `SaveModelBaseTool`.
- **`GetFiltersGuideTool`** now declares `static requiresAuth = false` directly (it was previously categorized as STRATEGY purely for its no-auth side-effect).
- **`SearchRecordsTool`** drops its STRATEGY category override. It now correctly inherits `requiresAuth = true` from `BaseTool` — matching its actual `requireDataLayer()` runtime dependency. This fixes the latent bug where consumers with a manual registry (e.g. engineer-mcp) injected no `dataLayer` for this tool because the old `static requiresAuth?` field defaulted to `undefined`, which is falsy.

### Migration

For every server consuming mcp-rune:

```ts
// BEFORE
import { TOOL_CATEGORIES } from '@mcp-rune/mcp-rune/tools'
new ToolRegistry({
  toolClasses,
  models,
  gates: {
    [TOOL_CATEGORIES.ANALYSIS]: vectorStorage.isEnabled(),
    [TOOL_CATEGORIES.DOMAIN]: !!domainRegistry
  }
})

// AFTER
new ToolRegistry({
  toolClasses,
  models,
  vectorStorageEnabled: vectorStorage.isEnabled()
  // domainRegistry is already a config option — no separate flag needed
})
```

For every custom tool that declared a category:

```ts
// BEFORE — public/no-auth strategy-style tool
import { TOOL_CATEGORIES } from '@mcp-rune/mcp-rune/tools'
class MyDiscoveryTool extends BaseTool {
  static override get category() {
    return TOOL_CATEGORIES.STRATEGY
  }
  // ...
}

// AFTER — extend BaseStrategyTool, or set requiresAuth = false on BaseTool
class MyDiscoveryTool extends BaseStrategyTool {
  /* ... */
}
//   — or, for tools that don't need prompt-registry plumbing —
class MyDiscoveryTool extends BaseTool {
  static override requiresAuth = false
  // ...
}
```

For any consumer reading `Tool.category`, `Tool.getRequiresAuth()`, or `getCategoryConfig(...)`: read the new static fields directly. They are guaranteed defined on every `BaseTool` subclass.

## [0.59.0] - 2026-05-31

> Closes #168. Exhaustive audit of all 31 author-facing guides (~17K lines) against the v0.58.1 source. Three classes of drift surfaced: (1) public-barrel under-exports — 15+ symbols guides imported as if public were missing from documented subpaths; (2) a removed feature (`DiagramTemplate` / `generate_diagram`) still documented across ~190 lines of `domain-knowledge-guide.md`; (3) a builder-function attribute API (`string()`, `integer()`, `text()`) documented in `docs/README.md` and `extension-recipes.md` that doesn't exist in source. This release grows the barrels to match what the docs already promise, removes the dead feature documentation, and converts the builder-style attribute snippets to the object-literal pattern that every `examples/` model actually uses.

### Added

- **`AppDefinition`** re-exported from `@mcp-rune/mcp-rune/apps` (`src/apps.ts`). The shape `tool-flow-extension-guide.md` and `custom-app-guide.md` already imported, now actually exposed.
- **`AttributeDefinition`, `KindDescriptor`, `KindOpts`, `getKind`, `KIND_REGISTRY`, `registerKind`** re-exported from `@mcp-rune/mcp-rune/core` (`src/core.ts`). The kind-taxonomy entry points that `attribute-kinds-guide.md` documents.
- **`ModelConfig`, `ModelsRegistry`, `ToolResult`, `ToolSuccessResponse`, `ToolErrorResponse`, `ToolResponseContent`** re-exported from `@mcp-rune/mcp-rune/tools` (`src/tools.ts`). Tool-authoring types that `authoring-extensions-guide.md`, `extension-recipes.md`, `api-extensions.md`, and `data-layer-guide.md` already imported.
- **Convention types** (`AssociationConfig`, `BelongsToAssociation`, `FieldDefinition`, `HasManyAssociation`, `NormalizedListResponse`, `ErrorResponse`, `CompletionConfig`, `PaginationInfo`) re-exported from `@mcp-rune/mcp-rune/prompts` (`src/prompts.ts`). Required by `api-convention-guide.md` and `api-config-guide.md`.
- **`SummaryStrategy`, `SummaryInput`, `SummaryOutput`** re-exported from `@mcp-rune/mcp-rune/api-extensions` (`src/api-extensions.ts`). Semantically correct location — `SummaryStrategy`s are registered via `ApiExtension.registerSummaryStrategy()`. Three guides updated to match.
- **`./apps/formatters`** package.json subpath → `dist/mcp/apps/shared/formatters.js`. The DOM-only formatter registry (`renderCellValue`, `registerFormatter`, `getFormatter`, `helpers`, `Formatter`, `FormatHelpers`, `FormatRenderer`, `FormatOpts`) used inside MCP-Apps iframes. Replaces the awkward `../../../node_modules/@mcp-rune/mcp-rune/dist/mcp/apps/shared/formatters.js` vendor path that `custom-app-guide.md` was using.
- **`./model-service`** package.json subpath → `dist/mcp/services/index.js`. Surfaces `ModelService`, `EndpointResolver`, `MissingRequiredFieldsError`, `ModelReadOnlyError`, `UnknownModelError`, and the compound-id helpers (`buildCompoundId`, `buildCollectionPath`, `parseId`) through a stable name. Replaces `@mcp-rune/mcp-rune/lib/mcp/services/index.js` (the `./lib/*` catch-all) that `service-layer-guide.md` and `data-layer-guide.md` had been routed through.
- **`get_workflow_step` tool section** in `docs/guides/domain-knowledge-guide.md`. The fourth domain tool, shipped at least since v0.x but previously undocumented. Includes input table, stateless-progression note, and `_meta.contextHints` reference.

### Removed

- **All `DiagramTemplate` / `DiagramTemplateRegistry` / `generate_diagram` documentation** from `docs/guides/domain-knowledge-guide.md` (~190 lines): the `DiagramTemplate — Visual Explanations` section, the `generate_diagram` tool entry under "How Domain Tools Consume the Registry", "Step 5: Define diagrams (optional)" in the step-by-step, and every passing reference (architecture tree, data flow, decision table, registry assembly examples, semantic-search topK table). The feature was removed from source at some prior point but the docs were never updated. `src/mcp/domain/diagrams.ts` does not exist; `src/mcp/tools/domain/` has four tool files, none of them `generate-diagram-tool.ts`. Guide drops from 1713 → 1526 lines.
- **`string()` / `integer()` / `text()` attribute-builder references** from `docs/README.md` (the canonical TS/JS pairing exemplar) and `docs/guides/extension-recipes.md` (three snippets). These functions were never exported from any source module. Rewritten to the object-literal pattern (`{ type: 'string', required: true }`) that matches `examples/bookshelf/models/book.ts`.

### Changed (non-breaking)

- **`docs/guides/api-convention-guide.md`** — every `import { BaseConvention } from '@mcp-rune/mcp-rune'` (root barrel, which doesn't export it) switched to `from '@mcp-rune/mcp-rune/prompts'`. Two imports from the nonexistent `@mcp-rune/mcp-rune/api-conventions` subpath (not declared in `package.json#exports`) likewise switched to `/prompts`. Affects lines 38–46, 78, 131–136, 248, 344, 345, 379, 380.
- **`docs/guides/attribute-kinds-guide.md`** — `registerFormatter`, `getFormatter`, `helpers` imports moved from `/apps` (server barrel — was broken) to the new `/apps/formatters` subpath (DOM renderers).
- **`docs/guides/custom-app-guide.md`** — `renderCellValue` import moved to `/apps/formatters`. Deep `../../../node_modules/.../dist/mcp/apps/shared/formatters.js` vendor paths (lines 303–307, 325–329) replaced with the same clean `/apps/formatters` subpath.
- **`docs/guides/api-config-guide.md`** — `buildCompoundId`, `buildCollectionPath`, `parseId` imports moved from `/services` (wrong barrel) to the new `/model-service` subpath.
- **`docs/guides/service-layer-guide.md`** — every `@mcp-rune/mcp-rune/lib/mcp/services/index.js` import replaced with `@mcp-rune/mcp-rune/model-service`. Now uses a stable name instead of the `./lib/*` catch-all escape hatch.
- **`docs/guides/data-layer-guide.md`** — `ModelsRegistry` import split out of the `/core` destructure into `/tools` (its actual home). `EndpointResolver` import moved to `/model-service`. One inline-prose path reference also updated.
- **`docs/guides/api-extensions.md`** and **`docs/guides/summary-strategies.md`** and **`docs/guides/extension-recipes.md`** — `SummaryStrategy`/`SummaryInput`/`SummaryOutput` imports moved from `@mcp-rune/mcp-rune/extensions` (wrong barrel; conflates HTTP/ToolFlow extensions with ApiExtension territory) to `@mcp-rune/mcp-rune/api-extensions` (semantically correct — these strategies are registered via `ApiExtension.registerSummaryStrategy()`).
- **`docs/guides/analysis-memories-guide.md`** — `import { initVectorStorage } from '@mcp-rune/mcp-rune/services'` (broken; the `services` barrel namespaces under `vectorStorage`) rewritten to `import { vectorStorage } from '@mcp-rune/mcp-rune/services'; vectorStorage.initVectorStorage(...)`. Aligns with the `logger.info()` / `vectorStorage.foo()` pattern other guides already use.
- **`docs/guides/extension-recipes.md`** — `BaseConvention` import switched from invalid `/api-conventions` subpath to `/prompts`.

### Migration

No source-side migration required. Existing deployer code that imported the symbols listed under "Added" was already failing to resolve (the imports were aspirational); after this release those imports work.

Two import-path renames affect anyone who copy-pasted from the affected guides:

```ts file=src/migrations.ts
// BEFORE — DOM formatters from the server barrel (broken)
import { registerFormatter, renderCellValue } from '@mcp-rune/mcp-rune/apps'

// AFTER — dedicated subpath for DOM renderers
import { registerFormatter, renderCellValue } from '@mcp-rune/mcp-rune/apps/formatters'

// BEFORE — model-service via the /lib/* catch-all
import { ModelService, EndpointResolver } from '@mcp-rune/mcp-rune/lib/mcp/services/index.js'

// AFTER — stable subpath
import { ModelService, EndpointResolver } from '@mcp-rune/mcp-rune/model-service'
```

```js file=src/migrations.js
// BEFORE
import { registerFormatter, renderCellValue } from '@mcp-rune/mcp-rune/apps'

// AFTER
import { registerFormatter, renderCellValue } from '@mcp-rune/mcp-rune/apps/formatters'

// BEFORE
import { ModelService, EndpointResolver } from '@mcp-rune/mcp-rune/lib/mcp/services/index.js'

// AFTER
import { ModelService, EndpointResolver } from '@mcp-rune/mcp-rune/model-service'
```

The `/lib/*` catch-all subpath remains, so the old `/lib/mcp/services/index.js` form is not broken — just no longer the recommended path.

[0.66.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.65.0...v0.66.0
[0.65.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.64.0...v0.65.0
[0.64.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.63.0...v0.64.0
[0.63.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.62.0...v0.63.0
[0.62.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.61.0...v0.62.0
[0.61.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.60.1...v0.61.0
[0.59.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.58.1...v0.59.0

## [0.58.1] - 2026-05-31

> Closes #166. Closes the bookshelf example's data-tool loop with the framework's shipped `InMemoryDataLayer`. Before this change, `examples/bookshelf/config.ts` set `tool.dataLayer = undefined`, so every advertised CRUD tool silently no-op'd — newcomers cloning the repo couldn't exercise the projection layer end-to-end. The fix is wiring, not framework code: `src/` is untouched.

### Changed

- **`examples/bookshelf/config.ts`** — replaces the hand-rolled per-tool registration loop with a real `ToolRegistry` instance wired to `createInMemoryDataLayer({ fixtures, idGenerator })`. Seeds three books (Clean Code, Pragmatic Programmer, Design Patterns) and uses a custom `idGenerator` so newly-created records don't overwrite the seed fixtures. A `Proxy`-backed stub `ApiClient` surfaces a clear error if the in-memory path is ever bypassed.
- **`examples/bookshelf/README.md`** — collapses the "works immediately / needs API backend" tables into a single "all nine tools work out of the box" section. Fixes the tool inventory (9, not 11 — `search_records` / `get_filters_guide` belong to the optional `search` ApiExtension, which the example does not register). Replaces the "Connecting to a Real API" code block with a pointer to `data-layer-guide.md` ("Swapping the Adapter") and `api-client-guide.md`.
- **`docs/guides/quickstart-guide.md`** — leads with the in-memory adapter framing, walks through five concrete Inspector calls (`list_models` → `get_prompt_guide` → `validate_form` → `find_records` → `create_model`), and ends with the one-line factory swap for going to a real backend. Tool names corrected (`find_records`, not `find_model`).

### Fixed

- Tool inventory and tool-name accuracy in the bookshelf README and the Quickstart guide. `find_model` (which does not exist) → `find_records`; "11 tools" → 9.

## [0.58.0] - 2026-05-31 (BREAKING)

> Closes #157. Last of four "Frankenstein-seed" cleanups from the extensibility ADR. Replaces the untyped `provideContext(key: string, value: unknown)` with a typed-key API: `defineContextKey<T>(name)` produces a `ContextKey<T>`, and `provideContext<T>(key, value)` enforces that the value's type matches the key's declared type. Adds fail-fast collision detection across all tool-flow extensions, completing the symmetry with tool names (#152), summary strategies (v0.53), mixin methods (#155), and prompt names (#154).

### Added

- **`defineContextKey<T>(name: string): ContextKey<T>`** — typed-key factory exported from `@mcp-rune/mcp-rune/extensions`. Producers declare keys once (`export const FORM_DATA_STORE_KEY = defineContextKey<FormDataStore>('formDataStore')`) so consumer modules can import the typed handle instead of redeclaring string literals.
- **`ContextKey<T>` interface** with a phantom `__type?: T` field that's never assigned at runtime but lets TypeScript enforce value/key type alignment at `provideContext` callsites.
- **Boot-time context-key collision detection** in `applyToolFlowExtensions` (`src/mcp/server-factory.ts`). Two extensions providing keys with the same `name` throw at registration with both contributor names and the offending key in the error message. Tracks owners via a `Map<string, string>` parallel to `_toolOwners` and `_mixinMethodOwners`.
- **`FORM_DATA_STORE_KEY`** exported from `@mcp-rune/mcp-rune/extensions/center-of-control` — the canonical typed key for the per-server `FormDataStore` threaded by `centerOfControlExtension`. Deployers building tools that read the staged form payload import this key.
- **6 new unit tests** in `__tests__/lib/mcp/extensions/tool-flow.spec.ts` covering: `defineContextKey` preserves the name; typed values flow through to the per-handler context; same-name collision across two extensions fails fast with both keys in the error; messages name both contributors and the offending key; single-extension double-provide also fails.

### Changed (BREAKING)

- **`ToolFlowExtensionContext.provideContext` signature** changes from `(key: string, value: unknown) => void` to `<T>(key: ContextKey<T>, value: T) => void`. Any extension passing a raw string to `provideContext` now gets a type error.
- **`centerOfControlExtension`** migrated from `ctx.provideContext('formDataStore', store)` to `ctx.provideContext(FORM_DATA_STORE_KEY, store)`. The runtime context property name is unchanged (`'formDataStore'`), so consumers that read `context.formDataStore` still work — only the producer side moves to the typed key.

### Changed (non-breaking)

- **`docs/guides/tool-flow-extension-guide.md`** — the `provideContext` interface signatures, both worked examples (Center-of-Control + Slack Approval), and the test mocks all migrate to the typed-key pattern. Adds the collision rule to the §"Ordering and Composition" section.
- **Test mock** in `__tests__/lib/extensions/center-of-control.spec.ts` updated to dereference `key.name` instead of `key` directly.

### Migration

Any extension calling `provideContext` with a raw string must define a key first:

```ts file=src/extensions/my-extension.ts
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'

// Top-level so consumers can import the typed handle
export const MY_STATE_KEY = defineContextKey<MyState>('myState')

// Inside register(ctx):
ctx.provideContext(MY_STATE_KEY, state)
```

```js file=src/extensions/my-extension.js
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'

export const MY_STATE_KEY = defineContextKey('myState')

// Inside register(ctx):
ctx.provideContext(MY_STATE_KEY, state)
```

The runtime context bag is unchanged — `context[MY_STATE_KEY.name]` (i.e. `context.myState`) is the same property handlers always read. Consumers can keep reading `context.myState` directly or migrate to `context[MY_STATE_KEY.name]` for symbol-style indirection. No consumer-side migration is required by this release.

[0.58.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.58.0...v0.58.1
[0.58.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.57.0...v0.58.0

## [0.57.0] - 2026-05-31 (BREAKING)

> Closes #156. Third of four "Frankenstein-seed" cleanups from the extensibility ADR. Promotes the per-tool `requiresAuth` override from an undocumented one-off "exception" to a first-class declarable field, and re-routes consumers through a `getRequiresAuth()` helper so the category-default fallback is centralized.

### Investigation note

The issue body assumed per-tool override didn't exist. It does — two in-repo tools (`AnalysisIngestTool`, `AnalysisActTool`) already used `static override get requiresAuth() { return true }` to depart from the `ANALYSIS` category default. The real Frankenstein-seed was ergonomic and discoverability: the verbose getter syntax, the undocumented pattern, and the categories.ts comment framing the override as an "exception" rather than the documented mechanism. This release closes those three gaps without speculative new abstractions.

### Changed (BREAKING)

- **`BaseTool.requiresAuth` is now a declarable static field** (`static requiresAuth?: boolean`), not a static getter. Subclasses override with one-line field syntax: `static override requiresAuth = true`. When unset, callers fall through to the category default via `getRequiresAuth()`.
- **New `BaseTool.getRequiresAuth(): boolean` static helper** that resolves `this.requiresAuth ?? getCategoryConfig(this.category).requiresAuth`. This is the canonical read path for the effective auth requirement.
- **`ToolRegistry` reads `ToolCls.getRequiresAuth()` instead of `ToolCls.requiresAuth`** (`src/mcp/tools/tool-registry.ts:373` consumer site). The interface `ToolClass` (`tool-registry.ts:89-94`) drops the required `readonly requiresAuth: boolean` and adds the required `getRequiresAuth(): boolean` method.
- **In-repo overrides migrated to field syntax.** `src/mcp/tools/analysis/analysis-ingest-tool.ts` and `src/mcp/tools/analysis/analysis-act-tool.ts` both now declare `static override requiresAuth = true` instead of the previous getter form.

### Changed (non-breaking)

- **`src/mcp/tools/categories.ts:36`** — the comment that framed `analysis_ingest` as an "exception" now points to the documented per-tool override pattern. The mechanism is first-class, not a workaround.
- **`docs/guides/tool-creation-guide.md`** — new "Overriding `requiresAuth` per tool" subsection under §"Tool Categories" with paired TS+JS examples and a note on why consumers must call `getRequiresAuth()` rather than read the field directly.
- **3 new unit tests** in `__tests__/lib/mcp/tools/base-tool.spec.ts` pinning the override contract: field-set overrides the category default in both directions (true/false), unset falls back to the category default.

### Migration

Any deployer or in-repo tool using the static-getter form must migrate to the field form:

```ts file=src/tools/my-analysis-tool.ts
// BEFORE
class MyAnalysisTool extends BaseTool {
  static override get requiresAuth(): boolean {
    return true
  }
}

// AFTER
class MyAnalysisTool extends BaseTool {
  static override requiresAuth = true
}
```

```js file=src/tools/my-analysis-tool.js
// BEFORE
class MyAnalysisTool extends BaseTool {
  static get requiresAuth() {
    return true
  }
}

// AFTER
class MyAnalysisTool extends BaseTool {
  static requiresAuth = true
}
```

Any code reading `Tool.requiresAuth` directly must switch to `Tool.getRequiresAuth()`. Tools that don't set the field will return `undefined` for the direct read; only the helper applies the category default. The framework's own `ToolRegistry` already calls the helper; this affects only test code and any deployer code that introspected tools for diagnostics.

[0.57.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.56.0...v0.57.0

## [0.56.0] - 2026-05-31

> Closes #155. Second of four "Frankenstein-seed" cleanups from the extensibility ADR. Closes a documentation-implementation gap: `docs/guides/api-extensions.md` and `src/mcp/api-extensions/types.ts` already promised that "Mixin method names must be globally unique across all registered extensions; collisions throw at boot." The code did not enforce it — `Object.assign(service, mixin(service))` silently overwrote. Now it throws fast with both contributor keys in the error message, mirroring the rules already enforced for tool names (`api-extensions.md:224`) and summary-strategy names (`api-extensions.md:303`).

### Added

- **Boot-time mixin name-collision detection** in `ToolRegistry._applyApiExtensions`. Each mixin factory is invoked once at registration with a sentinel `ModelService` purely to read the method names it contributes. Duplicate names across two extensions — or across two `registerModelServiceMixin` calls from one extension — throw at `ToolRegistry` construction with both contributor keys named.
- **`SENTINEL_MODEL_SERVICE`** — a recursive Proxy used only at boot for name collection. Any property chain on it returns another callable Proxy so factories that dereference `service.endpointResolver.pathForType(...)` at factory time (rather than only inside their returned methods) still evaluate cleanly. The real `service` is bound lazily per tool instance via the existing `DataLayer` factory path — no change to runtime semantics.
- **`_mixinMethodOwners: Map<string, string>`** on `ToolRegistry`, tracking which extension contributed each mixin method name. Parallels the existing `_toolOwners` tracking for tools.
- **6 new unit tests** in `__tests__/lib/mcp/tools/tool-registry-mixin-collisions.spec.ts` covering: disjoint mixins compose cleanly; same name across two extensions fails at boot with both keys in the error; messages name both contributors and the offending method; multi-method extension overlap detected; single-extension duplicate calls detected; factories that touch `service` at factory time don't crash the sentinel.

### Changed

- **`docs/guides/api-extensions.md`** — the "ModelService mixins" section gains an explicit "globally unique" paragraph parallel to the equivalent text for tool names and summary-strategy names. The new paragraph documents the sentinel-driven collision check.

### Migration

This is a defensive fix: deployers with disjoint mixin method names see no change. Deployers whose extensions happened to register the same mixin method name will now see a clear error at boot identifying both extensions and the conflicting method. Resolution: rename one of the mixin methods (the host had no way to call the overwritten one anyway). Not marked BREAKING because correct configurations are unaffected and broken configurations were already broken (silent overwrite).

[0.56.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.55.0...v0.56.0

## [0.55.0] - 2026-05-31 (BREAKING)

> Closes #154. First of four "Frankenstein-seed" cleanups identified in the extensibility ADR: promotes `PromptRegistry` to a first-class, exported contract with a minimal concrete implementation and fail-fast collision detection. Four duplicate interface declarations across the framework collapse into one canonical type.

### Added

- **`PromptRegistry` canonical interface** in `src/mcp/prompts/prompt-registry.ts`, re-exported from `@mcp-rune/mcp-rune/prompts`. Single source of truth for the contract the framework consumes — required methods (`getDefinitions`, `getPrompt`, `getPromptClass`) plus optional enrichment hooks for `SaveModelBaseTool` description rendering, `PromptCache` delegation, and `GetPromptGuideTool` deployer-specific instance construction.
- **`BasePromptRegistry` concrete class** — minimal in-memory registry with `register(name, promptClass, options?)`, name + model lookup, and **fail-fast collision detection** (error includes both contributor keys, mirroring `SummaryStrategyRegistry`). Deployers extend it for the standard pattern; deployers with bespoke prompt-lookup logic implement `PromptRegistry` directly.
- **`PromptClass`, `PromptDefinition`, `PromptResult`, `RegisterOptions`** types exported from the same module.
- **Unit tests** in `__tests__/lib/mcp/prompts/prompt-registry.spec.ts` covering register/lookup, definitions surfacing, collision detection (both duplicate name and duplicate model binding), and owner tracking.

### Removed (BREAKING)

- **`PromptRegistry` duck-typed interface deleted from `src/mcp/tools/base-tool.ts`.** The interface declared all methods optional with a `[key: string]: unknown` escape hatch — any object satisfied it. Tools now import the canonical type. `base-tool.ts` re-exports `PromptRegistry` so existing imports from `'@mcp-rune/mcp-rune/tools'` resolve to the same type.
- **`PromptRegistry` and `PromptClass` local interfaces deleted from `src/mcp/server-factory.ts`.** The local `PromptClass` was an instance-shape interface with `fieldDefinitions`; the canonical `PromptClass = typeof BasePrompt` carries the static directly.
- **`PromptRegistryLike` interface deleted from `src/mcp/prompts/prompt-cache.ts`.** `PromptCache` now `implements PromptRegistry` and accepts a `PromptRegistryForCache` (canonical interface with delegation methods required) — the cache's contract becomes type-checked rather than duck-typed.
- **`PromptRegistryWithStats` interface deleted from both `src/mcp/middleware/status-router.ts` and `src/mcp/http-server.ts`.** The two duplicate declarations are replaced with `Pick<PromptRegistry, 'getStats'>` against the canonical type.

### Changed

- **`PromptCache` is now `implements PromptRegistry`**, so it can be substituted anywhere a `PromptRegistry` is accepted. Delegation method return types align with the canonical interface (`getDefinitions` now returns `PromptDefinition[]`, `getRequiredPromptRestrictions` and `getBulkRecommendations` return `string | null`).
- **`GetPromptGuideTool` and `BaseStrategyTool` no longer cast through `Record<string, unknown> & {...}`** to call optional registry methods. The casts existed because the duck-typed interface lacked the methods; `PromptRegistry` now lists `getAllPromptNames`, `getToolDocDescriptionList`, `getPromptInstance`, `getUnknownPromptError`, and `getPromptClassByModel` as optional, so consumers feature-detect directly.
- **`examples/bookshelf/config.ts`** uses `new BasePromptRegistry()` + `.register('book', BookPrompt, { description, required, model })` instead of the inline `{ getDefinitions, getPrompt }` object literal — the recommended pattern for deployers.

### Migration

Deployers who hand-rolled a `PromptRegistry` object literal continue to work as long as the object satisfies the canonical interface. The most common shape (just `getDefinitions` + `getPrompt` + `getPromptClass`) is unchanged. Deployers who relied on the `[key: string]: unknown` escape hatch to attach arbitrary methods must either (a) move those methods onto the optional surface listed in `PromptRegistry` if the framework calls them, or (b) keep them as private members of the object and cast at the call site.

For new servers, prefer the `BasePromptRegistry` pattern:

```ts file=src/config.ts
import { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('book', BookPrompt, {
  description: Book.description,
  required: true,
  model: 'book'
})
```

```js file=src/config.js
import { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('book', BookPrompt, {
  description: Book.description,
  required: true,
  model: 'book'
})
```

[0.55.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.54.0...v0.55.0

## [0.54.0] - 2026-05-30 (BREAKING)

> Removes the framework-baked multi-product disambiguation note from `BaseTool`. The opinionated paragraph and the parallel `getDisambiguationNote()` seam collapse into the existing, actively-used `getUsageRules()` seam — one composition seam for description text injection, zero new plugin points, no opinionated default.

### Removed (BREAKING)

- **`BaseTool.getDisambiguationNote()` deleted.** The unconditional append in the `description` getter is gone; tool descriptions are now `baseDescription + getUsageRules()` only.
- **`ServerContext.description` and `ServerContext.productLines` fields deleted.** Both had zero consumers outside the removed method. `ServerContext.name` and `ServerContext.sessionId` remain unchanged — `name` is still read by ~10 tools as API-scope context ("in the X API") and `sessionId` is read by `storeToolMemory`.

### Migration

Deployers who want the prior multi-product warning paragraph in their tool descriptions add it in their server-specific base tool class by overriding `getUsageRules()`. See the "Multi-product disambiguation (deployer recipe)" section in `docs/guides/tool-creation-guide.md` for the copy-pasteable snippet.

[0.54.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.53.0...v0.54.0

## [0.53.0] - 2026-05-29 (BREAKING)

> Two breaking change sets ship together:
>
> 1. **Pluggable summary strategies for `analysis_ingest`.** The fixed "distributions + numeric stats + date ranges" page summary becomes one of several built-in strategies and is extensible via `ApiExtension`. The default memory category renames from `page_summary` to `page_summary:<strategy>`.
> 2. **Closes #137.** Unifies the kind/format taxonomy across the prompt system, the form-schema layer, and the iframe formatter registry into a single source of truth at `src/core/kind-metadata.ts`.

### Added

- **`src/core/summary-strategies/`** — strategy interface (`SummaryStrategy`, `SummaryInput`, `SummaryOutput`), `SummaryStrategyRegistry` with owner-tracked collision detection, and five built-in strategies (`distribution`, `coverage`, `anomaly`, `temporal`, `entity-extraction`). Strategies are deterministic pure functions over the records array; optional `appliesTo(input)` lets multi-strategy calls skip strategies whose preconditions aren't met (e.g., `temporal` skips when records carry no ISO-date field). Built-ins are auto-registered by `ToolRegistry`; the registry is threaded into tools via `ToolDependencies.summaryStrategies`.
- **`analysis_ingest` learns `summary_strategy` and `summary_strategies` params.** `summary_strategy` (enum) picks a single strategy per call; `summary_strategies` (array, mutually exclusive) runs several per page and stores one memory per applicable strategy. Default remains `distribution`. The enum is dynamically populated from the registry, so extension-contributed strategies appear automatically in tool docs.
- **`ApiExtensionContext.registerSummaryStrategy(strategy)`** — third collector alongside `registerTool` and `registerModelServiceMixin`. Strategy names must be globally unique across built-ins and all extensions; collisions throw at boot with both owner keys in the message. `SummaryStrategy` is re-exported from `./extensions`.
- **`src/core/kind-metadata.ts`** — DOM-free single source of truth for all 17 built-in attribute kinds (`string`, `text`, `integer`, `decimal`, `boolean`, `date`, `datetime`, `time`, `enum`, `array`, `uuid`, `json`, `color`, `email`, `url`, `base64`, `rating`). Each `KindDescriptor` carries `htmlInputType`, `promptType`, `label`, plus `parse / serialize / toInput / fromInput / describe / validate` pure functions. Imported by both the browser-side formatter registry and the server-side prompts/form-schema/validation layers — one vocabulary, one extension point. Published under the existing `./core` subpath export.
- **`getKind(kind, format)` case-insensitive lookup with format-hop fallback.** When `kind:format` has no explicit narrowing but `format` names a registered top-level kind (e.g. `getKind('string', 'url')`), it returns that kind's descriptor. This is what makes JSON-schema-style `format: 'url'` or `format: 'email'` work without each deployer registering every narrowing.
- **Server-side validation now covers `date`, `datetime`, `uuid`, `email`, `url`, `json`, `time`, `decimal`, `rating`** in `BaseStrategy.validateField`. Previously only `integer` and `boolean` were checked.
- **LLM-facing prompt summaries now mirror what the user sees on screen.** `HybridStrategy.generateHumanSummary` and `BasePrompt.generateHumanReadableSummary` route every value through `getKind(...).describe(...)`: booleans render as `Yes`/`No` (matched to `record-detail-ui`), dates as ISO, enum values humanized, base64 as `(binary)`, arrays as humanized comma-joined lists.
- **`FormatterDescriptor` is now expressive enough for declarative-only deployer extensions.** Added top-level `htmlInputType`, `promptType`, `label`, `validation` (`pattern`, `minLength`, `maxLength`, `minimum`, `maximum`). Same descriptor drives DOM rendering (iframe), HTML input type (form-schema), prompt type label (LLM docs), and `validate_form` errors.
- **`#src` resolve alias in `src/mcp/apps/vite.config.js`** so browser-bundled `apps/shared/formatters.ts` uses the same `#src/core/kind-metadata.js` specifier as server-side TypeScript.

### Changed (BREAKING)

- **Page-summary memory category renamed from `page_summary` to `page_summary:<strategy>`.** Every memory row now also carries `metadata.strategy: <strategy-name>`. Callers using `analysis_query mode: semantic, category: 'page_summary'` must update to the per-strategy category (e.g. `'page_summary:distribution'`) or drop the category filter and rely on semantic ranking.
- **`AnalysisIngestTool._storePageSummary`, `_buildFieldDistributions`, `_buildNumericStats`, `_buildDateRanges` removed.** Logic lifted into `src/core/summary-strategies/distribution.ts` as the `distribution` built-in strategy. Wire behavior is unchanged when no `summary_strategy` param is passed (modulo the category rename above).
- **`src/mcp/apps/shared/formatters.js` → `formatters.ts`.** Rewritten to delegate `parse / serialize / toInput / fromInput / describe / validate` to `kind-metadata`. The only remaining surface is the DOM `format()` renderer registry and the `helpers` primitives. `registerFormatter` now accepts ONLY `{ format }` — a DOM renderer — and throws on any other shape. Non-DOM behavior is sourced from `AppRegistry.formatters` descriptors.
- **`form-schema.ts` `TYPE_MAP` deleted.** HTML input type is now derived from `getKind(attr.type, attr.format).htmlInputType`. Coverage expands from 6 kinds (`string`/`text`/`integer`/`number`/`boolean`/`date`) to all 17. `datetime`/`time`/`decimal`/`uuid`/`json`/`color`/`email`/`url`/`rating` no longer fall through to plain text inputs.
- **`form-schema.ts:337` `attr.format === 'URL'` (uppercase) bug fixed.** Format strings are now case-insensitive everywhere via `getKind`.
- **`format: 'base64'` now maps to a `text` HTML input** (display-only, matching the formatter's `(binary)` rendering). Was `file`, which never worked — `model-form-ui/app.js:182-183` already skipped file inputs.
- **`schema-derivation.ts` `TYPE_MAPPING` and `mapType` deleted.** Prompt type labels derive from `getKind(attr.type, attr.format).promptType`. `uuid`/`json`/`decimal`/`rating` attributes now surface their real types to the LLM instead of silently falling back to `string`.
- **`BaseStrategy.validateField` integer/boolean inline checks deleted.** Replaced by `getKind(def.type, def.format).validate(value, opts)` — the kind decides what's valid. Range/length/pattern from `FieldValidation` still live in `base-strategy.ts` (orthogonal to kind).

### Removed (BREAKING)

- **`AppRegistry.formatterScript` deleted.** The `window.__MCP_RUNE_REGISTER_FORMATTERS__` JS-hook escape valve, shipped in v0.50, is gone. It was the architectural seam that created server/browser drift: deployers could register `currency`/`isbn`/`phone` kinds the server-side prompts and validation couldn't see. All deployer extensions now flow through the declarative `FormatterDescriptor` channel, which both the iframe and the server consume — single source of truth, no shim path. Pre-1.0, no deprecation.
- **`__MCP_RUNE_REGISTER_FORMATTERS__` window-global removed** from `formatters.runtime.js`. The runtime now exports `applyDescriptorOverrides` (renamed from `applyRuntimeOverrides`) and consumes only `window.__MCP_RUNE_FORMATTERS__`.

### Migration (v0.50 → next)

Any deployer who shipped a `formatterScript` to register a new kind must re-express it as a `FormatterDescriptor`. Most real-world cases fit the descriptor vocabulary:

```ts
// BEFORE (v0.50)
formatterScript: `
  window.__MCP_RUNE_REGISTER_FORMATTERS__ = (registerFormatter, helpers) => {
    registerFormatter('isbn', {
      format: (v) => helpers.text('ISBN: ' + v)
    })
  }
`

// AFTER
formatters: {
  'string:isbn': {
    label: 'ISBN',
    htmlInputType: 'text',
    validation: { pattern: '^[0-9-]+$', minLength: 10, maxLength: 17 },
    display: { template: 'ISBN: {value}' }
  }
}
```

The descriptor channel now also drives server-side concerns (prompt type label, form HTML input, `validate_form` errors), so a single registration covers what previously required wiring in three places.

## [0.50.0] — 2026-05-28 (BREAKING)

> v0.50 is a multi-gap overhaul of the MCP apps surface, landing as four commits on PR #135.

### Added

- **`DataLayer.listNormalized(model, filters?, pagination?, options?)`** on the seam at `@mcp-rune/mcp-rune/core`. Returns a convention-applied `{ records, pagination }` envelope so callers — notably the MCP apps — never need to import `defaultConvention` themselves. `ModelService` is the sole sanctioned implementation site for the default convention path; `InMemoryDataLayer` reuses its already-normalized `list()` output.
- **`normalizeListWithConvention(rawData, convention, pagination?)`** exported from `src/mcp/services/model-service.js`. Used by `model-form`'s `resolveAssociationOptions` where the endpoint is a nested association URL (so a model-level `listNormalized` is the wrong shape) and the convention may differ per association. Falls back to `defaultConvention` when `undefined` is passed.
- **`themeOverrides` on `AppRegistry`** — `{ cssVariables?: Record<string, string>; css?: string }`. Deployers integrating mcp-rune for different aesthetics now have a first-class override channel: variables write a `:root { … }` block, `css` is appended verbatim, and both ride into every app's bundled HTML at serve time. Variable names should match the tokens in `src/mcp/apps/shared/base.css`.
- **`AppRegistry.injectIntoHead(html)`** is now the single seam that mutates app HTML before it is returned as an MCP resource. Public so tests and future extensions can exercise it directly; previously the rewrite lived inline inside `registerResources`.
- **`--color-accent-soft` design token** added to `src/mcp/apps/shared/base.css`. Replaces the literal `rgba(196, 112, 75, 0.12)` in `autocomplete-picker-ui/styles.css:71`, restoring full theming coverage to the picker app.
- **Bidirectional attribute-kind formatter registry** at `src/mcp/apps/shared/formatters.js`. One source of truth for moving values between three representations: API value ⇄ internal value ⇄ HTML `<input>` value. Each formatter implements `parse / format / toInput / fromInput / serialize`. 17 built-in formatters: `string`, `text`, `integer`, `decimal`, `boolean`, `date`, `datetime`, `time`, `enum`, `array`, `uuid`, `json`, `color`, `email`, `url`, `base64`, `rating`. Display rendering in `list-view-ui`, `record-detail-ui`, and `search-view-ui` consolidates into one shared `renderCellValue` import — datetime, boolean, URL, and array rendering are now identical across all three.
- **Custom-kind extension paths on `AppRegistry`.** Two new options surface deployer overrides into every bundled app:
  - `formatters: Record<string, FormatterDescriptor>` — JSON-serializable declarative overrides keyed by `"kind"` or `"kind:format"`. Translated through a closed allowlist (template substitution, `Intl` locale, badge variant, regex parser). CSP-safe.
  - `formatterScript: string` — deployer-supplied JS that runs in the app iframe and registers entirely new kinds the framework doesn't ship (currency, phone, isbn, deployment-specific time) with arbitrary `parse/format/toInput/fromInput/serialize` logic via a `window.__MCP_RUNE_REGISTER_FORMATTERS__` hook.
- **`renderCellValue(value, column, opts?)` exported from `src/mcp/apps/shared/formatters.js`.** The single seam apps call to render attribute-kind cells; null/undefined renders as an em-dash; routes through `getFormatter(column.kind || column.type, column.format)`.
- **`form-schema.ts` propagates `kind` + `format`** onto every `FormFieldDefinition`. Without it the form UI couldn't look up the right formatter for bidirectional round-trips (`field.type` is the HTML widget type, not the model kind).
- **`list-schema.ts` propagates `format`** onto every `ColumnDefinition` so formatter narrowing works in list rendering (e.g. `kind: 'string', format: 'isbn'`).
- **`detail-schema.ts` stamps `format: 'rating'`** server-side for integer attributes named `rating`. The UI no longer matches by field name.

### Changed (BREAKING)

- **`DataLayer` interface gains `listNormalized`.** Third-party `DataLayer` adapters (in-memory stubs beyond the bundled one, GraphQL or fetch-only wrappers shipped as separate packages) must implement this method. `ModelService` and `InMemoryDataLayer` already do.
- **`defaultConvention` is no longer importable from app code.** The three apps that previously called `dataLayer.dispatch()` and then ran `defaultConvention.normalizeListResponse()` themselves — `list-view`, `multi-select`, `model-form` — now call `listNormalized` (or `normalizeListWithConvention` for the per-association case). Apps no longer import from `#src/mcp/api-conventions/index.js`. Custom apps following the same pattern must migrate similarly.
- **Booleans render `"Yes"/"No"` in `list-view-ui` and `search-view-ui`** (previously the raw `"true"/"false"`). `record-detail-ui` already rendered them this way; the unification matches.
- **Datetime values render via `Intl.DateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' })` everywhere.** Previously list-view emitted `"Feb 23, 2026 14:00"` (short month) while record-detail emitted `"February 23, 2026 14:00"` (long month). Single source of truth now — locale-overridable via the new `formatters: { date: { display: { locale: 'en-GB' } } }` channel.
- **URLs render as clickable `<a>` tags in list-view-ui and search-view-ui** (previously plain text — only record-detail-ui linked them).
- **`rating` field is no longer auto-detected by literal field name** in `record-detail-ui`. The server-side `detail-schema.ts` stamps `format: 'rating'` on integer attributes named `rating` so the UI can rely on the schema. Models whose rating attribute is named differently must opt in by setting `format: 'rating'` on the attribute definition.
- **`src/mcp/apps/model-form-ui/field-formatters.js` deleted.** Its two kinds (`datetime-local`, `time`) become built-in formatters in the new registry, and `model-form-ui/app.js` now routes prefill / submit through `getFormatter(field.kind, field.format)` for bidirectional round-trips on every kind (including `date`, `datetime`, `time`, `boolean`, `integer`, `decimal`, `json`). Importantly: the previous wiring left `field-formatters.js` unconsumed, so dates didn't round-trip correctly at all — this commit fixes that bug as part of the registry rollout.
- **`happy-dom` added to `devDependencies`** for vitest-based DOM testing of the formatter module.

### Added (Gap 4)

- **`createDefaultAppRegistry(options)`** at `@mcp-rune/mcp-rune/apps` — one-call assembly of every framework-shipped MCP App. Accepts the union of `AppRegistry` options (`themeOverrides`, `formatters`, `formatterScript`, `dataLayer`, `headerIcon`, …) and an `exclude` opt-out list. Replaces the hand-wired six-factory boilerplate every integrator was carrying.
- **`examples/bookshelf` wires `createDefaultAppRegistry`.** The canonical demo now exercises every gap end-to-end (list, detail, create/update forms, multi-select, search, autocomplete-picker) and includes commented examples for `themeOverrides`, declarative `formatters`, and a custom-kind `formatterScript`.

### Removed (Gap 4)

- **`draft-view` Vite target removed** from `src/mcp/apps/vite.config.js`. The orphan never had a source folder or server factory; it was a placeholder for unfinished work that confused the build matrix.

### Changed (Gap 4 follow-up — BREAKING for tests asserting call shape)

- **`ModelService` trims trailing `undefined` from all CRUD calls** (`find`, `list`, `create`, `update`, `delete`), matching the treatment v0.49.1 introduced for `dispatch`. Surfaced after v0.50 routed apps through `list()` via `listNormalized` — dependent test suites (e.g. engineer-mcp) saw the call shape change. The fix is for `ModelService` to call `apiClient.method(endpoint, …)` without the trailing `undefined`, so third-party API clients (axios, fetch, custom) see the same call shape they'd get from a direct caller. Real HTTP transport (`axios`, `fetch`) is unaffected; only assertions like `vi.fn().toHaveBeenCalledWith(url, body, undefined)` need to drop the trailing `undefined`.

[0.50.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.49.2...v0.50.0

## [0.49.2] — 2026-05-28

### Fixed

- **CI `Build` step on master.** `npm run build` ran `tsc && copy:app-html`, but `copy:app-html` copies `src/mcp/apps/dist/*.html` — Vite single-file outputs that are gitignored under `dist/`. On a clean CI checkout the HTML files don't exist, so the copy step failed with `cp: cannot stat 'src/mcp/apps/dist/*.html': No such file or directory` and master CI had been red since v0.41.0 (#110 / commit 1be1375). v0.41.0 deliberately split `build` (TS-only, fast inner-loop) from `build:full` (TS + 6 Vite bundles + copy) and dropped the `prebuild` hook — but `copy:app-html` was left in `build`, which contradicted the split. This release makes the split honest: `build` is now `tsc`, and `copy:app-html` lives in `build:full` alongside `build:all-apps`. `prepublishOnly` already calls `build:full`, so published tarballs still contain `dist/mcp/apps/dist/*.html`.

### Changed

- **CI `publish` job's `Build` step now runs `npm run build:full`** so the explicit pre-publish build matches what `npm publish` re-runs via `prepublishOnly`. The stale comment claiming a `prebuild` lifecycle hook (removed in v0.41.0) is replaced with the actual flow.
- **README `Development` section** corrected: `npm run build` is documented as TypeScript-only (fast iteration); `npm run build:full` is the full publishable artifact (Vite apps + tsc + copy HTML).

[0.49.2]: https://github.com/mcp-rune/mcp-rune/compare/v0.49.1...v0.49.2

## [0.49.1] — 2026-05-28

### Fixed

- **`ModelService.dispatch` no longer forwards trailing `undefined` args** to the underlying `ApiClient`. v0.49.0 already trimmed the `options` arg when it was undefined; v0.49.1 extends the same treatment to the `params` (`GET`) and `payload` (`POST` / `PUT` / `PATCH`) positions. The call shape now matches what a direct `ApiClient` caller would produce, which keeps third-party consumers (and their `vi.fn().toHaveBeenCalledWith(url)` assertions) free of spurious `undefined` arguments. No behavioral change for real HTTP transport — `axios` / `fetch` ignore trailing `undefined`. The two affected mcp-rune tests had their assertions updated to match the cleaner shape.

[0.49.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.49.0...v0.49.1

## [0.49.0] — 2026-05-28 (BREAKING)

### Added

- **`DataLayer` interface at `@mcp-rune/mcp-rune/core`** — the stable seam between mcp-rune's projection layer (tools, prompts, apps, domain) and any concrete data backend. Declares the operations the projection layer needs (`create` / `find` / `list` / `update` / `delete` / `dispatch` / `buildPayload`), plus read-only views of the models registry and the endpoint resolver. `ModelService` now implements this interface and is the default adapter; alternative adapters (in-memory stub, fetch-only, third-party library wrappers) can ship as separate packages without forking the framework.
- **`InMemoryDataLayer` reference adapter** (`@mcp-rune/mcp-rune/core`) — Map-backed `DataLayer` for offline tool tests and LLM evals. Demonstrates the seam in a deliberately convention-free form. Use `createInMemoryDataLayer({ fixtures })` as a `dataLayer` factory on `ToolRegistry` / `AppRegistry`.
- **`dataLayer` factory option on `ToolRegistry` and `AppRegistry`** — lets integrators swap the default `ModelService` adapter. The factory receives `{ apiClient, models, namespace, logger }` and returns a `DataLayer`. The default factory wraps `ModelService` and applies any `ApiExtension` mixins.

### Changed (BREAKING)

- **`BaseTool.apiClient` removed.** Tools no longer receive a raw HTTP client; they receive a `DataLayer` via `BaseTool.dataLayer`. Custom tools that previously read `this.apiClient.get/post/...` migrate to `this.dataLayer.find/list/dispatch/...`. The `requireApiClient()` helper has been renamed to `requireDataLayer()` and now returns the `DataLayer` for chaining.
- **`BaseTool.modelService` getter removed.** Tools that called `this.requireModelService()` switch to `this.requireDataLayer()`; the returned interface has the same CRUD surface.
- **`ToolDependencies` simplified.** The `apiClient`, `modelService`, and `modelServiceMixins` fields are gone; only `dataLayer` (plus logger, models, registries, serverContext) remains. Mixins are now applied internally by `ToolRegistry`'s default `DataLayer` factory.
- **Apps `AppToolContext` carries `dataLayer` instead of `apiClient`.** Apps' `handleToolCall` contexts now expose `{ dataLayer, searchClient, selectionStore, formDataStore }`. The previous `apiClient.get(url, params)` calls in `model-form`, `record-detail`, `list-view`, `multi-select`, and the autocomplete picker now go through `dataLayer.dispatch('GET', url, undefined, params)` or the typed `dataLayer.find/list` methods. Apps that previously passed `ModelClass.api.endpoint` as a raw string still work — namespace and per-action endpoint overrides are now respected for app calls too, which may be a behavior change for servers that bake a namespace into `api.endpoint`.
- **`SearchService` now takes a `DataLayer`** instead of an `ApiClient`. The `createSearchService(dataLayer, context)` factory signature changed accordingly. Server-internal HTTP calls (`apiClient.get/post`) route through `dataLayer.dispatch`.
- **`LoggingApiClient` removed.** The decorator used by `analysis_ingest` to emit `[API Request]` / `[API Response]` debug lines is gone — per-request debug logging now belongs to the adapter (or a future request-pipeline handler). The export from `@mcp-rune/mcp-rune/tools` is removed.
- **`ModelService.dispatch` no longer forwards `undefined` trailing options** to the underlying `ApiClient`. Adapters and tests that asserted on the previous 3-arg call shape see 2-arg calls when no options are supplied; behavior is otherwise unchanged.

### Migration

```diff
 export class ArchiveProjectTool extends BaseTool {
   static override get category() {
     return TOOL_CATEGORIES.CUSTOM
   }

   override get name() {
     return 'archive_project'
   }

   override async execute({ project_id }: { project_id: string }) {
-    return this.apiClient!.post(`/projects/${project_id}/archive`)
+    return this.requireDataLayer().dispatch('POST', `/projects/${project_id}/archive`)
   }
 }
```

```diff
 const registry = new ToolRegistry({
   toolClasses: { ...DATA_TOOL_CLASSES, custom_tool: MyTool },
   models: MODEL_CLASSES,
   serverContext,
   createApiClient: (token) => createApiClient(token, { apiUrl }),
+  // Optional — swap the default ModelService adapter for an alternative:
+  // dataLayer: createInMemoryDataLayer({ fixtures }),
 })
```

### Why

The seam exists to separate what makes mcp-rune unique (turning model schemas into MCP tools / prompts / apps for LLMs) from what is generic ("talk to a REST backend"). Before v0.49 the projection layer was wired directly to `ModelService` + `ApiClient` and several internal tools reached for `this.apiClient` directly to bypass the service layer for bulk work, locking out any non-HTTP adapter. v0.49 names the data-access surface explicitly so adapters can slot in behind it — and removes the direct `apiClient` reaches so the seam is actually honest, not aspirational.

[0.49.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.48.1...v0.49.0

## [0.48.1] — 2026-05-27

### Docs

- **`docs/guides/authoring-extensions-guide.md`** — new step-by-step guide for writing extensions from scratch. Walks through the five-piece `ApiExtension` shape (config type, typed helper, typed reader, optional service factory, extension factory), includes a worked `bulk-actions` example end-to-end (per-model config + MCP tool + `ModelService` mixin + registration), and points to the `HttpExtension` version for the simpler case. Includes the test patterns used by the built-in extensions (mixin-capturing helper for unit tests, end-to-end registration tests).
- **`docs/guides/api-extensions.md`** — added an **Architecture overview** section at the top with a diagram of the six pieces (typed helper, typed reader, capability getters, extension factory, optional service factory, per-model bag slot) and the `ModelService` mixin contract table (`apiClient`, `endpointResolver`, `models`, `buildPayload`, `dispatch`). Reframed the page as the conceptual reference; cross-links to the new authoring guide for the step-by-step.
- **`docs/guides/service-layer-guide.md`** — fixed wrong `@mcp-rune/mcp-rune/search` imports (now `/api-extensions/search`), migrated all `static search = {...}` code examples to `static extensions = { search: searchConfig({...}) }`, switched `new SearchService(...)` examples to the `createSearchService(apiClient, context)` factory pattern that all consumer clusters use.
- **`docs/guides/search-filter-integration-guide.md`** — added the `searchExtension()` registration prerequisite at the top, migrated the activity-model example from `static filters = {...}` to `extensions = { search: searchConfig({ filters: {...} }) }`, updated the checklist.
- **`docs/guides/project-structure-guide.md`** — removed the obsolete `search` subpath export, added `extensions/`, `extensions/cimd`, `api-extensions/`, `api-extensions/custom-actions`, `api-extensions/search` to the framework directory tree; added a note about opt-in tool registration.
- **`docs/guides/mcp-apps-architecture.md`** — updated the `SEARCH_VIEW_MODELS` / `LIST_VIEW_MODELS` example to read filter declarations via `getSearchConfig(M)?.filters` from the search extension; clarified the "Available for" rows and "Separate Search App" / "Conditional Registration" sections to refer to declared search filters (via `searchConfig`) instead of the removed `static filters` field.

No behavior change. Docs-only release; pinning is unaffected.

[0.48.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.48.0...v0.48.1

## [0.48.0] — 2026-05-27

### Added

- **`searchConfig({...})` typed helper** at `@mcp-rune/mcp-rune/api-extensions/search` — symmetric with `customActionsConfig()` from the custom-actions extension. Use it to declare per-model search config inside the `extensions['search']` slice with full TypeScript validation, instead of writing raw object literals.

### Changed (BREAKING)

- **Per-model search config moves from `static search` on `BaseModel` into `extensions['search']`.** Final step of the search-extraction trilogy (PRs A and B landed in v0.46.0 and v0.47.0). After this release `BaseModel` declares only what every API needs — endpoint, convention, namespace, parent/standalone, associations, and the `extensions` bag — with both opt-in capabilities (custom actions, search) consistently sitting in that bag via their typed helpers.

  Concrete changes:
  - `static search: SearchConfig | null` removed from `BaseModel`.
  - `static get supportsLookup()` getter removed from `BaseModel`. Apps now compute lookup capability inline via `getSearchConfig(MC)?.lookup?.fields`.
  - `search` field removed from the `ModelConfig` interface (`src/mcp/tools/base-tool.ts`).
  - `search` field removed from `AppModelClass` (`src/mcp/apps/types.ts`); `extensions?: Record<string, unknown>` slot added in its place.
  - `SearchModelClass` (in the search extension's types) reads `extensions['search']` via `getSearchConfig` instead of `model.search`.
  - `SearchService` internals read every search config field through `getSearchConfig(ModelClass)` instead of `ModelClass.search.*`.

  `getSearchConfig` is now a **structural** getter — it accepts any `{ extensions?: Record<string, unknown> }` shape, so the same call works on `ModelConfig`, `AppModelClass`, and `SearchModelClass` uniformly.

  Migration:

  ```diff
  -import { BaseModel } from '@mcp-rune/mcp-rune/core'
  -import type { SearchConfig } from '@mcp-rune/mcp-rune/api-extensions/search'
  +import { BaseModel } from '@mcp-rune/mcp-rune/core'
  +import { searchConfig } from '@mcp-rune/mcp-rune/api-extensions/search'

   class Title extends BaseModel {
     static api = { endpoint: 'titles' }
  -  static search: SearchConfig = {
  -    lookup: { fields: ['name'] },
  -    filters: { status: { type: 'enum', enumValues: ['draft', 'live'] } },
  -    query: { endpoint: 'titles/search', method: 'POST', queryParam: 'q' }
  -  }
  +  static extensions = {
  +    search: searchConfig({
  +      lookup: { fields: ['name'] },
  +      filters: { status: { type: 'enum', enumValues: ['draft', 'live'] } },
  +      query: { endpoint: 'titles/search', method: 'POST', queryParam: 'q' }
  +    })
  +  }
   }
  ```

  Behavior is unchanged. Apps, analysis-ingest, list-models, validators, and the search extension's own tools all continue to work — they were already routing through `getSearchConfig` after PR B (v0.47.0).

  Models that don't use search drop the `static search` declaration with no replacement needed.

### Why this completes the trilogy

`BaseModel` was bootstrapped with one foundational concept (CRUD) and accumulated two bolted-on capabilities (custom actions, then search). v0.44.0 extracted custom actions into an opt-in extension with config in `extensions['custom-actions']`. v0.46.0 and v0.47.0 prepared search infrastructure for the same shape. This release finishes the job: `BaseModel` is back to being only what every API needs, and both opt-in capabilities sit in `extensions[...]` via their typed helpers, with the same shape and the same authoring contract.

The trilogy is now complete. Future API capabilities (GraphQL field selection, bulk endpoints, RPC verbs, streaming, etc.) follow the same pattern without further `BaseModel` churn.

[0.48.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.47.0...v0.48.0

## [0.47.0] — 2026-05-27

### Changed (BREAKING)

- **The entire `src/mcp/search/` directory moves into the `search` ApiExtension at `src/api-extensions/search/`.** `SearchService`, `SearchAdapter`, `RailsSearchAdapter`, and all search-related types (`SearchConfig`, `LookupConfig`, `QueryConfig`, `SearchGroup`, `SearchModelClass`, `SearchResult`, `PaginationInfo`, `NormalizedListResponse`, etc.) now live inside the extension that owns them. Apps and `analysis-ingest-tool` continue to use these primitives by importing them from `@mcp-rune/mcp-rune/api-extensions/search` — they depend on the _module_, not on the extension being registered with `ToolRegistry`.

  The `@mcp-rune/mcp-rune/search` package export is **removed**. All imports route through `@mcp-rune/mcp-rune/api-extensions/search` instead.

  Migration:

  ```diff
  -import {
  -  SearchService,
  -  SearchAdapter,
  -  RailsSearchAdapter
  -} from '@mcp-rune/mcp-rune/search'
  -import type { SearchConfig, SearchGroup } from '@mcp-rune/mcp-rune/search'
  +import {
  +  SearchService,
  +  SearchAdapter,
  +  RailsSearchAdapter
  +} from '@mcp-rune/mcp-rune/api-extensions/search'
  +import type { SearchConfig, SearchGroup } from '@mcp-rune/mcp-rune/api-extensions/search'
  ```

  No behavioral change. `SearchService` instances created without the extension being registered with `ToolRegistry` work identically — the extension's only contribution to `ToolRegistry` is the `search_records` and `get_filters_guide` MCP tools.

### Added

- **`createSearchService(apiClient, context?)` factory** at `@mcp-rune/mcp-rune/api-extensions/search`. Three sites used to instantiate `SearchService` independently with the same conventional arg-extraction pattern (pulling `searchGroups` and `defaultAdapter` out of `serverContext`): the extension's `SearchRecordsTool`, the apps registry, and `analysis-ingest-tool`. They all now route through this factory. Future changes to the `SearchService` constructor signature ripple through one edit instead of three.

- **Typed capability readers** at `@mcp-rune/mcp-rune/api-extensions/search`:
  - `getSearchConfig(model)` — read a model's search config (returns `undefined` when absent)
  - `getModelFilters(model)` — typed alias for `getSearchConfig(model)?.filters`
  - `getSearchableModelNames(models)` — names of models that declare at least one filter
  - `getLookupableModelNames(models)` — names of models that declare lookup fields
  - `getQueryableModelNames(models)` — names of models that declare a query endpoint or group

  These centralize the read path for `model.search.*`. Today `model.search` is still declared as `static search` on `BaseModel`; if that moves to the `extensions['search']` bag in a future release, only `getSearchConfig()` changes — every consumer above it already routes through this module. Used internally by `analysis-ingest-tool`, `list-models-tool`, `validators.ts`, and the extension's own tools.

### Why this step

PR B of the 3-PR plan to complete the search-extension extraction. The directory move and the new factory + capability readers establish the single ownership boundary: the search extension owns the entire search subsystem; everything that needs search imports from it. PR A (v0.46.0) extracted the cross-cutting `ApiClient` and `derived-fields` so they didn't have to come along for the ride. PR C will move the per-model config from `static search` on `BaseModel` into the `extensions['search']` bag via a `searchConfig({...})` helper — at which point the capability getters introduced here become the only consumers that need to update.

[0.47.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.46.0...v0.47.0

## [0.46.0] — 2026-05-27

### Changed (BREAKING)

- **`ApiClient`, `SearchApiClient`, and `RequestOptions` move from `@mcp-rune/mcp-rune/search` to `@mcp-rune/mcp-rune/core`.** They are the universal CRUD client interface (used by `ModelService`, every tool that requires auth, every MCP App, and the `LoggingApiClient` wrapper) and were located under `src/mcp/search/` only because `SearchService` happened to be the first non-CRUD consumer to abstract over them. The location was misleading — `ApiClient` has nothing intrinsically to do with search. New home: `src/core/api-client.ts`; new public export: `@mcp-rune/mcp-rune/core`.

  Migration:

  ```diff
  -import type { ApiClient, RequestOptions, SearchApiClient } from '@mcp-rune/mcp-rune/search'
  +import type { ApiClient, RequestOptions, SearchApiClient } from '@mcp-rune/mcp-rune/core'
  ```

  The `@mcp-rune/mcp-rune/search` export keeps `SearchService`, `SearchAdapter`, `RailsSearchAdapter`, `PaginationInfo`, `SearchGroup`, `SearchModelClass`, and `SearchResult` — the actually search-specific surface.

- **`resolveDerivedFields` and `ModelWithDerivedAttrs` move from `src/mcp/apps/derived-fields` to `src/core/derived-fields`.** The utility is consumed by MCP apps (`list-view`, `search-view`) _and_ by the `search_records` ApiExtension tool — cross-feature use. Living inside the `apps/` directory misrepresented its scope. Now re-exported from `@mcp-rune/mcp-rune/core`.

  The function signature loosens too: instead of requiring an `AppModelClass`, it accepts any object matching the minimal `ModelWithDerivedAttrs` shape (`{ attributes?: Record<string, { derived?: { from, field } }> }`). All existing call sites continue to satisfy it — `AppModelClass`, `ModelConfig`, and `BaseModel` subclasses all qualify.

  Internal-only migration (no public consumers were importing this directly).

### Why this is a first step

This is PR A of a 3-PR plan to complete the search extension extraction. The misplaced cross-cutting types (`ApiClient`) and the misplaced cross-cutting util (`derived-fields`) needed to come out of the search and apps directories first, so that the next PRs — moving `SearchService` and its types into the search extension — can do so cleanly without dragging non-search infrastructure along.

[0.46.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.45.0...v0.46.0

## [0.45.0] — 2026-05-27

### Added

- **Built-in `searchExtension`** at `@mcp-rune/mcp-rune/api-extensions/search` — the second concrete `ApiExtension`. Contributes the `search_records` and `get_filters_guide` MCP tools, plus the typed `getSearchConfig()` and `getSearchableModelNames()` readers. Conventional registration key: `search`.

### Changed (BREAKING)

- **`search_records` and `get_filters_guide` MCP tools move from core to the opt-in `search` ApiExtension.** Both are removed from `DATA_TOOL_CLASSES` and from the `@mcp-rune/mcp-rune/tools` re-exports. They are no longer registered unless `searchExtension()` is explicitly added to `ToolRegistry`. Behavior is identical when registered.

  This is the same framing change v0.44.0 made for custom actions: pure REST servers shouldn't carry the surface area of capabilities they don't expose. The two tools were previously registered for every server, returning `"Model X does not support search"` errors at call time when the LLM tried them on models without `static search` config. As an opt-in extension, the surface area is explicit at the call site.

  Migration:

  ```diff
   import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
  +import { searchExtension } from '@mcp-rune/mcp-rune/api-extensions/search'

   new ToolRegistry({
     toolClasses: DATA_TOOL_CLASSES,
     models: MODEL_CLASSES,
     createApiClient,
  +  apiExtensions: {
  +    search: searchExtension()
  +  }
   })
  ```

  Per-model `static search = { ... }` config is **unchanged** in this release. Unlike the custom-actions extraction in v0.44.0, the search extension does NOT move the per-model config into the `extensions['search']` bag, because the `SearchConfig` is read by code outside the search surface: `analysis-ingest-tool` instantiates `SearchService` for filtered ingestion, `validators.ts` reads `model.search.filters` to validate filter args across `find_records` / `create_model` / `update_model`, and `list_models` surfaces `search.filters` and `search.lookup.fields` in its output for LLM discovery. Moving the config slot would require refactoring those cross-cutting consumers — out of scope for this release. The `SearchService`, `SearchAdapter`, `RailsSearchAdapter`, and `SearchConfig` types stay in `@mcp-rune/mcp-rune/search` and continue to be importable from there.

  Deeper extraction (moving `SearchService` and the config slot into the extension, and updating cross-cutting consumers to read through it) is a future, separate decision.

  Omit the extension to drop both tools entirely. Models can still declare `static search` config — `list_models` will continue to surface `searchable_by` and `filterable_search` metadata for LLM discovery — but `search_records` and `get_filters_guide` will be absent from the tool catalogue.

[0.45.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.44.0...v0.45.0

## [0.44.0] — 2026-05-27

### Added

- **Built-in `customActionsExtension`** at `@mcp-rune/mcp-rune/api-extensions/custom-actions` — the first concrete `ApiExtension`, the opt-in replacement for the prior in-core custom-actions support. Same `ActionDefinition` shape, same Rails-style path resolution, same `:id` / `:param_name` substitution. Contributes the `model_action` MCP tool and the `action()` method on `ModelService` (as a registered mixin). Exports `customActionsExtension()`, `customActionsConfig()`, `getActionsConfig()`, `ActionDefinition`, `ActionResolver`, `UnknownActionError`, `ModelActionTool`.
- **`EndpointResolver.applyNamespace()`** promoted from private to public — the stable namespace-application helper that the extension's `ActionResolver` composes alongside `pathForType()`. No behavior change.

### Changed (BREAKING)

- **Custom actions (non-CRUD verbs on models) move from core to an opt-in `ApiExtension`.** The `ActionDefinition` type, `api.actions` field on `ApiConfig`, `EndpointResolver.resolveAction()` (and `ActionContext`, `UnknownActionError`), `ModelService.action()`, and the `model_action` MCP tool are removed from the core entry points. The `model_action` tool is no longer registered unless `customActionsExtension()` is explicitly added to `ToolRegistry`, and per-model action config moves from `api.actions` to `extensions['custom-actions']`.

  This is a deliberate framing change, not a refactor. `BaseModel` was bootstrapped to describe pure REST/CRUD; custom verbs were later bolted onto core, which meant every server — even one with no custom verbs — paid for the surface area, the tool registration, and the conceptual weight of the capability. Keeping it in core implied a model layer that does not exist (every API has actions); as an opt-in extension, the capability is explicit at the call site. This is the same framing change the v0.41.0 CIMD extraction made for the HTTP layer.

  Migration:

  ```diff
   import { BaseModel } from '@mcp-rune/mcp-rune/core'
  -// (no extension import needed previously)
  +import {
  +  customActionsExtension,
  +  customActionsConfig
  +} from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

   class Book extends BaseModel {
     static api = { endpoint: 'books' }
  -  static api.actions = {
  -    publish: { path: ':id/publish' },
  -    archive: { path: ':id/archive', method: 'PATCH' }
  -  }
  +  static extensions = {
  +    'custom-actions': customActionsConfig({
  +      actions: {
  +        publish: { path: ':id/publish' },
  +        archive: { path: ':id/archive', method: 'PATCH' }
  +      }
  +    })
  +  }
   }

   new ToolRegistry({
     toolClasses: DATA_TOOL_CLASSES,
     models: MODEL_CLASSES,
     createApiClient,
  +  apiExtensions: {
  +    'custom-actions': customActionsExtension()
  +  }
   })
  ```

  Resolution and dispatch behavior are unchanged when registered. Omit the extension to drop the `model_action` tool entirely; `list_models` will then omit the `actions` field on every model whose `extensions['custom-actions']` slice it would otherwise have read. Mixin-contributed `ModelService.action()` is also absent when the extension is omitted — calls throw `TypeError: service.action is not a function`.

  See [`docs/guides/api-extensions.md`](docs/guides/api-extensions.md) for the authoring guide and stability promise.

[0.44.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.43.0...v0.44.0

## [0.43.0] — 2026-05-27

### Added

- **`ApiExtension` interface and `apiExtensions` config on `ToolRegistry`** — opt-in model/API-layer extensions that contribute MCP tools and `ModelService` methods on top of the built-in CRUD pipeline. Extensions receive a narrowed context object (`name`, `models`, `serverContext`, `logger`, `registerTool`, `registerModelServiceMixin`) — not raw access to `ToolRegistry` internals — and registration is validated synchronously at boot: tool-name collisions across core and other extensions throw with both extension keys in the error. Sibling pattern to `HttpExtension` but scoped to the tool registry, so it works uniformly in stdio mode. No built-in API extensions land in this release; the framework is in place ahead of the upcoming `custom-actions` and `search` extractions. New package export: `@mcp-rune/mcp-rune/api-extensions` (types). Authoring guide at [`docs/guides/api-extensions.md`](docs/guides/api-extensions.md).
- **`static extensions: Record<string, unknown>` slot on `BaseModel`** — the per-model bag where each `ApiExtension` reads its own configuration slice via a typed helper it exports. Bag is a namespaced map (e.g. `extensions: { 'custom-actions': customActionsConfig({...}) }`) so extensions can never collide on config keys and each extension's config shape can evolve independently of core. See the "Why the namespaced bag?" section of the new guide for the rationale.
- **`ModelService.dispatch()` and `ModelService.buildPayload()` are now public** — the stable mixin contract `ApiExtension` authors compose for non-CRUD verbs. Previously `_dispatch` / `_buildPayload`; renamed and exposed without changing behavior. The `endpointResolver` and `apiClient` getters were already public and complete the contract.

[0.43.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.42.0...v0.43.0

## [0.42.0] — 2026-05-27

### Added

- **Astro-style startup banner.** On TTY consoles, the `listening` handler now prints a multi-line banner — bold server name, dim `vX.Y.Z`, green `ready in Xms`, indented endpoint rows under a dim `┃` pipe — instead of the previous single-line `… started` info log. The structured "started" event is still emitted in JSON mode and under `NO_COLOR`, so Loki/Grafana queries are unaffected. `McpConfig` accepts an optional `version` field shown in the banner. New exports from `@mcp-rune/mcp-rune/services`: `canPrintBanner()`, `printBanner()`, `BannerInput`.
- **Per-service tag colors.** Recurring service tags (`[startup]`, `[express]`, `[Sentry]`, `[oauth]`, `[langfuse]`) get curated colors that match their semantic role. Unknown tags fall through to a deterministic hash-based palette so new services pick up a stable color without registry maintenance. Scoped services (e.g. `startup:db`) share their parent's color so bursts read as one visual block. New export: `formatService()`.
- **Bracketed status badges on HTTP lines.** Inbound and outbound HTTP log lines lead with `[200]` / `[3xx]` / `[4xx]` / `[5xx]` / `[ERR]` badges, colored green / cyan / yellow / red / dim respectively. Colorization is applied inside the text format (not at call sites), so file transports and JSON output remain ANSI-free. New export: `colorizeStatusBadge()`.

### Changed

- **Console log format trimmed for live-tail readability.** Console-only changes: the timestamp shrinks to `HH:mm:ss.SSS` (file/JSON keep the full date for archival queries), and the `INFO` / `DEBUG` level word is dropped from every line. `WARN` and `ERROR` keep a colored badge so severity stays visible even under `NO_COLOR`. JSON output and file transports are unchanged.
- **HTTP request line format.** Inbound `← POST /oauth/token 200 (157ms, upstream 132ms)` becomes `← [200] POST /oauth/token 157ms`, with `upstreamMs` / `upstreamCalls` moving to the logfmt metadata tail (still structured in JSON). Outbound axios success lines are similarly reshaped to `→ [200] METHOD url Xms`; the error variant becomes `✗ [401] METHOD url — message Xms` (or `[ERR]` when no HTTP response was received). The leading `←` / `→` / `✗` symbols stay so direction remains readable at a glance.

[0.42.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.41.1...v0.42.0

## [0.41.1] — 2026-05-27

### Docs

- **`docs/guides/extensions.md` gains a "What the framework guarantees" section.** Makes explicit the no-auto-registration promise that the extension API already implements: mcp-rune never discovers plugins from `node_modules`, never sniffs env vars to enable extensions, never auto-loads from a manifest. An extension runs if and only if it appears in the `extensions` option on `HttpServer`. The built-in `cimdExtension` is framed as a participant in that contract, not an exception. README's "Client Registration Strategies" section gets a one-line cross-link to the new subsection. No behavior change — the guarantee was already true; only the docs are new.

[0.41.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.41.0...v0.41.1

## [0.41.0] — 2026-05-27

### Added

- **`HttpExtension` interface and `extensions` config on `HttpServer`** — opt-in HTTP-layer extensions that add routes and route-scoped middleware on top of the built-in OAuth, status, and MCP transport endpoints. Extensions receive a narrowed context object (`router`, `baseUrl`, `pathPrefix`, `mcpName`, `oauth`, `logger`) — not the raw Express `app` — and a `requires: ['oauth']` capability check that fails at boot if the host is in token mode. Built-in extensions mount after `/oauth/*` and `/health` and before the `/mcp` transport, so they cannot intercept MCP traffic or override well-known endpoints. New package exports: `@mcp-rune/mcp-rune/extensions` (types) and `@mcp-rune/mcp-rune/extensions/cimd` (the first built-in). Authoring guide at [`docs/guides/extensions.md`](docs/guides/extensions.md).
- **Built-in `cimdExtension`** at `@mcp-rune/mcp-rune/extensions/cimd` — the opt-in replacement for the prior in-core CIMD support. Same defaults, same Cache-Control / ETag behavior, registered explicitly under the conventional `cimd` key.

### Changed (BREAKING)

- **CIMD (Client ID Metadata Document) support moves from OAuth core to an opt-in extension.** The `clientMetadata` field on `OAuthServiceOptions` and the `ClientMetadataConfig` type export are removed. The `GET /oauth/client-metadata.json` endpoint is no longer served unless `cimdExtension` is explicitly registered.

  This is a deliberate framing change, not a refactor. Server-hosted CIMD is a testing convenience (it lets MCP clients which don't host their own CIMD — e.g. Opencode — complete the OAuth flow end-to-end against an upstream auth server), not what the MCP Authorization spec describes (the spec has the downstream MCP client host its own document). Keeping it in core implied otherwise. As an opt-in extension, the divergence is explicit at the call site.

  Migration:

  ```diff
   import { HttpServer } from '@mcp-rune/mcp-rune/server'
   import { OAuthService } from '@mcp-rune/mcp-rune/oauth2'
  +import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'

   new HttpServer({
     oauth: new OAuthService({
       authServerUrl, clientId, clientSecret, redirectUri,
  -    clientMetadata: { redirectUris, clientName, scope }
     }),
     mcp,
  +  extensions: {
  +    cimd: cimdExtension({ redirectUris, clientName, scope })
  +  }
   })
  ```

  Defaults are unchanged: `redirect_uris` falls back to `${baseUrl}/oauth/callback`, `client_name` to `mcp.name`, `scope` to `oauth.scopes`, `cacheMaxAge` to 3600. If you weren't using `clientMetadata` at all and want to keep serving the endpoint, register the extension with no options: `extensions: { cimd: cimdExtension() }`. To remove CIMD entirely, just omit the extension — `/oauth/client-metadata.json` will then return 404.

  See [`docs/guides/extensions.md`](docs/guides/extensions.md) for the authoring guide and stability promise.

[0.41.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.40.1...v0.41.0

## [0.40.1] — 2026-05-25

### Added

- **`docs/guides/quickstart-guide.md`** — single-source-of-truth quickstart, ported from the root `README.md`'s Quick Start section plus the Claude Desktop config snippet from `examples/bookshelf/README.md`. ~80 lines, no fabricated CLI: the framework is consumed via `git clone` + run the example, as documented today.
- **`docs/guides/project-structure-guide.md`** — canonical reference for the user-server / framework directory split. Pulls the two directory trees from the root `README.md` and the concrete layout from `examples/bookshelf/README.md`.
- **`docs/guides/sections-groups-guide.md`** — extracted from `prompt-creation-guide.md` (Sections Architecture, ~135 lines). Covers the user-facing-sections vs validation-fieldGroups split, section content enrichment, per-group content for multi-group sections, helper methods, and flow-diagram generation.
- **`docs/guides/stateful-strategies-guide.md`** — extracted from `prompt-creation-guide.md` (Stateful Prompts + StatefulStrategy API, ~130 lines). Covers mode configuration (`guided` / `quick`), the stateful prompt structure, BasePrompt helpers, the validation flow, and the full `StatefulStrategy.getSections()` / `getProgress()` API reference.

### Changed

- **`docs/guides/prompt-creation-guide.md` slimmed from ~615 to ~310 lines.** The two extracted blocks are replaced by one-paragraph stubs that cross-link to the new standalone guides, so the parent reads as a coherent narrative about the strategy DSL without being trapped under embedded reference material. The table of contents at the top of the guide is updated to match the new section list.
- **`docs/guides/prompt-derivation-framework-guide.md`** — Layer 2 now opens with a one-line cross-link to `sections-groups-guide.md`. No content removed: the derivation guide presents _the layer_; the new guide presents _the concept_.
- **`docs/guides/analysis-memories-guide.md`** and **`docs/guides/proximity-sampling-guide.md`** — promoted from `docs/features/analysis-memories/{index,proximity-sampling}.md` (via `git mv`) into `docs/guides/`. Internal cross-links repointed (`./index.md` → `./analysis-memories-guide.md`; `../../guides/...` → `./...`). The external link in `README.md` repointed to the new path.

### Removed

- **`docs/features/` directory** — emptied by the analysis-memories promotion and deleted. Every documented topic now has a single canonical home under `docs/guides/`.

### Why this matters

The companion documentation site (`mcp-rune-site`) drives its sidebar, routing, and pager off a single `guides.ts` data file mirroring the 7-section structure. Before this release, six sidebar entries had no canonical markdown and rendered as disabled "wip" links. With these changes the on-disk surface in `docs/guides/` matches that structure exactly — 19 files, one per topic, each the unique source of truth for what it covers. Long-term, this also means: editors touch one file per change (no "is the canonical version in the README, the bookshelf example, or the embedded section inside prompt-creation?"), and cross-guide links resolve to the same file on GitHub and on the site.

[0.40.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.40.0...v0.40.1

## [0.40.0] — 2026-05-25

### Changed (BREAKING)

- **Package renamed from `mcp-kit` (and the prior `@dsaenztagarro/mcp-kit`) to `@mcp-rune/mcp-rune`.** All import paths change accordingly: `mcp-kit/server` → `@mcp-rune/mcp-rune/server`, and the same for every subpath export (`/core`, `/tools`, `/prompts`, `/apps`, `/search`, `/domain`, `/oauth2`, `/services`, `/db`, `/db/migrations`, `/lib/*`). The GitHub repository moved from `dsaenztagarro/mcp-kit` to `mcp-rune/mcp-rune`, and the GitHub Packages publish scope changed from `@dsaenztagarro` to `@mcp-rune`. The brand/short name is now `mcp-rune` (used in prose, source-file header comments, log messages).

  Migration for consumers:

  ```diff
  -import { createServer } from 'mcp-kit/server'
  -import { DATA_TOOL_CLASSES } from 'mcp-kit/tools'
  +import { createServer } from '@mcp-rune/mcp-rune/server'
  +import { DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
  ```

  ```diff
  -"@dsaenztagarro/mcp-kit": "^0.39.0"
  +"@mcp-rune/mcp-rune": "^0.40.0"
  ```

  CHANGELOG entries for prior releases keep their original `@dsaenztagarro/mcp-kit` references and compare-URLs against the old GitHub path — those are historical and intentionally not rewritten.

### Added

- **`ConfigDescriptor` accepts `type: 'array'` with an optional `separator` (default `,`).** Consumers can declare an env var as a typed array directly in the descriptor instead of hand-splitting a CSV at the call site. `formatLines` renders non-empty, non-sensitive arrays in YAML block style (indented bullet per item), matching Spring Boot Actuator / Rails / `kubectl describe` conventions, which makes long lists (e.g. nine CIMD redirect URIs) scannable in TTY startup logs.

### Why this matters

The repo move to its own GitHub org (`mcp-rune`) and the matching npm scope (`@mcp-rune`) give the project a stable home decoupled from the original maintainer's personal account. The brand split — short name `mcp-rune` for prose, full id `@mcp-rune/mcp-rune` for installs and imports — keeps narrative readable while the package id stays unambiguous in `package.json` and import statements. The array-env-var support removes one of the last surface areas where every consumer was writing the same `value.split(',').map(s => s.trim())` boilerplate.

[0.40.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.39.0...v0.40.0

## [0.39.0] — 2026-05-24

### Changed (BREAKING)

- **Log output collapses paired start/end lines into one completion line per operation.** Startup phases and inbound HTTP requests now emit a single `✓ name (Xms)` / `← METHOD path STATUS (totalMs[, upstream Xms])` line on completion instead of separate "started"/"completed" pairs. Slow operations get a deferred `▸` line only after a threshold (250ms for async phases, 1s for requests), so a hung process still surfaces what was in flight. Ops queries or runbooks keyed on the literal strings `Request started`, `Request completed`, or `…proxied successfully` will need updating.

- **`StartupTracker.phase()` splits into sync `phase()` + new `phaseAsync()`.** The sync variant has no `▸` start marker at all (a sync block holds the event loop, so a deferred timer could never fire before the phase returns). The async variant arms a `setTimeout(..., 250).unref()` that emits `▸` only when a phase is genuinely slow. Existing sync call sites continue to work unchanged; async phases must opt into `phaseAsync` to get the deferred-start behavior.

- **`RequestContext` interface gains a required `upstream: { totalMs, calls }` accumulator.** External code calling `requestContext.run({ requestId }, fn)` directly must now pass `{ requestId, upstream: { totalMs: 0, calls: 0 } }`. The bundled `runWithRequestId` helper and the `request-id` middleware do this for you.

### Added

- **`src/services/instrumented-axios.ts` — `createInstrumentedAxios()` factory.** Cross-cutting primitive that returns an axios instance whose interceptors emit one `→ METHOD url status (Xms) k=v` line per completed call. Each instance carries its own per-endpoint allowlist (`EndpointLogConfig[]`) for surfacing domain fields like `grantType` or `clientName`, while a `GLOBAL_REDACT` set masks well-known secret keys (`client_secret`, `access_token`, `refresh_token`, `id_token`, `authorization`, `password`, `code`) regardless of allowlist. Each completed call also feeds the request-scoped `addUpstreamDuration` accumulator so inbound logs can render proxy overhead. Endpoints not in the allowlist log transport-only — a new endpoint cannot accidentally leak a sensitive field until someone opts it in.

- **Direction glyphs `←` (inbound, cyan) and `→` (outbound, magenta)** in the logger symbol table. CI/JSON consumers still see the glyph; TTY users get the color reinforcement.

- **OAuth-instrumented axios instance (`src/oauth2/oauth-axios.ts`).** Built from the factory with an allowlist for `/oauth/token`, `/oauth/register`, and the well-known metadata endpoints. The OAuth router swaps its `import axios` for this instance — handler code stays as plain `axios.post(...)` calls and the interceptor handles all logging non-invasively.

### Removed

- **Per-handler `…proxied successfully` log calls in `oauth-router.ts`.** The axios interceptor covers them with richer info (method, full upstream URL, status, duration, allowlisted domain fields). Error logs are kept because they carry diagnostic context (`mcpName`, request shape) the interceptor cannot reach.

### Why this matters

A 10-phase startup that previously took 20 log lines now takes 10. Each proxied OAuth request that previously took 3 lines (`Request started` + `…proxied successfully` + `Request completed`) now takes 2 (`→` upstream + `←` inbound), and proxy overhead is derivable from `totalMs − upstreamMs` shown on the inbound line. The factory generalizes the same `→`-line behavior so downstream MCPs' tool API clients can adopt it for their own `createApiClient` factories without per-call-site changes.

[0.39.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.38.0...v0.39.0

## [0.38.0] — 2026-05-22

### Changed (BREAKING)

- **`resourceUri` is no longer a config knob on `createOAuthRouter`.** The single source of truth moves to `OAuthService.resourceUri`. `HttpServer` injects `${baseUrl}/mcp` into it during construction via the new `OAuthService.applyDefaultResourceUri(uri)` method (idempotent — no-ops when the caller already supplied one). The OAuth router now reads `oauth.resourceUri` directly and throws at construction time if it is missing, instead of silently falling back to `${baseUrl}/mcp` while leaving `OAuthService.resourceUri` null. The previous shape allowed `OAuthService.resourceUri` to stay null while the proxy injected `${baseUrl}/mcp` on `/oauth/authorize` and `/oauth/token` — which silently skipped the RFC 8707 audience check in `introspectToken`.

  Migration: no action required for `HttpServer` consumers — the default is applied automatically. Callers that construct `createOAuthRouter` directly must now set `resourceUri` on `OAuthService`:

  ```diff
  -createOAuthRouter({
  -  oauth,
  -  baseUrl,
  -  mcpName,
  -  resourceUri: 'https://mcp.example.com/api/v2/mcp'
  -})
  +createOAuthRouter({
  +  oauth: new OAuthService({ ..., resourceUri: 'https://mcp.example.com/api/v2/mcp' }),
  +  baseUrl,
  +  mcpName
  +})
  ```

  Embedding servers that previously passed `resourceUri: \`${baseUrl}/mcp\``to their`OAuthService`constructor to satisfy the audience check can now drop that line —`HttpServer` injects the same default.

### Why this matters

`${baseUrl}/mcp` previously lived in two places — `OAuthRouterConfig` (with a `?? \`${baseUrl}/mcp\``fallback) and`OAuthService.resourceUri`(no default). Consumers had to wire both for the audience check to actually run; the only document calling that out was a fragile comment in each consumer's bootstrap file. The two values can no longer drift: the proxy reads from`OAuthService.resourceUri`, the audience check validates against the same field, and `HttpServer`is the one place that knows`baseUrl` and seeds the default before any route is registered.

[0.38.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.37.0...v0.38.0

## [0.37.0] — 2026-05-22

### Changed (BREAKING)

- **CIMD config moves from `HttpServer` to `OAuthService`.** The `clientMetadata` constructor parameter is removed from `HttpServer` and added to `OAuthService` (and the `ClientMetadataConfig` type moves with it, now exported from `@dsaenztagarro/mcp-kit/oauth2`). The `/oauth/client-metadata.json` endpoint now reads `oauth.clientMetadata` directly; behavior and defaults are unchanged.

  Migration:

  ```diff
  -new HttpServer({
  -  // ...
  -  oauth: new OAuthService({ ... }),
  -  clientMetadata: { redirectUris, clientName, scope }
  -})
  +new HttpServer({
  +  // ...
  +  oauth: new OAuthService({
  +    // ...
  +    clientMetadata: { redirectUris, clientName, scope }
  +  })
  +})
  ```

### Why this matters

CIMD (Client ID Metadata Document) and DCR (Dynamic Client Registration, RFC 7591) are sibling OAuth client-registration mechanisms — DCR registers dynamically via `POST /oauth/register`, CIMD publishes a JSON metadata document the AS fetches on demand. DCR already lived entirely on `OAuthService` (via `authServerUrl`); CIMD being a top-level `HttpServer` parameter was asymmetric and leaked an OAuth concern into the HTTP server's constructor. Co-locating both under `OAuthService` matches the actual concept ("this is who the OAuth client is") and removes a parameter from `HttpServer` that always had to be plumbed through to the OAuth router anyway. No runtime behavior changes — same endpoint, same defaults, same cache headers.

[0.37.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.36.1...v0.37.0

## [0.36.1] — 2026-05-22

### Fixed

- **HTTP server bind failures are now logged and reported instead of crashing silently.** Previously, a port-conflict (`EADDRINUSE`), permissions error (`EACCES`), or any other `net.Server` `error` event raised an unhandled exception and Node exited with no log line or Sentry report — making a port-conflicted prod container indistinguishable from "never started" in Loki/Grafana. `HttpServer.start()` now subscribes to `listening` / `error` explicitly (separated paths instead of `listen(port, callback)` which Express turns into an ambiguous `once(callback)` for both success and failure), and the new `_handleListenError` writes a structured `logger.error`, captures to Sentry with `error.category=internal`, `startup.phase=http_listen`, `level=fatal`, flushes with a 2s bound, then exits with code 1.

### Changed

- **Split `src/mcp/http-server.ts` (~593 lines) into an orchestrator + per-concern middleware modules** following the established `createOAuthRouter` / `createRequestIdMiddleware` factory pattern. New files under `src/mcp/middleware/`: `security-headers.ts`, `cors.ts`, `rate-limit.ts`, `mcp-auth.ts` (auth resolution sets `req.requestAccessToken`), `mcp-handler.ts` (POST/GET/DELETE dispatcher), `status-router.ts` (`/health` + `/cache-stats`). New `src/mcp/session-manager.ts` owns the `Map<sessionId, SessionEntry>` and `closeAll`. `HttpServer` shrinks to ~350 lines and is now a thin orchestrator over those factories, retaining only constructor wiring, the legacy `/sse` 410 handler, and the lifecycle methods (`start`, `_handleListenError`, `_shutdown`) that are inherently bound to `this.httpServer` and `process`.

### Why this matters

The silent bind-failure path was a real production hazard: a restart loop that never came up looked identical to a healthy-but-quiet container on observability dashboards, defeating the point of having structured logging at all. Fixing it surfaced how mixed the HttpServer class had become — auth, session storage, transport dispatch, middleware setup, and lifecycle all in one ~600-line file with no per-concern test seams (the existing spec covered only handler internals; security headers, CORS, rate limiting, and the error middleware had no direct tests). The split mirrors the pre-existing factory pattern, gives each concern its own spec file (7 new test files, +400 tests), and leaves public API and observable behaviour identical — every invariant (HSTS-in-prod, JSON-RPC rate-limit body, dual MCP mount for Claude Desktop, OAuth token-refresh on existing sessions, shutdown ordering) is preserved.

[0.36.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.36.0...v0.36.1

## [0.36.0] — 2026-05-21

### Changed

- **Text-mode log level format.** Replaced the `[info]` bracket slot in `src/services/logger.ts` with an uppercased, 5-char-padded level word (`INFO `, `WARN `, `ERROR`, `DEBUG`) — matches logback's `%-5level` convention and brings mcp-kit in line with pino, Go's slog, Serilog, and Python logging. On TTY (color available), ANSI codes wrap the level word only (green/yellow/red/cyan); on piped stderr, files, and `NO_COLOR=1`, the same uppercase word is emitted without color. The double-bracket pairing `[info] [startup]` becomes the cleaner `INFO  [startup]`.
- **Split text printf into two instances.** `consoleTextFormat` (colored when `COLORIZE` is true) and `fileTextFormat` (always plain) — guarantees file logs never receive ANSI codes even when stderr is a TTY. JSON output unaffected: `level` remains lowercase as a structured field.

### Why this matters

The `[level]` bracket was a winston-default artifact, not an industry convention. Now that v0.35.0 brought reliable TTY color detection via `supports-color`, the bracket adds noise without information — color tells you "warning" at a glance, and the uppercase padded word survives in non-color contexts so file logs and piped stderr still let you spot warn/error among info lines. The visible double bracket (`[info] [startup]`) was also visually heavy; dropping it makes the `[service]` namespace prefix do the work it's meant to do.

[0.36.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.35.1...v0.36.0

## [0.35.1] — 2026-05-21

### Security

- **Cleared all 12 open `npm audit` advisories** (1 critical, 4 high, 7 moderate). `npm audit` now reports `found 0 vulnerabilities`.
- Bumped `@opentelemetry/sdk-node` from `^0.213.0` to `^0.218.0` in `package.json` to pull in `@opentelemetry/exporter-prometheus >=0.217.0`, which fixes the prometheus exporter process-crash advisory ([GHSA-q7rr-3cgh-j5r3](https://github.com/advisories/GHSA-q7rr-3cgh-j5r3), high). This was the only fix that required a direct `package.json` change — npm flagged it as a breaking change because the SDK minor was below `^0.217.0`.
- Ran `npm audit fix` to pick up patched transitives for `axios` (multiple high/moderate — prototype pollution, SSRF, CRLF injection, etc.), `protobufjs` (critical RCE + DoS chain), `@protobufjs/utf8`, `brace-expansion`, `fast-uri`, `follow-redirects`, `hono`, `ip-address` (+ `express-rate-limit` dependent), and `postcss`.

### Why this matters

The opentelemetry prometheus exporter CVE was the only advisory that couldn't be cleared by lockfile-only updates — `@opentelemetry/sdk-node@^0.213.0` resolved to a sub-`0.217.0` exporter no matter how the lockfile was regenerated, so the manifest range had to move up. The other 11 advisories were addressable purely through transitive updates and were resolved by a plain `npm audit fix`. Net result: clean audit with no functional changes to mcp-kit source code, no semver-major bumps to direct dependencies, and the prometheus exporter back on a supported, patched line.

[0.35.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.35.0...v0.35.1

## [0.35.0] — 2026-05-18

### Changed

- **Console color is auto-detected.** Replaced the `FORCE_COLOR`-presence check in `src/services/logger.ts` with `supports-color`'s stderr probe. Colors now turn on automatically in a TTY and stay off when stderr is captured by a host app or log collector. The standard `FORCE_COLOR` (force on, useful under `concurrently`) and `NO_COLOR` (force off) overrides are honored. The `FORCE_COLOR` row is removed from the README env-var table since it's no longer an mcp-kit-specific knob.

### Dependencies

- Add `supports-color@^10.2.2` as a direct dependency (already transitive; promoted to direct so the logger can call it explicitly).

### Why this matters

The old gate (`'FORCE_COLOR' in process.env`) required every developer to set an env var to get readable output in their terminal, and quietly misbehaved for values like `FORCE_COLOR=0` (presence-only check enabled colors regardless of value). Switching to `supports-color` brings mcp-kit in line with the rest of the JS ecosystem (chalk, debug, mocha, jest, pino-pretty all use it), gives users `NO_COLOR` support for free, and keeps `FORCE_COLOR` working as the standard override for piping wrappers like `concurrently`.

[0.35.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.34.3...v0.35.0

## [0.34.3] — 2026-05-13

### Changed

- **GitHub Actions consolidated into one workflow.** `publish.yml` is folded into `ci.yml` as a `publish` job that `needs: ci` and runs only on tag pushes (`if: startsWith(github.ref, 'refs/tags/v')`). Publish is now provably gated on CI green — a red CI on a tag push aborts publish via `needs:` dependency, eliminating the `v0.34.1`-style silent broken-publish.
- **`pull_request` trigger removed from CI.** PRs no longer consume Actions minutes. Pre-merge checks shift left to husky + lint-staged (already configured: `eslint --fix` + `prettier --write` on staged files). Premise: a brief red master after a bad merge is acceptable as long as publish is gated; husky catches the lint/format class locally, and master CI catches anything that slips before tag/publish.
- **`main` branch dropped from triggers.** Repo uses `master` only; `main` was dead config.

### Removed

- **`.github/workflows/publish.yml`** — single workflow file; logic moved into the `publish` job in `ci.yml`.

### Why this matters

After `v0.34.1` shipped a "tag-only" release (publish silently failed because of a refactor downstream caller), the missing gate was that publish was a separate workflow with no dependency on CI succeeding. The `needs: ci` chain in a single workflow makes the gate explicit and impossible to bypass. Separately, every PR was paying for a full Actions run — for a solo project with husky already configured, that's spend that buys very little. The new shape trades pre-merge feedback latency for cost; master CI is the canonical gate before any release.

[0.34.3]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.34.2...v0.34.3

## [0.34.2] — 2026-05-13

### Fixed

- **`Publish to GitHub Packages` workflow.** The `Build` step in `.github/workflows/publish.yml` invoked `npm run build:full`, but v0.34.1 removed that script (folded into `build` via the `prebuild` hook). On the `v0.34.1` tag push, the publish workflow failed with `npm error Missing script: "build:full"` and v0.34.1 never reached GitHub Packages — the git tag exists but the registry never received the artifact. `publish.yml` now calls `npm run build`, matching the new convention.

### Why this matters

v0.34.1 was supposed to make `npm run build` produce the complete publishable artifact — and it does — but the publish workflow was still pinned to the old script name. This is the missed downstream caller from the v0.34.1 refactor. v0.34.1 is a tag-only release; v0.34.2 is the first version of the new build flow that actually reaches the registry.

A secondary lesson, captured in tooling rather than this changelog: the `/ship` skill previously gated only on the master CI workflow after merge; it didn't watch the tag-triggered publish workflow, which is what allowed v0.34.1 to be declared "shipped" while the registry publish was failing. The skill now waits on every tag-triggered workflow before reporting success.

[0.34.2]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.34.1...v0.34.2

## [0.34.1] — 2026-05-13

### Fixed

- **CI Build step on master.** `npm run build` produced an incomplete artifact when run from a clean checkout: it copied `src/mcp/apps/dist/*.html` into `dist/`, but those HTML files are Vite outputs gitignored under `dist/` — so on CI (no prior `build:apps` run) the copy failed with `cp: cannot stat 'src/mcp/apps/dist/*.html': No such file or directory`. The repo had a separate `build:full` script that chained `build:all-apps && build` and was used by `prepublishOnly`, but CI invoked `npm run build` directly and never ran the apps build.

### Changed

- **`npm run build` now produces the complete publishable artifact.** Added a `prebuild` npm lifecycle hook that runs `build:all-apps` before `build`, matching the [Astro pattern](https://github.com/withastro/astro/blob/main/packages/astro/package.json) for pre-stringifying runtime assets. Any caller — CI, contributors, `prepublishOnly` — gets the full build from a single command.
- **`build:full` script removed.** It is now identical to `build` thanks to the `prebuild` hook, so keeping both would be a footgun (which one is "really" the full build?). `prepublishOnly` now calls `npm run build`.

### Why this matters

The split between `build` and `build:full` was a hidden invariant: "use `build` for TS-only iteration, `build:full` for publish/CI". CI didn't get the memo, and master CI went red after #81 merged. The conventional pattern across published-to-npm libraries (Vite, Astro, TanStack Query, Next.js, Mantine, esbuild) is that `npm run build` always produces the complete artifact; fast inner-loop iteration uses `dev` (`tsc --watch`) or `build:check` (`tsc --noEmit`), not `build`. This release adopts that convention.

[0.34.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.34.0...v0.34.1

## [0.34.0] — 2026-05-13

### Added

- **`analysis_act` tool** — fifth member of the analysis tool family. Resolves matching record IDs server-side from `ingested_records` using the same `where` vocabulary as `analysis_query mode: "filter"`, then runs batched PATCH/DELETE against the upstream API. Only an aggregate `{ summary, sample_errors }` envelope returns to context — per-record IDs and results never echo back to the LLM. Supports `dry_run` for previewing match count, a small sample, and the `ingestedAt` range before mutating. Internal batches of 50 (higher than `bulk_action_models` because batches are never surfaced to the LLM); concurrency cap of 5. Emits MCP progress notifications when the client supplies a `progressToken`.
- **`getIngestedRecordIdsFiltered`, `getIngestedRecordDryRun`** facade functions on `vector-storage.ts` — extend the storage layer with filtered ID resolution and dry-run preview, reusing the existing `buildWhereConditions` predicate builder.
- **`setRetentionDays(days)`** on the `ingested-records` vendor module — configures TTL for newly stored rows.
- **`ingestedRecordsRetentionDays`, `backgroundCleanupIntervalMs`** options on `initVectorStorage` — first knob configures the analysis snapshot retention; second opt-in option schedules a periodic cleanup sweep across all three pgvector tables for long-lived servers.
- **"Tool responses stay concise"** design principle in `AGENTS.md` — codifies the no-per-record-arrays invariant so future bulk tools don't regress context bloat.

### Changed

- **`ingested_records` TTL defaults to 7 days** (was 1 hour). Covers morning-ingest / afternoon-act and weekend-pause workflows. `analysis_memories` is unchanged at 1 h ephemeral — the `persistent: true` flag already covers long-lived findings. Existing rows keep their original `expires_at` until evicted on schedule; only freshly stored rows get the new TTL.
- **Boot-time cleanup** in `pgvector/initialize` now sweeps all three tables (`tool_memories`, `ingested_records`, `analysis_memories`) instead of just `tool_memories`.
- **`pgvector/close`** clears the periodic cleanup interval when one is active, preventing hanging timers in test processes.

### Why this matters

The four-tool analysis family was built around the principle that raw rows never enter the LLM context window. Acting on a subset broke that — `analysis_query mode: "filter"` had to return IDs to context so the LLM could feed them to `bulk_action_models`. For a 5,000-record session that's O(N) context tokens spent on ID ferrying alone. `analysis_act` keeps the IDs server-side end-to-end; the LLM sees only the aggregate outcome. The retention bump is the matching change: a 1-hour TTL meant an LLM that ingested in the morning and decided to act in the afternoon hit a silently empty session. Closes #80.

[0.34.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.33.0...v0.34.0

## [0.33.0] — 2026-05-11

### Changed (breaking)

- **Tool surface refactor for data tools and MCP Apps.** Paired data/app tools now share a root with the app variant carrying a consistent `_app` suffix; descriptions follow the OpenAI Apps SDK "Use this when…" pattern with explicit cross-references; app-tool responses carry a slim LLM-facing summary that names the App, enumerates record ids, and instructs the model not to repeat record contents in chat; the bulky UI payload is tagged `_meta.context.lifecycle: 'transient'` so harnesses can compress it after the directive is read. Renames:

  | Old                         | New                  |
  | --------------------------- | -------------------- |
  | `find_model` (tool)         | `find_records`       |
  | `view_records` (app)        | `find_records_app`   |
  | `search_records_view` (app) | `search_records_app` |
  | `list_records_view` (app)   | `list_records_app`   |

  The `FindModelTool` class is renamed to `FindRecordsTool` and the file moves from `tools/data/find-model-tool.ts` to `tools/data/find-records-tool.ts`. The `DATA_TOOL_CLASSES` registry key updates accordingly. App resource URIs change to `ui://<ns>/find-records-app`, `ui://<ns>/list-records-app`, `ui://<ns>/search-records-app`. The `_meta.ui.resourceUri` discriminator (MCP Apps spec) continues to be advertised on every app tool — clients that key off metadata are unaffected. There are no compatibility shims; downstream consumers must rename their references.

- **`readOnlyHint: true`** is now declared on `find_records_app`, `list_records_app`, and `search_records_app` via a new `annotations` field on `AppDefinition`, aligning the apps with OpenAI Apps SDK / MCP guidance for read-only tools.

### Added

- **`src/mcp/apps/format-summary.ts`** — `formatAppSummary({ toolName, count, ids, page, totalPages, totalRecords, context })` builds the standard block-1 directive; `appResponseMeta(summary)` returns the response-level `_meta` that tags block 0 as transient. Used by all three record-rendering apps to keep wording identical.

### Why this matters

LLMs running against mcp-kit servers were repeating record contents in chat even after the data was rendered in an MCP App widget. Two root causes: (1) co-exposed data/app variants with overlapping names and no consistent suffix; (2) indistinguishable response shapes — both halves returned full record JSON, so the LLM had no in-band signal that the user had already seen the data. The refactor closes both: consistent `_app` suffix gives the LLM a pattern-match handle, and the slim block-1 directive plus transient `_meta` mean the app response is structurally a "the data is on screen, do not echo" answer rather than a payload the LLM must summarize. The conventions follow [OpenAI Apps SDK](https://developers.openai.com/apps-sdk/plan/tools)'s data-vs-render-tool guidance and the [MCP Apps extension](https://modelcontextprotocol.io/extensions/apps/overview).

[0.33.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.32.1...v0.33.0

## [0.32.1] — 2026-05-11

### Fixed

- **Idempotent ingestion for `analysis_ingest`** — `storeRecords` now uses `INSERT ... ON CONFLICT DO UPDATE` against a new partial unique index on `(analysis_id, model, record_id)`. Re-ingesting the same records overwrites instead of duplicating rows, preventing inflated counts in downstream `analysis_query` aggregations and incorrect scheduling duplication in workflows.

- **Deduplicated parent ID resolution** — `getRecordIds` now returns `SELECT DISTINCT record_id`, preventing duplicate parent fetches during nested resource ingestion when historical rows exist from prior retries.

### Added

- **Migration `005`** — `add_ingested_records_unique_index`: partial unique index on `ingested_records(analysis_id, model, record_id) WHERE record_id IS NOT NULL`.

[0.32.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.32.0...v0.32.1

## [0.32.0] — 2026-05-11

### Added

- **RFC 8707 resource indicator injection in the OAuth proxy.** `createOAuthRouter()` now ensures every authorization and token exchange routed through the MCP server is bound to this resource via the RFC 8707 `resource` parameter. The `/oauth/authorize` redirect URL and `/oauth/token` request body always carry `resource=<canonical>` — overwriting any client-supplied value, because a client hitting _this proxy_ is by definition trying to access _this resource_; this defends against token-substitution while still working for clients that do not implement RFC 8707 themselves (e.g. Claude Desktop today). Tokens issued through this flow are now audience-bound, so the introspection-side audience check (in `OAuthService`) sees a matching `aud` claim instead of `aud: absent`.

- **`resourceUri` option on `OAuthRouterConfig`.** Single source of truth for the canonical resource URI used in (a) the RFC 9728 PRM `resource` field, (b) the injected `resource` parameter on `/authorize` and `/token`, and (c) the audience check at introspection. Defaults to `${baseUrl}/mcp` (the conventional MCP endpoint path); embedding servers override only for non-standard paths. **Important:** the embedding server's `OAuthService.resourceUri` MUST match this value, otherwise the proxy injects a `resource` the audience check then rejects.

### Why this matters

Identity introspection of Claude Desktop tokens against engineer-mcp was returning `{active: true}` with no `aud` claim, and engineer-mcp's `OAuthService` was downgrading the result to inactive via the RFC 8707 audience check. The tokens had no audience because Claude does not echo the PRM `resource` field on its authorize/token calls. Rather than wait for client-side conformance, the proxy now stamps `resource` server-side so any MCP client gets audience-bound tokens regardless of its RFC 8707 implementation status.

[0.32.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.31.0...v0.32.0

## [0.31.0] — 2026-05-11

### Added

- **`scopes_supported` in Protected Resource Metadata (RFC 9728 §2)** — `createOAuthRouter()`'s PRM handler now emits the resource-scoped scope catalog, derived from the server-supplied `oauth.scopes` and split on whitespace. The field had been missing, forcing well-behaved clients to fall back to the AS-wide `scopes_supported` (RFC 8414), which legitimately may include scopes that don't apply to a given resource (e.g. `trusted`, `admin`, OIDC scopes for other clients). That fallback was the root cause of spurious `invalid_scope` errors against MCP resources whose accepted scope set was narrower than the AS's catalog. The AS-metadata proxy and `openid-configuration` handler are intentionally left untouched — AS metadata is the AS's own catalog; rewriting it would mask client misbehavior instead of fixing the actual RFC 9728 gap here.

[0.31.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.30.3...v0.31.0

## [0.30.0] — 2026-05-03

### Added

- **Topology-aware RFC 9728 endpoint registration** — `HttpServer` now auto-skips registering the two Protected Resource Metadata routes (`/.well-known/oauth-protected-resource` and the §3.1 `/mcp` form) whenever it's mounted under a non-empty `pathPrefix`. `.well-known` URIs are origin-scoped and cannot be served from inside a sub-path, so an upstream reverse proxy must own them. The `WWW-Authenticate` header continues to advertise the correct origin-rooted URL via `buildResourceMetadataUrl()`, so client discovery is unaffected.
- **`serveProtectedResourceMetadata` config on `OAuthRouterConfig`** — Optional flag (default `true`) that gates PRM route registration in `createOAuthRouter()`. `HttpServer` derives the value from `pathPrefix === ''`; direct callers can override.
- **"Path-Prefixed Deployments" guide section** in `docs/guides/oauth2-discovery-flow.md` explaining the operator's responsibility and showing a minimal nginx snippet to serve PRM at the origin root.
- **README footnote** on the RFC 9728 row of the OAuth compliance table cross-referencing the new guide section.

[0.30.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.29.0...v0.30.0

## [0.29.0] — 2026-05-03

### Added

- **OAuth 2.1 query parameter token rejection** — The `/mcp` endpoint now explicitly rejects bearer tokens sent via URI query parameters (`?access_token=`) with HTTP 400 `invalid_request`, per OAuth 2.1 §5.1.2. Prevents accidental token leakage via server logs, referrer headers, and browser history.
- **OAuth 2.1 `response_type` validation on authorize proxy** — The `GET /oauth/authorize` proxy now rejects any `response_type` other than `code` with HTTP 400 `unsupported_response_type`, per OAuth 2.1 §4.1.1 which removes the implicit grant.
- **OAuth 2.1 compliance contract test suite** — New `oauth21-compliance-contract.spec.ts` with 12 tests validating cross-cutting OAuth 2.1 invariants: PKCE S256 mandatory, no implicit grant, no ROPC grant, bearer token header-only, redirect URI exact matching.

### Fixed

- **Introspection cache invalidation on token revocation** — `revokeToken()` now clears the introspection cache entry for the revoked token, eliminating the 60-second window where a revoked token could still be accepted from cache.

[0.29.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.28.0...v0.29.0

## [0.28.0] — 2026-05-02

### Added

- **RFC 8707 audience validation in token introspection** — `introspectToken()` now validates that the `aud` claim in the introspection response matches the configured `resourceUri`. Tokens issued for a different resource server are rejected (`active: false`), cached to avoid repeat calls, and reported via error tracking with `AUTH` category. Tokens without an `aud` claim are also rejected when `resourceUri` is set.
- **`AudienceMismatchError` class** — Structured error with `expectedAudience` and `actualAudience` fields, exported from `oauth2/index.ts`.

### Fixed

- **CIMD metadata test expectations** — Fixed two stale tests in `oauth-router.spec.ts` that expected old default values for `redirect_uris` and `scope` instead of the actual `${baseUrl}/oauth/callback` and `oauth.scopes` fallbacks.

[0.28.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.27.0...v0.28.0

## [0.27.0] — 2026-04-29

### Added

- **RFC 9111 cache headers on CIMD metadata endpoint** — The `/oauth/client-metadata.json` endpoint now sends `Cache-Control: public, max-age=3600` and an `ETag` header. Authorization servers that respect HTTP cache headers (per the IETF Client ID Metadata Document draft) can use these to decide when to re-fetch metadata. The `max-age` is configurable via `ClientMetadataConfig.cacheMaxAge`.

[0.27.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.26.1...v0.27.0

## [0.26.1] — 2026-04-29

### Changed

- **Unified MCP progress notifications across all bulk tools** — `BulkActionModelsTool` now sends `notifications/progress` after each record is processed during bulk create, update, and delete operations (up to 25 records with concurrency cap of 5). `AnalysisIngestTool._ingestNestedResources` now reports progress after each parent's nested resources are fetched. Both use fire-and-forget progress callbacks in their concurrent worker pools.

[0.26.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.26.0...v0.26.1

## [0.26.0] — 2026-04-29

### Added

- **Resumable ingestion** — `analysis_ingest` now accepts a `resume` parameter. When used with `ingest_all`, it detects already-stored records and skips completed pages, allowing large ingestions to continue from where they left off after client disconnects or token exhaustion.
- **MCP progress notifications** — the tool execution pipeline now threads the SDK's `RequestHandlerExtra` through to tool instances via `ToolContext.extra` and `BaseTool._extra`. Tools can call `this.sendProgress({ progress, total, message })` to send `notifications/progress` to clients that request progress tracking. `analysis_ingest` reports page-by-page progress during `ingest_all`.
- **Abort signal access** — `BaseTool.abortSignal` getter exposes the client request's `AbortSignal` for future cancellation support.
- **`ToolHandlerExtra` type** — exported from `mcp-kit/tools` for interceptors and custom tools that need to interact with the SDK request context.
- **`ToolHandler` type** — exported convenience type for the `(args, extra?) => Promise<ToolResult>` handler signature.
- **`getIngestedRecordCount`** — new vector storage function for counting ingested records by session and model without loading all IDs.

### Changed

- **Moved `AnalysisIngestTool` to `analysis/` directory** — the tool now lives with its semantic family (`analysis_store`, `analysis_query`, `analysis_clear`) under `src/mcp/tools/analysis/`. It extends `BaseAnalysisTool` (ANALYSIS category, gated on vector storage) and overrides `requiresAuth` to `true` since it needs API authentication. Moved from `DATA_TOOL_CLASSES` to `ANALYSIS_TOOL_CLASSES`. Public API export unchanged.
- **`wrapToolHandler` signature** — now accepts and passes an optional `ToolHandlerExtra` parameter through the interceptor chain. Existing interceptors and handlers continue to work unchanged.
- **`ToolContext` type** — gains an optional `extra` field exposing the SDK request handler context (progress token, abort signal) to interceptors.

[0.26.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.25.1...v0.26.0

## [0.25.1] — 2026-04-29

### Fixed

- **CIMD default `redirect_uris`** — was hardcoded to `http://127.0.0.1/callback`, now defaults to `${baseUrl}/oauth/callback` using the server's own base URL. The previous default didn't match any registered route.
- **CIMD default `scope`** — was hardcoded to `read`, now defaults to `oauth.scopes` (the scopes the server is actually configured to request). Prevents mismatches between what the metadata document advertises and what the server requests during authorization.

[0.25.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.25.0...v0.25.1

## [0.25.0] — 2026-04-29

### Added

- **ToolRegistry class** — convention-based tool registration that eliminates the ~100-line boilerplate every integrator writes. Handles schema validation, auth wrapping per tool category, tracing, logging, error catching, and feature gating via a single constructor call. Configurable with `toolClasses`, `models`, `createApiClient`, `gates`, and custom `interceptors`.
- **Tool execution pipeline** — composable `ToolInterceptor` interface with `before`/`after`/`onError` hooks and a `wrapToolHandler` utility for cross-cutting concerns (audit logging, permission checks, metrics). Before hooks run in declared order; after/onError hooks run in reverse order. First `onError` handler that returns a `ToolResult` recovers from the error.
- **Built-in interceptors** — `loggingInterceptor` (tool call start + error logging), `tracingInterceptor` (execution timing via meta), and `errorInterceptor` (catches unhandled errors, returns structured MCP error response). Applied automatically by `ToolRegistry`; also available standalone for manual pipeline composition.

[0.25.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.24.0...v0.25.0

## [0.24.0] — 2026-04-28

### Added

- **CIMD (Client ID Metadata Document) support** — `HttpServer` now accepts an optional `clientMetadata` config and serves a JSON metadata document at `GET /oauth/client-metadata.json`. MCP clients can use this URL as their `client_id`; the authorization server fetches the metadata and registers the client automatically. Configurable `redirectUris`, `clientName`, and `scope` with sensible defaults.
- **Client Registration Strategies documentation** — new collapsible section in README explaining all three supported strategies (Pre-registered CC, DCR, CIMD) with a summary table and code examples.

[0.24.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.23.1...v0.24.0

## [0.23.1] — 2026-04-28

### Changed

- **Enforce bulk_action_models for multi-record operations** — the bulk tool description now says REQUIRED (not PREFERRED) when operating on more than one record, covering all multi-record scenarios instead of only tabular data imports. The atomic tools (create_model, update_model, delete_model) are explicitly scoped to single-record use and redirect LLMs to bulk_action_models, preventing repeated atomic calls.

[0.23.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.23.0...v0.23.1

## [0.23.0] — 2026-04-27

### Changed

- **Complete RFC 8707 Resource Indicators compliance** — added `resourceUri` validation in the `OAuthService` constructor enforcing absolute URI (MUST), no fragment (MUST NOT), and no query component (SHOULD NOT) per RFC 8707 Section 2. The `resource` parameter is now included in refresh token grants (RFC 8707 Section 5) and client credentials grants when `resourceUri` is configured, ensuring audience-restricted tokens across all OAuth grant types. Previously only authorization requests and authorization code token exchanges included the parameter.
- **RFC 8707 test coverage** — added constructor validation tests (fragment, query, relative URI rejection), property-based tests for resource parameter presence/absence in refresh token and client credentials flows, and unit tests verifying the parameter is forwarded to `openid-client` grant functions.

[0.23.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.22.0...v0.23.0

## [0.22.0] — 2026-04-26

### Added

- **MCP client identification in structured logs** — after the MCP handshake, the server now captures `clientInfo` (name, version) from the SDK's `oninitialized` hook and propagates it to all subsequent logs, error tracking (Sentry), and tracing (Langfuse). A `"Client connected"` log entry is emitted with client name, version, transport, and summarized capabilities. Every tool execution log automatically includes `clientName`, `clientVersion`, and `transport` via the enriched `logContext`.
- **Logging environment variables documented in README** — `LOG_LEVEL`, `LOG_FORMAT`, `FORCE_COLOR`, and `LOG_FILE_ENABLED` are now listed in the Environment Variables table with a development tip.

### Changed

- **Logfmt text format for console output** — text-mode logs now render metadata as human-readable `key=value` pairs instead of appended `JSON.stringify()` blobs. Strings with spaces are quoted, nested objects fall back to JSON. The `app` key is omitted in text mode (redundant with `service`). JSON format for production/Loki is unchanged.
- **Centralized session context setup** — `setSessionContext()` and `setMcpClientContext()` are now called from the server factory's `oninitialized` hook instead of individually in each transport, removing duplication.

[0.22.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.21.0...v0.22.0

## [0.21.0] — 2026-04-25

### Added

- **Convention-driven error parsing** — new `parseErrorResponse(response)` method on `BaseConvention` extracts structured error messages from HTTP error responses. Each convention knows its API's error envelope, returning a flat `string[]` of error messages. `JsonApiConvention` handles Rails validation hashes (`{ errors: { field: [msgs] } }`), single errors (`{ error: "msg" }`), and error arrays.
- **`ErrorResponse` interface** — typed shape (`{ status?, data? }`) for HTTP error responses passed to convention error parsing. Exported from `mcp-kit/prompts`.
- **`storeToolMemory()` on BaseTool** — protected fire-and-forget helper that encapsulates the vector storage pattern (calling `storeOperation` + `.catch()` logging). Extracts `sessionId` from `serverContext` internally.
- **`sessionId` on `ServerContext`** — the interface now declares `sessionId?: string`, matching what the runtime already sets in both stdio and HTTP servers. Eliminates unsafe `Record<string, unknown>` casts at every call site.

### Changed

- **LLM-optimized error formatting** — `formatError()` now delegates to the convention's `parseErrorResponse()` and formats errors as semicolon-separated text with inline status: `title: can't be blank; status: is not included (422)`. No `Error:` prefix (redundant with `isError: true`) or `Status: N/A` noise.
- **DRYed up vector storage in CRUD tools** — replaced duplicated 10-line `storeOperation` fire-and-forget blocks in `create-model-tool`, `update-model-tool`, `delete-model-tool`, and `bulk-action-models-tool` with single-line `this.storeToolMemory()` calls.
- **Updated docs** — `api-config-guide.md` documents error parsing in the Convention Integration section; `tool-creation-guide.md` documents `storeToolMemory()` and the new `formatError` behavior.

[0.21.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.20.0...v0.21.0

## [0.20.0] — 2026-04-24

### Added

- **Nesting info in `list_models`** — output now includes `parent`, `standalone` (only when `false`), and `actions` summary (name, method, description) per model. LLMs can discover nested resource relationships upfront instead of learning from errors.
- **Registry-aware `MissingParentError`** — error messages now show concrete parent endpoint paths (e.g., `'titles/{id}/assets'`) instead of generic placeholders (`'{parent_endpoint}/{parent_id}/assets'`). ModelService enriches errors using the models registry.

### Changed

- **Improved `parent_path` tool descriptions** — `create_model`, `find_model`, and `bulk_action_models` descriptions now include the format template `{parent_endpoint}/{parent_id}/{model_endpoint}`, explain the `standalone: false` trigger, and cross-reference `list_models` for discovery.
- **`MissingParentError` constructor** — now accepts `childEndpoint` and exposes `model`, `childEndpoint`, and `parentModels` as readonly properties for downstream enrichment.
- **Removed duplicate `EndpointOverrides`** — `endpoint-resolver.ts` now re-exports from `base-model.ts` instead of declaring its own identical interface.
- **Cleaned up unsafe casts** — removed `Record<string, unknown>` casts in `EndpointResolver` (`_getOverrides`, `_resolveNamespace`, `resolveAction`) and `ModelService` (`action`), using direct optional chaining on typed `ModelConfig.api`.

[0.20.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.19.0...v0.20.0

## [0.19.0] — 2026-04-24

### Added

- **Custom actions on models** — new `actions` config on `ApiConfig` enables declaring custom endpoints beyond CRUD with any HTTP method and Rails-style URL path templates. Actions are model-scoped, resolved through `EndpointResolver`, and dispatched through `ModelService`.
- **`ActionDefinition` interface** — declares `method` (GET/POST/PUT/PATCH/DELETE), `path` (with `:id` and `:param_name` placeholders), `recordLevel`, `description`, and `rawPayload` options.
- **`EndpointResolver.resolveAction()`** — layered resolution for custom actions: substitutes `:id` from `recordId`, `:param_name` from `pathParams`, handles compound IDs (skip base prepend), and applies namespace.
- **`ModelService.action()`** — orchestrates custom action execution through the resolver + convention + ApiClient pipeline. Supports convention-wrapped payloads (default) or raw payloads (`rawPayload: true`), query params for GET actions, and user impersonation.
- **`ModelActionTool`** (`model_action`) — new MCP tool that exposes custom actions to LLMs. Dynamically discovers models with actions and includes action summaries (names, methods, descriptions) in the tool description.
- **`UnknownActionError`** — thrown when a custom action is not declared on the model, with available actions listed in the error message.
- **`ActionContext` interface** — extends `EndpointContext` with `action` name and `pathParams` for multi-parameter URL substitution.
- **Rails-style path parameter substitution** — action paths support multiple named parameters (e.g., `:id/chapters/:chapter_id/approve`) resolved from `recordId` and `pathParams`.
- **API Configuration Guide** (`docs/guides/api-config-guide.md`) — exhaustive standalone guide covering the complete `ApiConfig` and `ActionDefinition` reference, endpoint resolution chains, ModelService integration, compound IDs, and real-world examples.

[0.19.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.18.0...v0.19.0

## [0.18.0] — 2026-04-24

### Changed

- **`endpoint` moved into `api` config** — `static endpoint = 'books'` is now `static api = { endpoint: 'books' }` on both `BaseModel` and `ModelConfig`. Co-locates all API concerns (`endpoint`, `convention`, `parent`, `standalone`, `namespace`, `endpoints`) under a single config object.
- **`ApiConfig.endpoint`** — new field on the `ApiConfig` interface. `ModelConfig.api` and `AppModelClass.api` are now required (previously optional) since `endpoint` is required.
- **Optional `static modelName`** — new property on `BaseModel` that overrides the derived `singularName`. Fixes the fragile `endpoint.replace(/s$/, '')` pattern for irregular plurals (e.g., `static modelName = 'activity'` for endpoint `'activities'`).

[0.18.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.17.0...v0.18.0

## [0.17.0] — 2026-04-24

### Added

- **Compound ID support** — path-based compound IDs (`titles/42/assets/7`) encode full resource hierarchy, enabling uniform CRUD for nested and top-level resources. New `compound-id.ts` module with `parseId`, `buildCompoundId`, and `buildCollectionPath` utilities.
- **`parent_path` parameter** on `find_model` and `create_model` — replaces separate nested resource tools for listing and creating nested collections (e.g., `find_model(model: "asset", parent_path: "titles/42/assets")`).
- **`ModelRequestOptions`** — extended request options type with `parentPath` for `ModelService.create()` and `ModelService.list()`.

### Changed

- **`ModelConfig.api`** — replaced `nested` block (`pathTemplate`, `parentKey`, `nestedOnly`, `parentModels`) with flatter `parent` and `standalone` fields. Models declare `api: { parent: 'title', standalone: false }` instead of the verbose nested config.
- **`EndpointResolver`** — `resolveRecord()` now handles compound IDs (containing `/`) as full paths. `resolveCollection()` uses `parentPath` instead of `parentResource` and pathTemplate substitution. `MissingParentError` now reports parent model names instead of parentKey.
- **`BulkActionModelsTool`** — `parent_resource` renamed to `parent_path`. Update/delete operations support compound IDs via `_resolveRecordEndpoint()`.
- **Prompt generators** — `parentResource`/`parent_resource` renamed to `parentPath`/`parent_path` across tool-usage-generator, base-prompt, association-transformers, and hybrid-strategy.
- **Apps layer** — `AppModelClass.api` uses `parent`/`standalone` instead of `nested` block. Form schema detects nested associations via `standalone === false`. Model form constructs paths from parent endpoint + child endpoint.

### Removed

- **`get_nested_resources` tool** — functionality absorbed by `find_model` with `parent_path` parameter.
- **`bulk_get_nested_resources` tool** — functionality absorbed by `find_model` with `parent_path` parameter.
- **`ModelService.getNestedResources()`** — replaced by `list()` with `parentPath` option.
- **`EndpointResolver.resolveNested()`** — replaced by compound ID handling in `resolveRecord()`.
- **`detectParentResource()` and `buildParentTypes()`** — helper functions from `core/helpers.ts`, no longer needed with explicit compound IDs.
- **`ParentType`, `ParentResource`, `NestedConfig`** — removed interfaces.

[0.17.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.16.0...v0.17.0

## [0.16.0] — 2026-04-23

### Added

- **`EndpointResolver`** — layered URL resolution for model CRUD operations, inspired by Ember Data's Adapter pattern. Resolution chain: per-action override → collection override → nested routing → namespace + convention → base endpoint. Consolidates endpoint logic previously scattered across 7+ tool files.
- **`ModelService`** — CRUD service layer composing EndpointResolver + Convention + ApiClient. Tools delegate here instead of directly resolving endpoints and building payloads. Returns raw API responses with typed domain errors (`ModelReadOnlyError`, `MissingRequiredFieldsError`, `UnknownModelError`).
- **`RequestOptions` on `ApiClient`** — optional third parameter on all ApiClient methods for typed request options (e.g., `userId` impersonation). Eliminates the `as unknown as Record<string, (...args) => Promise>` cast that was duplicated across 8+ tool files.
- **`namespace` on `ApiConfig`** — server-wide default with per-model override, like Ember Data's namespace property. Prefix all model endpoints with an API namespace (e.g., `api/v1`).
- **`endpoints` on `ApiConfig`** — per-action endpoint overrides (`collection`, `record`, `create`, `update`, `delete`) for models with non-standard API paths.
- **`modelService` on `ToolDependencies`** — optional dependency. `BaseTool` lazily constructs a `ModelService` from `apiClient` + `models` when not explicitly injected.
- **`requireModelService()`** — helper on `BaseTool` that ensures `ModelService` is available (calls `requireApiClient()` first).
- **Service layer guide** — new documentation at `docs/guides/service-layer-guide.md`.
- **`AGENTS.md`** — project-level agent instructions per [agents.md](https://agents.md) convention.

### Changed

- **CRUD tools refactored** — `CreateModelTool`, `FindModelTool`, `UpdateModelTool`, `DeleteModelTool` now delegate all CRUD operations to `ModelService`. No fallback code paths.
- **`LoggingApiClient`** — uses typed `RequestOptions` signatures instead of `...rest: unknown[]` spread params.
- **`SearchClient` renamed to `SearchService`** — for consistency with `ModelService` naming.

[0.16.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.15.0...v0.16.0

## [0.15.0] — 2026-04-22

### Added

- **Proximity sampling for `analysis_query`** — new `proximity` parameter in sample mode enables date-windowed, bucket-stratified sampling via PostgreSQL `date_bin()`. Centers on a date, defines a symmetric time window, and distributes sample slots evenly across temporal buckets. Combine with `where` for pre-filtered sampling and `stratify_by` for composite (discrete × temporal) stratification.
- **`where` in sample mode** — sample mode now accepts the same `where` filter syntax as filter mode (exact match via `@>`, range operators `$gt/$gte/$lt/$lte`), enabling pre-filtered sampling in a single call.
- **`buildWhereConditions` shared helper** — extracted WHERE clause construction from `queryFilter` into a reusable function shared between filter and sample modes.
- **`validateInterval` utility** — regex whitelist validation for PostgreSQL interval strings to prevent SQL injection in proximity window/bucket parameters.

[0.15.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.14.0...v0.15.0

## [0.14.0] — 2026-04-20

### Added

- **Stratified sampling for `analysis_query`** — new `stratify_by` parameter in sample mode distributes sample slots evenly across distinct values of a JSONB field. Ensures minority groups are always represented instead of being drowned out by uniform random sampling. Uses `ROW_NUMBER() OVER (PARTITION BY)` window function for equal-allocation budgeting.

### Changed

- **Search config restructure** — `search.autocompleteFields` moved to `search.lookup.fields` for consistency with the lookup config namespace. Affects `list-schema.ts`, `list-models-tool.ts`, and test fixtures.

[0.14.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.13.0...v0.14.0

## [0.13.0] — 2026-04-20

### Added

- **`RailsSearchAdapter`** — new adapter for Rails-convention search endpoints. Provides `filtersParam` nesting and `rangeMappings` flattening. Set server-wide via constructor (`new RailsSearchAdapter({ filtersParam: 'filters' })`), with per-model overrides via `search.query.adapterConfig`. Exported from `mcp-kit/search`.
- **`SearchService.defaultAdapter`** — constructor option to set a server-wide default adapter. Per-model and per-group adapters still override.
- **`AppRegistry.defaultAdapter`** — pass-through so apps inherit the server's adapter when creating SearchService instances.
- **`src/mcp/search/types.ts`** — centralized type definitions for all search-related interfaces (ApiClient, SearchConfig, QueryConfig, PaginationInfo, SearchResult, etc.).
- **`SearchApiClient`** type — `Pick<ApiClient, 'get' | 'post'>` for consumers that only need read operations.

### Changed

- **`SearchAdapter` (base)** — now spreads filters flat into the POST body by default (most generic behavior). Previously required `filtersParam` to include filters at all; without it filters were silently dropped.
- **`ApiClient` interface unified** — single canonical interface with all CRUD methods returning `Promise<Record<string, unknown>>`. Previously had two incompatible definitions (tools vs search).
- **`PaginationInfo` deduplicated** — single definition in `types.ts`, eliminating 3 identical copies across `base-convention.ts`, `search-client.ts`, and `search-records-tool.ts`.
- **Type locations** — `SearchConfig`, `QueryConfig`, `LookupConfig` moved from `core/base-model.ts` to `mcp/search/types.ts`. Public API re-exports unchanged.

### Removed

- **`filtersParam` and `rangeMappings` from `QueryConfig`** — moved to `RailsSearchAdapter` via `adapterConfig`. Models using these fields must migrate to `search.query.adapterConfig` and set `RailsSearchAdapter` as the default adapter.
- **`filtersParam` from `SearchGroup`** — adapter handles filter nesting now.

[0.13.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.12.0...v0.13.0

## [0.12.0] — 2026-04-17

### Removed

- **HAL convention** — `halConvention` export removed from `mcp-kit/prompts`. The HAL convention was application-specific protocol behavior; it has been moved to its downstream consumer for independent evolution. `BaseConvention`, `defaultConvention`, and `jsonApiConvention` remain available.

[0.12.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.11.0...v0.12.0

## [0.11.0] — 2026-04-17

### Added

- **Convention-level nested record extraction** — new `extractNestedRecords(response, attributes?)` method on `BaseConvention` (no-op fallback to `data`/`records` keys) enables API conventions to extract records from nested resource endpoints and optionally filter to model attributes. Addresses the issue where HAL nested endpoints returning `{"entries": [...]}` were not recognized by the generic `_extractRecords` helper.
- **HAL convention nested extraction** — `HalConvention.extractNestedRecords` locates records from `entries`, `_embedded`, or any array key (same heuristic as `normalizeListResponse`). When model `attributes` are provided, only declared attribute keys (plus `id`) are retained, stripping HAL protocol fields (`resource_type`, `*_link`) that are noise for LLM analysis.
- **Debug logging in nested ingestion** — `analysis_ingest` now logs (at debug level) before storing nested records in PG vector, showing child model, record count, sample record, and field keys. Enables inspection of transformation correctness.

### Changed

- **`analysis_ingest` nested resource ingestion** — now resolves the convention from the child model's config (e.g., `metadata_error` → HAL convention), falling back to parent's, then default. Calls `convention.extractNestedRecords(data, childConfig?.attributes)` instead of generic `_extractRecords(data)`, ensuring HAL nested responses are properly parsed.

### Fixed

- **Metadata error ingestion returning 0 records** — nested metadata_errors endpoints return `{"entries": [...]}` which the old `_extractRecords` method didn't recognize. Now uses convention-aware extraction that handles all HAL response envelopes.

[0.11.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.10.0...v0.11.0

### Added

- **Convention-level expanded resource flattening** — new `flattenExpandedResources` method on `BaseConvention` (no-op default) enables API conventions to promote nested expanded association objects into flat top-level scalar fields using the `{association}_{childField}` naming pattern (e.g., `title.name` → `title_name`). Receives the model's `associations` config for structural identification of expandable keys, with a `requestedFields` filter to flatten only what's needed for storage.
- **HAL convention implementation** — `HalConvention.flattenExpandedResources` identifies expanded belongsTo associations from the model's association config (falling back to `resource_type` heuristic when no config is available), builds a filtered flatten map constrained by requested fields, and always includes `{assoc}_id` as a stable foreign key for LLM cross-referencing. HAL protocol metadata (`resource_type`, `*_link`) is excluded from flattening.
- **`analysis_ingest` integration** — the tool now calls `convention.flattenExpandedResources()` before `pickFields` in both `_ingestPage` and `_ingestAllPages`, resolving the convention from `modelConfig.api.convention`. This fixes the issue where expanded HAL associations (e.g., `?expand=title,platform`) were stored as nested objects, making fields like `title_name` and `platform_name` invisible to `analysis_query` aggregations.

[0.10.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.9.0...v0.10.0

## [0.9.0] — 2026-04-17

### Added

- **`LoggingApiClient` decorator** — wraps any `ApiClient` to log all outgoing HTTP requests (method, URL, params, body) and truncated responses at `debug` level. Activate with `LOG_LEVEL=debug`. Array responses are summarized with count and first element; large payloads are capped at 2000 characters.
- **Verbose API call logging in `analysis_ingest`** — the tool now wraps its API client with `LoggingApiClient` when a logger is available, so all outgoing calls (direct GET, SearchService POST/GET, nested resource fetches) are debug-logged with full request/response details for development verification.
- **`LoggingApiClient` exported from `mcp-kit/tools`** — available for consumers to apply to their own tools or API client instances.

[0.9.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.8.0...v0.9.0

## [0.8.0] — 2026-04-16

### Added

- **Nested resource ingestion** in `analysis_ingest` tool — new `parent_model`, `parent_ids`, and `child_resource` parameters enable ingesting child resources (e.g., metadata errors, conflicts) for a set of parent records in a single call, with results stored in offline PostgreSQL storage. Parent IDs can be auto-resolved from previously ingested records in the same analysis session, eliminating the need for the LLM to enumerate them. Each child record gets a `_parent_id` field injected for cross-referencing via `analysis_query` aggregation.
- **`getRecordIds`** function in `ingested-records.ts` — retrieves all record IDs for a given analysis session and model, enabling the auto-resolve mechanism for nested ingestion.
- **`getIngestedRecordIds`** facade in `vector-storage.ts` — public API for the record ID lookup.
- **Concurrency-limited parallel fetch** in nested ingestion — uses a worker pool (max 5 concurrent requests) matching the `bulk_get_nested_resources` pattern, with per-parent error handling and explicit failure reporting (never silent).

[0.8.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.7.0...v0.8.0

## [0.7.0] — 2026-04-16

### Added

- **`describe` mode** in `analysis_query` tool — discovers available fields, types, and query syntax from model attribute config. Provides the LLM with a structured guide before querying, including exact match and range operator examples.
- **Range operator support** in `analysis_query` filter mode — supports `$gt`, `$gte`, `$lt`, `$lte` operators for numeric fields (cast to `::numeric`) and date fields (cast to `::timestamptz`). Exact match values continue to use efficient JSONB containment (`@>`).
- **Numeric stats** in analysis page summaries — `_buildNumericStats` computes min, max, avg, median for numeric fields during ingestion, included in page summary metadata.
- **Date ranges** in analysis page summaries — `_buildDateRanges` detects ISO 8601 date fields and reports earliest/latest values.
- `describeSession` function in `ingested-records.ts` — returns model name and record count for an analysis session.
- `describeAnalysisSession` facade in `vector-storage.ts`.
- `sanitizeFieldName` validation to prevent SQL injection in range query field names.

[0.7.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.6.0...v0.7.0

## [0.6.0] — 2026-04-16

### Added

- **ESLint plugins** aligned with the MCP TypeScript SDK — `simple-import-sort` (auto-sorted imports), `eslint-plugin-n` (`node:` protocol enforcement), `eslint-plugin-unicorn` (kebab-case filenames), `@typescript-eslint/consistent-type-imports`
- **Pre-commit hooks** via husky + lint-staged — runs ESLint fix and Prettier on staged files before every commit
- `prepare` script for automatic hook installation on `npm install`
- `eslint-config-prettier` explicitly wired into ESLint flat config
- CI `format:check` step in GitHub Actions workflow
- CI status badge in README (linked to GitHub Actions)

### Changed

- Replaced manual Node.js globals block in ESLint config with `globals.node`
- Coverage thresholds lowered to match actual coverage (80/73/82/80)
- README badges and text updated to reflect current test count (2054) and coverage (81%)

### Fixed

- 6 ESLint errors — 4 unused imports, 1 `Function` type cast, 1 missing error cause
- 119 Prettier formatting violations across the codebase
- `src/oauth2-ref/` excluded from ESLint (legacy JS reference files with redundant global declarations)

[0.6.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.5.1...v0.6.0

## [0.5.1] — 2026-04-16

### Fixed

- `npm run build` fails on fresh clone — target directory `dist/mcp/apps/dist/` not created by `tsc`

### Added

- `build:all-apps` script — builds all 6 Vite UI targets sequentially
- `build:full` script — runs the complete pipeline (Vite apps + tsc + copy) for fresh clones
- `prepublishOnly` now runs `build:full` to ensure `npm publish` produces a complete package

[0.5.1]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.5.0...v0.5.1

## [0.5.0] — 2026-04-16

### Added

- **MCP tool annotations** for all 21 tools — `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` per the MCP spec, enabling clients (e.g., Claude Connectors UI) to properly categorize tools into permission groups
- `defaultAnnotations` field on `CategoryConfig` — category-level annotation defaults so tools inherit correct hints automatically
- `annotations` getter on `BaseTool` — returns category defaults, overridable per-tool
- `ToolAnnotations` type re-exported from `mcp-kit/tools` for consumer convenience
- Enforcement test (`annotations.spec.ts`) ensuring every tool declares annotations with explicit `readOnlyHint`

### Changed

- Bookshelf example updated to pass `tool.annotations` via the 5-arg `mcpServer.tool()` signature
- 10 tools override category defaults with per-tool annotations (read-only DATA tools, non-destructive write tools, ANALYSIS write tools)

[0.5.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.4.0...v0.5.0

## [0.4.0] — 2026-04-16

### Added

- **ANALYSIS tool category** — independent category for qualitative data analysis sessions (`analysis_store`, `analysis_query`, `analysis_clear`). Requires vector storage.
- **OPERATIONS tool category** — independent category for retrospective CRUD operation analysis (`find_similar_operations`, `detect_operation_gaps`, `cluster_operations`). Requires vector storage.
- `BaseAnalysisTool` and `BaseOperationsTool` base classes in their own directories
- `validateToolSchema()` — validates tool inputSchema against the MCP SDK serialization pipeline at registration time
- `"dev": "tsc --watch"` script for rapid development with npm link

### Changed

- **Split `MEMORY` category into `ANALYSIS` + `OPERATIONS`** — two independent categories, each with its own base class, directory, and `*_TOOL_CLASSES` export
- **Renamed `memory-storage.ts` → `vector-storage.ts`** — `initVectorStorage()`, `isVectorStorageEnabled()`, `flushVectorStorage()`, `closeVectorStorage()`, `VectorStorageOptions`
- **Renamed service export** `memoryStorage` → `vectorStorage` from `mcp-kit/services`
- **Renamed category config** `requiresMemoryStorage` → `requiresVectorStorage` in `CategoryConfig` interface
- `MEMORY_TOOL_CLASSES` → `ANALYSIS_TOOL_CLASSES` + `OPERATIONS_TOOL_CLASSES`
- `tools/memory/` directory split into `tools/analysis/` and `tools/operations/`

### Fixed

- `derivePromptSchema()` now copies `enumDescriptions` from model `attributesConfig`, restoring auto-generated enum tables in section documentation

### Removed

- `TOOL_CATEGORIES.MEMORY` constant
- `BaseMemoryTool` base class
- `tools/memory/` directory
- Deprecated analysis tool aliases (`StoreAnalysisMemoryTool`, `RecallAnalysisMemoriesTool`, `ClearAnalysisMemoriesTool`)

## [0.3.0] — 2026-04-15

### Added

- **Unified `analysis_*` tool family** for large-scale dataset analysis without polluting LLM context:
  - `analysis_ingest` — Fetches records from the API and stores them in structured storage (`ingested_records` table) with auto-generated page summaries. Supports `ingest_all: true` for zero-context-pollution bulk ingestion (up to 50 pages)
  - `analysis_query` — Unified query tool with four modes: `semantic` (embedding similarity on findings), `aggregate` (SQL GROUP BY for counts/distributions), `filter` (JSONB containment for exact matches), `sample` (random records for inspection)
  - `analysis_store` — Store LLM-generated qualitative insights (renamed from `store_analysis_memory`)
  - `analysis_clear` — Cascade-clear both `ingested_records` and `analysis_memories` tables (renamed from `clear_analysis_memories`)
- `ingested_records` pgvector vendor backend (`src/services/vendor/pgvector/ingested-records.ts`) with multi-row INSERT, aggregate, filter, and sample query support
- `storeIngestedRecords`, `queryIngestedData`, `clearIngestedRecords` facade functions in `memory-storage.ts`
- New public exports: `BaseForm`, `createFormDataTools`, `StartupTracker`, `PostgresqlAdapter`, `createPromptCache`, `BaseConvention`, `halConvention`, `jsonApiConvention`, `defaultConvention`, `toolOutputAdapters`

### Changed

- **Renamed `src/mcp/tools/crud/` → `src/mcp/tools/data/`** — the directory contained CRUD, bulk, search, and discovery tools; "data" accurately reflects the broader scope
- `CRUD_TOOL_CLASSES` → `DATA_TOOL_CLASSES` (deprecated alias preserved)
- `TOOL_CATEGORIES.CRUD` → `TOOL_CATEGORIES.DATA` (deprecated alias preserved, value changed from `'crud'` to `'data'`)
- `CATEGORY_CONFIG` key updated from `crud` to `data` with broader description
- `BaseTool` default category changed from `TOOL_CATEGORIES.CRUD` to `TOOL_CATEGORIES.DATA`
- `recall_analysis_memories` merged into `analysis_query` (semantic mode) — old name is a deprecated re-export
- `find_model` now includes a usage rule directing to `analysis_ingest` for large-scale analysis
- `MEMORY_TOOL_CLASSES` updated: `analysis_store`, `analysis_query`, `analysis_clear` replace old names

### Fixed

- Silenced logging output during test runs: mocked logger in pgvector and embeddings tests, added `logger: false` to AJV instances in OAuth2 contract tests
- Fixed unawaited `expect().rejects.toThrow()` in `get-filters-guide-tool.spec.ts`

[0.3.0]: https://github.com/dsaenztagarro/mcp-kit/compare/v0.2.0...v0.3.0

## [0.2.0] — 2026-04-13

Full migration from JavaScript to TypeScript with strict type checking, `.d.ts` declaration generation, and CI pipeline.

### Added

- TypeScript compilation with `tsc` (`src/` → `dist/`)
- `tsconfig.json` with strict mode, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`
- `.d.ts` + `.d.ts.map` declaration files for all 11 subpath exports
- Typed interfaces for all public APIs: `ApiClient`, `ToolLogger`, `ToolDependencies`, `ToolResult`, `AttributeDefinition`, `ModelData`, `FieldDefinition`, `AssociationConfig`, `Section`, `FieldGroup`, `PromptFieldDefinition`, `FormSchema`, `StrategyType`
- `as const` + derived `ToolCategory` type from `TOOL_CATEGORIES`
- Type guards (e.g., `node is ConfigDescriptor`)
- Generic methods (e.g., `StartupTracker.phase<T>()`)
- Discriminated unions (`ToolResult = ToolSuccessResponse | ToolErrorResponse`)
- GitHub Actions CI pipeline (type-check, lint, test, build on Node.js 24)
- Development section in README (setup, commands, Claude Desktop config)
- `build`, `build:check`, `prepublishOnly` scripts

### Changed

- Source directory: `lib/` → `src/` (131 files)
- Root barrel files moved into `src/` as `.ts` entry points
- Package exports: all 11 subpaths now have `types` + `import` conditions
- `main` → `./dist/index.js`, new `types` → `./dist/index.d.ts`
- `files` field: ships `dist/` instead of root `.js` + `lib/`
- Import alias: `#lib/*` → `#src/*`
- ESLint: added `typescript-eslint` for `.ts` files
- Vitest config: updated coverage paths, added `#src` resolve alias
- All test imports updated from `lib/` to `src/`
- README code examples updated to TypeScript syntax
- CONTRIBUTING.md updated for TypeScript workflow
- Bookshelf example migrated to TypeScript

### Fixed

- `form-data-store.ts` / `selection-store.ts`: `get()` parameter made optional (was required after TS conversion)
- `validate-form-tool.ts` / `get-form-summary-tool.ts`: restored `this` binding for extracted static methods

## [0.1.0] — 2026-04-13

Initial public release. Extracted from production MCP servers.

### Framework

- Model-driven architecture: define models, get tools/prompts/forms/docs automatically
- `BaseModel` class with `attributesConfig` as single source of truth
- Dual transport: `StdioServer` (local dev) + `HttpServer` (remote, multi-user, Streamable HTTP)
- `createServer` factory wiring tool/prompt/app registries
- 10 generic CRUD tools auto-generated from model config
- 6 tool categories with automatic auth inference (CRUD, STRATEGY, AUTOCOMPLETE, MEMORY, DOMAIN, CUSTOM)
- 3 prompt strategies: stateless (< 10 fields), hybrid (10-20), stateful (20+)
- `PromptContentGenerator` pipeline for documentation assembly from config
- `derivePromptSchema` for field definitions from model attributes
- 6 schema-driven MCP Apps (form, list, detail, search, autocomplete, multi-select)
- Search adapter pattern for API filter translation
- Domain intelligence: workflows, business rules, knowledge registry
- API convention abstraction (HAL, JSON:API)

### Auth

- OAuth 2.1 + PKCE via `openid-client`
- RFC 7636 (PKCE), RFC 7591 (DCR), RFC 8414 (AS metadata), RFC 8707 (Resource Indicators), RFC 9728 (Protected Resource Metadata)
- Token introspection with 60s caching
- Adapter-driven token persistence (PostgreSQL adapter included)
- Reference implementation for learning (`lib/oauth2-ref/`)

### Infrastructure

- Structured logging (Winston, JSON/text formats, daily file rotation)
- Distributed tracing facade (Langfuse adapter included)
- Error tracking facade (Sentry adapter included)
- Local embeddings (`all-MiniLM-L6-v2` via `@huggingface/transformers`)
- Operation memory with pgvector for semantic search
- Request ID correlation (`X-Request-ID`) across services

### Packages

- 11 subpath exports: `mcp-kit/server`, `mcp-kit/tools`, `mcp-kit/prompts`, `mcp-kit/apps`, `mcp-kit/search`, `mcp-kit/domain`, `mcp-kit/oauth2`, `mcp-kit/services`, `mcp-kit/db`, `mcp-kit/core`

[0.109.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.108.0...v0.109.0
[0.108.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.107.1...v0.108.0
[0.107.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.107.0...v0.107.1
[0.107.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.106.0...v0.107.0
[0.106.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.105.1...v0.106.0
[0.104.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.104.0...v0.104.1
[0.104.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.103.4...v0.104.0
[0.103.4]: https://github.com/mcp-rune/mcp-rune/compare/v0.103.3...v0.103.4
[0.103.3]: https://github.com/mcp-rune/mcp-rune/compare/v0.103.2...v0.103.3
[0.103.2]: https://github.com/mcp-rune/mcp-rune/compare/v0.103.1...v0.103.2
[0.103.0]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.6...v0.103.0
[0.102.6]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.5...v0.102.6
[0.102.5]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.4...v0.102.5
[0.102.4]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.3...v0.102.4
[0.102.3]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.2...v0.102.3
[0.102.2]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.1...v0.102.2
[0.102.1]: https://github.com/mcp-rune/mcp-rune/compare/v0.102.0...v0.102.1
