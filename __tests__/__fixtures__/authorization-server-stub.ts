/**
 * An in-process OAuth authorization server on a real HTTP listener, for
 * integration tests of the resource server. It serves discovery metadata, an
 * authorization endpoint that approves at once, a token endpoint, RFC 7591
 * registration and RFC 7662 introspection; every token it issues is bound to
 * `resource`.
 */

import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import express from 'express'

export interface AuthorizationServerStub {
  url: string
  /** The `issuer` its metadata carries. */
  issuer: string
  /** Mint an active access token carrying `scope`, as if a client had obtained it; without one, introspection omits `scope`. */
  issueToken(scope?: string): string
  close(): Promise<void>
}

export interface AuthorizationServerStubOptions {
  /** The `issuer` its metadata carries, built from the listener's URL; the URL itself by default. */
  issuer?: (url: string) => string
}

export async function startAuthorizationServerStub(
  resource: string,
  { issuer = (url) => url }: AuthorizationServerStubOptions = {}
): Promise<AuthorizationServerStub> {
  const tokens = new Map<string, { scope?: string }>()
  const codes = new Map<string, { scope: string }>()
  const app = express()
  app.use(express.urlencoded({ extended: true }))
  app.use(express.json())

  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server))
  })
  const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`

  const issueToken = (scope?: string): string => {
    const token = randomUUID()
    tokens.set(token, { scope })
    return token
  }

  const metadata = {
    issuer: issuer(url),
    authorization_endpoint: `${url}/oauth/authorize`,
    token_endpoint: `${url}/oauth/token`,
    introspection_endpoint: `${url}/oauth/introspect`,
    registration_endpoint: `${url}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic']
  }
  app.get('/.well-known/oauth-authorization-server', (_req, res) => {
    res.json(metadata)
  })
  app.get('/.well-known/openid-configuration', (_req, res) => {
    res.json(metadata)
  })

  app.get('/oauth/authorize', (req, res) => {
    const query = req.query as Record<string, string>
    const code = randomUUID()
    codes.set(code, { scope: query.scope ?? '' })
    const redirect = new URL(query.redirect_uri!)
    redirect.searchParams.set('code', code)
    if (query.state) redirect.searchParams.set('state', query.state)
    res.redirect(redirect.toString())
  })

  app.post('/oauth/token', (req, res) => {
    const grant = codes.get(req.body.code)
    if (req.body.grant_type !== 'authorization_code' || !grant) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    codes.delete(req.body.code)
    res.json({
      access_token: issueToken(grant.scope),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: grant.scope
    })
  })

  app.post('/oauth/register', (req, res) => {
    res.status(201).json({ ...req.body, client_id: randomUUID() })
  })

  app.post('/oauth/introspect', (req, res) => {
    const token = tokens.get(req.body.token)
    res.json(
      token
        ? { active: true, ...(token.scope !== undefined && { scope: token.scope }), aud: resource }
        : { active: false }
    )
  })

  return {
    url,
    issuer: metadata.issuer,
    issueToken,
    close: () => new Promise<void>((resolve) => listener.close(() => resolve()))
  }
}
