/**
 * The output schemas of the data tools: what each one's `structuredContent`
 * holds, as `tools/list` declares it.
 *
 * The data tools serve every model through a `model` argument, so a schema
 * is per tool, never per model: `find_records` answers an envelope naming
 * its model, whose record is one of the models' record schemas, chosen by
 * the `model` constant. Each schema is built once and handed to every
 * server built for a request, which compiles it once.
 */

import type { ModelLayerFactory } from '#src/mcp/model-layer/model-layer.js'
import type { ModelsRegistry } from '#src/mcp/models/model-definitions.js'
import type { JsonSchema } from '#src/mcp/protocol/protocol-definitions.js'

const STRINGS: JsonSchema = { type: 'array', items: { type: 'string' } }
const RECORD_ID: JsonSchema = { type: ['string', 'integer', 'null'], description: 'The record id' }

export const LIST_MODELS_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    models: {
      type: 'array',
      description: 'Every model the server serves',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The name tools take as `model`' },
          endpoint: { type: 'string' },
          description: { type: 'string' },
          attributes: { ...STRINGS, description: 'The attribute names' },
          required_attributes: STRINGS,
          read_only: { type: 'boolean' },
          parent: {
            type: ['string', 'array'],
            items: { type: 'string' },
            description: 'The model or models a nested model lives under'
          },
          standalone: { type: 'boolean' },
          searchable_by: STRINGS,
          enum_fields: STRINGS,
          belongs_to: STRINGS,
          has_many: STRINGS,
          actions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                method: { type: 'string' },
                description: { type: 'string' }
              },
              required: ['name', 'method']
            }
          },
          filterable_search: {
            type: 'object',
            properties: {
              available: { type: 'boolean' },
              filter_count: { type: 'integer' },
              hint: { type: 'string' }
            }
          }
        },
        required: ['name', 'attributes', 'read_only']
      }
    }
  },
  required: ['models']
}

const PAGINATION: JsonSchema = {
  type: 'object',
  description:
    "Where this page sits in the list, as the model's convention reports it: the default convention passes the backend's `meta` through unchanged, or answers `page`, `per_page` and `total` when the backend sends none"
}

function definitionRef(model: string): string {
  return `#/$defs/${encodeURIComponent(model.replace(/~/g, '~0').replace(/\//g, '~1'))}`
}

const findRecordsSchemas = new WeakMap<ModelsRegistry, JsonSchema>()

/**
 * The output schema of `find_records` over `models`: `{ model, record }`
 * for a record found by id, `{ model, records, pagination }` for a list,
 * each record typed by its model's record schema.
 */
export function findRecordsOutputSchema(
  models: ModelsRegistry,
  modelLayer: ModelLayerFactory
): JsonSchema {
  const known = findRecordsSchemas.get(models)
  if (known) return known
  const names = Object.keys(models)
  const schema: JsonSchema = {
    type: 'object',
    properties: {
      model: {
        type: 'string',
        ...(names.length > 0 && { enum: names }),
        description: 'The model the record or records belong to'
      },
      record: { type: 'object', description: 'The record found by id' },
      records: { type: 'array', items: { type: 'object' }, description: 'One page of records' },
      pagination: PAGINATION
    },
    required: ['model'],
    oneOf: [{ required: ['record'] }, { required: ['records'] }],
    ...(names.length > 0 && {
      anyOf: names.map((name) => ({
        properties: {
          model: { const: name },
          record: { $ref: definitionRef(name) },
          records: { items: { $ref: definitionRef(name) } }
        }
      })),
      $defs: Object.fromEntries(names.map((name) => [name, modelLayer(name).recordSchema]))
    })
  }
  findRecordsSchemas.set(models, schema)
  return schema
}

export const CREATE_MODEL_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    status: { const: 'created' },
    model: { type: 'string' },
    id: RECORD_ID
  },
  required: ['status', 'model']
}

export const UPDATE_MODEL_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    status: { const: 'updated' },
    model: { type: 'string' },
    id: { type: 'string', description: 'The record id' }
  },
  required: ['status', 'model', 'id']
}

export const DELETE_MODEL_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    success: { const: true },
    deleted: {
      type: 'object',
      properties: { model: { type: 'string' }, record_id: { type: 'string' } },
      required: ['model', 'record_id']
    }
  },
  required: ['success', 'deleted']
}

export const BULK_ACTION_MODELS_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    summary: {
      type: 'object',
      properties: {
        total: { type: 'integer' },
        succeeded: { type: 'integer' },
        failed: { type: 'integer' },
        action: { enum: ['create', 'update', 'delete'] }
      },
      required: ['total', 'succeeded', 'failed', 'action']
    },
    results: {
      type: 'array',
      description: 'One outcome per record, in the order the records were given',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          id: RECORD_ID,
          status: {
            type: 'string',
            description: '`created`, `updated` or `deleted` when it succeeded'
          },
          errors: STRINGS,
          status_code: { type: 'integer' }
        },
        required: ['index', 'status']
      }
    }
  },
  required: ['summary', 'results']
}
