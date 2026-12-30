/**
 * An in-process OAuth authorization server on a real HTTP listener, for
 * integration tests of the resource server. It serves discovery metadata,
 * the OpenID Connect document and the RFC 8414 one unless told to serve
 * only some, and records each metadata request. Its endpoints sit at paths
 * of their own (`/authorize`, `/token`, `/register`, `/introspect`), so a
 * resource server reaches them only through the metadata. It serves an
 * authorization endpoint that approves at once, a token endpoint, RFC 7591
 * registration and RFC 7662 introspection. A token it issues is bound to
 * `resource`, issued by its `issuer` and to the subject `reader`, names no
 * client, unless the claims it is minted with say otherwise; a token issued
 * for an authorization code is bound to the `resource` its authorization
 * request named, when it named one. A token it
 * revoked, or whose `exp` has passed, introspects as inactive.
 *
 * The token endpoint grants `client_credentials` to a client registered with
 * `registerClient` that authenticates with its secret, `client_secret_basic`
 * or `client_secret_post`, for scopes it was registered with: the token names
 * the client and no subject. Any other client is refused `invalid_client`.
 *
 * It grants RFC 8693 token exchange to a registered client allowed that
 * grant, for an active subject token whose `aud` is `resource`, and a target,
 * `resource` or `audience`, among the `backends` it was started with; any
 * other target is refused `invalid_target`. The token it issues keeps the
 * subject's `sub`, or its `client_id` when it names no subject, takes `aud`
 * from the target, and carries the scope requested, within what the client
 * was registered for, or else the subject's. Every exchange is recorded, and
 * the next one can be refused with a given error or answered with other
 * fields.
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

export const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token'

/** One token exchange the token endpoint answered with a token. */
export interface RecordedExchange {
  client: string
  /** The subject token's `sub`, or its `client_id` when it names no subject. */
  subject: string
  resource?: string
  audience?: string
  scope?: string
}

/** A well-known metadata document an authorization server may publish. */
export type MetadataDocument = 'openid-configuration' | 'oauth-authorization-server'

/**
 * How the OpenID Connect URL answers in place of its document; `other-issuer`
 * serves metadata naming another issuer, and `connection-reset` sends the
 * 200 headers and part of the body, then destroys the connection.
 */
export type UnusableDocument =
  'redirect' | 'html' | 'not-metadata' | 'no-content' | 'server-error' | 'other-issuer'

/** One request for a well-known metadata URL, and the status it was answered with. */
export interface MetadataRequest {
  path: string
  status: number
}

export interface AuthorizationServerStub {
  url: string
  /** Every request for a well-known metadata URL, served or not, oldest first. */
  readonly metadataRequests: readonly MetadataRequest[]
  /** The `issuer` its metadata carries. */
  issuer: string
  /** Mint an active access token carrying `scope`, as if a client had obtained it; without one, introspection omits `scope`. */
  issueToken(scope?: string, claims?: TokenClaims): string
  /** Revoke a token at the authorization server, without telling the resource server. */
  revoke(token: string): void
  /** Allow `grants`, client credentials by default, to `clientId`, authenticated by `secret`, for `scope` at most. */
  registerClient(clientId: string, secret: string, scope: string, grants?: readonly string[]): void
  /** How many tokens its token endpoint has issued. */
  readonly tokensIssued: number
  /** Every token exchange answered with a token, oldest first. */
  readonly exchanges: readonly RecordedExchange[]
  /** Refuse the next token exchange with the OAuth `error`, answered with `status`. */
  refuseNextExchange(error: string, status?: number): void
  /** Answer the next token exchange with `fields` over the token it issues. */
  answerNextExchangeWith(fields: Record<string, unknown>): void
  /** The `expires_in` a token exchange answers with; `null` leaves it out. 3600 by default. */
  exchangeExpiresIn: number | null
  close(): Promise<void>
}

