/**
 * A backend API on a real HTTP listener that accepts only tokens issued for
 * its own audience, as the MCP authorization specification asks of an
 * upstream API. It introspects each bearer token at the authorization server
 * with its own client credentials and answers `401` unless the token is
 * active and its `aud` names the backend; otherwise `GET /whoami` answers the
 * token's `sub` and `client_id`. It records every request it answered with a
 * token, by the token's digest, never the token.
 */

import { createHash } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import express from 'express'

export interface BackendRequest {
  tokenDigest: string
  status: number
  sub?: string
  client_id?: string
}

export interface BackendStub {
  url: string
  /** Every request that carried a bearer token, oldest first. */
  readonly requests: readonly BackendRequest[]
  close(): Promise<void>
}

export interface BackendStubOptions {
  /** The authorization server's RFC 7662 introspection endpoint. */
  introspectionEndpoint: string
  /** The `aud` a token must name. */
  audience: string
  clientId: string
  clientSecret: string
}

export function digestOf(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function startBackendStub({
  introspectionEndpoint,
  audience,
  clientId,
  clientSecret
}: BackendStubOptions): Promise<BackendStub> {
  const requests: BackendRequest[] = []
  const app = express()

  app.get('/whoami', async (req, res) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (token === undefined) {
      res.status(401).json({ error: 'invalid_token' })
      return
    }
    const reply = await fetch(introspectionEndpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
      },
      body: new URLSearchParams({ token }).toString()
    })
    const introspection = (await reply.json()) as {
      active: boolean
      aud?: string | string[]
      sub?: string
      client_id?: string
    }
    const audiences = [introspection.aud ?? []].flat()
    const accepted = introspection.active && audiences.includes(audience)
    const status = accepted ? 200 : 401
    requests.push({
      tokenDigest: digestOf(token),
      status,
      ...(accepted && introspection.sub !== undefined && { sub: introspection.sub }),
      ...(accepted &&
        introspection.client_id !== undefined && {
          client_id: introspection.client_id
        })
    })
    if (!accepted) {
      res.status(401).json({ error: 'invalid_token' })
      return
    }
    res.json({ sub: introspection.sub ?? null, client_id: introspection.client_id ?? null })
  })

  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server))
  })

  return {
    url: `http://127.0.0.1:${(listener.address() as AddressInfo).port}`,
    get requests() {
      return requests
    },
    close: () => {
      listener.closeAllConnections()
      return new Promise<void>((resolve) => listener.close(() => resolve()))
    }
  }
}
