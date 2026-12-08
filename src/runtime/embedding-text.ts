/**
 * Embedding text — the deterministic text a record is embedded as.
 *
 *   buildEmbeddingText({ id: 1, title: 'X', summary: 'A short novel' })
 *     → "summary: A short novel. title: X"   // string attrs only, sorted, *_id fields skipped
 *
 * Pure function, no I/O. The ingested-records store embeds this text, and
 * projection code reaches it as `analysisLayer(name).buildEmbeddingText(record)`.
 */

export interface EmbeddingTextOptions {
  /** When provided, restrict to this field list. Otherwise all string-valued attributes. */
  fields?: ReadonlyArray<string>
  /** Cap on the rendered string. Default 512. */
  maxLength?: number
}

/**
 * Deterministic textification of a record for embedding.
 *
 * Concatenates `${field}: ${value}` for each string-valued attribute, sorted
 * by field name. Excludes `id` and any `*_id` (not semantically meaningful as
 * text). Truncates at `maxLength` with " …" suffix.
 */
export function buildEmbeddingText(
  record: Record<string, unknown>,
  options: EmbeddingTextOptions = {}
): string {
  const maxLength = options.maxLength ?? 512
  const allowed = options.fields ? new Set(options.fields) : null

  const parts: string[] = []
  const keys = Object.keys(record).sort()
  for (const key of keys) {
    if (key === 'id') continue
    if (key.endsWith('_id')) continue
    if (allowed && !allowed.has(key)) continue
    const value = record[key]
    if (value == null) continue
    if (typeof value === 'string') {
      if (value.length === 0) continue
      parts.push(`${key}: ${value}`)
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      parts.push(`${key}: ${String(value)}`)
    }
  }

  const joined = parts.join('. ')
  if (joined.length <= maxLength) return joined
  return joined.slice(0, maxLength - 2) + ' …'
}
