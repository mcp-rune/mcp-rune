> **Customization:** register your `AppDefinition` with `registerApp` on the registry `createDefaultAppRegistry` returns, or in the array passed to `new AppRegistry(apps)`. Your app receives `context.dataLayer` (the projection-layer seam), the one the server's `ToolRegistry` builds. For the wiring/sandbox internals, see [Apps architecture](../05-apps/mcp-apps-arch.md).

# Writing a Custom MCP App

mcp-rune ships seven **MCP App tools** — interactive iframe widgets the LLM can summon: `new_model_app`, `edit_model_app`, `find_model_app`, `show_model_app`, `pick_model_app`, `multi_pick_model_app`, `view_selection_app`. They share infrastructure: the [kind taxonomy](../02-the-model/attributes-and-kinds.md) from `src/mcp/models/kinds/`, the renderer registry from `apps/shared/kind-renderers.ts`, the form-schema generator, the selection store, theming.

> **Projection-layer rule.** App handlers consume only the `DataLayer` interface — `context.dataLayer` is the single data-access seam. Handlers never receive `searchClient`, `apiClient`, or any concrete adapter. See [The Projection-Layer Rule](../06-the-three-layers-up-close/data-layer.md#the-projection-layer-rule).

You write a **custom app** when the seven don't fit. Examples:

- A read-only dashboard that aggregates several models into a single view.
- A bulk-edit grid with cell-level validation.
- A specialized picker for a domain object (e.g. a calendar for a `booking` model).
- A printable artifact (invoice, certificate) the user can trigger from the chat.

This guide covers the `AppDefinition` shape, the three categories of app, the self-contained page every app serves, how to build it with Vite, and how it reuses the kind taxonomy.

For the protocol-level deep dive — how iframe communication works, message ordering, the `@modelcontextprotocol/ext-apps` SDK — see [MCP Apps Architecture](../05-apps/mcp-apps-arch.md). For the user-facing introduction, see [MCP Apps Guide](../05-apps/mcp-apps-arch.md).

## Table of Contents

- [`AppDefinition` Shape](#appdefinition-shape)
- [Three Categories of App](#three-categories-of-app)
- [Anatomy of a Framework App](#anatomy-of-a-framework-app)
- [Single-File Custom App](#single-file-custom-app)
- [Vite-Bundled Custom App](#vite-bundled-custom-app)
- [Reusing the Kind Taxonomy](#reusing-the-kind-taxonomy)
- [Wiring Into the Registry](#wiring-into-the-registry)
- [Testing a Custom App](#testing-a-custom-app)

## `AppDefinition` Shape

```ts file=src/app-definition.ts
import type { AppDefinition, AppToolContext } from '@mcp-rune/mcp-rune/apps'

type AppVisibility = 'model' | 'app'

interface AppDefinition {
  name: string // unique identifier
  description: string // shown to the LLM
  resourceUri?: string // ui://<namespace>/<app> where the iframe HTML lives; any other scheme is refused
  toolName?: string // MCP tool that opens the app
  toolDescription?: string
  toolInputSchema?: Record<string, unknown> // Zod-flavored input schema
  needsAuth?: boolean // requires an authenticated request
  visibility?: AppVisibility[] // who the tool is for; default ['model', 'app']
  searchGroups?: string[] // search groups the handler searches; the ToolRegistry must route each
  annotations?: {
    // MCP tool annotations
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
  handleToolCall?(args: Record<string, unknown>, context: AppToolContext): Promise<ToolResult> // server-side handler
  getHtml?(): string // HTML for the iframe
}
```

```js file=src/app-definition.js
/**
 * Full shape of an MCP App. Every field is optional except `name` and
 * `description`; what you populate determines the app's category
 * (pure UI / tool-backed / resource + tool).
 *
 * @typedef {Object} AppAnnotations
 * @property {boolean} [readOnlyHint]
 * @property {boolean} [destructiveHint]
 * @property {boolean} [idempotentHint]
 * @property {boolean} [openWorldHint]
 *
 * @typedef {Object} AppDefinition
 * @property {string} name              unique identifier
 * @property {string} description       shown to the LLM
 * @property {string} [resourceUri]     `ui://<namespace>/<app>` where the iframe HTML lives; any other scheme is refused
 * @property {string} [toolName]        MCP tool that opens the app
 * @property {string} [toolDescription]
 * @property {Object} [toolInputSchema] Zod-flavored input schema
 * @property {boolean} [needsAuth]      requires an authenticated request
 * @property {Array<'model' | 'app'>} [visibility] who the tool is for; default ['model', 'app']
 * @property {string[]} [searchGroups]  search groups the handler searches; the ToolRegistry must route each
 * @property {AppAnnotations} [annotations]
 * @property {(args: Object, context: AppToolContext) => Promise<ToolResult>} [handleToolCall]
 * @property {() => string} [getHtml]   HTML for the iframe
 */
```

Every field is optional except `name` and `description`. What you populate determines which category your app falls into.

`context` is an `AppToolContext`, exported from `@mcp-rune/mcp-rune/apps`: the `dataLayer` an app with `needsAuth: true` gets, `rendersViews`, `principal`, the `selectionStore` and `formDataStore`, `formSubmitMode`, `modelLayer` and `analysisLayer`, and any value a tool-flow extension provides under its own key. Every field may be absent, so a handler checks for what it reads. `visibility: ['app']` keeps a tool out of the model's list where the host renders views; a call to it is served whatever the request declares, since a host may leave the Apps extension off a call it proxies for a view. Declare `annotations` truthfully: a tool that stores or changes anything is `readOnlyHint: false`, and one with no hints is listed with the MCP defaults, not read-only and destructive. Give it a `title` too, or the host shows its `name`.

A handler that searches a group through `context.dataLayer.groupSearchNormalized` names that group in `searchGroups`. The group is routed by the `ToolRegistry`'s `searchGroups`, so declare it there; start-up validation in `createServer` checks every group an app names against them and refuses the configuration, naming the group, when one is missing.

The three categories form a simple decision tree:

<!-- illustration: custom-app#decide -->

```
                    What does your app need?
                            │
   ┌────────────────────────┼────────────────────────┐
   │                        │                        │
   ▼                        ▼                        ▼
 Static HTML only      Server logic only      Server logic + UI
 (self-contained)      (no iframe)            (the standard widget)
   │                        │                        │
   ▼                        ▼                        ▼
 ┌───────────┐         ┌───────────┐          ┌────────────┐
 │  Pure UI  │         │  Tool-    │          │ Resource + │
 │           │         │  backed   │          │   tool     │
 ├───────────┤         ├───────────┤          ├────────────┤
 │ getHtml   │         │ toolName  │          │ getHtml +  │
 │ +         │         │ +         │          │ resourceUri│
 │ resource  │         │ tool-     │          │ +          │
 │ Uri       │         │ Input-    │          │ toolName + │
 │           │         │ Schema +  │          │ schema +   │
 │           │         │ handle-   │          │ handle-    │
 │           │         │ ToolCall  │          │ ToolCall   │
 └───────────┘         └───────────┘          └────────────┘
```

Almost every framework-shipped app is **resource + tool**: the LLM calls the tool, the handler fetches data, and the response points the iframe at a `ui://` resource the host then loads.

## Three Categories of App

| Category | Populates | Use when |
| --- | --- | --- |
| **Pure UI** | `getHtml`, `resourceUri` | The app is static or self-contained — no server-side work. |
| **Tool-backed** | `toolName`, `toolInputSchema`, `handleToolCall` | A tool the LLM calls (with no iframe), e.g. `get_field_suggestions`. |
| **Resource + tool** | All of the above | The standard interactive widget pattern — LLM calls the tool with arguments, server returns metadata pointing the iframe to the resource. |

The shipped apps are almost all category three. `show-model-app`, for instance: the LLM calls `show_model_app(model, ids)`, the handler fetches records and returns a `ToolResult` with `_meta` referencing the `ui://bookshelf/show-model-app` resource; the host loads the HTML, the iframe receives the data via postMessage and renders.

## Anatomy of a Framework App

Take `show-model-app`:

<!-- illustration: custom-app#anatomy -->

```
src/mcp/apps/
├── show-model-app/
│   ├── index.ts              ← server-side AppDefinition factory + handleToolCall
│   └── ui/                   ← iframe source (HTML + app.ts + styles)
│       ├── app.ts
│       ├── index.html
│       └── styles.css
└── dist/
    └── show-model-app.html   ← single-file iframe bundle (Vite output)
```

The server file (`show-model-app/index.ts`):

```ts file=examples/show-model-app-shape.ts
// A faithful sketch of the shipped show-model-app's handler. The data the
// iframe renders travels in `structuredContent`, of the shape `outputSchema`
// declares; the summary, worded for whether the host renders views, is `content`.
export function createShowModelApp(opts: {
  modelClasses: Record<string, AppModelClass>
  namespace: string
}): AppDefinition {
  return {
    name: 'Show Record',
    description: 'Read-only detail cards for viewing one or more records',
    resourceUri: `ui://${opts.namespace}/show-model-app`,
    toolName: 'show_model_app',
    toolDescription: 'Open the show-model-app viewer with the given IDs.',
    toolInputSchema: { model: z.enum(modelNames), ids: z.array(z.string()).optional() },
    outputSchema: SHOW_OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true },
    getHtml: () => loadHtml(),
    needsAuth: true,
    async handleToolCall(args, context) {
      const records = await fetchRecords(context.dataLayer, args.model, args.ids)
      const schema = generateDetailSchema(opts.modelClasses[args.model])
      const summary = formatAppSummary({
        toolName: 'show_model_app',
        count: records.length,
        ids: extractIds(records),
        rendersViews: context.rendersViews
      })
      return {
        // The model reads this summary, which says whether the user saw the cards.
        content: [{ type: 'text', text: summary }],
        // The iframe consumes this payload via the host message.
        structuredContent: { schema, records },
        // Marks the payload transient, only where the host renders views.
        ...appResponseMeta(summary, context.rendersViews)
      }
    }
  }
}
```

```js file=examples/show-model-app-shape.js
export function createShowModelApp(opts) {
  return {
    name: 'Show Record',
    description: 'Read-only detail cards for viewing one or more records',
    resourceUri: `ui://${opts.namespace}/show-model-app`,
    toolName: 'show_model_app',
    toolDescription: 'Open the show-model-app viewer with the given IDs.',
    toolInputSchema: { model: z.enum(modelNames), ids: z.array(z.string()).optional() },
    outputSchema: SHOW_OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true },
    getHtml: () => loadHtml(),
    needsAuth: true,
    async handleToolCall(args, context) {
      const records = await fetchRecords(context.dataLayer, args.model, args.ids)
      const schema = generateDetailSchema(opts.modelClasses[args.model])
      const summary = formatAppSummary({
        toolName: 'show_model_app',
        count: records.length,
        ids: extractIds(records),
        rendersViews: context.rendersViews
      })
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: { schema, records },
        ...appResponseMeta(summary, context.rendersViews)
      }
    }
  }
}
```

The handler fetches data, ships `{ schema, records }` in `structuredContent` (the channel the iframe reads, of the shape its `outputSchema` declares), and a short summary from `formatAppSummary` in `content`, which the host shows the model; a host known not to render views is listed the tool without its `outputSchema` and gets the payload as JSON text before the summary ([the apps record](../../adr/apps.md)); `appResponseMeta(summary, context.rendersViews)` marks the payload transient only for a host that renders views, so a harness may drop it from the model's context only where the cards show it. All three are exported from `@mcp-rune/mcp-rune/apps`. The summary says what is true for the host: where it renders views, the cards already display the records, so the model does not re-narrate them; where it does not, the model presents them from the payload; where that is unknown, the model gives the count and the ids.

The iframe (`show-model-app/ui/app.ts`) reads the records out of the host message through `readToolResult`, which takes `structuredContent` and falls back to the JSON in `content`, walks the schema, calls `renderCellValue(value, field)` from `apps/shared/kind-renderers.ts` for each field, and appends nodes to the DOM. Kind-aware rendering, theming, and selection state are inherited automatically.

> The custom booking-calendar example below uses its own `_meta['mcp-rune/payload']` key to pass data to a hand-authored iframe. That's a valid deployer choice — `_meta` is a free-form envelope reaching the iframe via `ontoolresult` — but note it differs from how the framework's own apps ship data (the payload in `structuredContent`, the summary in `content`). Pick one channel and use it consistently.

## Single-File Custom App

An app's page is one self-contained HTML document. The host loads it in a sandboxed iframe whose Content Security Policy refuses scripts, styles and fonts from other origins unless the app's resource declares those origins in its `ui.csp`, which an app declares on its definition and the bundled apps leave empty. A page that imports the Apps SDK from a CDN therefore never connects to its host: the SDK, your code and your styles all go inline. You write the page as ordinary modules and let a bundler inline them, as the [next section](#vite-bundled-custom-app) shows.

The server side is the `AppDefinition`. `getHtml` returns the built page:

```ts file=src/apps/create-booking-calendar-app.ts
// your-server/apps/booking-calendar.ts
import { z } from 'zod'
import type { AppDefinition } from '@mcp-rune/mcp-rune/apps'

import { loadHtml } from './load-html.js'

export function createBookingCalendarApp(): AppDefinition {
  return {
    name: 'booking_calendar',
    description: 'Display a monthly calendar of bookings.',
    resourceUri: 'ui://bookshelf/booking-calendar',
    toolName: 'show_booking_calendar',
    toolDescription: 'Open the calendar for a given month.',
    toolInputSchema: { month: z.string().regex(/^\d{4}-\d{2}$/) },
    annotations: { readOnlyHint: true },
    needsAuth: true,
    getHtml: loadHtml,
    async handleToolCall(args, context) {
      const month = (args as { month: string }).month
      // needsAuth: true is what hands the call its data layer.
      const { records } = await context.dataLayer!.listNormalized('booking', { month })
      return {
        content: [{ type: 'text', text: `Loaded ${records.length} bookings for ${month}` }],
        _meta: { 'mcp-rune/payload': { records, month } }
      }
    }
  }
}
```

```js file=src/apps/create-booking-calendar-app.js
// your-server/apps/booking-calendar.js
import { z } from 'zod'
import { loadHtml } from './load-html.js'
export function createBookingCalendarApp() {
  return {
    name: 'booking_calendar',
    description: 'Display a monthly calendar of bookings.',
    resourceUri: 'ui://bookshelf/booking-calendar',
    toolName: 'show_booking_calendar',
    toolDescription: 'Open the calendar for a given month.',
    toolInputSchema: { month: z.string().regex(/^\d{4}-\d{2}$/) },
    annotations: { readOnlyHint: true },
    needsAuth: true,
    getHtml: loadHtml,
    async handleToolCall(args, context) {
      const month = args.month
      const { records } = await context.dataLayer.listNormalized('booking', { month })
      return {
        content: [{ type: 'text', text: `Loaded ${records.length} bookings for ${month}` }],
        _meta: { 'mcp-rune/payload': { records, month } }
      }
    }
  }
}
```

`context.dataLayer` is the `DataLayer` the server's `ToolRegistry` builds for each call, handed to every app that declares `needsAuth: true`; the app registry needs no data-access configuration of its own.

The page imports the SDK as a package, which the bundler inlines:

```js file=src/apps/booking-calendar-ui/app.js
// your-server/apps/booking-calendar-ui/app.js
import { App } from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'Bookings', version: '1.0.0' })
app.ontoolresult = (result) => {
  const payload = result._meta?.['mcp-rune/payload']
  document.getElementById('grid').textContent =
    'Month: ' + payload.month + ' — ' + payload.records.length + ' bookings'
}
await app.connect()
```

```ts file=src/apps/booking-calendar-ui/app.ts
// your-server/apps/booking-calendar-ui/app.ts
import { App } from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'Bookings', version: '1.0.0' })
app.ontoolresult = (result) => {
  const payload = result._meta?.['mcp-rune/payload'] as { month: string; records: unknown[] }
  document.getElementById('grid')!.textContent =
    'Month: ' + payload.month + ' — ' + payload.records.length + ' bookings'
}
await app.connect()
```

Before serving the page, `AppRegistry.injectIntoHead` adds the deployment's theme overrides (`themeOverrides`, `headerIcon`) as a `<style>` block and its kind render hints (`kinds`) as a `<script>` block. Good enough for read-only views, dashboards, and printable artifacts.

The `_meta` envelope is your communication channel from server to iframe — anything you put in `'mcp-rune/payload'` (or your own key) reaches the iframe via the `ontoolresult` handler on the `App` instance (`result._meta`).

## Vite-Bundled Custom App

For end-to-end references, mcp-rune's own `src/mcp/apps/*/ui/app.ts` files and the upstream [`basic-server-vanillajs`](https://github.com/modelcontextprotocol/ext-apps/tree/main/examples/basic-server-vanillajs) example both follow the pattern below. Both are TypeScript with no framework; your own view may be JavaScript, as the example below is, or TypeScript, which Vite compiles with no configuration.

> **What a custom view imports from the framework.** The supported import is one: the kind renderers, from `@mcp-rune/mcp-rune/apps/kind-renderers`, which the package's `exports` names. The package also publishes, under `src/mcp/apps/shared/`, the sources of the modules its own views share. No `exports` entry names them, so a view reaches them only by file path, and that costs four things. They are the framework's own and change with its views. They are TypeScript, so the view's bundler must compile it: Vite does, and still resolves an import that names a file's earlier `.js` path (`app-init.js`, `helpers.js`, `selection.js`, `filter-chips.js`, `filter-popover.js`, `kind-renderers.runtime.js`, `apps-client.js`, `zod-jitless.js`, `model-form/main.js`) to its `.ts` source, where Node's own resolver fails with `ERR_MODULE_NOT_FOUND`. A TypeScript view that names a `.ts` file must set `allowImportingTsExtensions`. And the view's compiler then checks the framework's sources under the view's own flags: the framework checks them under `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` (`src/mcp/apps/tsconfig.json`), and a flag beyond those may report errors in them. `renderAvailableFilters` is no longer in `filter-chips`, so an import of it fails in any build, and the style rules no bundled view used are no longer in the stylesheets: `.mr-selbar`, `.mr-cell-title`, `.mr-cell-mute` and `.mr-check.indet` in `base.css`, `.mr-input`, `.mr-textarea`, `.mr-select` and `.mr-formfoot` in `model-form/styles.css`.

Build the page into one file the way the framework builds its own:

1. Create `your-server/apps/booking-calendar-ui/`:
   - `index.html` — page skeleton, loading `app.js` (or `app.ts`) as a module.
   - `app.js` — UI logic, importing `App` from `@modelcontextprotocol/ext-apps` and, to reuse the kind taxonomy, the renderers from `@mcp-rune/mcp-rune/apps/kind-renderers`.
   - `styles.css` — your styles.
2. Add a `vite.config.js` mirroring `src/mcp/apps/vite.config.js`. Use `viteSingleFile()` so the output is one self-contained `.html`.
3. Build into `your-server/apps/dist/booking-calendar.html`.
4. In your `AppDefinition`, read the file with `createHtmlLoader`, which reads it on the first call and keeps it for the life of the process. It takes an absolute path or a `file:` URL, so the file is found beside your code wherever the server is started:

```ts file=src/load-html.ts
import { createHtmlLoader } from '@mcp-rune/mcp-rune/apps'

export const loadHtml = createHtmlLoader(new URL('./dist/booking-calendar.html', import.meta.url))
```

```js file=src/load-html.js
import { createHtmlLoader } from '@mcp-rune/mcp-rune/apps'
export const loadHtml = createHtmlLoader(new URL('./dist/booking-calendar.html', import.meta.url))
```

The framework's `index.html` files load nothing from the network: the bundle inlines every script and stylesheet, and fonts come from the host's `--font-sans` and `--font-mono` or the system stack. If your view loads anything from another origin, a font, an image or an API, declare that origin in the app's `ui.csp`, or the host blocks it ([Hosts with and without views](../05-apps/mcp-apps-arch.md#hosts-with-and-without-views)).

## Reusing the Kind Taxonomy

The whole point of having a shared kind registry is so custom apps don't reinvent rendering. In a Vite-bundled custom app, import the same primitives the framework apps use:

```js file=src/payload.js
// your-server/apps/booking-calendar-ui/app.js
import { App } from '@modelcontextprotocol/ext-apps'
import { renderCellValue, getKindRenderer, helpers } from '@mcp-rune/mcp-rune/apps/kind-renderers'

const app = new App({ name: 'Booking Calendar', version: '1.0.0' })
const tbody = document.querySelector('tbody')

app.ontoolresult = (result) => {
  const payload = result._meta?.['mcp-rune/payload']
  for (const booking of payload.records) {
    const tr = document.createElement('tr')
    for (const col of payload.schema.columns) {
      const td = document.createElement('td')
      td.appendChild(renderCellValue(booking[col.name], col))
      tr.appendChild(td)
    }
    tbody.appendChild(tr)
  }
}
await app.connect()
```

```ts file=src/payload.ts
// your-server/apps/booking-calendar-ui/app.js
import { App } from '@modelcontextprotocol/ext-apps'
import { renderCellValue, getKindRenderer, helpers } from '@mcp-rune/mcp-rune/apps/kind-renderers'

const app = new App({ name: 'Booking Calendar', version: '1.0.0' })
const tbody = document.querySelector('tbody')!

app.ontoolresult = (result) => {
  const payload = result._meta?.['mcp-rune/payload']
  for (const booking of payload.records) {
    const tr = document.createElement('tr')
    for (const col of payload.schema.columns) {
      const td = document.createElement('td')
      td.appendChild(renderCellValue(booking[col.name], col))
      tr.appendChild(td)
    }
    tbody.appendChild(tr)
  }
}
await app.connect()
```

That single `renderCellValue` call picks up:

- Built-in kinds with their `format()` renderers.
- Any deployer-registered overrides via `AppRegistry({ kinds })` (theming, locale, badges).
- The `--acc` etc. CSS variables from `themeOverrides`, which `injectIntoHead` writes into the page.

No re-implementation. If you later add a new kind to your server, your custom app renders it without code changes.

For form-style inputs, use `getKindRenderer(kind, format).toInput / .fromInput / .parse / .serialize` from the same module — these come from the shared kinds registry and round-trip correctly for every kind.

## Wiring Into the Registry

If you use `createDefaultAppRegistry`, register extra apps on the registry it returns:

```ts file=src/registries/app-registry.ts
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createBookingCalendarApp } from './apps/booking-calendar.js'

export const appRegistry = createDefaultAppRegistry({
  modelClasses: MODEL_CLASSES,
  namespace: 'bookshelf'
}).registerApp(createBookingCalendarApp()) // alongside the seven framework apps
```

```js file=src/registries/app-registry.js
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createBookingCalendarApp } from './apps/booking-calendar.js'
export const appRegistry = createDefaultAppRegistry({
  modelClasses: MODEL_CLASSES,
  namespace: 'bookshelf'
}).registerApp(createBookingCalendarApp()) // alongside the seven framework apps
```

If you're hand-wiring `AppRegistry`:

```ts file=src/registry.ts
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'

const registry = new AppRegistry(
  [
    createBookingCalendarApp()
    // …
  ],
  {/* registry options: models, headerIcon, themeOverrides, kinds */}
)

