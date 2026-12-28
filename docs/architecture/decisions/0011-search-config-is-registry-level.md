# 0011. Data-layer configuration is registry-level and declared once; projection code searches only through the DataLayer seam

- Status: Accepted
- Date: 2026-07-03
- Related: #348, #359, #405, #418, [ADR-0009](0009-kinds-are-shared-vocabulary.md)

## Context

The search knobs lived in two irreconcilable states. On the apps side, `searchGroups` and `defaultShaper` were typed `AppRegistry` options, and every app handler received a `DataLayer` pre-wrapped in `SearchEnabledDataLayer`. On the tools side there was no typed home at all: the knobs were smuggled through the untyped `serverContext` bag and recovered by casts inside `createSearchService`, `ToolRegistry` handed tools a bare adapter, and the framework's own `search_records` and `analysis_ingest` constructed `SearchService` directly — routing around the seam that exists so projection code never composes a search adapter. The seam file's own prose pointed at a third state that never existed ("declare `searchGroups` on the search ApiExtension" — `searchExtension()` takes no config). Two more asymmetries rode along: `namespace` applied to CRUD but nothing defined its relationship to search endpoints, and the same conceptual search group had to be declared twice in two shapes (`SearchGroup` for routing, the picker's private `SearchGroupConfig` for presentation).

Typing the knobs on both registries left the apps with a data access of their own. `AppRegistry` built its `DataLayer` from its own `apiUrl`, `createApiClient`, `dataLayer`, `defaultConvention`, `apiNamespace`, `searchGroups` and `defaultShaper`, and handed it to an app only when both `apiUrl` and `createApiClient` were set. The documented minimal configuration sets a data layer on the `ToolRegistry` and passes `createDefaultAppRegistry` only its models and namespace, so find, show, the pickers, edit and the selection view rendered no records (#418). Even fully wired, the apps' default `ModelService` never received the `ApiExtension` mixins the tools' adapter carries.

## Decision

**Data-layer configuration is declared once, typed, on the `ToolRegistry`; the apps share its `DataLayer`; and every projection consumer reaches search exclusively through the `*Normalized` methods on the `DataLayer` seam.**

- `ToolRegistryConfig` holds every data-layer knob: `createApiClient`, `dataLayer`, `namespace`, `defaultConvention`, `apiExtensions`, `searchGroups`, `defaultShaper`.
- `ToolRegistry.createDataLayer(getAccessToken)` builds the per-call `DataLayer`, wrapped in `SearchEnabledDataLayer` — always, not conditionally: the wrapper also serves per-model `extensions.search` config and nested-only models, so it earns its place even with zero groups configured. Tools receive it as `this.dataLayer`.
- `createServer` hands `() => toolRegistry.createDataLayer(getAccessToken)` to `AppRegistry.registerTools` as `createDataLayer`; an app declaring `needsAuth: true` receives the result as `context.dataLayer`. `AppRegistry` and `createDefaultAppRegistry` take no data-access option, and `AppRegistry` constructs no adapter, so the lint guard that keeps projection code off `ModelService` applies to it.
- `search_records` and `analysis_ingest` call `dataLayer.searchNormalized`; there is no tools-side `createSearchService` path and no `serverContext` bag-cast. `createSearchService` is the one construction point, used by `SearchEnabledDataLayer`.
- **One `SearchGroup` shape carries both halves**: routing (`endpoint`, `modelsParam`, `shaper`, `queryParam`, `expand`) consumed by `SearchService` through the `ToolRegistry`'s `searchGroups`, and presentation (`label`, `description`, `typeField`, `models`) consumed by pickers through `createDefaultAppRegistry`'s `searchGroups`. A deployment declares the group objects once and passes the same value to both.
- **Text search is declared, never guessed.** A model names where typed text goes (`lookup.endpoint`, or `query` with an endpoint or a group). One that declares neither refuses a text query and is not offered by the picker; everything else it answers is a list, resolved with its namespace, overrides and parent like any other.
- **Search endpoints are namespace-exempt, by contract.** `namespace` applies to model CRUD endpoints; per-model search endpoints and group endpoints are declared fully qualified.

## Options considered

**Config on `searchExtension()` instead of the registries — rejected.** The extension contributes tools; the knobs configure the data layer that even non-extension consumers (apps, `analysis_ingest`) need.

**Typing the `serverContext` bag — rejected.** It would legitimize a side-channel whose only merit was that it existed. `ServerContext` is for disambiguation metadata, not dependency wiring; the registry config is where every sibling knob (`namespace`, `defaultConvention`, `dataLayer`) already lives.

**Wrapping only when `searchGroups` is configured — rejected.** Conditional wrapping makes `searchNormalized`'s behavior depend on unrelated config, and per-model `extensions.search` routing needs the wrapper with zero groups declared.

**Sending the text as the first lookup field's name when no search is declared — rejected.** A lenient backend ignores the parameter and answers every record as if it had matched; a strict one refuses the request. Neither is a search, and only the deployer knows whether the backend filters by that name.

**Auto-applying `namespace` to search endpoints — rejected.** Every known deployment declares search endpoints fully qualified (often pointing at a dedicated search service outside the model namespace), so auto-prefixing would silently break them all; and a group endpoint has no model from which to resolve a per-model namespace override.

How the apps get data access was weighed separately (#418):

**Mirror every data-layer option on `AppRegistry`, and document passing each to both registries — rejected.** It is the configuration that failed: two copies of seven options, where a missing copy shows no records and no error, and the apps' copy still lacked the `ApiExtension` mixins.

**Keep the `AppRegistry` options as an override, falling back to the `ToolRegistry`'s data layer — rejected.** It fixes the minimal configuration but keeps a second adapter construction in a projection-layer file and a second place to look when apps and tools disagree. No deployment is known to back its apps with a different backend from its tools; one that needs it can configure the `ToolRegistry`'s `dataLayer` factory, which every app call goes through.

**`createServer` hands the apps the `ToolRegistry`'s data layer (chosen).** The registry that already owns every knob builds the one `DataLayer`, and the server, which holds both registries, passes it on. The apps need no wiring, and tools and apps cannot diverge.

## Consequences

- BREAKING for deployments that passed `searchGroups`/`defaultShaper` through `serverContext`: move them to the registry config.
- BREAKING for deployments that configured data access on the apps: `apiUrl`, `createApiClient`, `dataLayer`, `defaultConvention`, `apiNamespace` and `defaultShaper` are gone from `AppRegistry` and `createDefaultAppRegistry`, and `searchGroups` is gone from `AppRegistry`. Configure them on the `ToolRegistry` (`apiNamespace` is its `namespace`; its `createApiClient` takes the token alone). `AppRegistry.registerTools` takes `createDataLayer` instead of `getAccessToken`; only a deployment calling it outside `createServer` sees that change.
- The picker's private `SearchGroupConfig` is gone; its `name`/`typeField` fields map to `SearchGroup.label`/`typeField` (pickers default `typeField` to `type`).
- `SearchService` is an implementation detail of `SearchEnabledDataLayer` from the projection layer's point of view.
- The `search_records` tool and the apps take the same code path for identical inputs, through one adapter.
- An app tool requiring auth now fails the call when the session has no token or the `ToolRegistry` has no `createApiClient`, the same failure a tool gets, instead of running without `context.dataLayer`.
- Revisit if a deployment needs its apps on a different backend from its tools: the shape would be an optional data-layer factory on `AppRegistry` that overrides `createDataLayer`, declared at the seam file.
