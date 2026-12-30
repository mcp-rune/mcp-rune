/**
 * Shared helpers for server-side MCP App schema generators and handlers.
 */

import type { ToolResult } from '#src/mcp/tools/tool-result.js'

import type { AppModelClass } from './app-shared-entities.js'

/**
 * An app tool's error result: `{ error, ...details }` as JSON text, marked
 * `isError`. Every failure an app answers is one, since the SDK refuses a
 * complete result without the structured content an app's output schema
 * declares, and a view shows the `error` it reads from it.
 */
export function appError(message: string, details: Record<string, unknown> = {}): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message, ...details }) }],
    isError: true
  }
}

/** The error result for a model the app does not serve, naming the ones it does. */
export function unknownModel(model: unknown, modelNames: readonly string[]): ToolResult {
  return appError(`Unknown model: ${String(model)}. Available: ${modelNames.join(', ')}`)
}

/**
 * A schema derived once per key and handed to each caller as its own copy:
 * `derive` runs on the first call for a key, and every call answers a deep
 * copy of what it derived, so a handler that fills the schema in for its
 * request (a title, a form field's options, the model it lists) changes
 * nothing another request reads. A schema derives from model, form and
 * prompt classes only, fixed for the life of the process, and is plain data;
 * the keys are the models an app serves, so the memo holds one per model.
 */
export function derivedOnce<V>(derive: (key: string) => V): (key: string) => V {
  const derived = new Map<string, V>()
  return (key) => {
    if (!derived.has(key)) derived.set(key, derive(key))
    return structuredClone(derived.get(key) as V)
  }
}

/** A record as a picker lists it: its id, the model's display value and its lookup fields. */
export function pickerRow(
  ModelClass: AppModelClass,
  record: Record<string, unknown>
): { id: unknown; display: string; [key: string]: unknown } {
  const instance = new ModelClass(record)
  return { id: record.id, display: instance.displayValue, ...instance.lookupFields }
}

/** Humanize a snake_case field name, stripping _id/_ids suffixes. */
export function humanize(str: string): string {
  return str
    .replace(/_id$/, '')
    .replace(/_ids$/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Extract structured error metadata for logging. */
export function errorMeta(err: unknown): Record<string, unknown> {
  const e = err as Record<string, unknown>
  const message = e instanceof Error ? e.message : String(e)
  const cause = e instanceof Error ? e.cause : undefined
  return {
    errorType: (e as { constructor?: { name?: string } }).constructor?.name,
    error: message,
    ...((e as { response?: { status?: number } }).response?.status && {
      httpStatus: (e as { response: { status: number } }).response.status
    }),
    ...((e as { code?: string }).code && { code: (e as { code: string }).code }),
    ...(cause instanceof Error && { cause: cause.message })
  }
}

/**
 * Pluralize a model name to get its API endpoint.
 * Handles common English irregular plurals.
 */
export function pluralize(name: string): string {
  if (name.endsWith('y') && !name.endsWith('ay') && !name.endsWith('ey') && !name.endsWith('oy')) {
    return name.slice(0, -1) + 'ies'
  }
  if (name.endsWith('s') || name.endsWith('x') || name.endsWith('sh') || name.endsWith('ch')) {
    return name + 'es'
  }
  return name + 's'
}
