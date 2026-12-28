import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'

/** One record by id, as its own copy, out of the `data` envelope some backends wrap it in. */
export async function findRecord(
  dataLayer: DataLayer,
  model: string,
  id: string
): Promise<Record<string, unknown>> {
  const answer = await dataLayer.find(model, id)
  return { ...((answer.data as Record<string, unknown>) || answer) }
}
