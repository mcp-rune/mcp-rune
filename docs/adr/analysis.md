# Analysis

**Status:** Accepted · **Decision log:** #494

## Context

The analysis tools ingest a backend's records into pgvector, derive a typed edge graph from the models' declarations, and answer the six `analysis_*` tools. Generic retrieval stacks put an LLM inside that path, to synthesize, rank, label or extract; the framework depends on no LLM SDK, and this record states what the server computes and what it leaves to the LLM calling it.

## Decisions

### The calling LLM synthesizes and steers; the server computes deterministic projections.

The server returns stratified samples, typed summaries, typed edges and category-tagged memories, and the client's LLM composes them: map-reduce over page summaries through `analysis_store` and `analysis_query` is the synthesis, and the describe, aggregate, filter, sample, semantic and path modes of `analysis_query` are the loop it steers. Outputs are structured rather than prose, since their reader is a model. Whatever the server scores or filters is deterministic and local, and no part of it needs an API key.

### Summary strategies are deterministic by contract, proven for the built-ins and stated for the rest.

A strategy's `generate` calls no network, LLM or I/O (`src/mcp/analysis-layer/summary-strategies/types.ts`). JavaScript cannot sandbox a host function, so enforcement reaches as far as the framework owns the code: a test runs every built-in strategy twice over one corpus and requires identical output. A strategy a host registers through `registerSummaryStrategy` carries the contract at that seam, and its determinism, like that of the `rule.evaluate` functions `rule-violation` awaits, is the host's responsibility. Nothing runs a strategy twice in production.

### A session is a graph of models, and every shape-sensitive analysis reads one model.

Multi-hop ingestion stores the records of every model it reaches under one `analysis_id`, and the edge graph over them is what path queries walk. Aggregate, filter, sample, summarize and semantic record search take a `model` scope: a single-model session resolves it, and a multi-model session without one is refused with an error naming each model and its record count. The rule lives in the adapter (`resolveModelScope` in `src/runtime/integrations/pgvector/ingested-records.ts`), so every caller of the query path inherits it; `describeSession` lists every model with its count. The stratifier CTEs join edges by `src_model` as well as `src_id`, and take the analysis-id placeholder from `ParamRef.analysisIdParam`.

### Analysis storage is gated apart from operation memory.

A tool with `static requiresAnalysisStorage`, set by `BaseAnalysisTool` and so by five of the six `analysis_*` tools, registers only when `ToolRegistryConfig.analysisStorageEnabled` is true; `requiresVectorStorage`, set by the operations family and by `analysis_act`, which extends `SaveModelBaseTool` to write through the data layer, answers to `vectorStorageEnabled`. The two gates mirror the `core` and `analysis` migration groups and compose freely; the framework reads no environment variable for either.

### Record recall may rerank with a local cross-encoder, per query.

`analysis_query` in semantic mode with `target: 'records'` takes `rerank`: the runtime facade (`src/runtime/vector-storage-ingested-records.ts`) asks the adapter for a cosine-ranked pool of `overFetch` times `topK` (5 by default, at most 20; the adapter caps any pool at 100), scores the pool with a local cross-encoder (`Xenova/ms-marco-MiniLM-L-6-v2`, quantised, through `src/runtime/reranking.ts`), and cuts to `topK`. The model loads lazily, scores deterministically, and needs no key; without the optional `@huggingface/transformers` the facade returns no scores and recall keeps cosine order. `./runtime` exports the facade as `reranking`, for a deployer's own candidate lists.

### Community summarization, schema-aware chunking and concept discovery are deferred, with their shape fixed.

Community summarization detects communities deterministically (seeded label propagation or Leiden, ties broken over sorted ids) as a graph-stratifier family over `ingested_edges`, summarizes each through the `SummaryStrategy` registry into `analysis_memories` rows of category `community_summary:<strategy>`, and leaves the map-reduce over them to the client. Both its preconditions hold: sessions are scoped by model as above, and `analysis_query` serves record-level semantic search and path queries. The deferral still holds, because no consumer asks holistic questions of a whole corpus and how re-ingest invalidates communities whose edges changed is undesigned. Chunking stores chunks as rows keyed to their record (`analysis_id`, `model`, `record_id`, `chunk_index`), chunks only attributes of the `text` kind, embeds them with the same local pipeline, deduplicates results by record, and takes its policy from `AnalysisLayer.buildEmbeddingText` options and the ingested-records adapter; embedding text is capped at 512 characters by default (`src/runtime/embedding-text.ts`). Concept discovery clusters deterministically, as `semantic-cluster` does by taking the first k records as anchors and assigning each record to its nearest anchor in one pass; `AnalysisLayer` has no stratifier method, so it arrives as a summary strategy or as a new `AnalysisLayer` method with discovery as its consumer. A discovered cluster is described by what the schema knows (dominant edge types, kind and value distributions, representative records), persists as `analysis_memories` rows of category `concept_candidate`, and is never registered into `DomainRegistry` on its own: a deployer promotes it.

## Rejected

- An LLM on the server, for synthesis, labels or entity extraction: keys, per-call cost and nondeterminism, to duplicate the LLM every MCP client already is.
- A hosted reranker: an API key, a cost per call, and a third party reading the corpus.
- Reranking every query, or inside the SQL adapter: most queries do not need a second model's latency, and inference belongs beside the embedder, not in storage.
- A bigger or instruction-tuned embedding model in place of a reranker: it stays a bi-encoder that never sees query and record together, and raises the ingest cost of every record instead of the query cost of one pool.
- Labelling a discovered cluster by the text nearest its centroid: fragile and often unrepresentative, so at most one field of the structural description, never the label.
- Learned or feedback-trained reranking on the server: it belongs in a deployer's stack.
- Unseeded community detection: the same corpus must yield the same communities.
- Fixed-window chunking of every record: most records are short rows, and chunks would bury their whole-record signal.
- A default model for an unscoped multi-model query, or aggregates across models: records carry no root marker, and a statistic over mixed shapes looks right and is wrong.
- Requiring `vectorStorageEnabled` for the analysis tools as well, or reading `ANALYSIS_ENABLED`: the first couples the gates again, the second hides configuration in the environment.
- Running strategies twice in production to catch nondeterminism: it doubles the cost of every page for what the test catches once.

## Left open

- An opt-in tool family carrying its own LLM client, a sibling of `BaseAnalysisTool` gated like the storage flags, never inside `AnalysisLayer` or a `SummaryStrategy`: reopens when a deployer needs unattended synthesis on the server.
- Community summarization: reopens with a consumer whose workload is holistic questions over a corpus, starting from re-ingest invalidation.
- Chunking: reopens when a consumer's `text` attributes routinely exceed the embedding window and retrieval measurably suffers.
- Concept discovery: reopens when a corpus outgrows its declared concepts, as concept-touch coverage reporting large untouched populations would show.

## References

`src/mcp/analysis-layer/`, `src/mcp/tools/analysis/`, `src/runtime/integrations/pgvector/`, `src/runtime/reranking.ts`, `src/runtime/embedding-text.ts`; `__tests__/lib/mcp/analysis-layer/summary-strategies/determinism.spec.ts`, `__tests__/lib/runtime/integrations/pgvector/ingested-records.spec.ts`, `__tests__/lib/runtime/vector-storage-ingested-records-rerank.spec.ts`.
