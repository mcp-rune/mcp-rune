/**
 * Where a record id becomes part of a backend path.
 *
 * Every place that writes an id, a parent id or a parent path into the path
 * of a backend request passes it through `encodeIdPath`: the endpoint
 * resolver (record paths and `parent_path`), the custom-actions resolver
 * (`:id` and path params), the bulk and analysis write tools, nested
 * ingestion and the forms' nested option reads. An id is then always path
 * segments: it cannot add a query or a fragment, and it cannot climb out of
 * the path it was written into.
 *
 * Each '/'-separated segment is decoded, when it decodes, and encoded again,
 * so an id the caller already encoded reaches the wire unchanged (`a%20b`,
 * and `10.1000%2F182`, which is how an id that holds a slash is addressed),
 * while `?`, `#` and a literal `%` are encoded. A compound id
 * (`titles/42/assets/7`) keeps its separators. A segment that, once decoded
 * and split on '/' and '\', holds a `.` or `..` part is refused with
 * `IdPathError` (`..`, `%2e%2e`, `..%2F..%2Fusers`, `..%5Cusers`).
 */

/** An id whose path would climb out of where it is written: a `.` or `..` segment. */
export class IdPathError extends Error {
  constructor(id: string) {
    super(`The id "${id}" holds a "." or ".." path segment, which no record id may hold.`)
    this.name = 'IdPathError'
  }
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** `id` as backend path segments: each segment encoded once, the '/' separators kept. */
export function encodeIdPath(id: string): string {
  const text = String(id)
  return text
    .split('/')
    .map((segment) => {
      const plain = decoded(segment)
      // A backend or proxy that decodes before it normalizes reads an encoded
      // '/' or '\' as a separator, so each part between them counts too.
      if (plain.split(/[/\\]/).some((part) => part === '.' || part === '..')) {
        throw new IdPathError(text)
      }
      return encodeURIComponent(plain)
    })
    .join('/')
}
