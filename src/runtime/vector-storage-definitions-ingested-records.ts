export interface RecordEmbedding {
  /** Index into the `records` array this embedding corresponds to. */
  recordIndex: number
  /** Embedding vector. */
  vector: Float32Array
  /** The textification fed to the embedding model — persisted for audit/recall. */
  text: string
}

export interface IngestParams {
  analysisId: string
  model: string
  records: ReadonlyArray<{ id?: string; data: Record<string, unknown> }>
  /** Optional per-record embeddings; when absent, embedding columns stay NULL. */
  embeddings?: ReadonlyArray<RecordEmbedding>
}

export interface AggregateQuery {
  mode: 'aggregate'
  groupBy: string
  /**
   * Model scope. Required when the session holds records from more than one
   * model (hop-expanded sessions); resolved automatically when it holds one.
   */
  model?: string
}

export interface FilterQuery {
  mode: 'filter'
  where: Record<string, unknown>
  limit?: number
  /** Model scope — same resolution rule as `AggregateQuery.model`. */
  model?: string
  /**
   * Hard ceiling on returned rows. Defaults to 200 — the guard that keeps a
   * query result inside an LLM's context window. `analysis_summarize` raises
   * it because its records are aggregated server-side and never reach context.
   */
  cap?: number
}

export interface ProximityParams {
  /** Date/datetime field to center the proximity window on. */
  field: string
  /** Center date in ISO 8601 format (e.g., "2026-03-15"). */
  origin: string
  /** Time window around origin, e.g., "7 days", "2 weeks", "1 month". */
  window: string
  /** Bucket interval for stratification within the window (e.g., "1 day"). */
  bucket?: string
}

export type GraphStratifierSpec =
  | { kind: 'concept'; concept: string; targetModels: ReadonlyArray<string> }
  | { kind: 'edge'; edge_type: string; bucket?: 'present' | 'count' }
  | { kind: 'cluster'; k: number }

export interface SampleQuery {
  mode: 'sample'
  sampleSize?: number
  /** Model scope — same resolution rule as `AggregateQuery.model`. */
  model?: string
  /**
   * Hard ceiling on sampled rows. Defaults to 50. Raised by
   * `analysis_summarize`, whose sample is aggregated server-side.
   */
  cap?: number
  stratifyBy?: string
  where?: Record<string, unknown>
  proximity?: ProximityParams
  /**
   * Graph-aware partition dimensions composed with `where` / `proximity`
   * / `stratifyBy`. Up to 3 to bound the cross-product.
   */
  stratifiers?: ReadonlyArray<GraphStratifierSpec>
}

export type IngestedDataQuery = AggregateQuery | FilterQuery | SampleQuery

export interface SessionDescriptor {
  /**
   * Every model in the session with its live record count, ordered by count
   * descending then name. Hop-expanded ingestion stores destination models
   * under the same analysis id, so sessions are graphs of models — shape-
   * sensitive queries scope to one model at a time.
   */
  models: Array<{ model: string; count: number }>
  totalRecords: number
}

export interface SessionGraphInfo {
  edgeTypes: string[]
  embeddedRecordCount: number
  totalRecordCount: number
}

export interface SemanticRecordSearchOptions {
  /** Model scope — same resolution rule as `AggregateQuery.model`. */
  model?: string
  /** Maximum hits (default 10, capped at 100). */
  topK?: number
  /** Optional JSONB pre-filter — same syntax as `FilterQuery.where`; composed into the same SQL statement as the vector ranking. */
  where?: Record<string, unknown>
  /** Cosine-similarity floor. Omitted = rank-only, no threshold. */
  minSimilarity?: number
  /**
   * Two-stage retrieval (the analysis record): over-fetch a candidate pool by cosine, then
   * rerank it with the local cross-encoder and cut to `topK`. Off by default;
   * degrades to cosine order when transformers is unavailable.
   */
  rerank?: boolean
  /**
   * Candidate-pool multiplier for reranking. The cosine stage fetches
   * `topK * overFetch` candidates (default 5, capped so the pool stays small
   * enough for the cross-encoder to score quickly).
   */
  overFetch?: number
}

export interface SemanticRecordHit {
  record: Record<string, unknown>
  similarity: number
}

export interface DryRunResult {
  matchedCount: number
  sampleIds: string[]
  sampleData: Array<Record<string, unknown> & { ingestedAt: string }>
  earliestIngestedAt: string | null
  latestIngestedAt: string | null
}

export interface IngestedRecordsAdapter {
  storeRecords(params: IngestParams): Promise<number>
  queryRecords(analysisId: string, query: IngestedDataQuery): Promise<Record<string, unknown>[]>
  searchRecordsSemantic(
    analysisId: string,
    embedding: ArrayLike<number>,
    options?: SemanticRecordSearchOptions
  ): Promise<SemanticRecordHit[]>
  getEmbeddingsForRecords(
    analysisId: string,
    model: string,
    recordIds: ReadonlyArray<string>
  ): Promise<Map<string, Float32Array>>
  getRecordsWithoutEmbeddings(
    analysisId: string,
    model: string,
    limit: number
  ): Promise<Array<{ recordId: string; data: Record<string, unknown> }>>
  updateRecordEmbeddings(
    analysisId: string,
    model: string,
    updates: ReadonlyArray<{ recordId: string; vector: Float32Array; text: string }>
  ): Promise<number>
  getSessionGraphInfo(analysisId: string): Promise<SessionGraphInfo>
  describeSession(analysisId: string): Promise<SessionDescriptor | null>
  getRecordCount(analysisId: string, model: string): Promise<number>
  getRecordIds(analysisId: string, model: string): Promise<string[]>
  getRecordIdsFiltered(
    analysisId: string,
    model: string,
    where?: Record<string, unknown>
  ): Promise<string[]>
  getRecordsForDryRun(
    analysisId: string,
    model: string,
    where?: Record<string, unknown>,
    sampleLimit?: number
  ): Promise<DryRunResult>
  clearRecords(analysisId: string): Promise<number>
  cleanupExpired(): Promise<number>
}
