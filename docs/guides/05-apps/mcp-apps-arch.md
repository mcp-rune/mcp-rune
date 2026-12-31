> **Customization:** none — this chapter is the wiring deep-dive (sandbox, channels, schema generators, build). The deployer-facing seams are [`createDefaultAppRegistry({ modelClasses, … })`](./mcp-apps.md) for assembling the default apps (plus `AppRegistry.registerApp` for custom ones) and [`BaseAppForm`](./model-form.md) for tuning the generic form. Architecture below is what runs underneath; you cannot replace it.

# Apps architecture

The previous chapter showed _what_ an MCP app is and how it talks to the server. This one is the deep reference for _how_ the framework wires it: how a `ui://` resource resolves to an iframe, how the sandbox is constructed, how the message channels are bound to the three layers from [chapter 4](../04-tools/the-three-layers.md). Read it when you need to debug a wiring issue or understand exactly what runs before your app's `init()` callback.

A deep reference for the interactive UI system built on the `@modelcontextprotocol/ext-apps` extension protocol.

---

## 1. What Are MCP Apps?

MCP Apps are sandboxed HTML applications rendered inside MCP clients (Claude Desktop, COC, MCP Inspector). They provide visual, interactive interfaces — forms, tables, detail cards, search views — that communicate bidirectionally with the MCP server over the MCP protocol.

Unlike traditional web apps, MCP Apps have no server of their own. They are **single-file HTML bundles** served as MCP resources and controlled entirely by MCP tool calls.

### Core Primitives

Every MCP App is composed of two MCP primitives:

| Primitive    | Purpose                           | Example                        |
| ------------ | --------------------------------- | ------------------------------ |
| **Tool**     | LLM calls this to launch/interact | `new_model_app`                |
| **Resource** | Client fetches HTML from this URI | `ui://bookshelf/new-model-app` |

The tool declares its UI resource via `_meta.ui.resourceUri`. When the LLM calls the tool, the MCP client:

1. Fetches the HTML resource
2. Renders it in a sandboxed iframe
3. Delivers the tool result to the app via `ontoolresult`

---

## 2. System Architecture

### High-Level Flow

<!-- illustration: mcp-apps-architecture#layered -->

```
┌─ MCP Client (Claude Desktop / COC) ─────────────────┐
│                                                       │
│  ┌─ Sandboxed iframe ────────────────────────────┐   │
│  │  MCP App HTML/JS/CSS (single-file bundle)     │   │
│  │                                                │   │
│  │  Inbound notifications:                        │   │
│  │    ← ontoolinput  (LLM arguments)             │   │
│  │    ← ontoolresult (server data: schema + records)│ │
│  │    ← onhostcontextchanged (theme, fonts)      │   │
│  │                                                │   │
│  │  Outbound tool calls:                          │   │
│  │    → callServerTool('create_model', {...})     │   │
│  │    → callServerTool('update_model', {...})     │   │
│  │      (422 errors render as inline field errors)│   │
│  │    → callServerTool('find_model_app', {...})   │   │
│  └────────────────────────────────────────────────┘   │
│                                                       │
└───────────────────────────────────────────────────────┘
                      ↕ MCP protocol
┌─ MCP Server ─────────────────────────────────────────┐
│                                                       │
│  AppRegistry (assembled by createDefaultAppRegistry)  │
│    ├── registerTools(mcpServer, { createDataLayer })  │
│    └── registerResources(mcpServer)                   │
│                                                       │
│  App Definitions (tool + resource pairs):             │
│    ├── new_model_app       → ui://…/new-model-app      │
│    ├── edit_model_app      → ui://…/edit-model-app     │
│    ├── find_model_app      → ui://…/find-model-app     │
│    ├── show_model_app      → ui://…/show-model-app     │
│    ├── pick_model_app      → ui://…/pick-model-app     │
│    ├── multi_pick_model_app→ ui://…/multi-pick-model-app│
│    └── view_selection_app  → ui://…/view-selection-app │
│                                                       │
│  Schema Generators (pure functions, no API calls):    │
│    ├── generateAppFormSchema(bindAppForm(Form, Model))│
│    ├── generateListSchema(Model)                      │
│    └── generateDetailSchema(Model, Prompt?)           │
│                                                       │
└───────────────────────────────────────────────────────┘
                      ↕ HTTP (Bearer token)
┌─ Backend REST API ───────────────────────────────────┐
│  Association options, record CRUD, search endpoints   │
└───────────────────────────────────────────────────────┘
```

There is no separate validation tool: the form submits straight to `create_model` / `update_model`, and server-side validation failures (HTTP 422) come back through the same call and render as inline field errors in the form.

### Communication Protocol

The `App` class from `@modelcontextprotocol/ext-apps` provides the communication layer:

**Host → App (notifications):**

| Event                  | When                      | Payload                   |
| ---------------------- | ------------------------- | ------------------------- |
| `ontoolinput`          | LLM provides prefill data | `{ arguments: { ... } }`  |
| `ontoolresult`         | Tool handler returns data | `{ content: [{ text }] }` |
| `onhostcontextchanged` | Theme/fonts change        | `{ theme, styles, ... }`  |

**App → Host (tool calls):**

| Method                                | Purpose                         |
| ------------------------------------- | ------------------------------- |
| `callServerTool({ name, arguments })` | Call any registered MCP tool    |
| `getHostContext()`                    | Get current theme/style context |

---

## 3. Default Apps

### App Catalog

| App | Tool Name | Resource URI | Auth | Purpose |
| --- | --- | --- | --- | --- |
| New Model App | `new_model_app` | `ui://bookshelf/new-model-app` | Yes | Interactive form to create records |
| Edit Model App | `edit_model_app` | `ui://bookshelf/edit-model-app` | Yes | Interactive form to edit records |
| Find Model App | `find_model_app` | `ui://bookshelf/find-model-app` | Yes | Browseable table with optional text query + filter popover |
| Show Model App | `show_model_app` | `ui://bookshelf/show-model-app` | Yes | Read-only detail cards |
| Pick Model App | `pick_model_app` | `ui://bookshelf/pick-model-app` | Yes | Type-ahead picker (single-model or cross-model group) |
| Multi-Pick App | `multi_pick_model_app` | `ui://bookshelf/multi-pick-model-app` | Yes | Browse-and-select picker for small/medium model sets |
| View Selection App | `view_selection_app` | `ui://bookshelf/view-selection-app` | Yes | Inspect and manage the caller's stored selections |

