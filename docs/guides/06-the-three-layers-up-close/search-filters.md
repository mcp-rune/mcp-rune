# Search filters

The [search request shaper](./search-request-shaper.md) translates `{ query, filters, page, perPage }` into your backend's wire format. This page covers the _typed filter contract_ the LLM uses to build that `filters` object: `text`, `enum`, `relation`, `date_range`, `integer_range`. Two sides of an integration matter: the model-side filter declarations the framework consumes, and the backend endpoint that has to honour the filter keys. The contract is backend-agnostic; the diagram below uses a Rails-style params hash for concreteness.

## How a filtered search flows

```
LLM (natural language)
  ↓ get_filters_guide("model")      learns the available filters
  ↓ translates user intent to structured filters
  ↓
search_records({ model, filters, page, per_page })
  ↓ SearchService + the model's shaper build the request body
  ↓ POST to the model's search endpoint (a GET skips the shaper)
  ↓
your backend applies the filters, paginates
  ↓ the model's convention (when it declares one) normalizes the response
  ↓
{ records: [...], pagination: { page, per_page, total } }
  ↓
find_model_app (MCP App), or an analysis workflow (map-reduce)
```

A model that declares `filters` but no `query.endpoint` or `query.group` is listed with a plain GET through the base adapter, with no shaper. The model's `extensions['search']` slice is the shared contract. The framework derives the `filters` map into a prompt (via `get_filters_guide`), and your backend implements the same filter keys.

The `search_records` and `get_filters_guide` tools are contributed by the opt-in `searchExtension`. Without registering it on `ToolRegistry`, those tools are absent from your server even if every model declares filters. The [authoring extensions guide](../10-extensions/authoring-extensions.md) has the full pattern; the short version is:

```ts file=src/registries/tool-registry.ts check=skip reason=scaffold
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { searchExtension } from '@mcp-rune/mcp-rune/api-extensions/search'

new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient,
  apiExtensions: {
    search: searchExtension()
  }
})
```

```js file=src/registries/tool-registry.js
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { searchExtension } from '@mcp-rune/mcp-rune/api-extensions/search'

new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient,
  apiExtensions: {
    search: searchExtension()
  }
})
```

