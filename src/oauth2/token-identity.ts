/**
 * What a resource server may keep about a bearer token: a digest of it, and
 * the principal its introspection names. A raw token is a credential, so it
 * never becomes a map key, a log field or a rate-limit key.
 */

import { createHash } from 'node:crypto'

/** SHA-256 of the token, hex-encoded. */
export function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * The principal an active introspection result names: its subject, else the
 * client it was issued to, else the token's digest when the authorization
 * server names neither. One issuer is trusted (the authorization record), so a subject
 * identifies a principal without the issuer.
 */
export function principalOf(
  introspection: { sub?: unknown; client_id?: unknown },
  token: string
): string {
  if (typeof introspection.sub === 'string' && introspection.sub) return `sub:${introspection.sub}`
  if (typeof introspection.client_id === 'string' && introspection.client_id) {
    return `client:${introspection.client_id}`
  }
  return `token:${tokenDigest(token)}`
}