These seven are the default set assembled by `createDefaultAppRegistry` (the `ui://bookshelf/…` namespace comes from its `namespace` option; use `exclude` to trim the list). An eighth factory, `createWorkflowPanelApp`, is opt-in: it returns the `workflow_panel_app` panel plus its `visibility: ['app']` data tool (see [section 15](#15-tool-response-pattern-ui-data-vs-llm-context)).

Note: `new_model_app` and `edit_model_app` each build their own bundle, but both wrap the same shared client module at `src/mcp/apps/shared/model-form/main.ts` — the rendered DOM is identical, and the mode (`'create'` vs `'update'`) is set from the server's tool result.

> **Projection-layer rule.** App handlers consume only the `DataLayer` interface — `context.dataLayer` is the only data-access seam exposed. The handler signature never receives `searchClient`, `apiClient`, or any concrete adapter. See [The Projection-Layer Rule](../06-the-three-layers-up-close/data-layer.md#the-projection-layer-rule) for the full contract.

### App Data Flows

#### Create Form

```
User: "Create a book"
  ↓
LLM calls new_model_app({ model: 'book', mode: 'form' })
  ↓
Server:
  0. Mode gate — without mode: 'form' the tool refuses and points the LLM
     at get_prompt_guide to present creation-mode options first
  1. bindAppForm(BookForm, Book) → BoundAppForm (fields ⊕ attributes ⊕ associations)
  2. Association pre-check — unresolved *required* associations short-circuit
     with { status: 'associations_needed', associations: [...instructions] }
  3. generateAppFormSchema(boundForm) → { fieldsets, fields }
  4. Defaults: BookPrompt.getDefaultFormState() (or attribute `default`s) + prefill
  5. resolveAssociationOptions(schema.fields, dataLayer, defaults) → fetch locations, tags
  ↓
Returns: { schema, defaults, mode: 'create', submitMode, hiddenValues?, parentContext? }
  ↓
App renders dynamic form → User fills → callServerTool('create_model')
```

#### Update Form

```
User: "Edit book abc-123"
  ↓
LLM calls edit_model_app({ model: 'book', record_id: 'abc-123' })
  ↓
Server:
  1. bindAppForm(BookForm, Book) → generateAppFormSchema(boundForm) → { fieldsets, fields }
  2. dataLayer.dispatch('GET', 'books/abc-123') → existing record as defaults
  3. resolveAssociationOptions(schema.fields, dataLayer, defaults) → fetch locations, tags
  ↓
Returns: { schema, defaults, mode: 'update', submitMode, recordId: 'abc-123' }
  ↓
App renders pre-filled form → User edits → callServerTool('update_model')
```

#### Find Records

```
User: "Show me all unread books with rating ≥ 4"
  ↓
LLM calls find_model_app({ model: 'book', filters: { status: 'unread', rating: { from: 4 } } })
  ↓
Server (handler):
  1. generateListSchema(Book) → { columns, searchFields, … }
  2. dataLayer.searchNormalized('book', undefined, filters, { page: 1, perPage: 20 })
     ← single call; the SearchEnabledDataLayer wrapper routes to a search
       endpoint, a list endpoint, or a nested-resource path based on the
       model's `extensions['search']` config — the handler doesn't care
  3. getSearchConfig(Book)?.filters → filterDefinitions (drives the popover)
  ↓
Returns: { schema, records, pagination, activeFilters, filterDefinitions }
  ↓
App renders table + Filters button → User edits filters in popover →
   callServerTool('find_model_app', { filters: <new> })
                                  → Paginate → callServerTool('find_model_app', { page })
                                  → Open a row → sendMessage(…show_model_app…), on a host that takes messages
                                  ← a stale or failed page leaves what was shown
                                  → Send (Replace|Add) → callServerTool('select_find_records')
```

#### Show Model App

```
User: "Show book abc-123"
  ↓
LLM calls show_model_app({ model: 'book', ids: ['abc-123'] })
  ↓
Server:
  1. generateDetailSchema(Book, BookPrompt?) → { model, title, endpoint, fields }
  2. dataLayer.dispatch('GET', 'books/abc-123') → record (parallel per id;
     association IDs batch-resolved to labels)
  ↓
Returns: { schema, records }
  ↓
App renders read-only detail card with sections, badges, stars
```

#### Inspect Selection

```
User: "What books do I have selected?"
  ↓
LLM calls view_selection_app({ selectionId })   // the handle a picker handed it
  ↓
Server (handler):
  1. selectionStore.get(principal, selectionId) → { model: 'book', mode: 'ids', ids: [...] }
  2. dataLayer.searchNormalized('book', undefined, { id: ids }, …) → records
  ↓
Returns: { view: 'ids', schema, records, ids, total }
  ↓
App renders table with a Remove per row → User removes one:
  → callServerTool('remove_from_selection', { selectionId, ids: [<id>] })
  → callServerTool('view_selection_app', { selectionId })   // refresh
  → focus moves to the next row's Remove, the previous one's, or the heading
```

For filter-mode selections (built via the "Select all N results" escalation in `find_model_app`), the app renders the filter chips + a "Materialize as IDs" button that calls `materialize_selection`.

---

## 4. Schema Generation Layer

Schema generators are **pure functions** — no API calls, no side effects. They transform model/prompt configuration into JSON schemas that the client-side app renders dynamically.

### Schema Generators

| Generator | Input | Output | Used By |
| --- | --- | --- | --- |
| `generateAppFormSchema()` | `BoundAppForm` from `bindAppForm(FormClass, ModelClass)` | `{ model, title, fieldsets, fields }` | New/Edit Model App |
| `generateListSchema()` | ModelClass | `{ model, title, endpoint, columns, searchFields }` | Find Model App, View Selection App |
| `generateDetailSchema()` | ModelClass + PromptClass? | `{ model, title, endpoint, fields }` | Show Model App |

The form generator never receives raw classes: `bindAppForm(FormClass, ModelClass)` merges the form's `fields`/`fieldsets` declarations with the model's attributes and associations once, and every downstream consumer (schema generation, association resolution, iframe rendering) reads the resulting `BoundAppForm`.

### Single Source of Truth

The schema generators read from these sources:

| What | Source | Example |
| --- | --- | --- |
| Field kinds, labels | `Model.attributes` | `title: { type: 'string', label: 'Title' }` |
| Enum options | `Model.attributes` | `status: { enumValues: ['unread', 'reading'] }` |
| Validations | `Model.attributes` | `rating: { validation: { min: 1, max: 5 } }` |
| Which fields render | `AppForm.fields` | `static fields = ['title', 'author', 'status']` |
| Fieldset layout | `AppForm.fieldsets` | `identity: { title: 'Book Identity', fields: [...] }` |
| Defaults | `Prompt.getDefaultFormState()`, falling back to attribute `default`s | `{ status: 'unread', formats: [] }` |
| Associations | `Model.associations` | `belongsTo: { location: { ... } }` |
| Search filters | `extensions['search']` via `searchConfig({ filters })` | `{ status: { type: 'enum', ... } }` |

The backend API is only used for:

1. **Association options** — fetched at form-open time through the session-scoped `DataLayer`
2. **Record data** — fetched for update forms and detail views
3. **CRUD operations** — create, update, delete via tool calls
4. **Search queries** — routed by `SearchEnabledDataLayer` to the model's declared search endpoint

### Form Field Type Mapping

`generateAppFormSchema()` does not hardcode a type table — it calls `resolveInputType(kind, format, opts)` from the kinds registry (`src/mcp/models/kinds/`), so deployer-registered kinds (`AppRegistry({ kinds })`) slot in automatically. The built-in kinds resolve to:

| Model Attribute | Form Field Type | HTML Rendered |
| --- | --- | --- |
| `type: 'string'` | `text` | `<input type="text">` |
| `type: 'text'` / `'json'` | `textarea` | `<textarea>` |
| `type: 'integer'` / `'decimal'` | `number` | `<input type="number">` |
| `type: 'boolean'` | `checkbox` | `<input type="checkbox">` |
| `type: 'date'` | `date` | `<input type="date">` |
| `type: 'datetime'` | `datetime-local` | `<input type="datetime-local">` |
| `type: 'enum'` | `select` | `<select>` (requires `enumValues`) |
| `format: 'url'` | `url` | `<input type="url">` (format resolves as a kind) |
| `type: 'base64'` | `text` | Passthrough input — no dedicated widget |
| any kind + `enumValues` | `select` | `<select>` — enum-driven widening |
| `type: 'array'` + `enumValues` | `checkbox_group` | Checkbox list |
| bound belongsTo field | `select` | `<select>`, options fetched at open time |
| bound hasMany field | `multiselect` | Checkbox list, options fetched at open time |

Association bindings override the base kind, and `enumValues` on any definition widens it to `select` (`checkbox_group` when the kind is `array`) — both rules live in one place (`resolveInputType`). An `enum` attribute without `enumValues` throws; boot validation catches it before any form opens.

### Association Resolution

Association fields (belongsTo selects, hasMany multiselects) are detected during `bindAppForm`, not by name heuristics in the schema generator. The binder inverts the model's API convention: for each `belongsTo` / `hasMany` entry it asks `convention.resolveAssociationFields(name, config)` which field names carry that association, then maps those names back to the association — so deployments on non-JSON-API conventions (HAL `_link` fields, nested relations) get correct field typing for free. Only when the model declares no `api.convention` does a JSON-API-shaped fallback apply: `<name>_id` for belongsTo, singularized `<name>_ids` for hasMany.

The schema generator marks bound fields with `association: { endpoint, labelField }` (plus `nested: { parentModel, childEndpoint }` for parent-scoped children). The app's `handleToolCall` fetches options from the API separately:

```js file=examples/mcp-apps-architecture-01.js
// In handleToolCall (server-side):
await resolveAssociationOptions(schema.fields, dataLayer, defaults)

// Fetches: dataLayer.dispatch('GET', 'locations') → [{ id: 1, name: 'Office' }, ...]
// Produces: field.options = [{ value: '1', label: 'Office' }, ...]
```

```ts file=examples/mcp-apps-architecture-01.ts
// In handleToolCall (server-side):
await resolveAssociationOptions(schema.fields, dataLayer, defaults)

// Fetches: dataLayer.dispatch('GET', 'locations') → [{ id: 1, name: 'Office' }, ...]
// Produces: field.options = [{ value: '1', label: 'Office' }, ...]
```

`defaults` matters for the nested case: a child scoped under a parent (e.g. a `category` under a `theme`) resolves its options from `themes/<theme_id>/categories`, and the parent id comes from the defaults/prefill bag.

---

## 5. AppRegistry

The `AppRegistry` class manages app registrations on the MCP server. It bridges app definitions with the MCP protocol.

### Registration Flow

```
createDefaultAppRegistry({ modelClasses, namespace, ... })
  ↓
Synthesizes missing form classes, then builds the seven default
app definitions (factories return plain objects)
  ↓
new AppRegistry(apps, { models, headerIcon, themeOverrides, kinds, selectionStore? })
  → holds the selection store for the life of the process
  ↓
Boot validation: validateRegistries over models + resolved form classes
(explicit and synthesized) + prompt classes — validate: 'throw' | 'warn' | 'off'
  ↓
registry.registerTools(mcpServer, { createDataLayer, principal, extraContext, rendersViews })
  → For each app: registerAppTool(mcpServer, toolName, metadata, handler)
  → rendersViews === false: skips app-only tools and apps with listedWithoutViews: false
  → handler wraps handleToolCall with layer context (dataLayer, modelLayer, rendersViews, …)
  ↓
registry.registerResources(mcpServer)
  → For each unique resourceUri: registerAppResource(mcpServer, ...)
  → Resource callback returns cached HTML via getHtml(), with theme/kind injection,
    and the app's ui policy as the content item's _meta.ui
```

Boot validation runs automatically inside `createDefaultAppRegistry` — it is the composition root that actually holds the form declarations, so it validates them itself rather than deferring to `createServer` (see [the models record](../../adr/models.md)). Declaration errors (unknown kind, form field that doesn't exist on the model, enum without values) fail at boot with a formatted report instead of surfacing as request-time errors; `validate: 'warn'` is the migration hatch, `'off'` skips.

### Authentication Integration

Apps declaring `needsAuth: true` receive an authenticated, search-enabled `DataLayer` — never the raw API client. The registry does not build it: `createServer` passes the `ToolRegistry`'s builder in, so apps and tools share one data layer.

```js file=src/token.js
// createServer():
appRegistry.registerTools(mcpServer, {
  createDataLayer: () => toolRegistry.createDataLayer(getAccessToken),
  principal,
  extraContext
})

// AppRegistry.registerTools(), for each call:
if (app.needsAuth && createDataLayer) {
  context.dataLayer = await createDataLayer()
  context.analysisLayer = createAnalysisLayerFactory(models, context.dataLayer)
}
return app.handleToolCall(args, context)
```

```ts file=src/token.ts
// createServer():
appRegistry.registerTools(mcpServer, {
  createDataLayer: () => toolRegistry.createDataLayer(getAccessToken),
  principal,
  extraContext
})

// AppRegistry.registerTools(), for each call:
if (app.needsAuth && createDataLayer) {
  context.dataLayer = await createDataLayer()
  context.analysisLayer = createAnalysisLayerFactory(models, context.dataLayer)
}
return app.handleToolCall(args, context)
```

`ToolRegistry.createDataLayer` reads the current user's access token through `getAccessToken` (from the OAuth2 session, refreshing if needed), turns it into an API client with the `ToolRegistry`'s `createApiClient`, builds the `DataLayer` with its `dataLayer` factory or the default `ModelService` adapter (with its `ApiExtension` mixins, `namespace` and `defaultConvention`), and wraps it in `SearchEnabledDataLayer` with its `searchGroups` and `defaultShaper`. With no token, or no `createApiClient`, it throws, and the app call returns that error. The per-request `apiClient` is wrapped into the `DataLayer` and discarded — the handler context never exposes it, which is how the projection-layer rule is enforced by absence.

### Resource Deduplication

Multiple tools can share the same HTML resource. While `new_model_app` and `edit_model_app` now each own their own URI, deployer-authored apps can still register two tools against one bundle. The registry deduplicates by tracking registered URIs:

```js file=src/registered.js
registerResources(mcpServer) {
  const registered = new Set()
  for (const app of this._apps.values()) {
    if (!app.resourceUri || registered.has(app.resourceUri)) continue
    registered.add(app.resourceUri)
    // ...register once
  }
}
```

```ts file=src/registered.ts
registerResources(mcpServer) {
  const registered = new Set()
  for (const app of this._apps.values()) {
    if (!app.resourceUri || registered.has(app.resourceUri)) continue
    registered.add(app.resourceUri)
    // ...register once
  }
}
```

Apps without a `resourceUri` (data-only tools like `workflow_panel_app_data`) are skipped here — they have a tool surface but no iframe. Each served resource passes through `injectIntoHead()`, which splices the deployment's `themeOverrides` / `headerIcon` style block and kind render hints into the bundled HTML just before `</head>`.

### Model Configuration

There are no per-app model maps to maintain — `createDefaultAppRegistry` is the single configuration surface, and every default app derives its eligibility from it:

```js file=src/filters.js
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

const appRegistry = createDefaultAppRegistry({
  // Required: the models every app serves + the ui:// namespace.
  modelClasses: { book: Book, author: Author, genre: Genre },
  namespace: 'bookshelf',

  // Optional: per-model form classes. Models without an entry get a
  // synthesized default form (every prompt-visible attribute, in order).
  formClasses: { book: BookForm },

  // Optional: per-model prompt classes — supply form defaults.
  promptClasses: { book: BookPrompt },

  // Optional: trim the surface.
  exclude: ['multi-pick-model-app'],

  // Forwarded to AppRegistry: headerIcon, themeOverrides, kinds.
  // searchGroups feeds the picker's labels; data access comes from
  // the ToolRegistry through createServer.

  // Boot-validation policy: 'throw' (default) | 'warn' | 'off'.
  validate: 'throw'
})
```

```ts file=src/filters.ts
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

const appRegistry = createDefaultAppRegistry({
  // Required: the models every app serves + the ui:// namespace.
  modelClasses: { book: Book, author: Author, genre: Genre },
  namespace: 'bookshelf',

  // Optional: per-model form classes. Models without an entry get a
  // synthesized default form (every prompt-visible attribute, in order).
  formClasses: { book: BookForm },

  // Optional: per-model prompt classes — supply form defaults.
  promptClasses: { book: BookPrompt },

  // Optional: trim the surface.
  exclude: ['multi-pick-model-app'],

  // Forwarded to AppRegistry: headerIcon, themeOverrides, kinds.
  // searchGroups feeds the picker's labels; data access comes from
  // the ToolRegistry through createServer.

  // Boot-validation policy: 'throw' (default) | 'warn' | 'off'.
  validate: 'throw'
})
```

Each app then applies its own eligibility gate:

| App | Eligibility gate |
| --- | --- |
| `new_model_app` / `edit_model_app` | Model has a form class — an explicit `formClasses` entry, or a synthesized default with at least one field. Models that would synthesize to zero fields are silently ineligible. |
| `find_model_app` | Every model in `modelClasses`. The text `query` is honored only for models whose search config declares `query`; the Filters popover comes from `searchConfig({ filters })`. |
| `pick_model_app` / `multi_pick_model_app` / `show_model_app` / `view_selection_app` | Every model in `modelClasses`. |

> Search declarations live in the model's `extensions['search']` slice via the `searchConfig({...})` typed helper, and `getSearchConfig` (both from `@mcp-rune/mcp-rune/api-extensions/search`) is the single read site.

---

## 6. Client-Side Architecture

### App Connection Pattern

All client-side apps follow the same initialization pattern:

```js file=src/app.js
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  applyHostFonts
} from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'App Name', version: '1.0.0' })

app.ontoolresult = (result) => {
  // The view's data is in structuredContent; a server that sends none puts it as JSON in content
  const data =
    result.structuredContent ?? JSON.parse(result.content.find((c) => c.type === 'text').text)
  // Render from data (schema, records, etc.)
}

app.onhostcontextchanged = (params) => {
  if (params?.theme) applyDocumentTheme(params.theme)
  if (params?.styles?.variables) applyHostStyleVariables(params.styles.variables)
  if (params?.styles?.css?.fonts) applyHostFonts(params.styles.css.fonts)
}

await app.connect()

// Apply initial host context
const ctx = app.getHostContext()
if (ctx?.theme) applyDocumentTheme(ctx.theme)
```

```ts file=src/app.ts
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  applyHostFonts
} from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'App Name', version: '1.0.0' })

app.ontoolresult = (result) => {
  // The view's data is in structuredContent; a server that sends none puts it as JSON in content
  const data =
    result.structuredContent ?? JSON.parse(result.content.find((c) => c.type === 'text').text)
  // Render from data (schema, records, etc.)
}

app.onhostcontextchanged = (params) => {
  if (params?.theme) applyDocumentTheme(params.theme)
  if (params?.styles?.variables) applyHostStyleVariables(params.styles.variables)
  if (params?.styles?.css?.fonts) applyHostFonts(params.styles.css.fonts)
}

await app.connect()

// Apply initial host context
const ctx = app.getHostContext()
if (ctx?.theme) applyDocumentTheme(ctx.theme)
```

The framework centralizes this bootstrap in `src/mcp/apps/shared/app-init.ts`: `initApp(app)` wires `onerror`, `onteardown`, `ontoolcancelled`, and `onhostcontextchanged`, and `connectApp(app)` connects and then applies the initial host context (theme, style variables, fonts, safe-area insets added to the view's own gutter, container dimensions, and the locale and time zone dates are shown in), so per-app entry points don't repeat the handlers above. A cancelled call, and a host that refuses or cannot answer `ui/initialize`, each replace the loading skeleton with a line saying so; every change the host sends is applied from the whole context the App has merged.

### State Management

Each app maintains minimal client-side state:

| App | State Variables |
| --- | --- |
| New/Edit model form (`shared/model-form/main.ts`) | `formSchema`, `modelName`, `formMode`, `submitMode`, `recordId`, `hiddenValues`, `parentContext` |
| `find_model_app` | `listSchema`, `currentRecords`, `currentPage`, `currentPagination`, `modelName`, `currentQuery`, `activeFilters`, `filterDefinitions` |
| `show_model_app` | none — renders directly from each tool result |
| `view_selection_app` | `currentModel`, `currentSchema`, `currentRecords`, `currentFilters`, `filterDefinitions`, `currentView` (`ids` / `filter` / `summary`), `currentTotal` |

### Dynamic Rendering

The model form app dynamically creates HTML elements from the schema:

```js file=examples/mcp-apps-architecture-06.js
// For each field in schema.fields:
switch (field.type) {
  case 'text':
    renderTextInput(field)
  case 'textarea':
    renderTextarea(field)
  case 'select':
    renderSelect(field, field.options)
  case 'multiselect':
    renderCheckboxList(field, field.options)
  case 'checkbox_group':
    renderCheckboxGroup(field, field.options)
  // ...
}
```

```ts file=examples/mcp-apps-architecture-06.ts
// For each field in schema.fields:
switch (field.type) {
  case 'text':
    renderTextInput(field)
  case 'textarea':
    renderTextarea(field)
  case 'select':
    renderSelect(field, field.options)
  case 'multiselect':
    renderCheckboxList(field, field.options)
  case 'checkbox_group':
    renderCheckboxGroup(field, field.options)
  // ...
}
```

Fields are rendered in the order of `schema.fieldsets`, group by group (`field.group`, laid out by `schema.groupLayouts`), directly in the form with no `<fieldset>` or `<legend>` wrappers.

### Pagination Pattern

Table-based apps (`find_model_app`, `view_selection_app`) paginate by calling their own tool:

```js file=src/fetch-page.js
async function fetchPage(page) {
  await app.callServerTool({
    name: 'find_model_app',
    arguments: { model: modelName, page, ...extraArgs }
  })
  // ontoolresult fires → re-renders table
}
```

```ts file=src/fetch-page.ts
async function fetchPage(page) {
  await app.callServerTool({
    name: 'find_model_app',
    arguments: { model: modelName, page, ...extraArgs }
  })
  // ontoolresult fires → re-renders table
}
```

`find_model_app` preserves both `activeFilters` and the optional `query` across pagination calls.

### Theming

`src/mcp/apps/shared/base.css` ships one tokenized system, and every view stylesheet reads only its tokens. Each token resolves through the host's style variable, with the framework's palette for the host's theme as the fallback:

```css
:where(:root) {
  --app-bg: var(--color-background-primary, #ffffff);
  --ink: var(--color-text-primary, #16161c); /* --ink-2 … --ink-4 step down */
  --line: var(--color-border-tertiary, #e9e9ef);
  --ring: var(--color-ring-primary, #6b4fe6); /* the focus outline */
  --radius-md: var(--border-radius-md, 8px);
  --acc: #6b4fe6; /* no host variable: the accent is the framework's */
}
```

A view's colours, borders, focus ring, radii, border width, shadow, weights and body and title sizes come from three places, first match wins:

1. **The deployer**: `themeOverrides.cssVariables` writes the framework's tokens in a `:root { … }` block injected before `</head>` by `AppRegistry.injectIntoHead()`. The token blocks in `base.css` sit in `:where()`, so this block wins in either theme. `themeOverrides.css` is appended verbatim, and `headerIcon` is sugar for the `--header-icon` variable.
2. **The host**: `applyHostStyleVariables()` writes the variables the host passes (`--color-background-primary`, `--color-text-primary`, …) on the root at `ui/initialize` and on every `ui/notifications/host-context-changed`, and each token takes the host's value.
3. **The framework's palette** for the theme on the root: dark when `applyDocumentTheme()` sets `[data-theme='dark']`, or when the host sets no theme and `prefers-color-scheme` is dark; light otherwise.

The mapping is in `base.css`, one host variable per token, and the [apps record](../../adr/apps.md) states the precedence.

---

## 7. Build System

### Vite + Single-File HTML

Apps are built with Vite and `vite-plugin-singlefile`, which inlines all CSS and JavaScript into a single HTML file. This is required because MCP resources must be self-contained.

This build is framework-contributor-only: deployers never run it. The built HTML ships in the npm package, and deployer-authored custom apps are bundled in the deployer's own repo with whatever tool they like (see [section 10](#10-generic-vs-custom-apps)).

### Build Configuration

There is no per-app config map. `src/mcp/apps/vite.config.js` builds the one view `BUILD_TARGET` names, which only the build entry below sets, and maps it directly to a sibling app directory — every app ships its iframe entry at `<app>/ui/index.html` and bundles to `dist/<app>.html`:

```js file=src/configs.js
// src/mcp/apps/vite.config.js — no per-app config map
const target = process.env.BUILD_TARGET
// fails fast if BUILD_TARGET is not set: the views are built through build:all-apps
const targetRoot = path.resolve(import.meta.dirname, target, 'ui')
// fails fast if <target>/ui/index.html does not exist
const outFile = `${target}.html`
```

```ts file=src/configs.ts
// src/mcp/apps/vite.config.js — no per-app config map
const target = process.env.BUILD_TARGET
// fails fast if BUILD_TARGET is not set: the views are built through build:all-apps
const targetRoot = path.resolve(import.meta.dirname, target, 'ui')
// fails fast if <target>/ui/index.html does not exist
const outFile = `${target}.html`
```

Adding a new app to the build is a filesystem-only change: drop in `src/mcp/apps/<new-app>/ui/index.html` and it joins. Its name is then written in two more places, and a test holds them to the directory: `APP_VIEW_NAMES` in `src/mcp/apps/lib/app-view.ts`, and the one `appView('<new-app>')` call of its factory, which gives the factory both the bundle's loader and the `ui://` resource URI.

The views are TypeScript with no framework. Each `ui/index.html` names its `app.ts`, which Vite compiles as it bundles; type-checking is not the bundler's job but `npm run build:check`'s, which runs `tsc` over the views with `src/mcp/apps/tsconfig.json` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noEmit`, the DOM library and no Node types) after the server's own check. A view reads its tool result under the payload type derived from its tool's `outputSchema`, in `src/mcp/apps/app-payloads.ts`, and each handler writes its payload `satisfies` that type; the file's own doc says which parts of a result the schema states and which only an interface does.

### Build Command

```bash
npm run build:all-apps
```

This runs `src/mcp/apps/scripts/build-all.mjs`, which discovers every `src/mcp/apps/<name>/ui/index.html` and runs `BUILD_TARGET=<name> vite build -c src/mcp/apps/vite.config.js` for each (the first build cleans `dist/`, the rest run in parallel with `SKIP_CLEAN=1`). It is the one build entry. To iterate on a single bundle, name it after `--`: `npm run build:all-apps -- find-model-app` builds that view and leaves the other bundles as they are.

Output goes to `src/mcp/apps/dist/<app>.html` (git-tracked); `npm run build:full` copies the bundles into the published `dist/` tree.

### HTML Caching

At runtime, each app factory gets its `getHtml` from `appView(name)` (`src/mcp/apps/lib/app-view.ts`), which also gives it the view's resource URI, so the two cannot name different views. The loader is `bundledViewLoader(name)` (`src/mcp/apps/lib/html-loader.ts`), which hands `createHtmlLoader` the absolute path of `dist/<name>.html`; `createHtmlLoader`, exported from `@mcp-rune/mcp-rune/apps`, takes an absolute path or a `file:` URL, refuses a relative path, since it would be read against the process's working directory, and reads the file once, on its first call:

```js file=src/get-html.js
export function createHtmlLoader(file) {
  const htmlPath = file instanceof URL ? fileURLToPath(file) : file
  if (!path.isAbsolute(htmlPath)) {
    throw new Error(`createHtmlLoader: ${JSON.stringify(htmlPath)} is relative`)
  }
  let cached = null
  return () => {
    if (cached === null) cached = fs.readFileSync(htmlPath, 'utf-8')
    return cached
  }
}

export function bundledViewLoader(name) {
  return createHtmlLoader(path.join(DIST_DIR, `${name}.html`))
}
```

```ts file=src/get-html.ts
export function createHtmlLoader(file: string | URL): () => string {
  const htmlPath = file instanceof URL ? fileURLToPath(file) : file
  if (!path.isAbsolute(htmlPath)) {
    throw new Error(`createHtmlLoader: ${JSON.stringify(htmlPath)} is relative`)
  }
  let cached: string | null = null
  return () => {
    if (cached === null) cached = fs.readFileSync(htmlPath, 'utf-8')
    return cached
  }
}

export function bundledViewLoader(name: string): () => string {
  return createHtmlLoader(path.join(DIST_DIR, `${name}.html`))
}
```

The `AppRegistry` calls an app's `getHtml` once for each registration of the app, on the first `resources/read` of its view, injects the deployment's theme and kind renderers, and serves that page to every later caller until the app is registered again with `registerApp`, after which it calls it once more; a server built before that re-registration re-derives that app's view, and no other, on each read. A `getHtml` that answers differently per request or per tenant has its first answer served to everyone: what varies per request goes in the tool result the view reads, and a view per tenant takes an `AppRegistry` per tenant.

---

## 8. File Structure

<!-- illustration: mcp-apps-architecture#tree -->

```
src/mcp/apps/
├── lib/                               # Shared server-side helpers
│   ├── registry.ts                    # AppRegistry — tools, resources, theme/kind injection
│   ├── create-default-registry.ts     # createDefaultAppRegistry() — 7 default apps + boot validation
│   ├── create-model-form-app.ts       # Factory for new_model_app + edit_model_app
│   ├── bind-app-form.ts               # bindAppForm() — form ⊕ model merge, convention-aware
│   ├── app-form-schema.ts             # generateAppFormSchema() — pure function
│   ├── app-form-helpers.ts            # resolveAssociationOptions(), defaults helpers
│   ├── list-schema.ts                 # generateListSchema() — pure function
│   ├── detail-schema.ts               # generateDetailSchema() — pure function
│   ├── base-app-form.ts               # BaseAppForm — deployer form base class
│   ├── synthesize-form-class.ts       # Default form when formClasses omits a model
│   ├── app-view.ts                    # appView(name) — a view's bundle loader and resource URI
│   ├── html-loader.ts                 # createHtmlLoader() — cached dist/<app>.html reads
│   ├── selection-store.ts / selection-tools.ts
│   └── …                              # validators, data stores, formatters, entities
│
├── new-model-app/                     # New-record form (no index.ts — built by
│   └── ui/                            #   lib/create-model-form-app.ts)
│       ├── index.html
│       └── app.ts                     # Thin shim → shared/model-form/main.ts
│
├── edit-model-app/                    # Edit-record form (same shim pattern)
│   └── ui/
│
├── find-model-app/                    # Browseable table + query + filter popover
│   ├── index.ts                       # Server factory
│   └── ui/
│
├── show-model-app/                    # Record detail cards
│   ├── index.ts
│   └── ui/
│
├── pick-model-app/                    # Type-ahead picker
│   ├── index.ts
│   └── ui/
│
├── multi-pick-model-app/              # Browse-and-select picker
│   ├── index.ts
│   └── ui/
│
├── view-selection-app/                # Inspect + manage the selection store
│   ├── index.ts
│   └── ui/
│
├── workflow-panel-app/                # Opt-in workflow launcher (panel + data tool)
│   ├── index.ts
│   └── ui/
│
├── shared/                            # Cross-app iframe code, TypeScript with no framework
│   ├── apps-client.ts                 # The one import of the Apps client; createApp()
│   ├── app-init.ts                    # connect + host-context bootstrap, readToolResult()
│   ├── base.css                       # Tokenized light/dark theme
│   ├── helpers.ts
│   ├── kind-renderers.ts / .runtime.ts
│   ├── filter-chips.ts / filter-popover.ts
│   ├── selection.ts                   # Table selection + storing a selection
│   ├── record-table.ts                # The table of find + view-selection
│   ├── result-list.ts / .css          # The result rows of pick + multi-pick
│   └── model-form/                    # Shared form UI consumed by new + edit
│       ├── main.ts                    # initModelFormApp() — bulk of form code
│       └── styles.css
│
├── app-payloads.ts                    # What each app result carries: schema + view type
├── tsconfig.json                      # The views' own type-check (strict, DOM, noEmit)
├── scripts/build-all.mjs              # The one build entry: every <app>/ui/index.html
├── vite.config.js                     # BUILD_TARGET=<app> → dist/<app>.html
└── dist/                              # Built single-file HTML (git-tracked)
    ├── new-model-app.html
    ├── edit-model-app.html
    ├── find-model-app.html
    ├── show-model-app.html
    ├── pick-model-app.html
    ├── multi-pick-model-app.html
    ├── view-selection-app.html
    └── workflow-panel-app.html
```

---

## 9. App Definition Contract

Every app (generic or custom) is a plain object satisfying `AppDefinition` (`src/mcp/apps/lib/registry.ts`). Only `name` and `description` are required:

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Human-readable app name (used when registering the resource) |
| `description` | `string` | Yes | App description for resource listing |
| `resourceUri` | `string` | No | MCP resource URI (e.g., `ui://bookshelf/...`); omit for data-only tools with no iframe |
| `toolName` | `string` | No | MCP tool name (e.g., `new_model_app`); required for `registerApp` and for the tool to register |
| `needsAuth` | `boolean` | No | When true, the handler context gains `dataLayer` + `analysisLayer` from the server's `ToolRegistry`, built per call from the session token |
| `requiredScopes` | `string[]` | No | OAuth scopes a token must hold to call the tool, enforced by `HttpServer` when its `scopes` option names this registry; default none |
| `visibility` | `AppVisibility[]` (`'model' \| 'app'`) | No | `_meta.ui.visibility`; defaults to `['model', 'app']` — `['app']` hides the tool from the LLM, and a host known not to render views does not see it in `tools/list`, though a call to it is still served |
| `listedWithoutViews` | `boolean` | No | `false` for an app that exists only to collect input in a view (a picker, a form): not listed to a host known not to render views, though a call to it is still served; default listed |
| `ui` | `AppResourcePolicy` | No | What the view declares to the host on its `resources/read` content item (`_meta.ui`): `csp` (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`), `permissions`, `prefersBorder`, `domain`. Apps sharing a `resourceUri` share one policy: start-up validation in `createServer` refuses apps on the same view that declare different `ui`, naming both apps and the view (`validate: 'warn'` logs it instead); the same `ui` on each, or `ui` on one of them only, is accepted |
| `searchGroups` | `string[]` | No | Names of the search groups the tool searches through `dataLayer.groupSearchNormalized`; start-up validation in `createServer` refuses a configuration whose `ToolRegistry` `searchGroups` does not route each one, naming the group |
| `toolDescription` | `string` | No | Tool description for the LLM |
| `toolDescriptionWithoutViews` | `string` | No | The description listed to a host known not to render views, for an app whose `toolDescription` describes its view; defaults to `toolDescription` |
| `toolInputSchema` | `Object` | No | Zod raw shape for tool parameters |
| `annotations` | `Object` | No | Tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) |
| `handleToolCall` | `Function` | No | `(args, context) → Promise<{ content: [...] }>` |
| `getHtml` | `Function` | No | `() → string` — returns single-file HTML for the resource; called once per registry for each registration of the app, on the first read of the view, and served as it answered from then on; a server built before the app is registered again calls the earlier app's `getHtml` on each read of that view only |

The `context` passed to `handleToolCall` always carries `modelLayer` and `formSubmitMode`, plus `dataLayer` and `analysisLayer` for an app declaring `needsAuth: true` (built by the `ToolRegistry`; an app call fails when it cannot be built), the registry's `selectionStore` and the caller's `principal`, which partitions it, a `formDataStore` through `extraContext` when the center-of-control extension is applied, `rendersViews` (`true`, `false`, or absent when the host did not say), and any `extraContext` contributed by extensions. It never carries a raw API client.

---

## 10. Generic vs Custom Apps

### When to Use Generic

The schema-driven generic apps handle any model that has `attributes` — the form class is synthesized when you don't supply one. Adding a new model requires **zero new HTML** — just a `createDefaultAppRegistry` entry.

Use generic for:

- Standard CRUD model forms
- Simple list/browse views
- Record detail views
- Any model with standard field types

### When to Use Custom

Build a custom app when:

- Unique layout or multi-step wizard
- Non-CRUD workflow (import, dashboard, visualization)
- Conditional fields or complex interactions
- Domain-specific rendering not covered by field types

### Creating a Custom App

Custom apps live in the deployer's repo, not the framework's — you bring your own bundle and register it:

1. Build a **single-file HTML bundle** with your own tooling (any bundler works; everything must be inlined — MCP resources are self-contained)
2. Define a plain `AppDefinition` object: `name`, `description`, `toolName`, `resourceUri: 'ui://bookshelf/my-app'`, `toolInputSchema`, `handleToolCall`, and a `getHtml` that returns your bundle
3. Register it on the registry returned by `createDefaultAppRegistry`: `appRegistry.registerApp(myApp)`

Framework contributors adding a default app instead drop `src/mcp/apps/<name>/ui/index.html` (plus an `index.ts` factory) into the framework repo — `npm run build:all-apps` discovers it with no vite-config changes.

---

## 11. Search System Integration

The search view app works alongside the search tool system:

### Discovery Flow

```
1. LLM calls list_models
   → Response includes filterable_search: { available: true, filter_count: N, hint }
   → LLM now knows which models support search-backed filtering

2. LLM calls get_filters_guide({ model })        [strategy category, no auth]
   → Returns filter reference: types, enum values, date_range format, examples

3. LLM calls search_records({ model, filters })   [crud category, auth required]
   → Returns JSON results for LLM processing
   → Usage rule hints: "call find_model_app to display visually"

4. LLM calls find_model_app({ model, filters })  [app tool, auth required]
   → Renders visual table with filter popover + chips in the host
```

### Tool Precedence

- `search_records` is the **preferred** tool for models with `filterable_search`
- `find_records` usage rules direct LLM to prefer `search_records` for filterable models
- `find_records` remains the tool for ID lookups and simple text search on non-filterable models

### How `find_model_app` routes searches

`find_model_app` is the single browseable surface for every model. The handler makes one call:

```ts file=src/result.ts
const result = await dataLayer.searchNormalized(model, query, filters, { page, perPage })
```

```js file=src/result.js
const result = await dataLayer.searchNormalized(model, query, filters, { page, perPage })
```

The `SearchEnabledDataLayer` decorator (composed by `ToolRegistry.createDataLayer`, whose data layer the apps receive) picks the right backend:

| Model shape | Routing |
| --- | --- |
| Called with a non-empty text `query`, or declares `query` in `extensions['search']` | POST to the model's search endpoint |
| `api.standalone === false` (nested) | Routed through search to avoid a top-level list call |
| Plain model, no query, just filters | Plain `listNormalized` — GET on the model endpoint |

The app handler never branches on model shape; the seam does it.

---

## 12. Adding a New Model to Apps

### Step 1: Model Configuration

Ensure the model has `attributes`, `endpoint`, and optionally `associations`:

```js file=src/project.js
export class Project extends BaseModel {
  static api = { endpoint: 'projects' }
  static associations = {
    belongsTo: { category: { rel: 'category', target_model: 'category' } }
  }
  static attributes = {
    name: { type: 'string', required: true, label: 'Name' },
    status: { type: 'enum', enumValues: ['planning', 'active'], default: 'planning' },
    category_id: { type: 'integer', label: 'Category' }
  }
}
```

```ts file=src/project.ts
export class Project extends BaseModel {
  static api = { endpoint: 'projects' }
  static associations = {
    belongsTo: { category: { rel: 'category', target_model: 'category' } }
  }
  static attributes = {
    name: { type: 'string', required: true, label: 'Name' },
    status: { type: 'enum', enumValues: ['planning', 'active'], default: 'planning' },
    category_id: { type: 'integer', label: 'Category' }
  }
}
```

### Step 2: Form and Prompt Configuration (Optional)

Both are optional. Without a form class, the registry synthesizes one from the model's prompt-visible attributes; supply a `BaseAppForm` subclass only when you want to control which fields render and how they group. A prompt class contributes form defaults via `getDefaultFormState()` (and detail-view field ordering via `fieldGroups`):

```js file=src/prompts/project-prompt.js
import { BaseAppForm } from '@mcp-rune/mcp-rune/apps'
import { BasePrompt } from '@mcp-rune/mcp-rune/prompts'

export class ProjectForm extends BaseAppForm {
  static fields = ['name', 'status', 'category_id']
  static fieldsets = {
    identity: { title: 'Project Identity', fields: ['name', 'status', 'category_id'] }
  }
}

export class ProjectPrompt extends BasePrompt {
  getDefaultFormState() {
    return { name: '', status: 'planning', category_id: null }
  }
}
```

```ts file=src/prompts/project-prompt.ts
import { BaseAppForm } from '@mcp-rune/mcp-rune/apps'
import { BasePrompt } from '@mcp-rune/mcp-rune/prompts'

export class ProjectForm extends BaseAppForm {
  static fields = ['name', 'status', 'category_id']
  static fieldsets = {
    identity: { title: 'Project Identity', fields: ['name', 'status', 'category_id'] }
  }
}

export class ProjectPrompt extends BasePrompt {
  getDefaultFormState() {
    return { name: '', status: 'planning', category_id: null }
  }
}
```

### Step 3: Register in App Registry

One `modelClasses` entry in `createDefaultAppRegistry` is the whole registration:

```js file=examples/mcp-apps-architecture-12.js
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

import { Project } from '../models/project.js'
import { ProjectForm, ProjectPrompt } from '../prompts/project-prompt.js'

const appRegistry = createDefaultAppRegistry({
  modelClasses: { book: Book, project: Project }, // ← the one required entry
  formClasses: { project: ProjectForm }, // optional — synthesized when omitted
  promptClasses: { project: ProjectPrompt }, // optional — form defaults
  namespace: 'bookshelf'
})
// find_model_app routing is derived automatically: models with filters declared
// via `searchConfig({ filters: ... })` in their `extensions['search']` slice get
// the Filters popover; models declaring `query` honor text search.
```

```ts file=examples/mcp-apps-architecture-12.ts
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'

import { Project } from '../models/project.js'
import { ProjectForm, ProjectPrompt } from '../prompts/project-prompt.js'

const appRegistry = createDefaultAppRegistry({
  modelClasses: { book: Book, project: Project }, // ← the one required entry
  formClasses: { project: ProjectForm }, // optional — synthesized when omitted
  promptClasses: { project: ProjectPrompt }, // optional — form defaults
  namespace: 'bookshelf'
})
// find_model_app routing is derived automatically: models with filters declared
// via `searchConfig({ filters: ... })` in their `extensions['search']` slice get
// the Filters popover; models declaring `query` honor text search.
```

### Step 4: There Is No Build Step

That's it — the seven generic apps ship prebuilt in the npm package, so all of them (create, update, find, detail, pickers, selection) now work with the new model. Zero new HTML. Boot validation runs inside `createDefaultAppRegistry`, so a typo'd form field, an unknown attribute kind, or an enum without values fails at server start with a formatted report — not at request time.

---

## 13. Dependencies

| Package | Purpose |
| --- | --- |
| `@modelcontextprotocol/ext-apps` | MCP Apps protocol: the `App` class in the views, created through `createApp` in `src/mcp/apps/shared/apps-client.ts`; the app tool and resource registration on the server, through `src/mcp/protocol/index.ts` |
| `@modelcontextprotocol/server`, `@modelcontextprotocol/node` | Core MCP protocol (the server, its transports, the wire types), imported only through `src/mcp/protocol/index.ts` |
| `vite` | Build tool for single-file HTML (framework build only) |
| `vite-plugin-singlefile` | Inlines CSS/JS into single HTML (framework build only) |
| `zod` | Input schema validation |

Exact versions live in the root `package.json` — the table above tracks purpose, not pins.

---

## 14. Design Decisions

### MCP Server as Source of Truth

The MCP server owns all metadata — field kinds, validations, grouping, labels, filter definitions. The backend API provides data, not structure. This keeps the MCP server decoupled from the backend's internal implementation.

### Schema-Driven Rendering

One generic renderer handles all model forms, lists, and details. Adding a new model requires zero UI code. This eliminates per-model maintenance burden and ensures consistent UX.

### Single-File HTML Bundles

MCP resources must be self-contained. Vite + singlefile plugin inlines all CSS and JS into one HTML file, so a bundled view loads nothing from the network.

### A Declared Policy for Every View

A host enforces the content security policy a view's resource declares and blocks every origin it does not name; without one it applies the MCP Apps default, which allows no network request and no font from anywhere. Each bundled app declares `ui: { prefersBorder: true }` and no CSP domains, since it loads nothing, and asks for a border because hosts' defaults differ. The registry serves the policy as `_meta.ui` on the `resources/read` content item, where every host reads it. A test reads each built bundle with the policy its resource declares and fails on an origin the policy does not cover among those it can read without running the view: a `link`, `script`, `img` or `iframe` origin, a CSS `url()` or `@import` in the served markup, and, in the view's sources, the address given to `fetch`, `WebSocket`, `EventSource`, `sendBeacon` or an XMLHttpRequest, a `.src` assignment, or an absolute address in a string's `url(…)` or `src="…"`. An address assembled at run time from a variable is outside what it reads, so a view declares every origin it loads from whether the test sees it or not. `domain` is passed through as given, since each host sets its format ([the apps record](../../adr/apps.md)).

Fonts are inherited, never loaded: `--font-sans` and `--font-mono` in `shared/base.css` fall back to the platform's system stacks, and a host that passes its own font variables sets them on the root, so its font wins.

### Lazy Association Resolution

Association options (locations, tags) are fetched when the form opens, not at schema time. This ensures options are fresh, user-scoped, and the schema generator stays pure.

### Unified Find Surface

A single `find_model_app` handles every browseable scenario — plain list, text query, structured filter, or both — across every registered model. Routing decisions (search endpoint vs. plain list vs. nested fallback) live inside the `SearchEnabledDataLayer` decorator, not the app handler. The user always lands on the same UI with an optional `query` input and the Filters popover.

### Separate Selection-Management Surface

`view_selection_app` is a dedicated surface for inspecting and pruning the caller's stored selections. Picker apps (`find_model_app`, `pick_model_app`, `multi_pick_model_app`) write to the store; `view_selection_app` is the read/manage view. Keeping them separate means the selection store has one canonical visualization without overloading the picker UIs.

## 15. Tool Response Pattern: UI Data vs LLM Context

An MCP App tool's result has two channels ([the apps record](../../adr/apps.md)): `content` is what the host shows the model, and `structuredContent` is what it hands the view. Every app tool whose result a view renders declares an `outputSchema` and puts the view's data in `structuredContent`, with a short summary first in `content`, so the model is not handed the records, the schema and the form options the user already sees.

| Channel             | Audience  | Content                                           |
| ------------------- | --------- | ------------------------------------------------- |
| `content`           | the model | the summary: count, status, interaction hints     |
| `structuredContent` | the view  | the payload: schema, records, pagination, options |

```js file=examples/mcp-apps-architecture-14.js
return {
  content: [{ type: 'text', text: summary }],
  // The summary again, for a host that shows the model structuredContent in place of content
  structuredContent: { schema, records, pagination, summary }
}
```

```ts file=examples/mcp-apps-architecture-14.ts
return {
  content: [{ type: 'text', text: summary }],
  // The summary again, for a host that shows the model structuredContent in place of content
  structuredContent: { schema, records, pagination, summary }
}
```

The `summary` is declared in the output schema by `withSummary` (`format-summary.ts`). A find result carries the schema and filter definitions once per result, so again on every page the view fetches, and the view sends the columns it was opened with on each of those calls.

A view reads `structuredContent`, and the JSON in the first text block when there is none, as a stored conversation or a server older than this shape sends it; the bundled views do both through `readToolResult` in `shared/app-init.ts`. The reverse does not hold: a host's cached copy of an earlier view cannot read a new result until the host fetches the view again.

```js file=src/data.js
const data =
  result.structuredContent ?? JSON.parse(result.content.find((c) => c.type === 'text').text)
```

```ts file=src/data.ts
const data =
  result.structuredContent ?? JSON.parse(result.content.find((c) => c.type === 'text').text)
```

A host known not to render views has no view to hand `structuredContent` to, and may not show it to the model: the registry lists it each such tool without its `outputSchema`, and returns the payload as JSON text first in `content`, then the summary, so the model reads the records itself, whole unless `columns` were asked for. A host that renders views, or whose support is unknown, gets the two channels, with records narrowed to the columns the view shows.

Every error path of an app tool returns `isError: true`: the SDK checks a complete result against the declared `outputSchema`, and answers one without the structured content it declares with its own validation error, not the app's reason.

### The workflow panel

`workflow_panel_app` returns its workflows in `structuredContent`, so the panel renders its cards from the result the host hands it, with no call back to the server. Its data tool, `workflow_panel_app_data` (`visibility: ['app']`), stays for one release: a host that cached the earlier view calls it at connect time, and the panel calls it when a result carries no workflows.

```js file=examples/mcp-apps-architecture-16.js
const panelApp = {
  toolName: 'workflow_panel_app',
  resourceUri: `ui://${namespace}/workflow-panel-app`,
  outputSchema: { type: 'object', properties: { workflows: { type: 'array' } } },
  handleToolCall() {
    return Promise.resolve({
      content: [
        { type: 'text', text: `Workflow panel displayed with ${workflows.length} workflows.` }
      ],
      structuredContent: { workflows }
    })
  },
  getHtml
}
```

```ts file=examples/mcp-apps-architecture-16.ts
const panelApp = {
  toolName: 'workflow_panel_app',
  resourceUri: `ui://${namespace}/workflow-panel-app`,
  outputSchema: { type: 'object', properties: { workflows: { type: 'array' } } },
  handleToolCall() {
    return Promise.resolve({
      content: [
        { type: 'text', text: `Workflow panel displayed with ${workflows.length} workflows.` }
      ],
      structuredContent: { workflows }
    })
  },
  getHtml
}
```

### Summary Block Guidelines

- State the count or summary of what was displayed
- Word it for what the host renders: `formatAppSummary` (exported from `@mcp-rune/mcp-rune/apps`) takes the handler context's `rendersViews` and tells the model the user can see the records only when it is `true`, to present them when it is `false`, and that they may not have been shown when it is absent ([the apps record](../../adr/apps.md))
- Include "Do not repeat or summarize the data" only where the host renders views, to prevent the LLM from echoing JSON
- Mention interactive capabilities (selection, card clicks, pagination)
- Keep to 1-3 sentences — the goal is minimal LLM context overhead

### What each app tells the model

| App | `content`, for a host that renders views or may |
| --- | --- |
| `find_model_app` | record count, filter and query summary, the ids |
| `show_model_app` | record count and the ids |
| `view_selection_app` | how many of how many records it lists, the first 20 ids, `get_selection` for every id, and why any record could not be read |
| `pick_model_app` / `multi_pick_model_app` | what was searched, and that the user picks in the view |
| `new_model_app` / `edit_model_app` | that the form is open and the user submits it there |
| `workflow_panel_app` | the workflow count |
