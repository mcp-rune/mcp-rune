/**
 * Scope judgement for a resource server.
 *
 * A scope string is the space-delimited list of RFC 6749 §3.3. An operation
 * declares the scopes it requires; a token satisfies it when every required
 * scope is granted, either directly or through a scope implication: a broader
 * scope names the narrower ones it implies, e.g. `{ 'tasks:write': ['tasks:read'] }`,
 * and implications are followed transitively. See the authorization record.
 *
 * `offline_access` governs whether the authorization server issues a refresh
 * token; it grants nothing on this resource, so it is never required and
 * never advertised.
 */

export type ScopeImplications = Readonly<Record<string, readonly string[]>>

const OFFLINE_ACCESS = 'offline_access'

export function parseScope(scope: string | null | undefined): string[] {
  return (scope ?? '').split(/\s+/).filter(Boolean)
}

/** The scopes this resource may advertise or require: deduplicated, never `offline_access`. */
export function resourceScopes(scopes: Iterable<string>): string[] {
  return [...new Set(scopes)].filter((scope) => scope !== OFFLINE_ACCESS)
}

export function expandImpliedScopes(
  granted: Iterable<string>,
  implications: ScopeImplications = {}
): Set<string> {
  const expanded = new Set<string>()
  const pending = [...granted]
  while (pending.length > 0) {
    const scope = pending.pop()!
    if (expanded.has(scope)) continue
    expanded.add(scope)
    pending.push(...(implications[scope] ?? []))
  }
  return expanded
}

/** The required scopes the granted ones do not satisfy, in declaration order. */
export function missingScopes(
  granted: Iterable<string>,
  required: readonly string[],
  implications: ScopeImplications = {}
): string[] {
  const satisfied = expandImpliedScopes(granted, implications)
  return resourceScopes(required).filter((scope) => !satisfied.has(scope))
}

/** Whether `granted`, already expanded by its implications, satisfies every one of `required`. */
export function grantsAll(granted: Iterable<string>, required: readonly string[]): boolean {
  return missingScopes(granted, required).length === 0
}