// Or register after construction:
registry.registerApp(createBookingCalendarApp())
```

```js file=src/registry.js
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'
const registry = new AppRegistry(
  [
    createBookingCalendarApp()
    // …
  ],
  {/* registry options: models, headerIcon, themeOverrides, kinds */}
)
// Or register after construction:
registry.registerApp(createBookingCalendarApp())
```

Apps registered after `registerResources` is called won't appear; register them all before the server accepts connections.

## Testing a Custom App

Test the server-side handler with vitest, using a stub `DataLayer`:

```ts file=src/app.ts
import { describe, expect, it } from 'vitest'
import type { DataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { createBookingCalendarApp } from '../src/apps/booking-calendar'

describe('booking-calendar app', () => {
  it('returns records under mcp-rune/payload in _meta', async () => {
    const app = createBookingCalendarApp()
    // A stub of the one method the handler calls, cast to the whole interface.
    const dataLayer = {
      listNormalized: async () => ({ records: [{ id: '1', date: '2026-05-12' }] })
    } as unknown as DataLayer
    const result = await app.handleToolCall!({ month: '2026-05' }, { dataLayer })
    expect(result._meta?.['mcp-rune/payload']).toMatchObject({
      month: '2026-05',
      records: [{ id: '1', date: '2026-05-12' }]
    })
  })
})
```

```js file=src/app.js
import { describe, expect, it } from 'vitest'
import { createBookingCalendarApp } from '../src/apps/booking-calendar'
describe('booking-calendar app', () => {
  it('returns records under mcp-rune/payload in _meta', async () => {
    const app = createBookingCalendarApp()
    const dataLayer = {
      listNormalized: async () => ({ records: [{ id: '1', date: '2026-05-12' }] })
    }
    const result = await app.handleToolCall({ month: '2026-05' }, { dataLayer })
    expect(result._meta?.['mcp-rune/payload']).toMatchObject({
      month: '2026-05',
      records: [{ id: '1', date: '2026-05-12' }]
    })
  })
})
```

Test the iframe rendering with `happy-dom`:

```ts file=src/td.ts
/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from 'vitest'
import { renderCellValue } from '@mcp-rune/mcp-rune/apps/kind-renderers'

describe('booking-calendar iframe', () => {
  it('renders a booking row through the shared formatter', () => {
    const td = renderCellValue('2026-05-12', { kind: 'date' })
    expect(td.textContent).toContain('2026')
  })
})
```

```js file=src/td.js
/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from 'vitest'
import { renderCellValue } from '@mcp-rune/mcp-rune/apps/kind-renderers'
describe('booking-calendar iframe', () => {
  it('renders a booking row through the shared formatter', () => {
    const td = renderCellValue('2026-05-12', { kind: 'date' })
    expect(td.textContent).toContain('2026')
  })
})
```

Integration-test the iframe via `injectIntoHead` to confirm theming and kind render hints reach your HTML:

```ts file=src/registry.ts
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'

const registry = new AppRegistry([createBookingCalendarApp()], {
  kinds: { date: { render: { locale: 'en-GB' } } }
})
const html = registry.injectIntoHead(loadHtml())
expect(html).toContain('window.__MCP_RUNE_KIND_RENDERERS__')
expect(html).toContain('en-GB')
```

```js file=src/registry.js
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'
const registry = new AppRegistry([createBookingCalendarApp()], {
  kinds: { date: { render: { locale: 'en-GB' } } }
})
const html = registry.injectIntoHead(loadHtml())
expect(html).toContain('window.__MCP_RUNE_KIND_RENDERERS__')
expect(html).toContain('en-GB')
```

---

**Related guides:**

- [MCP Apps Guide](../05-apps/mcp-apps-arch.md) — user-facing overview of the apps system.
- [MCP Apps Architecture](../05-apps/mcp-apps-arch.md) — protocol-level reference for iframe ↔ host communication.
- [Attribute Kinds](../02-the-model/attributes-and-kinds.md) — the kind taxonomy custom apps inherit.
- [Model Form Customization](../05-apps/model-form.md) — layout primitives for the generic `model-form` (often enough; you may not need a custom app).
