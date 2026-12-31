> **Customization:** assemble the apps with [`createDefaultAppRegistry({ modelClasses, namespace, … })`](#assembling-the-apps), tune a model's form with [`BaseAppForm`](./model-form.md), restyle with `themeOverrides`, and add your own with `AppRegistry.registerApp` ([custom apps](../10-extensions/custom-app.md)). What runs underneath, the sandbox and the message channels, is not replaceable.

# MCP apps

An MCP app is a sandboxed HTML view that an MCP host renders beside the conversation: a form, a table, a detail card, a picker. The model calls a tool, the host fetches the view from a `ui://` resource and draws it in an iframe, and the view reads the tool's result and calls the server back through the host. Apps consume the same `DataLayer`, `ModelLayer` and `AnalysisLayer` that tools do ([the three layers](../04-tools/the-three-layers.md)), and they follow the `@modelcontextprotocol/ext-apps` extension.

The framework ships seven default apps that cover every model that can support them, with no per-model code, and an opt-in workflow panel. This guide states how an app is built, which models each default app offers, what a result carries, how the apps adapt to a host that renders no views, and how the views are built and styled. The decisions behind them are in [the apps record](../../adr/apps.md).

## What an app is

An app is two MCP primitives that name each other:

| Primitive    | Purpose                                | Example                        |
| ------------ | -------------------------------------- | ------------------------------ |
| **Tool**     | The model calls it to open the app     | `new_model_app`                |
| **Resource** | The host fetches the view from its URI | `ui://bookshelf/new-model-app` |

The tool declares its view in `_meta.ui.resourceUri`. When the model calls it, the host reads the resource, renders the single-file HTML in an iframe, and delivers the tool's input and result to the view.

<!-- illustration: mcp-apps-architecture#layered -->

```
┌─ MCP host ───────────────────────────────────────────────────────────────┐
│                                                                          │
│ ┌─ Sandboxed iframe ───────────────────────────────────────────────────┐ │
│ │                                                                      │ │
│ │  The view (single-file HTML bundle)                                  │ │
│ │                                                                      │ │
│ │  ← ontoolinput           the model's arguments                       │ │
│ │  ← ontoolresult          the data to draw                            │ │
│ │  ← onhostcontextchanged  theme, fonts, locale                        │ │
│ │                                                                      │ │
│ │  → callServerTool({ name: 'create_model', arguments: { … } })        │ │
│ │  → callServerTool({ name: 'find_model_app', arguments: { … } })      │ │
│ │                                                                      │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│                                                                          │
└──────────────────────────────────────────────────────────────────────────┘
                               ↕ MCP protocol
┌─ MCP server ─────────────────────────────────────────────────────────────┐
│                                                                          │
│ AppRegistry                                                              │
│   tools:     new_model_app, find_model_app, …                            │
│   resources: ui://bookshelf/new-model-app, …                             │
│ Schema generators (pure functions, no API calls)                         │
│                                                                          │
└──────────────────────────────────────────────────────────────────────────┘
                        ↕ HTTP (the caller's token)
┌─ Backend API ────────────────────────────────────────────────────────────┐
│                                                                          │
│ Association options, records, search                                     │
│                                                                          │
└──────────────────────────────────────────────────────────────────────────┘
```

| Host to view (notification) | When                                             |
| --------------------------- | ------------------------------------------------ |
| `ontoolinput`               | The model's arguments, for a form to prefill     |
| `ontoolresult`              | The tool handler's result                        |
| `onhostcontextchanged`      | Theme, style variables, fonts, locale, time zone |

| View to host                          | Purpose                                 |
| ------------------------------------- | --------------------------------------- |
| `callServerTool({ name, arguments })` | Call a tool the host lets a view call   |
| `sendMessage`, `updateModelContext`   | Tell the conversation what the user did |

A view's calls are restricted by the tool's visibility and by nothing else. A tool's `visibility` is `'model'`, `'app'` or both, and the specification lets a view call any tool whose visibility includes `app`, whichever resource that tool names. The edit form therefore calls `update_model`, a data tool, and `collect_form_data`, an app-only tool bound to the new form's view, and both are correct. A tool visible to `'model'` alone cannot be called from a view.

## The default apps

| App | Tool | View | Offers |
| --- | --- | --- | --- |
| Find | `find_model_app` | `ui://<namespace>/find-model-app` | A paginated table with a filter popover and a text query; every model that can be listed without a parent |
| Show | `show_model_app` | `…/show-model-app` | Read-only detail cards; every model |
| New | `new_model_app` | `…/new-model-app` | A create form; every model with a form class |
| Edit | `edit_model_app` | `…/edit-model-app` | An edit form; every model with a form class |
| Pick | `pick_model_app` | `…/pick-model-app` | A type-ahead picker, for one model or a cross-model search group; every model with a lookup it can search, as below |
| Multi-pick | `multi_pick_model_app` | `…/multi-pick-model-app` | Browse and select from a model's records; every model with lookup fields that can be listed without a parent |
| View selection | `view_selection_app` | `…/view-selection-app` | Inspect and prune the caller's stored selections; every model |

`createDefaultAppRegistry` builds these seven, and `namespace` is the host part of every `ui://` URI. The eighth app, `workflow_panel_app`, is not a default: `createWorkflowPanelApp({ workflows, namespace })` returns the panel, which shows a deployer's workflows as cards that launch `suggest_workflow`, and its app-only data tool `workflow_panel_app_data`, which answers a panel view that reads its workflows from the tool.

Each app offers only the models it can serve, and a model it cannot serve is absent from the tool's `model` argument rather than failing at call time:

- **A form class** is an explicit `formClasses` entry, or the form the registry synthesizes from a model's attributes (every attribute without `prompt_visible: false`, in declaration order). A model that would synthesize to no field has no form.
- **Listable without a parent.** A model with `api.standalone: false` is read under a parent record. Find and multi-pick leave it out unless it declares a collection endpoint or a text search of its own, since neither tool takes a parent.
- **A lookup** is a `lookup` in the model's search configuration. `pick_model_app` offers a model whose lookup has `fields` and either an `endpoint` or a text search (`query.endpoint` or `query.group`) to search them with. `multi_pick_model_app` offers a model whose lookup has `fields` and that can be listed without a parent, since it lists the records rather than searching them.

A model's search is declared in its `extensions['search']` slice with the typed `searchConfig({ filters, query, lookup })` helper, and `getSearchConfig`, `hasTextSearch`, `hasLookup` and `isListableAlone` read it, all from `@mcp-rune/mcp-rune/api-extensions/search`.

### How a text query is routed

`find_model_app` makes one call, `dataLayer.searchNormalized(model, query, filters, { page, perPage })`, and the data layer decides:

| The model | The call |
| --- | --- |
| Declares a text search (`query.endpoint` or `query.group`) | Sent to that search, with the filters, whether or not text was typed |
| Declares none, and text was typed | Refused with a `DataLayerError` that says to use the model's filters |
| Declares none, and no text was typed | An ordinary list through `listNormalized`, with the filters |

The tool's description names the models that take a `query`, so the model sends one only to those. The handler never branches on a model's shape.

### What the apps do

**Create** (`new_model_app({ model, mode: 'form' })`). Without `mode: 'form'` the tool refuses and points the model at `get_prompt_guide`, which offers the user its creation mode options, a guided conversation or a quick one. An association pre-check comes next: when a required association is unresolved the tool answers an error and opens no form, so the model resolves it first. The form is then built from `bindAppForm(Form, Model)` and `generateAppFormSchema`, its defaults come from the prompt's `getDefaultFormState()` when a prompt class is given and otherwise from the attributes' `default`s, with the call's `prefill` laid over them, and the association options are read through the `DataLayer`. A model nested under a parent shows a parent banner.

**Edit** (`edit_model_app({ model, record_id })`). The record is read through `dataLayer.find` and its fields become the defaults; a failed read fails the call, since a blank form would invite a save over values nobody saw. The same view renders in update mode.

**Submit.** A form saves directly with `create_model` or `update_model`, and a refusal from the backend (HTTP 422) comes back through that call and renders next to the offending fields. When a tool-flow extension sets the registry's `formSubmitMode` to `'collect'` (the bundled `centerOfControlExtension` does), the form stages its data with `collect_form_data`, which answers a `formDataId`; the model passes it to `get_form_data`, which finds it only for the principal that collected it; called without a `formDataId`, it lists the caller's collected forms.

**Find** (`find_model_app({ model, query?, filters?, columns?, page? })`). The page of records, the model's filter definitions for the popover, and the active filters. Selecting rows and sending them stores a selection ([below](#selections)). Opening a row asks the conversation to show it with `show_model_app`, on a host that takes a message from the view.

**Show** (`show_model_app({ model, ids })` or a `selectionId`). The records are read in parallel through the `DataLayer`, with their associations' ids resolved to labels in one batch.

**View selection** (`view_selection_app({ selectionId })`). An ids-mode selection renders as a table with a Remove per row; a filter-mode selection renders as filter chips with a Materialize action. Without a `selectionId` it lists the caller's live selections.

## Assembling the apps

`createDefaultAppRegistry` is the one place a deployer configures the default apps:

```js file=src/apps/registry.js
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

import { Author } from '../models/author.js'
import { Book } from '../models/book.js'
import { Genre } from '../models/genre.js'
import { BookForm } from '../forms/book-form.js'
import { BookPrompt } from '../prompts/book-prompt.js'

export function buildAppRegistry() {
  return createDefaultAppRegistry({
    modelClasses: { book: Book, author: Author, genre: Genre },
    namespace: 'bookshelf',
    formClasses: { book: BookForm },
    promptClasses: { book: BookPrompt },
    exclude: ['multi-pick-model-app']
  })
}
```

```ts file=src/apps/registry.ts check=skip reason=scaffold
import { createDefaultAppRegistry, type AppRegistry } from '@mcp-rune/mcp-rune/apps'

import { Author } from '../models/author.js'
import { Book } from '../models/book.js'
import { Genre } from '../models/genre.js'
import { BookForm } from '../forms/book-form.js'
import { BookPrompt } from '../prompts/book-prompt.js'

export function buildAppRegistry(): AppRegistry {
  return createDefaultAppRegistry({
    modelClasses: { book: Book, author: Author, genre: Genre },
    namespace: 'bookshelf',
    formClasses: { book: BookForm },
    promptClasses: { book: BookPrompt },
    exclude: ['multi-pick-model-app']
  })
}
```

`author` and `genre` have no form class above, so the registry synthesizes theirs. Adding a model to the apps is one `modelClasses` entry, with no HTML, no tool and no build, since the views ship prebuilt in the package and a model only changes the JSON the server sends them.

| Option | Meaning |
| --- | --- |
| `modelClasses`, `namespace` | Required: the models every app serves, and the `ui://` host |
| `formClasses` | Per-model `BaseAppForm` subclasses ([model form customization](./model-form.md)); a model without one gets a synthesized form |
| `promptClasses` | Per-model prompt classes; the new form, and the edit form when it is called without a `record_id`, read `getDefaultFormState()` from one, and the show view orders its fields by the prompt's `fieldGroups` |
| `exclude` | App names to leave out, such as `'multi-pick-model-app'` |
| `requiredScopes` | The OAuth scopes a token needs for each app, keyed by app name; a helper tool shared by several apps takes the union ([authorization](../07-auth-and-transport/oauth2-discovery.md)) |
| `searchGroups` | The presentation half of each search group the picker offers (`label`, `description`, `typeField`, `models`); the searches themselves route through the `ToolRegistry`'s `searchGroups`, and the same object goes to both |
| `headerIcon`, `themeOverrides`, `kinds` | Forwarded to `AppRegistry`: [theming](#theming), and kinds that render in the views ([attributes and kinds](../02-the-model/attributes-and-kinds.md)) |
| `selectionStore` | Where selections live; an `InMemorySelectionStore` by default ([selections](#selections)) |
| `validate` | The boot-validation policy: `'throw'` (default), `'warn'` or `'off'` |

Data access has no option here. `createServer` hands every app call the `DataLayer` its `ToolRegistry` builds, so apps and tools share one data layer, and a handler's context never carries an API client.

### Boot validation

`createDefaultAppRegistry` runs `validateRegistries` over the models, the resolved form classes (explicit and synthesized) and the prompt classes, so an unknown kind, an `enum` without `enumValues` or a form field that is not an attribute fails at start-up with a formatted report instead of at request time ([the models record](../../adr/models.md)). `'warn'` logs the report and continues, and `'off'` skips it.

## Schema generation

The generators are pure functions: no API call, no side effect. They turn model and form declarations into the JSON the views render.

| Generator | Input | Output | Used by |
| --- | --- | --- | --- |
| `generateAppFormSchema(bound)` | A `BoundAppForm` from `bindAppForm(Form, Model)` | `{ model, title, fieldsets, fields }` | New, edit |
| `generateListSchema(Model)` | A model class | `{ model, title, endpoint, columns, searchFields }` | Find, view selection |
| `generateDetailSchema(Model, Prompt?)` | A model class and an optional prompt | `{ model, title, endpoint, fields }` | Show |

`bindAppForm` merges a form's `fields` and `fieldsets` with the model's attributes and associations once, and every later step reads the result. It finds a model's association fields by asking the model's API convention which field names carry each association, so a convention that is not JSON:API gets the right field types; a model with no declared convention falls back to `<name>_id` for a `belongsTo` and `<name>_ids` for a `hasMany`.

The model is the source of truth for structure, and the backend supplies only data: association options, records, and search results.

| What | Source |
| --- | --- |
| Field kinds, labels, enum options, validations | `Model.attributes` |
| Which fields render, and their grouping | `AppForm.fields`, `AppForm.fieldsets` |
| Defaults | `Prompt.getDefaultFormState()` when a prompt class is given, otherwise attribute `default`s; then the call's `prefill` |
| Associations | `Model.associations` |
| Filters, text search, lookup | `extensions['search']` |

Association options are read when a form opens, through the caller's `DataLayer`, so they are fresh and scoped to the user; a nested child resolves its options under the parent id taken from the defaults. A failed read shows the backend's message on the field, and a field offering only the first of many records says so.

### Field types

`generateAppFormSchema` has no type table of its own: it calls `resolveInputType(kind, format, opts)` from the kinds registry, so a kind registered through `AppRegistry({ kinds })` slots in.

| Kind (attribute `type`) | Field type | Rendered as |
| --- | --- | --- |
| `string`, `uuid` | `text` | `<input type="text">` |
| `text`, `json` | `textarea` | `<textarea>` |
| `integer`, `decimal`, `rating` | `number` | `<input type="number">`, with `min` and `max` from validation |
| `boolean` | `checkbox` | `<input type="checkbox">` |
| `date`, `datetime`, `time` | `date`, `datetime-local`, `time` | native inputs |
| `email`, `url`, `color` | `email`, `url`, `color` | native inputs |
| any kind with `enumValues` | `select` | a select; more than ten options make an editable combobox searched by typing |
| `array` with `enumValues` | `checkbox_group` | a checkbox group |
| `base64` | `text` | a plain input; lists and details leave `format: 'base64'` fields out |
| a `belongsTo` field | `select` | options read at open time |
| a `hasMany` field | `multiselect` | a checkbox list, options read at open time |

An association binding overrides the kind, in `generateAppFormSchema`, and `enumValues` widens any kind to a select, in `resolveInputType`.

## What a result carries

An app tool's result has two channels: `content` is what the host shows the model, and `structuredContent` is what it hands the view. Every app tool whose result a view renders declares an `outputSchema` and puts the view's data in `structuredContent`, with a summary first in `content`, so the model is not handed the records, schema and options the user already sees.

| Channel             | Audience  | Carries                                           |
| ------------------- | --------- | ------------------------------------------------- |
| `content`           | the model | the summary: a count, a status, the next step     |
| `structuredContent` | the view  | the payload: schema, records, pagination, options |

```js file=examples/mcp-apps-result.js
return {
  content: [{ type: 'text', text: summary }],
  // The summary again, for a host that shows the model structuredContent in place of content
  structuredContent: { schema, records, pagination, summary }
}
```

```ts file=examples/mcp-apps-result.ts check=skip reason=member
return {
  content: [{ type: 'text', text: summary }],
  // The summary again, for a host that shows the model structuredContent in place of content
  structuredContent: { schema, records, pagination, summary }
}
```

- `withSummary` adds the `summary` property to an output schema.
- A result carries only what its view shows: a find or selection record holds its `id` and the table's columns, an edit form's defaults hold the fields it renders, an ids-mode selection holds its count and not its ids, and a form reads at most 1,000 association options (200 for one field). A find result repeats its schema and filter definitions on every page, and the find view resends its query, filters, columns and page size with every page it asks for.
- Every error path is an `isError` result, since the SDK answers a complete result that lacks the declared structured content with its own validation error. An unresolved required association in `new_model_app` is one.
- A view reads `structuredContent` and falls back to the JSON in the first text block, through `readToolResult` in `shared/app-init.ts`; a view of your own does the same.
- The reverse does not hold: a host's cached copy of an earlier view cannot read a changed payload, and shows "The tool returned a result this view cannot read" until the host fetches the view again. The views are served cacheable for five minutes.

The summary tells the model what the user is looking at:

| App | The summary says |
| --- | --- |
| `find_model_app` | the record count, the filter and query, the ids |
| `show_model_app` | the record count, the ids |
| `view_selection_app` | how many of how many records it lists, the first 20 ids, `get_selection` for every id, and why a record could not be read |
| `pick_model_app`, `multi_pick_model_app` | what was searched, and that the user picks in the view |
| `new_model_app`, `edit_model_app` | that the form is open and the user submits it there |
| `workflow_panel_app` | the workflow count |

State a count and what was shown, mention what the view lets the user do, and keep to one to three sentences. `formatAppSummary`, exported from `@mcp-rune/mcp-rune/apps` with `appResponseMeta` and `extractIds`, words it for the host. Its `viewContext`, what the user can do in the view, is said as given when the host renders views, as a condition ("If the view was shown") when that is unknown, and not at all when the host renders none.

## Hosts with and without views

Not every host renders views. A host that does declares the Apps extension (`io.modelcontextprotocol/ui`, with the `text/html;profile=mcp-app` MIME type) in its client capabilities. The framework reads that from each request and passes it to the `createServer` callback as `client.rendersViews`; forward `client` to `createServer`, or every request is served as a host whose support is unknown.

| `client.rendersViews` | Tools listed | What a result tells the model |
| --- | --- | --- |
| `true` | every app tool | the user can see the records, so do not repeat them; the payload of a find, show, selection or picker result is marked `transient` |
| `false` | no tool whose visibility lacks `model`, and no app with `listedWithoutViews: false` (the pickers, the forms, the workflow panel, and `get_form_data`) | present the records it carries; nothing is `transient` |
| absent | every app tool | the records may not have been shown: give the count and the ids |

A host known not to render views is listed an app tool without its `outputSchema` and gets the payload as JSON text first in `content`, then the summary, since it has no view to hand `structuredContent` to and may not show it to the model. Its list results carry whole records unless `columns` were asked for.

`transient` marks the results of the find, show, selection and picker apps; the two forms and the workflow panel answer without it.

Only the list differs. A call to a tool a host was not listed is served whatever the request declares, since a host that renders views may leave the extension off a call it makes for a view; the scopes a caller holds still decide which tools exist for it.

An app of your own follows the same rule through its definition and its context:

- `listedWithoutViews: false` marks an app that only collects input in a view; give a host without views a data tool that reaches the same outcome.
- `toolDescriptionWithoutViews` is the description listed to a host without views, for a tool whose `toolDescription` describes its view.
- `outputSchema` declares the payload; the result then follows the two channels above.
- `context.rendersViews` reaches every handler so its summary can say what the user saw.

### Tool hints

Every app tool is listed with a `title` (default: its `name`) and the hints of the specification. An app that changes nothing says `readOnlyHint: true`, so a host may offer it in a lower-risk permission tier, and a tool that stores, selects or collects says `readOnlyHint: false`. The registry always writes out `readOnlyHint` and, when the tool is not read-only, `destructiveHint`, each with the specification's default (`false` and `true`) where the app leaves it out, so a host never approves an unhinted app as a read. `idempotentHint` and `openWorldHint` are listed only when the app declares them.

| Tools | Hints |
| --- | --- |
| the seven default apps and `workflow_panel_app` | read-only, idempotent, open-world; the pickers and forms write nothing themselves, since what the user picks or saves is stored by a tool they call |
| `select_*_records` | writes, destructive (it replaces the selection its `selectionId` names), not idempotent |
| `add_to_selection` | writes, not destructive, not idempotent |
| `remove_from_selection`, `clear_selection` | writes, destructive, idempotent |
| `materialize_selection` | writes, destructive, idempotent, open-world |
| `get_selection`, `get_form_data`, `workflow_panel_app_data` | read-only, idempotent, closed-world |
| `collect_form_data` | writes, not destructive, not idempotent |

## Selections

A list view lets the user check records and send them to the server, and the model reads them back for a follow-up such as a bulk action. The selection lives on the server, behind a `selectionId` handle.

- **The store.** One `SelectionStore` per process, held by the `AppRegistry` and partitioned by the caller's principal: in OAuth mode the principal the request authenticated as, and one partition in token mode and over stdio. A handle that another principal presents is not found. A selection expires 30 minutes after its last write. Two bounds evict: a principal holds at most 100 selections, and storing one more drops the oldest; a store keeps at most 10,000 principals, and a write for one more drops the partition of the principal written to least recently, whose callers then find their handles expired. Two bounds refuse: one selection holds at most 10,000 ids, so a larger set is selected as a filter, and a write past it is answered as an error result with no `code`; a selection's filters name at most 64 fields and take at most 16 KiB, and a write past either is answered as an error result with `code: 'store_bound'`, naming the bound, and nothing stored ([the apps record](../../adr/apps.md)). `SELECTION_TTL_MS`, `SELECTIONS_PER_PRINCIPAL`, `IDS_PER_SELECTION`, `FILTERS_PER_SELECTION`, `FILTER_BYTES_PER_SELECTION` and `PRINCIPALS_PER_STORE` are exported from `@mcp-rune/mcp-rune/apps`. To serve one client from several nodes, implement `SelectionStore` over shared storage with the same rules and pass it as `selectionStore`.
- **The handle** is 128 random bits, base64url, minted by the server. The select tool answers the stored selection with its `selectionId`, and the view puts that result into the model's context when the host accepts it. A model with no handle calls `get_selection` without arguments to list the caller's live selections.
- **Modes.** `ids` is what the user checks, and `filter` is what "Select all N results" stores: the filters, not the records. `materialize_selection` reads a filter-mode selection's records page by page and rewrites it, under the same handle, as ids-mode.
- **Strategy.** A select tool takes an optional `selectionId` and `strategy: 'replace' | 'add'`. `replace` (default) overwrites the named selection; `add` unions with an ids-mode selection and is refused with `SelectionMergeError` when either side is filter-mode, so the find view hides Send (Add) once a selection is a filter.

Where a selection lives:

<!-- illustration: mcp-apps-architecture#selection -->

```
┌─ View ────────────────────────────────────────────────────────────────────────────────────────────┐
│                                                                                                   │
│ The user checks records, then sends them:                                                         │
│   callServerTool({ name: 'select_find_records', arguments: {                                      │
│     selectionId?, model, mode: 'ids', ids, total, strategy } })                                   │
│                                                                                                   │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
                                           ↕ MCP protocol
┌─ MCP server ──────────────────────────────────────────────────────────────────────────────────────┐
│                                                                                                   │
│ SelectionStore  one per process · partitioned by principal · keyed by selectionId                 │
│                                                                                                   │
│ Per-app tools     visibility: ['app']                                                             │
│   select_find_records · select_view_records · select_autocomplete_records · select_multi_records  │
│                                                                                                   │
│ Shared tools     visibility: ['model']                                                            │
│   get_selection · add_to_selection                                                                │
│                                                                                                   │
│ Shared tools     visibility: ['model', 'app']                                                     │
│   remove_from_selection · clear_selection · materialize_selection                                 │
│                                                                                                   │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
                                               ↕ reads
┌─ Model ───────────────────────────────────────────────────────────────────────────────────────────┐
│                                                                                                   │
│ get_selection({ selectionId })  →  the selection                                                  │
│ get_selection()  →  the live selections                                                           │
│                                                                                                   │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Each view that selects has its own app-only tool: `select_find_records`, `select_view_records`, `select_autocomplete_records` and `select_multi_records`. The model-facing tools are shared, registered once whichever app registers them:

| Tool | Visibility | Behavior |
| --- | --- | --- |
| `get_selection` | model | Reads the selection `selectionId` names, or lists the caller's live selections |
| `add_to_selection` | model | Unions ids into an ids-mode selection, or starts one when `selectionId` is omitted |
| `remove_from_selection` | model, app | Drops ids; removing the last id deletes the selection, and a filter-mode selection is left as it was |
| `clear_selection` | model, app | Deletes the named selection, or all of the caller's |
| `materialize_selection` | model, app | Turns a filter-mode selection into ids-mode |

A `selectionId` the caller does not hold, because it expired, was cleared or belongs to another principal, is answered as an error result saying it was not found. `show_model_app` and `view_selection_app` take a `selectionId` too: `view_selection_app` answers a normal result whose view is `empty` and says the selection was not found, and `show_model_app` answers an error that also covers a filter-mode selection, since it shows records by id.

## Columns

Table views show the columns the model chose, and the model of the conversation can narrow them. The tool description of `find_model_app` and `view_selection_app` lists every column per model, and the model passes the ones the user wants as `columns`. `applyColumnSelection` resolves them in order: the explicit `columns`, then the model's `static defaultColumns`, then every inferred column.

```js file=src/models/task.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

export class Task extends BaseModel {
  static defaultColumns = ['title', 'status', 'due_date']
}
```

```ts file=src/models/task.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'

export class Task extends BaseModel {
  static defaultColumns = ['title', 'status', 'due_date']
}
```

The inferred columns leave out `id`, an attribute with `prompt_visible: false` unless it is derived, a long text (except `description`) and a `format: 'base64'` upload.

## The registry

`AppRegistry` bridges app definitions and the MCP server:

- `registerTools(mcpServer, { createDataLayer, principal, extraContext, rendersViews, grantedScopes })` registers each app's tool. The handler builds the call's context, and an app with `needsAuth: true` also gets a `dataLayer` and an `analysisLayer` built for the call from the session's token. It is `createServer` that passes the `ToolRegistry`'s builder in. With no token, or no `createApiClient` on the `ToolRegistry`, the call returns that error.
- `registerResources(mcpServer)` registers each distinct `resourceUri` once, even when several tools share a view, and serves its HTML with the deployment's theme and kind render hints injected before `</head>` and the app's `ui` policy as the content item's `_meta.ui`.
- `registerApp(app)` adds or replaces one `AppDefinition` after construction.
- It derives each registration by view support and granted scopes, and each view's HTML, once per process.

`createServer` validates the apps at start-up: two apps on the same view that declare different `ui` policies, or an app naming a search group the `ToolRegistry` does not route, fail with a `SchemaValidationError` (`validate: 'warn'` logs instead).

### The app definition

An app is a plain object satisfying `AppDefinition` (`src/mcp/apps/lib/registry.ts`, where each property is documented); only `name` and `description` are required. Every field, with what a deployer decides by it:

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | `string` | Required. The app's name, used when its resource is registered |
| `description` | `string` | Required. The app's description in the resource listing |
| `title` | `string` | The tool's title in `tools/list`; default `name` ([tool hints](#tool-hints)) |
| `toolName` | `string` | The tool a model calls; an app without one registers no tool |
| `toolDescription` | `string` | What the tool does, read by the model |
| `toolDescriptionWithoutViews` | `string` | The description listed to a host without views; default `toolDescription` ([above](#hosts-with-and-without-views)) |
| `toolInputSchema` | `Record<string, unknown>` | The arguments, as a Zod raw shape; an argument the tool does not declare is refused with an error result |
| `outputSchema` | `JsonSchema` | The payload's JSON Schema, with an object root ([what a result carries](#what-a-result-carries)) |
| `annotations` | `{ readOnlyHint?, destructiveHint?, idempotentHint?, openWorldHint? }` | The tool hints ([above](#tool-hints)) |
| `resourceUri` | `string` | The view's `ui://` URI, which the registry refuses unless it starts with `ui://`; omit it for a data-only tool |
| `getHtml` | `() => string` | The view's single-file HTML |
| `ui` | `AppResourcePolicy` | The [policy](#the-view-policy) the view declares to the host |
| `needsAuth` | `boolean` | Gives the handler a `dataLayer` and an `analysisLayer` |
| `requiredScopes` | `readonly string[]` | The OAuth scopes a token needs, enforced by `HttpServer` when its `scopes` option names the registry |
| `visibility` | `AppVisibility[]` | `['model', 'app']` by default; `['app']` hides the tool from the model |
| `listedWithoutViews` | `boolean` | `false` leaves the tool out of the list a host without views gets ([above](#hosts-with-and-without-views)) |
| `searchGroups` | `readonly string[]` | The search groups the tool searches through `dataLayer.groupSearchNormalized` |
| `handleToolCall` | `(args, context) => Promise<ToolResult>` | The handler |

An app that spreads a bundled definition and replaces `handleToolCall` inherits its `outputSchema`, so the new handler returns that structured content or sets `outputSchema` to `undefined`; code that calls a bundled handler reads its `structuredContent`, since `content[0]` is the summary.

`context` is an `AppToolContext`: `modelLayer`, `formSubmitMode`, `selectionStore`, `principal`, `rendersViews`, any `extraContext` a tool-flow extension adds (such as `formDataStore`), and, for `needsAuth` apps, `dataLayer` and `analysisLayer`. It never carries a raw API client.

`getHtml` is called once for each registration of the app, on the first `resources/read` of its view, and what it returns is served to every later caller until the app is registered again. A `getHtml` that answers differently per request or per tenant has its first answer served to everyone: what varies goes in the tool result, and a view per tenant takes an `AppRegistry` per tenant. `createHtmlLoader(file)`, from `@mcp-rune/mcp-rune/apps`, reads an absolute path or a `file:` URL once, on first use, and refuses a relative one.

The hand-written app, with its own HTML, is in [custom apps](../10-extensions/custom-app.md). Use the generic apps for standard CRUD, lists and details; write a custom one for a unique layout, a multi-step flow, or a non-CRUD workflow.

## The views

### Connection

Every view follows one pattern, centralised in `src/mcp/apps/shared/app-init.ts`. `createApp` (from `apps-client.ts`, the one import of the Apps client) builds the `App` in strict mode, declares `availableDisplayModes: ['inline']`, and registers every listener before it connects. `initApp(app)` wires the error, teardown, cancel and host-context handlers, and `connectApp(app)` connects and applies the initial host context: theme, style variables, fonts, safe-area insets added to the view's own gutter, container dimensions, and the locale and time zone dates are shown in.

A view's first paint is a skeleton, grey bars in a `role="status"` container, until its tool result or an error result replaces them. A cancelled call, and a host that refuses or cannot answer `ui/initialize`, replace the bars with a line saying so. After teardown the view sends the host nothing.

### Behaviors a deployer meets

- **A list draws the answer to the request it made last.** The find view's pages, the selection view's refreshes and the pick view's searches share one request sequence; a slow earlier answer never replaces a later one, and a failed one leaves the list as it was and says why.
- **Done is off while a required field is empty.** The form skips a field its `visibleWhen` hides, and checks again before it sends, since a field shown again without input can slip through.
- **A form is used by keyboard and says where it was refused.** A refused field, before sending or by the server, is `aria-invalid`, described by its message, and takes the focus. Before anything is sent a form refuses a number field's value below its `min` or above its `max` or text that is not a number, and a required field that is empty. Done keeps the focus through a save.
- **A direct save tells the model.** The form sends "Book created in the form (id 9)." through `sendMessage` when the host's capabilities include `message`, through a model-context update when they include only `updateModelContext`, and through a log otherwise.
- **A form keeps what the user typed** when the host delivers the same call's result again; only the fields the user left alone take the new values.
- **Dates** follow the host's locale and time zone. A `date` shows the calendar day stored, in every zone, and a `datetime` is shown and sent in the host's zone.
- **Opening a row** sends a `ui/message` asking the conversation to show the record with `show_model_app`, naming the model and the id as JSON, and only when the id is a plain identifier; a host that takes no message gets no Open control. The workflow panel launches a workflow the same way.
- **Accessibility.** Views meet WCAG 2.2 AA: named controls, a polite live region for each list, targets of at least 44 by 44 points, and text colours measured against every background they sit on.

### The view policy

A host enforces the content security policy a view's resource declares and blocks every origin it does not name; with no policy it allows no network request and no font. The policy has four fields: `csp`, with `connectDomains`, `resourceDomains`, `frameDomains` and `baseUriDomains`, each a list of origins that is empty when omitted; `permissions`, the browser permissions the view asks for (`camera`, `microphone`, `geolocation`, `clipboardWrite`); `prefersBorder`; and `domain`. The bundled views load nothing and declare `ui: { prefersBorder: true }`, and a test fails a bundle whose markup or sources name an origin the policy does not cover. Apps that share a `resourceUri` share one view and one policy: one of them may declare `ui` for the rest, and the view takes the policy of the first app that does. `AppRegistry.getViewPolicyConflicts()` pairs the first app on a view that declares a policy with each later app on it whose policy differs. `createServer` throws a `SchemaValidationError` for those pairs under the default `validate`, logs them under `'warn'` and skips the check under `'off'`. `domain` is passed through as given, since each host sets its format. Fonts are inherited: `--font-sans` and `--font-mono` fall back to the platform's system stacks, and a host that passes its own wins.

### Theming

`src/mcp/apps/shared/base.css` is one tokenized system, and every view stylesheet reads only its tokens. Each token reads the host's style variable and falls back to the framework's palette for the host's theme:

```css
:where(:root) {
  --app-bg: var(--color-background-primary, #ffffff);
  --ink: var(--color-text-primary, #16161c);
  --line: var(--color-border-tertiary, #e9e9ef);
  --ring: var(--color-ring-primary, #6b4fe6); /* the focus outline */
  --acc: #6b4fe6; /* the accent: hosts pass none */
}
```

A view's colours, borders, focus ring, radii, border width, shadow, weights and text sizes come from three places, first match wins:

1. **Your `themeOverrides`**: `cssVariables` write the framework's tokens in a `:root { … }` block injected before `</head>`, `css` is appended verbatim, and `headerIcon` is sugar for `--header-icon`. The token blocks sit in `:where()`, so the override wins in either theme.
2. **The host's style variables**, applied at start and on every host-context change.
3. **The framework's palette** for the host's theme: dark when the host says so, or when it says nothing and the platform prefers dark.

```js file=examples/mcp-apps-theming.js
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

const appRegistry = createDefaultAppRegistry({
  modelClasses: { book: Book },
  namespace: 'bookshelf',
  // SVG data URI rendered as the h1::before glyph (sugar for --header-icon)
  headerIcon: 'data:image/svg+xml;base64,…',
  themeOverrides: {
    cssVariables: { '--acc': '#0a84ff', '--acc-2': '#0a84ff' },
    css: '.mr-banner { border-radius: 0; }' // appended verbatim
  }
})
```

```ts file=examples/mcp-apps-theming.ts check=skip reason=scaffold
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

const appRegistry = createDefaultAppRegistry({
  modelClasses: { book: Book },
  namespace: 'bookshelf',
  // SVG data URI rendered as the h1::before glyph (sugar for --header-icon)
  headerIcon: 'data:image/svg+xml;base64,…',
  themeOverrides: {
    cssVariables: { '--acc': '#0a84ff', '--acc-2': '#0a84ff' },
    css: '.mr-banner { border-radius: 0; }' // appended verbatim
  }
})
```

An override of a token such as `--app-bg` replaces the host's colour as well as the framework's, so override only what your brand needs; the accent is the usual one.

A font loaded from another origin through an `@font-face` in `themeOverrides.css` is blocked, since each bundled view declares no `resourceDomains`. Declare the origin on every view by re-registering each app with it added to its `ui.csp`. `registerApp` logs that it overwrites each app, which is expected here, and a host that passes its own font still wins:

```ts file=examples/mcp-apps-theming-font.ts
import type { AppRegistry } from '@mcp-rune/mcp-rune/apps'

export const FONT_ORIGIN = 'https://cdn.jsdelivr.net'

export const fontOverrides = {
  cssVariables: { '--font-sans': "'Inter', system-ui, sans-serif" },
  css:
    "@font-face { font-family: 'Inter'; font-weight: 400; src: " +
    `url('${FONT_ORIGIN}/npm/@fontsource/inter@5.0.0/files/inter-latin-400-normal.woff2') format('woff2'); }`
}

/** Declare the font's origin on every view the registry serves. */
export function allowFontOrigin(appRegistry: AppRegistry): AppRegistry {
  for (const toolName of appRegistry.getToolNames()) {
    const app = appRegistry.getApp(toolName)
    if (!app?.resourceUri || !app.ui) continue
    const csp = app.ui.csp ?? {}
    const resourceDomains = [...(csp.resourceDomains ?? []), FONT_ORIGIN]
    appRegistry.registerApp({ ...app, ui: { ...app.ui, csp: { ...csp, resourceDomains } } })
  }
  return appRegistry
}
```

```js file=examples/mcp-apps-theming-font.js
export const FONT_ORIGIN = 'https://cdn.jsdelivr.net'

export const fontOverrides = {
  cssVariables: { '--font-sans': "'Inter', system-ui, sans-serif" },
  css:
    "@font-face { font-family: 'Inter'; font-weight: 400; src: " +
    `url('${FONT_ORIGIN}/npm/@fontsource/inter@5.0.0/files/inter-latin-400-normal.woff2') format('woff2'); }`
}

/** Declare the font's origin on every view the registry serves. */
export function allowFontOrigin(appRegistry) {
  for (const toolName of appRegistry.getToolNames()) {
    const app = appRegistry.getApp(toolName)
    if (!app?.resourceUri || !app.ui) continue
    const csp = app.ui.csp ?? {}
    const resourceDomains = [...(csp.resourceDomains ?? []), FONT_ORIGIN]
    appRegistry.registerApp({ ...app, ui: { ...app.ui, csp: { ...csp, resourceDomains } } })
  }
  return appRegistry
}
```

Pass `fontOverrides` as `themeOverrides` to `createDefaultAppRegistry`, then the registry it returns to `allowFontOrigin`, before handing it to `createServer`.

## Building the views (contributors)

Deployers never build a view: the built HTML ships in the npm package, and a deployer's own apps are bundled in the deployer's repository with any tool. For the framework's own views:

```bash
npm run build:all-apps                       # every view
npm run build:all-apps -- find-model-app     # only the views named
```

- **Single-file HTML.** Vite with `vite-plugin-singlefile` inlines every script and stylesheet, since a resource is self-contained. Each view is `src/mcp/apps/<app>/ui/index.html`, which names its TypeScript entry, and builds to `dist/<app>.html`; `build:all-apps` discovers every one, and `vite.config.js` builds the one view `BUILD_TARGET` names.
- **TypeScript, no framework.** The views and `src/mcp/apps/shared/` build their DOM by hand and are type-checked by `npm run build:check` with the views' own `src/mcp/apps/tsconfig.json` (`strict`, the DOM library, no Node types).
- **One name.** An app's name is its view's directory. `APP_VIEW_NAMES` in `lib/app-view.ts` is the union, and a factory names its view once, `appView('find-model-app')`, to get both the bundle's loader and the `ui://` URI; a test holds the directories, factories and union to one another.
- **One payload type.** `src/mcp/apps/app-payloads.ts` holds each tool's `outputSchema` and derives the type its view reads from it; a handler writes its payload `satisfies` that type.
- **A bundle budget.** Each bundle stays within 275 kB, and a test fails one over it.

## Related

- [Model form customization](./model-form.md) tunes which fields a form renders and how they group.
- [Custom apps](../10-extensions/custom-app.md) writes an app with its own HTML.
- [The apps record](../../adr/apps.md) states the decisions behind the views and the results.