This page covers **direct search**: models with their own search endpoint (`query.endpoint`). For **group search** (several models sharing one endpoint), see [`SearchGroup`: Multi-Model Routing](./search-request-shaper.md#searchgroup-multi-model-routing); group search passes filters through the same shaper pipeline.

## Declare filters with `searchConfig`

Add an `extensions['search']` slice to the model class with the typed `searchConfig({...})` helper. That single declaration activates, once `searchExtension()` is registered:

- the `search_records` tool, which accepts the model for filtered search;
- the `get_filters_guide` tool, which generates filter documentation for the LLM;
- the filter chips of the search view MCP App.

### Filter types

Five filter types cover the common cases. The declaration is what the LLM sees in `get_filters_guide`; the same key flows through the request shaper to your backend:

<!-- illustration: search-filter-integration#filters -->

```
   Model declaration                MCP wire shape                Rails receives
   ─────────────────                ──────────────                ──────────────

   text                             "title":                      params[:filters]
                       ─────────▶   "clean architect"  ─────────▶  [:title]

   enum                             "status":                     params[:filters]
   { enum: ['draft',   ─────────▶   "published"        ─────────▶  [:status]
            'pub'] }

   relation                         "author_id":                  params[:filters]
   { relatedModel:     ─────────▶   "7"                ─────────▶  [:author_id]
     'author' }

   date_range                       "started_at": {               params.dig(
                       ─────────▶     "from": "2025-01-01",  ──▶   :filters,
                                      "to":   "2025-12-31" }       :started_at,
                                    }                              :from / :to)

   integer_range                    "duration_minutes": {         params.dig(
                       ─────────▶     "from": 30,           ──▶    :filters,
                                      "to":   120 }                :duration_minutes,
                                    }                              :from / :to)
```

The right-hand column shows what a Rails backend receives with `RailsSearchRequestShaper({ filtersParam: 'filters' })`, which nests the filters under that key. The default shaper spreads the same keys flat into the body (`params[:title]`).

| Type | MCP sends | Description |
| --- | --- | --- |
| `text` | `"field": "search term"` | Free text search |
| `enum` | `"field": "value"` (declare `enumValues`) | Constrained value |
| `relation` | `"field": "123"` (declare `relatedModel`) | ID of related model |
| `date_range` | `"field": { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }` | Date range, either side optional |
| `integer_range` | `"field": { "from": 30, "to": 120 }` | Numeric range, either side optional |

### Example: Book model

```ts file=src/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { searchConfig } from '@mcp-rune/mcp-rune/api-extensions/search'

class Book extends BaseModel {
  static api = { endpoint: 'books' }
  static extensions = {
    search: searchConfig({
      query: { endpoint: 'books/search', queryParam: 'q' },
      filters: {
        author_id: {
          type: 'relation',
          label: 'Author',
          relatedModel: 'author',
          description: 'Filter by author'
        },
        status: {
          type: 'enum',
          enumValues: ['unread', 'reading', 'completed'],
          description: 'Reading status'
        },
        created_at: {
          type: 'date_range',
          label: 'Date added',
          description: 'Filter by the date a book was added'
        },
        pages: {
          type: 'integer_range',
          label: 'Pages',
          description: 'Filter by page count'
        }
      }
    })
  }
}
```

```js file=src/book.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { searchConfig } from '@mcp-rune/mcp-rune/api-extensions/search'

class Book extends BaseModel {
  static api = { endpoint: 'books' }
  static extensions = {
    search: searchConfig({
      query: { endpoint: 'books/search', queryParam: 'q' },
      filters: {
        author_id: {
          type: 'relation',
          label: 'Author',
          relatedModel: 'author',
          description: 'Filter by author'
        },
        status: {
          type: 'enum',
          enumValues: ['unread', 'reading', 'completed'],
          description: 'Reading status'
        },
        created_at: {
          type: 'date_range',
          label: 'Date added',
          description: 'Filter by the date a book was added'
        },
        pages: {
          type: 'integer_range',
          label: 'Pages',
          description: 'Filter by page count'
        }
      }
    })
  }
}
```

### Filter name convention

Name each filter key after the backend parameter it maps to, so your endpoint can pass values straight to its query layer without a mapping table: the foreign key name for relations (`author_id`, not `author`), the column name for ranges and for text and enum filters.

## What your backend implements

The framework sends the request body its shaper builds. For `query.method: 'GET'` it sends the filters, `page` and `per_page` as query parameters and uses no shaper. It reads the response through the model's [convention](./api-convention.md) when the model declares `api.convention`, and otherwise guesses the envelope (a top-level array, `records`, `data`, `_embedded`, or the first array under a model key). A group search always guesses. Your endpoint has to:

- accept the filter keys the model declares, with range values as `{ from, to }` objects (or the keys your shaper maps them to, such as the Rails shaper's `rangeMappings`);
- treat a blank value as "no filter";
- paginate with the page and per-page values in the body and return records plus pagination (for `jsonApiConvention`, `{ data: [...], meta: { page, per_page, total } }`).

Whether the backend runs SQL scopes or an Elasticsearch bool query is invisible to the model: its `extensions['search'].filters` declaration is identical either way, and the framework only sends `filters, page, per_page` and receives records and pagination.

## What activates automatically

Once a model declares `extensions['search']` via `searchConfig({...})` and `searchExtension()` is registered on `ToolRegistry`:

1. `search_records`: `getSearchableModelNames(models)` (exported from `@mcp-rune/mcp-rune/api-extensions/search`) includes the model.
2. `get_filters_guide`: generates markdown documentation from the filter spec.
3. `list_models`: shows `filterable_search: { available: true, filter_count: N }`.
4. `find_model_app`: advertises the text query and filter chips for models whose `getSearchConfig(M)` declares them.

## LLM workflows

**Visual search (a single page).**

```
User: "Show me books by Ursula Le Guin added since 2024"
  ↓
LLM: get_filters_guide("book")  → learns the filter spec
LLM: search_records({ model: "book", filters: { author_id: 7, created_at: { from: "2024-01-01" } } })
LLM: find_model_app(same args)  → renders a paginated table in the MCP App
```

**Analysis (multi-page map-reduce).**

```
User: "Analyze my reading patterns for Q1"
  ↓
LLM: get_filters_guide("book")
LLM: search_records({ filters: { created_at: { from: "2024-01-01", to: "2024-03-31" } }, page: 1 })
LLM: analysis_store({ analysis_id: "q1-review", findings: [...] })
LLM: search_records({ ..., page: 2 })  → analysis_store, and so on through the pages
LLM: analysis_query({ analysis_id: "q1-review", mode: "semantic", query: "reading patterns" })
LLM: analysis_clear({ analysis_id: "q1-review" })
```
