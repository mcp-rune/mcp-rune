/**
 * Edge Extraction — project a record into the typed edges analysis_ingest
 * persists, driven by the model's `static associations`.
 *
 *   class Book extends BaseModel {
 *     static associations = {
 *       belongsTo: { author: { target_model: 'author' } },               // record.author_id → Edge { dst_model: 'author' }
 *       hasMany:   { tags:   { target_model: 'tag'    } }                // record.tag_ids   → Edge[]
 *     }
 *   }
 *
 *   extractEdgesFromRecord({ id: 1, author_id: 7, tag_ids: [2,3] }, Book.associations, 'book')
 *     → [{ src: book/1 → author/7, edge_type: 'belongsTo:author' },
 *        { src: book/1 → tag/2,    edge_type: 'hasMany:tags'    },
 *        { src: book/1 → tag/3,    edge_type: 'hasMany:tags'    }]
 *
 * Pure function — no I/O. Consumed by the analysis ingest tool, which
 * persists the edges into `ingested_edges`, through
 * `analysisLayer.extractEdges(record)`. The text a record is embedded as
 * lives beside the store that embeds it, in `src/runtime/embedding-text.ts`.
 */

import type { AssociationConfig } from '#src/mcp/models/model-definitions.js'
import type { Edge } from '#src/runtime/vector-storage-definitions-ingested-edges.js'

export type HopFollow = 'declared' | 'declared+fk' | 'none'

export interface ExtractOptions {
  /** Controls which `_id`-shaped fields become edges. */
  hopFollow?: HopFollow
}

/**
 * Extract edges from a single record using its model's declared associations.
 *
 * `belongsTo` → one edge per non-null `<rel>_id`.
 * `hasMany` → one edge per element of `<singular>_ids`, when present.
 * `declared+fk` mode → also emits `edge_type: 'fk:<field>'` for undeclared
 *   `*_id` fields (excluding the record's own `id`).
 */
export function extractEdgesFromRecord(
  record: Record<string, unknown>,
  associations: AssociationConfig | undefined,
  sourceModel: string,
  options: ExtractOptions = {}
): Edge[] {
  const hopFollow = options.hopFollow ?? 'declared'
  if (hopFollow === 'none') return []

  const srcId = record.id != null ? String(record.id) : null
  if (!srcId) return []

  const edges: Edge[] = []
  const declaredFields = new Set<string>()

  const belongsTo = associations?.belongsTo
  if (belongsTo) {
    for (const [rel, assoc] of Object.entries(belongsTo)) {
      const fkField = `${rel}_id`
      declaredFields.add(fkField)
      const dstIdRaw = record[fkField]
      if (dstIdRaw == null) continue
      edges.push({
        src_model: sourceModel,
        src_id: srcId,
        dst_model: assoc.target_model,
        dst_id: String(dstIdRaw),
        edge_type: `belongsTo:${rel}`
      })
    }
  }

  const hasMany = associations?.hasMany
  if (hasMany) {
    for (const [rel, assoc] of Object.entries(hasMany)) {
      const singular = rel.endsWith('s') ? rel.slice(0, -1) : rel
      const idsField = `${singular}_ids`
      declaredFields.add(idsField)
      const raw = record[idsField]
      if (!Array.isArray(raw)) continue
      for (const dstIdRaw of raw) {
        if (dstIdRaw == null) continue
        edges.push({
          src_model: sourceModel,
          src_id: srcId,
          dst_model: assoc.target_model,
          dst_id: String(dstIdRaw),
          edge_type: `hasMany:${rel}`
        })
      }
    }
  }

  if (hopFollow === 'declared+fk') {
    for (const [field, value] of Object.entries(record)) {
      if (value == null) continue
      if (field === 'id') continue
      if (!field.endsWith('_id')) continue
      if (declaredFields.has(field)) continue
      const dstModel = inferModelFromIdField(field)
      edges.push({
        src_model: sourceModel,
        src_id: srcId,
        dst_model: dstModel,
        dst_id: String(value),
        edge_type: `fk:${field}`
      })
    }
  }

  return edges
}

function inferModelFromIdField(field: string): string {
  return field.slice(0, -3)
}