export interface AuthorizationServerStubOptions {
  /** The `issuer` its metadata carries, built from the listener's URL; the URL itself by default. */
  issuer?: (url: string) => string
  /** The resources and audiences a token exchange may name as its target; none by default. */
  backends?: readonly string[]
  /** The metadata documents it publishes; both by default. */
  metadataDocuments?: readonly MetadataDocument[]
  /** How the OpenID Connect URL answers instead of serving its document; it serves it by default. */
  openidConfiguration?: UnusableDocument
  /** Fields its metadata carries over the defaults, such as an endpoint advertised elsewhere. */
  metadataFields?: Record<string, unknown>
}

export async function startAuthorizationServerStub(
  resource: string,
  {
    issuer = (url) => url,
    backends = [],
    metadataDocuments = ['openid-configuration', 'oauth-authorization-server'],
    openidConfiguration,
    metadataFields = {}
  }: AuthorizationServerStubOptions = {}
): Promise<AuthorizationServerStub> {
  const tokens = new Map<
    string,
    {
      scope?: string
      claims: Required<Omit<TokenClaims, 'client_id' | 'exp'>> & TokenClaims
    }
  >()
  const codes = new Map<string, { scope: string; resource?: string }>()
  const clients = new Map<string, { secret: string; scope: string; grants: readonly string[] }>()
  let tokensIssued = 0
  const exchanges: RecordedExchange[] = []
  let nextExchange:
    { refuse: { error: string; status: number } } | { answerWith: Record<string, unknown> } | null =
    null
  const stub = { exchangeExpiresIn: 3600 as number | null }
  const app = express()
  app.use(express.urlencoded({ extended: true }))
  app.use(express.json())

  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server))
  })
  const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`

  const metadata = {
    issuer: issuer(url),
    authorization_endpoint: `${url}/authorize`,
    token_endpoint: `${url}/token`,
    introspection_endpoint: `${url}/introspect`,
    registration_endpoint: `${url}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'client_credentials', TOKEN_EXCHANGE_GRANT],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    ...metadataFields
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

  const metadataRequests: MetadataRequest[] = []
  app.use('/.well-known', (req, res, next) => {
    res.on('close', () => metadataRequests.push({ path: req.originalUrl, status: res.statusCode }))
    next()
  })
  if (openidConfiguration) {
    app.get('/.well-known/openid-configuration', (_req, res) => {
      switch (openidConfiguration) {
        case 'redirect':
          res.redirect(`${url}/.well-known/oauth-authorization-server`)
          return
        case 'html':
          res.type('html').send('<!DOCTYPE html><html><body>Sign in</body></html>')
          return
        case 'not-metadata':
          res.json({ status: 'ok' })
          return
        case 'no-content':
          res.status(204).end()
          return
        case 'server-error':
          res.status(500).json({ error: 'server_error' })
          return
        case 'other-issuer':
          res.json({ ...metadata, issuer: 'https://other.example' })
          return
        case 'connection-reset': {
          const body = JSON.stringify(metadata)
          res.writeHead(200, {
            'content-type': 'application/json',
            'content-length': String(body.length)
          })
          res.write(body.slice(0, 20), () => res.socket?.destroy())
        }
      }
    })
  }
  for (const document of metadataDocuments) {
    app.get(`/.well-known/${document}`, (_req, res) => {
      res.json(metadata)
    })
  }

  app.get('/authorize', (req, res) => {
    const query = req.query as Record<string, string>
    const code = randomUUID()
    codes.set(code, {
      scope: query.scope ?? '',
      ...(query.resource !== undefined && { resource: query.resource })
    })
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

  const exchangeToken = (req: express.Request, res: express.Response): void => {
    const clientId = authenticatedClient(req)
    if (clientId === undefined) {
      res.status(401).json({ error: 'invalid_client' })
      return
    }
    const client = clients.get(clientId)!
    if (!client.grants.includes(TOKEN_EXCHANGE_GRANT)) {
      res.status(400).json({ error: 'unauthorized_client' })
      return
    }
    const pending = nextExchange
    nextExchange = null
    if (pending && 'refuse' in pending) {
      res.status(pending.refuse.status).json({ error: pending.refuse.error })
      return
    }
    const body = req.body as Record<string, string | undefined>
    const subject = body.subject_token === undefined ? undefined : tokens.get(body.subject_token)
    const subjectExp = subject?.claims.exp
    if (
      body.subject_token_type !== ACCESS_TOKEN_TYPE ||
      !subject ||
      (subjectExp !== undefined && subjectExp * 1000 <= Date.now()) ||
      subject.claims.aud !== resource
    ) {
      res.status(400).json({ error: 'invalid_grant' })
      return
    }
    const target = body.resource ?? body.audience
    if (target === undefined || !backends.includes(target)) {
      res.status(400).json({ error: 'invalid_target' })
      return
    }
    const allowed = client.scope.split(' ')
    const requested = body.scope?.split(' ')
    if (requested && !requested.every((scope) => allowed.includes(scope))) {
      res.status(400).json({ error: 'invalid_scope' })
      return
    }
    const held = subject.scope?.split(' ') ?? []
    const granted = requested?.filter((scope) => held.includes(scope))
    if (granted?.length === 0) {
      res.status(400).json({ error: 'invalid_scope' })
      return
    }
    const scope = granted ? granted.join(' ') : subject.scope
    const { sub, client_id } = subject.claims
    const expiresIn = stub.exchangeExpiresIn
    tokensIssued++
    exchanges.push({
      client: clientId,
      subject: sub ?? client_id ?? '',
      ...(body.resource !== undefined && { resource: body.resource }),
      ...(body.audience !== undefined && { audience: body.audience }),
      ...(scope !== undefined && { scope })
    })
    res.json({
      access_token: issueToken(scope, {
        sub,
        ...(client_id !== undefined && { client_id }),
        aud: target,
        ...(expiresIn !== null && { exp: Math.floor(Date.now() / 1000) + expiresIn })
      }),
      issued_token_type: ACCESS_TOKEN_TYPE,
      token_type: 'Bearer',
      ...(expiresIn !== null && { expires_in: expiresIn }),
      ...(scope !== undefined && { scope }),
      ...(pending && 'answerWith' in pending && pending.answerWith)
    })
  }

  app.post('/token', (req, res) => {
    if (req.body.grant_type === TOKEN_EXCHANGE_GRANT) {
      exchangeToken(req, res)
      return
    }
    if (req.body.grant_type === 'client_credentials') {
      const clientId = authenticatedClient(req)
      if (clientId === undefined || !clients.get(clientId)!.grants.includes('client_credentials')) {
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
      access_token: issueToken(
        grant.scope,
        grant.resource === undefined ? {} : { aud: grant.resource }
      ),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: grant.scope
    })
  })

  app.post('/register', (req, res) => {
    res.status(201).json({ ...req.body, client_id: randomUUID() })
  })

  app.post('/introspect', (req, res) => {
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
    metadataRequests,
    issueToken,
    revoke: (token) => void tokens.delete(token),
    registerClient: (clientId, secret, scope, grants = ['client_credentials']) =>
      void clients.set(clientId, { secret, scope, grants }),
    get tokensIssued() {
      return tokensIssued
    },
    get exchanges() {
      return exchanges
    },
    refuseNextExchange: (error, status = 400) => {
      nextExchange = { refuse: { error, status } }
    },
    answerNextExchangeWith: (fields) => {
      nextExchange = { answerWith: fields }
    },
    get exchangeExpiresIn() {
      return stub.exchangeExpiresIn
    },
    set exchangeExpiresIn(value) {
      stub.exchangeExpiresIn = value
    },
    close: () => new Promise<void>((resolve) => listener.close(() => resolve()))
  }
}
