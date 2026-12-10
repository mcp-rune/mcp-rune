/**
 * An in-process OAuth authorization server on a real HTTP listener, for
 * integration tests of the resource server. It serves discovery metadata, an
 * authorization endpoint that approves at once, a token endpoint, RFC 7591
 * registration and RFC 7662 introspection. A token it issues is bound to
 * `resource`, issued by its `issuer` and to the subject `reader`, names no
 * client, unless the claims it is minted with say otherwise. A token it
 * revoked, or whose `exp` has passed, introspects as inactive.
 *
 * The token endpoint grants `client_credentials` to a client registered with
 * `registerClient` that authenticates with its secret, `client_secret_basic`
 * or `client_secret_post`, for scopes it was registered with: the token names
 * the client and no subject. Any other client is refused `invalid_client`.
 */

import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import express from 'express'

/** What introspection reports for a minted token, in place of the defaults. */
export interface TokenClaims {
  /** `null` leaves `sub` out of the introspection response. */
  sub?: string | null
  client_id?: string
  aud?: string
  /** `null` leaves `iss` out of the introspection response. */
  iss?: string | null
  /** Seconds since the epoch; without it, the token never expires. */
  exp?: number
}

export interface AuthorizationServerStub {
  url: string
  /** The `issuer` its metadata carries. */
  issuer: string
  /** Mint an active access token carrying `scope`, as if a client had obtained it; without one, introspection omits `scope`. */
  issueToken(scope?: string, claims?: TokenClaims): string
  /** Revoke a token at the authorization server, without telling the resource server. */
  revoke(token: string): void
  /** Allow the client-credentials grant to `clientId`, authenticated by `secret`, for `scope` at most. */
  registerClient(clientId: string, secret: string, scope: string): void
  /** How many tokens its token endpoint has issued. */
  readonly tokensIssued: number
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
  const tokens = new Map<
    string,
    {
      scope?: string
      claims: Required<Omit<TokenClaims, 'client_id' | 'exp'>> & TokenClaims
    }
  >()
  const codes = new Map<string, { scope: string }>()
  const clients = new Map<string, { secret: string; scope: string }>()
  let tokensIssued = 0
  const app = express()
  app.use(express.urlencoded({ extended: true }))
  app.use(express.json())

  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server))
  })
  const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`

  const metadata = {
    issuer: issuer(url),
    authorization_endpoint: `${url}/oauth/authorize`,
    token_endpoint: `${url}/oauth/token`,
    introspection_endpoint: `${url}/oauth/introspect`,
    registration_endpoint: `${url}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'client_credentials'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic']
  }

  const issueToken = (scope?: string, claims: TokenClaims = {}): string => {
    const token = randomUUID()
    tokens.set(token, {
      scope,
      claims: {
        sub: claims.sub === undefined ? 'reader' : claims.sub,
        client_id: claims.client_id,
        aud: claims.aud ?? resource,
        iss: claims.iss === undefined ? metadata.issuer : claims.iss,
        exp: claims.exp
      }
    })
    return token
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

  const authenticatedClient = (req: express.Request): string | undefined => {
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const [id, secret] = basic
      ? Buffer.from(basic, 'base64')
          .toString()
          .split(':')
          .map((part) => decodeURIComponent(part))
      : [req.body.client_id, req.body.client_secret]
    return id !== undefined && clients.get(id)?.secret === secret ? id : undefined
  }

  app.post('/oauth/token', (req, res) => {
    if (req.body.grant_type === 'client_credentials') {
      const clientId = authenticatedClient(req)
      if (clientId === undefined) {
        res.status(401).json({ error: 'invalid_client' })
        return
      }
      const allowed = clients.get(clientId)!.scope.split(' ')
      const requested: string[] = req.body.scope ? String(req.body.scope).split(' ') : allowed
      if (!requested.every((scope) => allowed.includes(scope))) {
        res.status(400).json({ error: 'invalid_scope' })
        return
      }
      const scope = requested.join(' ')
      tokensIssued++
      res.json({
        access_token: issueToken(scope, { sub: null, client_id: clientId }),
        token_type: 'Bearer',
        expires_in: 3600,
        scope
      })
      return
    }
    const grant = codes.get(req.body.code)
    if (req.body.grant_type !== 'authorization_code' || !grant) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    codes.delete(req.body.code)
    tokensIssued++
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
    const { exp } = token?.claims ?? {}
    if (!token || (exp !== undefined && exp * 1000 <= Date.now())) {
      res.json({ active: false })
      return
    }
    const { sub, client_id, aud, iss } = token.claims
    res.json({
      active: true,
      ...(token.scope !== undefined && { scope: token.scope }),
      ...(sub !== null && { sub }),
      ...(client_id !== undefined && { client_id }),
      aud,
      ...(iss !== null && { iss }),
      ...(exp !== undefined && { exp })
    })
  })

  return {
    url,
    issuer: metadata.issuer,
    issueToken,
    revoke: (token) => void tokens.delete(token),
    registerClient: (clientId, secret, scope) => void clients.set(clientId, { secret, scope }),
    get tokensIssued() {
      return tokensIssued
    },
    close: () => new Promise<void>((resolve) => listener.close(() => resolve()))
  }
}
