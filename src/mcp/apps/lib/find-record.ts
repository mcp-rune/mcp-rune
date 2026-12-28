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

/** Reads in flight at once, as the analysis tools cap theirs. */
const CONCURRENT_READS = 5

/** `read` over every item, a few at a time, answering in the items' order. */
export async function readEach<Item, Result>(
  items: Item[],
  read: (item: Item) => Promise<Result>
): Promise<Result[]> {
  const results = new Array<Result>(items.length)
  const queue = items.entries()
  const worker = async (): Promise<void> => {
    for (const [i, item] of queue) results[i] = await read(item)
  }
  await Promise.all(Array.from({ length: CONCURRENT_READS }, worker))
  return results
}
