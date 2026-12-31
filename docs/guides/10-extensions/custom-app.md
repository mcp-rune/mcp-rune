> **Customization:** register your `AppDefinition` with `registerApp` on the registry `createDefaultAppRegistry` returns, or in the array passed to `new AppRegistry(apps)`. Your app receives `context.dataLayer` (the projection-layer seam), the one the server's `ToolRegistry` builds. For the wiring and sandbox internals, see [Apps architecture](../05-apps/mcp-apps-arch.md).

# Writing a Custom MCP App

`createDefaultAppRegistry` returns the seven bundled **MCP App tools**: `new_model_app`, `edit_model_app`, `find_model_app`, `show_model_app`, `pick_model_app`, `multi_pick_model_app` and `view_selection_app`, together with the selection tools their views call (`get_selection`, `add_to_selection`, `remove_from_selection`, `clear_selection`, `materialize_selection`). `createWorkflowPanelApp` returns two definitions you register yourself: `workflow_panel_app` and its app-only data tool `workflow_panel_app_data`. They share the [kind taxonomy](../02-the-model/attributes-and-kinds.md), the renderer registry in `apps/shared/kind-renderers.ts`, the form-schema generator, the selection store and theming.

> **Projection-layer rule.** An app handler is handed `context.dataLayer` and no raw API client, and the framework holds its own projection code to the same rule with [the lint guard](../04-tools/the-three-layers.md#the-lint-guard).

Write a custom app when the bundled ones do not fit: a dashboard that aggregates several models, a bulk-edit grid, a shelf view over `book` records grouped by reading status, a printable artifact. For the protocol side (iframe messages, the `@modelcontextprotocol/ext-apps` SDK) and for the user-facing introduction see the [MCP Apps guide](../05-apps/mcp-apps-arch.md).

## The `AppDefinition`

An app is a plain object satisfying `AppDefinition`, exported from `@mcp-rune/mcp-rune/apps` and defined in `src/mcp/apps/lib/registry.ts`. Only `name` and `description` are required by the type. The fields table, every field with its type and meaning, is in [the app definition](../05-apps/mcp-apps-arch.md#the-app-definition); the fields a custom app sets most are `resourceUri`, `toolName`, `toolDescription`, `toolInputSchema`, `outputSchema`, `annotations`, `needsAuth`, `handleToolCall` and `getHtml`.

What the registry does with the fields decides what a definition is worth:

| What you set | What the registry does |
| --- | --- |
| `toolName`, `handleToolCall`, and `resourceUri` with `getHtml` | The standard interactive widget: the model calls the tool, the handler answers, the host loads the `ui://` view. |
| `toolName` and `handleToolCall`, no `resourceUri` | A tool with no view. |
| No `toolName` | The app is dropped. `new AppRegistry(apps)` skips it without a message, and `registerApp` throws `AppDefinition.toolName is required`. A view with no tool is not supported. |
| `toolName`, and `resourceUri` with `getHtml`, no `handleToolCall` | The view is served, the tool is not registered. |

The same four cases as a decision:

<!-- illustration: custom-app#decide -->

```
                                        What does the definition set?
                                                       │
             ┌───────────────────────────┬─────────────┴─────────────┬───────────────────────────┐
             ▼                           ▼                           ▼                           ▼
toolName, handleToolCall,    toolName, handleToolCall          no toolName            toolName, resourceUri,
   resourceUri, getHtml           no resourceUri                                    getHtml; no handleToolCall
             ▼                           ▼                           ▼                           ▼
┌────────────────────────┐  ┌────────────────────────┐  ┌────────────────────────┐  ┌────────────────────────┐
│   Interactive widget   │  │     Tool, no view      │  │        Dropped         │  │     View, no tool      │
├────────────────────────┤  ├────────────────────────┤  ├────────────────────────┤  ├────────────────────────┤
│ tool is registered     │  │ tool is registered     │  │ AppRegistry skips it   │  │ view is served         │
│ view is served         │  │ no view is served      │  │ registerApp throws     │  │ tool is not registered │
└────────────────────────┘  └────────────────────────┘  └────────────────────────┘  └────────────────────────┘
```

Give every app with a `toolName` a `handleToolCall`, a `resourceUri` with `getHtml`, or both. `resourceUri` must start with `ui://`: any other value makes `new AppRegistry(apps)` and `registerApp` throw, naming the app, since a host renders a view only from a `ui://` resource. A view is read through `getHtml`, so a `resourceUri` with no `getHtml` fails when the host reads the view. `registerApp` called again with a registered `toolName` replaces that app and logs a warning.

`handleToolCall(args, context)` receives an `AppToolContext`, exported from `@mcp-rune/mcp-rune/apps`:

- **`dataLayer` and `analysisLayer`** are present only when the app declares `needsAuth: true`, built per call by the `ToolRegistry`.
- **`modelLayer`**, **`formSubmitMode`**, **`selectionStore`** and **`principal`** come from the registry and the request.
- **`rendersViews`** is `true`, `false`, or absent when the host did not say.
- **`formDataStore`** and any other key arrive through `extraContext`, contributed by a [tool-flow extension](./tool-flow-extension.md).

Every field may be absent, so a handler checks for what it reads. Declare `annotations` truthfully: a tool that stores or changes anything is `readOnlyHint: false`, and a tool with no hints is listed with the MCP defaults, not read-only and destructive. Give it a `title`, or the host shows its `name`. A handler that searches a group through `context.dataLayer.groupSearchNormalized` names the group in `searchGroups`, and the `ToolRegistry`'s `searchGroups` must route it, or `createServer` refuses the configuration, naming the group.

## What a framework app looks like

The bundled `show-model-app` is the pattern to copy:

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

Its handler fetches the records and returns three things. `structuredContent` carries the data the view renders, of the shape the app's `outputSchema` declares. `content` carries a short summary for the model, built by `formatAppSummary`, worded for whether the host renders views. `appResponseMeta(summary, context.rendersViews)` marks the payload transient only for a host that renders views. All three helpers are exported from `@mcp-rune/mcp-rune/apps`. A host known not to render views is listed the tool without its `outputSchema` and gets the payload as JSON text before the summary ([the apps record](../../adr/apps.md)). The view reads the payload through `readToolResult`, walks the schema and calls `renderCellValue(value, field)` for each field, so kind-aware rendering, theming and selection state come with it.

## A custom app, end to end

The code below imports `zod`, which a scaffolded project does not install. Add it to your own dependencies, at the range mcp-rune uses:

```bash
npm install "zod@^4.4.2"
```

The server side is the `AppDefinition`, and `getHtml` returns the built page:

```ts file=src/apps/create-shelf-app.ts
// your-server/apps/create-shelf-app.ts
import { z } from 'zod'
import type { AppDefinition } from '@mcp-rune/mcp-rune/apps'

import { loadHtml } from './load-html.js'

export function createShelfApp(): AppDefinition {
  return {
    name: 'shelf_app',
    description: 'Display the books on a shelf, by reading status.',
    resourceUri: 'ui://bookshelf/shelf',
    toolName: 'show_shelf_app',
    toolDescription: 'Open the shelf of books with a given reading status.',
    toolInputSchema: { status: z.enum(['unread', 'reading', 'completed']) },
    outputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        columns: { type: 'array', items: { type: 'object' } },
        records: { type: 'array', items: { type: 'object' } }
      },
      required: ['status', 'columns', 'records']
    },
    annotations: { readOnlyHint: true },
    needsAuth: true,
    getHtml: loadHtml,
    async handleToolCall(args, context) {
      const status = (args as { status: string }).status
      // needsAuth: true is what hands the call its data layer.
      const { records } = await context.dataLayer!.listNormalized('book', { status })
      const columns = [
        { name: 'title', kind: 'string' },
        { name: 'created_at', kind: 'datetime' }
      ]
      return {
        content: [{ type: 'text', text: `Loaded ${records.length} ${status} books` }],
        structuredContent: { status, columns, records }
      }
    }
  }
}
```

```js file=src/apps/create-shelf-app.js
// your-server/apps/create-shelf-app.js
import { z } from 'zod'
import { loadHtml } from './load-html.js'

export function createShelfApp() {
  return {
    name: 'shelf_app',
    description: 'Display the books on a shelf, by reading status.',
    resourceUri: 'ui://bookshelf/shelf',
    toolName: 'show_shelf_app',
    toolDescription: 'Open the shelf of books with a given reading status.',
    toolInputSchema: { status: z.enum(['unread', 'reading', 'completed']) },
    outputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        columns: { type: 'array', items: { type: 'object' } },
        records: { type: 'array', items: { type: 'object' } }
      },
      required: ['status', 'columns', 'records']
    },
    annotations: { readOnlyHint: true },
    needsAuth: true,
    getHtml: loadHtml,
    async handleToolCall(args, context) {
      const status = args.status
      const { records } = await context.dataLayer.listNormalized('book', { status })
      const columns = [
        { name: 'title', kind: 'string' },
        { name: 'created_at', kind: 'datetime' }
      ]
      return {
        content: [{ type: 'text', text: `Loaded ${records.length} ${status} books` }],
        structuredContent: { status, columns, records }
      }
    }
  }
}
```

The view below imports `@modelcontextprotocol/ext-apps`, which a scaffolded project does not install. Only the view's build needs it: the bundler inlines it into the built page, and the server only reads that file, so add it to your project's devDependencies, at the range mcp-rune uses:

```bash
npm install --save-dev "@modelcontextprotocol/ext-apps@^2.2.0"
```

The page is one self-contained HTML document. The host loads it in a sandboxed iframe whose Content Security Policy refuses scripts, styles and fonts from other origins unless the app's `ui.csp` declares them, and the bundled apps declare none. A page that imports the Apps SDK from a CDN never connects to its host, so the SDK, your code and your styles all go inline. Write the page as ordinary modules and let a bundler inline them. The view imports the SDK as a package and renders each cell through the framework's kind renderers:

```js file=src/apps/shelf-ui/app.js
// your-server/apps/shelf-ui/app.js
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'
import { renderCellValue } from '@mcp-rune/mcp-rune/apps/kind-renderers'

const app = new App({ name: 'Shelf', version: '1.0.0' })
const tbody = document.querySelector('tbody')
const status = document.querySelector('#status')

// Follow the host: its light or dark theme, its style variables and its fonts.
function applyHostContext(ctx) {
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx?.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
}

// Register every listener before connect().
app.addEventListener('toolresult', (result) => {
  const data = result.structuredContent
  if (result.isError || !data) {
    status.textContent = 'The shelf could not be loaded'
    return
  }
  status.textContent = ''
  tbody.replaceChildren()
  for (const book of data.records) {
    const tr = document.createElement('tr')
    for (const column of data.columns) {
      const td = document.createElement('td')
      td.appendChild(renderCellValue(book[column.name], column))
      tr.appendChild(td)
    }
    tbody.appendChild(tr)
  }
})
app.addEventListener('hostcontextchanged', applyHostContext)

await app.connect()
applyHostContext(app.getHostContext())
```

```ts file=src/apps/shelf-ui/app.ts
// your-server/apps/shelf-ui/app.ts
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { renderCellValue } from '@mcp-rune/mcp-rune/apps/kind-renderers'

interface ShelfPayload {
  columns: Array<{ name: string; kind: string }>
  records: Array<Record<string, unknown>>
}

const app = new App({ name: 'Shelf', version: '1.0.0' })
const tbody = document.querySelector('tbody')!
const status = document.querySelector('#status')!

// Follow the host: its light or dark theme, its style variables and its fonts.
function applyHostContext(ctx: McpUiHostContext | undefined): void {
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx?.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
}

// Register every listener before connect().
app.addEventListener('toolresult', (result) => {
  const data = result.structuredContent as ShelfPayload | undefined
  if (result.isError || !data) {
    status.textContent = 'The shelf could not be loaded'
    return
  }
  status.textContent = ''
  tbody.replaceChildren()
  for (const book of data.records) {
    const tr = document.createElement('tr')
    for (const column of data.columns) {
      const td = document.createElement('td')
      td.appendChild(renderCellValue(book[column.name], column))
      tr.appendChild(td)
    }
    tbody.appendChild(tr)
  }
})
app.addEventListener('hostcontextchanged', applyHostContext)

await app.connect()
applyHostContext(app.getHostContext())
```

The page's HTML carries a `<table><tbody></tbody></table>` and a `<p id="status"></p>`. The result a handler returns arrives in `toolresult`: the view's data is `structuredContent`, and `content` holds the summary the model reads. `applyHostContext` makes the theme, style-variable and font calls the bundled views make (`applyHostContext` in `src/mcp/apps/shared/app-init.ts`), from the same package. The bundled views also apply the host's safe-area insets as padding on the root element, which this example does not.

One `renderCellValue` call picks up the built-in kinds with their renderers, any override registered through `AppRegistry({ kinds })`, and the CSS variables from `themeOverrides`, which `injectIntoHead` writes into the page. A kind you add to your server later renders in this app with no code change. For form-style inputs, `getKindRenderer(kind, format)` gives `toInput`, `fromInput`, `parse` and `serialize` from the same registry.

### What a view may import from the framework

The supported import is one: the kind renderers, from `@mcp-rune/mcp-rune/apps/kind-renderers`, which `exports` names. The package also publishes the sources of the modules its own views share, under `src/mcp/apps/shared/`, and no `exports` entry names them, so a view reaches them only by file path. That costs three things. They are the framework's own and change with its views. They are TypeScript, so the view's bundler must compile them: Vite does, and resolves an import that names a module's `.js` path (`app-init.js`, `helpers.js`, `selection.js`, `apps-client.js`) to its `.ts` source, where Node's resolver fails with `ERR_MODULE_NOT_FOUND`. A TypeScript view that names a `.ts` file sets `allowImportingTsExtensions`. And the view's compiler checks those sources under the view's own flags, while the framework checks them under `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` (`src/mcp/apps/tsconfig.json`), so a flag beyond those may report errors in them.

### Building the page

Build the page into one file the way the framework builds its own:

1. Create `your-server/apps/shelf-ui/` with `index.html` (the skeleton, loading `app.js` or `app.ts` as a module), the app module, and `styles.css`.
2. Add a `vite.config.js` mirroring `src/mcp/apps/vite.config.js`, with `viteSingleFile()` so the output is one self-contained `.html`. A TypeScript view needs no further configuration.
3. Build into `your-server/apps/dist/shelf.html`.
4. Read the file with `createHtmlLoader`, which reads it on the first call and keeps it for the life of the process. It takes an absolute path or a `file:` URL, so the file is found beside your code wherever the server starts:

```ts file=src/apps/load-html.ts
import { createHtmlLoader } from '@mcp-rune/mcp-rune/apps'

export const loadHtml = createHtmlLoader(new URL('./dist/shelf.html', import.meta.url))
```

```js file=src/apps/load-html.js
import { createHtmlLoader } from '@mcp-rune/mcp-rune/apps'
export const loadHtml = createHtmlLoader(new URL('./dist/shelf.html', import.meta.url))
```

The framework's `index.html` files load nothing from the network, and fonts come from the host's `--font-sans` and `--font-mono` or the system stack. If your view loads anything from another origin, a font, an image or an API, declare that origin in the app's `ui.csp`, or the host blocks it ([Hosts with and without views](../05-apps/mcp-apps-arch.md#hosts-with-and-without-views)). Before serving the page, `AppRegistry.injectIntoHead` adds the deployment's theme overrides (`themeOverrides`, `headerIcon`) as a `<style>` block and its kind render hints (`kinds`) as a `<script>` block.

## Wiring into the registry

With `createDefaultAppRegistry`, register extra apps on the registry it returns:

```ts file=src/registries/app-registry.ts check=scaffold
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createShelfApp } from '../apps/create-shelf-app.js'
import { MODEL_CLASSES } from '../models/index.js'

export const appRegistry = createDefaultAppRegistry({
  modelClasses: MODEL_CLASSES,
  namespace: 'bookshelf'
}).registerApp(createShelfApp()) // alongside the seven bundled apps
```

```js file=src/registries/app-registry.js
import { createDefaultAppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createShelfApp } from '../apps/create-shelf-app.js'
import { MODEL_CLASSES } from '../models/index.js'
export const appRegistry = createDefaultAppRegistry({
  modelClasses: MODEL_CLASSES,
  namespace: 'bookshelf'
}).registerApp(createShelfApp()) // alongside the seven bundled apps
```

Hand-wiring `AppRegistry` takes the apps in an array and the registry options (`models`, `headerIcon`, `themeOverrides`, `kinds`, `selectionStore`) second:

```ts file=src/registry.ts
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createShelfApp } from './apps/create-shelf-app.js'

const registry = new AppRegistry([createShelfApp()], {
  kinds: { date: { render: { locale: 'en-GB' } } }
})

// Or register after construction:
registry.registerApp(createShelfApp())
```

```js file=src/registry.js
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createShelfApp } from './apps/create-shelf-app.js'
const registry = new AppRegistry([createShelfApp()], {
  kinds: { date: { render: { locale: 'en-GB' } } }
})
// Or register after construction:
registry.registerApp(createShelfApp())
```

Register every app before the server accepts connections: `createServer` runs its start-up checks once, and a server built before a later `registerApp` keeps the apps it was built with.

## Testing a custom app

Test the handler with vitest and a stub `DataLayer` that implements the one method the handler calls:

```ts file=tests/shelf-app.test.ts
import { describe, expect, it } from 'vitest'
import type { DataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { createShelfApp } from '../src/apps/create-shelf-app.js'

describe('shelf app', () => {
  it('returns the records in structuredContent', async () => {
    const app = createShelfApp()
    const dataLayer = {
      listNormalized: async () => ({ records: [{ id: '1', title: 'Dune' }] })
    } as unknown as DataLayer
    const result = await app.handleToolCall!({ status: 'completed' }, { dataLayer })
    expect(result.structuredContent).toMatchObject({
      status: 'completed',
      records: [{ id: '1', title: 'Dune' }]
    })
  })
})
```

```js file=tests/shelf-app.test.js
import { describe, expect, it } from 'vitest'
import { createShelfApp } from '../src/apps/create-shelf-app.js'
describe('shelf app', () => {
  it('returns the records in structuredContent', async () => {
    const app = createShelfApp()
    const dataLayer = {
      listNormalized: async () => ({ records: [{ id: '1', title: 'Dune' }] })
    }
    const result = await app.handleToolCall({ status: 'completed' }, { dataLayer })
    expect(result.structuredContent).toMatchObject({
      status: 'completed',
      records: [{ id: '1', title: 'Dune' }]
    })
  })
})
```

To confirm theming and kind render hints reach your HTML, pass the built page through `injectIntoHead`:

```ts file=tests/inject.test.ts
import { describe, expect, it } from 'vitest'
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createShelfApp } from '../src/apps/create-shelf-app.js'
import { loadHtml } from '../src/apps/load-html.js'

describe('shelf app page', () => {
  it('carries the kind render hints', () => {
    const registry = new AppRegistry([createShelfApp()], {
      kinds: { date: { render: { locale: 'en-GB' } } }
    })
    const html = registry.injectIntoHead(loadHtml())
    expect(html).toContain('window.__MCP_RUNE_KIND_RENDERERS__')
    expect(html).toContain('en-GB')
  })
})
```

```js file=tests/inject.test.js
import { describe, expect, it } from 'vitest'
import { AppRegistry } from '@mcp-rune/mcp-rune/apps'
import { createShelfApp } from '../src/apps/create-shelf-app.js'
import { loadHtml } from '../src/apps/load-html.js'

describe('shelf app page', () => {
  it('carries the kind render hints', () => {
    const registry = new AppRegistry([createShelfApp()], {
      kinds: { date: { render: { locale: 'en-GB' } } }
    })
    const html = registry.injectIntoHead(loadHtml())
    expect(html).toContain('window.__MCP_RUNE_KIND_RENDERERS__')
    expect(html).toContain('en-GB')
  })
})
```

---

**Related guides:**

- [MCP Apps guide](../05-apps/mcp-apps-arch.md): the apps system, from the user-facing overview to the iframe and host protocol.
- [Attribute Kinds](../02-the-model/attributes-and-kinds.md): the kind taxonomy custom apps inherit.
- [Model Form Customization](../05-apps/model-form.md): layout primitives for the generic `model-form`, often enough that you need no custom app.
