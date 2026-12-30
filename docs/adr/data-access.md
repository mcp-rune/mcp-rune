# Data access

**Status:** Accepted · **Decision log:** #495

## Context

Tools, apps, prompts and ApiExtensions reach the backend only through the `DataLayer` seam (`src/mcp/data-layer/data-layer.ts`), built per request over a deployer's `ApiClient` or a data-layer factory of their own. This record states where that seam is configured, how search and wire formats sit behind it, and what a failure looks like when it crosses it.

## Decisions

### Data-layer configuration is declared once, on the `ToolRegistry`, and the apps share its `DataLayer`.

`ToolRegistryConfig` holds every data-layer knob: `createApiClient`, `dataLayer`, `namespace`, `defaultConvention`, `apiExtensions`, `searchGroups` and `defaultShaper`. `ToolRegistry.createDataLayer(getAccessToken)` builds the per-call `DataLayer`, always wrapped in `SearchEnabledDataLayer`, which also serves per-model `extensions.search` and nested-only models. `createServer` hands it to `AppRegistry.registerTools` as `createDataLayer`, so an app declaring `needsAuth: true` reads and writes through the same adapter as the tools; `AppRegistry` and `createDefaultAppRegistry` take no data-access option and construct no adapter.

### Projection code searches only through the seam, and a text query goes only where a model declares a search.

`search_records`, `analysis_ingest` and the apps call the `*Normalized` methods of `DataLayer`; `createSearchService` is the one construction point, used by `SearchEnabledDataLayer`. A model names where typed text goes (`lookup.endpoint`, or `query` with an endpoint or a group); a model that declares neither refuses a text query and is not offered by the picker, and everything else it answers is a list. One `SearchGroup` shape carries routing (`endpoint`, `modelsParam`, `shaper`, `queryParam`, `expand`) and presentation (`label`, `description`, `typeField`, `models`), declared once and passed to both registries. `namespace` applies to model CRUD endpoints; search endpoints, per model and per group, are declared fully qualified.

### The convention owns the wire format of lists and errors.

`BaseConvention.serializeListParams({ page, perPage, filters })` builds a list's query parameters, flat `{ ...filters, page, per_page }` by default, and a convention whose backend paginates otherwise overrides it. The search service shapes a result through `normalizeListResponse` when the model declares a convention, and recognizes the common envelopes, HAL `_embedded` and model-keyed arrays among them, when it declares none.

### Backend failures cross the seam as a typed taxonomy, translated once, at the adapter, with the failing model's convention.

`src/mcp/data-layer/errors.ts` declares `DataLayerError` (carrying `model`), `RecordNotFoundError`, `ApiRequestError` (`status`, and `messages` parsed by the model's `api.convention`, else the default) and `MissingRequiredFieldsError` (`missingFields`); `RecordNotFoundError` and `ApiRequestError`, translated from a rejection, carry it as `cause`, and `MissingRequiredFieldsError`, raised before any request, has none. `ModelService` routes every `ApiClient` call through `translateApiError`; the throw shape it reads is the declared `ApiClientHttpError` (`src/core/api-client.ts`), and a rejection without a `response` passes through untouched. Every adapter, the in-memory stub included, refuses a create lacking required fields with `MissingRequiredFieldsError` before it reaches the backend, so `create_model` can ask the user for them. `BaseTool.formatError` renders the message and logs the status, and parses nothing.

### A failed backend read is shown, never an empty result.

No app catches a failed read into an empty list, a blank edit form or an empty select: the error reaches the registry, which answers it as an error result, and every view shows it. An association field whose options could not be read keeps the ids its record holds and carries `optionsError`, shown on that field; one offering only the first page of many records carries `optionsTotal` and says so. A record is read by id at its model's namespaced endpoint, and a filter that becomes a selection is read to its last page, so a selection holds every matching id or none.

## Rejected

- Data-layer options on `searchExtension()`, or typed on the `serverContext` bag: the knobs configure a data layer that non-extension consumers need, and `ServerContext` carries metadata, not wiring.
- Data-access options mirrored on `AppRegistry`, or kept there as an override: two copies where a missing one shows no records and no error.
- Wrapping in `SearchEnabledDataLayer` only when groups are configured: per-model search needs it with none.
- Sending text under the first lookup field's name when no search is declared: a lenient backend answers everything, a strict one refuses.
- Applying `namespace` to search endpoints: deployments point them at search services outside the model namespace, and a group has no model to resolve one from.
- A `paginationStyle` enum: a method override expresses any scheme without the framework predicting it.
- Translating errors in `BaseTool`, or letting each convention pick error classes: the adapter alone holds the model, the convention and the transport error, and per-convention classes fork the taxonomy.

## Left open

- Apps backed by a different adapter from the tools: reopens when a deployment needs it, as an optional data-layer factory on `AppRegistry`, declared at its seam file, that overrides `createDataLayer`.

## References

`src/mcp/data-layer/data-layer.ts`, `src/mcp/data-layer/errors.ts`, `src/mcp/data-layer/model-service/`, `src/mcp/data-layer/api-conventions/base-convention.ts`, `src/mcp/data-layer/api-extensions/search/`, `src/mcp/tools/tool-registry.ts`, `src/mcp/apps/lib/app-form-helpers.ts`; `__tests__/lib/mcp/apps/app-form-helpers.spec.ts`.
