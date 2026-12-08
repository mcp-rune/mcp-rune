/**
 * Embedding Service - Shared Utility
 *
 * Generates text embeddings using a local model (all-MiniLM-L6-v2).
 * Not vendor-specific — any vector storage backend uses this to produce embeddings.
 *
 * Uses @huggingface/transformers for local inference:
 * - 384 dimensions, no API keys required
 * - Model downloaded on first use, cached thereafter
 * - Lazy-loaded: no startup cost until first embed() call
 *
 * @example
 * import { embed, embedBatch, getEmbeddingDimensions } from '#src/runtime/embeddings.js'
 *
 * const vector = await embed('Created deal BBC Drama Package')
 * // Float32Array(384)
 */

import type * as Transformers from '@huggingface/transformers'

import * as logger from '#src/runtime/logger.js'

const MODEL_NAME = 'sentence-transformers/all-MiniLM-L6-v2'
const EMBEDDING_DIMENSIONS = 384

type FeatureExtractionPipeline = (
  text: string | string[],
  options: { pooling: string; normalize: boolean }
) => Promise<{ data: Float32Array; dims?: number[] }>

let pipeline: FeatureExtractionPipeline | null = null
let initPromise: Promise<FeatureExtractionPipeline> | null = null

/** Load the embedding model lazily */
async function getOrCreatePipeline(): Promise<FeatureExtractionPipeline> {
  if (pipeline) return pipeline

  if (initPromise) return initPromise

  initPromise = (async () => {
    let transformers: typeof Transformers
    try {
      transformers = await import('@huggingface/transformers')
    } catch {
      throw new Error(
        'Local embeddings require @huggingface/transformers. Install it: npm install @huggingface/transformers'
      )
    }
    // fp32 is the only precision `dtype` can select for this repository: its
    // quantised ONNX files carry names `dtype` does not resolve. The model's
    // precision is part of what every stored vector depends on, so loading
    // another one, by `dtype` or by file name, makes new vectors incomparable
    // with those already stored.
    const p = (await transformers.pipeline('feature-extraction', MODEL_NAME, {
      dtype: 'fp32'
    })) as unknown as FeatureExtractionPipeline
    pipeline = p
    logger.info('Embedding model loaded', {
      service: 'embeddings',
      model: MODEL_NAME,
      dimensions: EMBEDDING_DIMENSIONS
    })
    return p
  })()

  return initPromise
}

/**
 * Pre-warm the embedding model (optional)
 *
 * Call at startup to avoid cold-start latency on first embed().
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export async function initEmbeddings(): Promise<void> {
  await getOrCreatePipeline()
}

/** Embed a single text string */
export async function embed(text: string): Promise<Float32Array> {
  const extractor = await getOrCreatePipeline()
  const output = await extractor(text, { pooling: 'mean', normalize: true })
  return output.data
}

/**
 * Embed multiple texts in a single batched forward pass. The pipeline accepts
 * an array and returns one tensor of shape `[texts.length, dims]`; we slice its
 * flat `data` into per-text vectors instead of running one inference per text.
 */
export async function embedBatch(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return []
  const extractor = await getOrCreatePipeline()
  const output = await extractor(texts, { pooling: 'mean', normalize: true })
  const flat = output.data as Float32Array
  const dims = output.dims?.[output.dims.length - 1] ?? EMBEDDING_DIMENSIONS
  // The `vector(EMBEDDING_DIMENSIONS)` DB column and every stored embedding
  // assume this width. If a model swap changes it without the constant and the
  // migration following, fail here with a clear message rather than an opaque
  // pgvector "expected N dimensions" error at INSERT time.
  if (dims !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Embedding model produced ${dims}-dim vectors but the schema expects ${EMBEDDING_DIMENSIONS}. ` +
        `Update EMBEDDING_DIMENSIONS and the ingested_records / analysis_memories vector columns together.`
    )
  }
  const results: Float32Array[] = []
  for (let i = 0; i < texts.length; i++) {
    results.push(flat.slice(i * dims, (i + 1) * dims))
  }
  return results
}

/** Get the embedding dimensions for the current model */
export function getEmbeddingDimensions(): number {
  return EMBEDDING_DIMENSIONS
}
