/* global fetch, URLSearchParams */

/**
 * OAuth2 Reference Service Adapter
 *
 * Adapter that makes the OAuth2 reference implementation (from-scratch)
 * compatible with the MCP OAuth interface used by lib/mcp servers.
 *
 * This adapter bridges the gap between:
 * - The from-scratch OAuth2 implementation (core/)
 * - The interface expected by StdioServer and HttpServer
 *
 * Interface contract (signatures shared with OAuthService, the authorization record):
 * - authServerUrl: string
 * - revokeToken(token): Promise<void>
 * - backendToken(subjectToken, principal): Promise<string>
 */

import { OAuth2Orchestrator } from '../core/oauth2-orchestrator.js'

export class OAuth2ReferenceService {
  /**
   * Create a new OAuth2 Reference Service
   *
   * @param {Object} options - OAuth2 client configuration
   * @param {string} options.authServerUrl - OAuth2/OIDC issuer URL
   * @param {string} options.clientId - OAuth2 client ID
   * @param {string} options.clientSecret - OAuth2 client secret
   * @param {string} options.redirectUri - OAuth2 redirect URI
   * @param {string} [options.scopes='read write'] - OAuth2 scopes
   * @param {string} [options.resourceUri] - RFC8707 Resource URI (MCP server canonical URI)
   * @param {{ resource?: string, audience?: string, scope?: string }} [options.backend] - The backend a client's token is exchanged for (RFC 8693)
   * @param {Object} [options.db] - Database configuration for token storage (optional, uses global pg-client)
   */
  constructor(options) {
    this.authServerUrl = options.authServerUrl
    this.clientId = options.clientId
    this.clientSecret = options.clientSecret
    this.redirectUri = options.redirectUri
    this.scopes = options.scopes || 'read write'
    this.resourceUri = options.resourceUri || null
    this.backend = options.backend || null

    // Extract port from redirect URI
    const port = this._extractPort(options.redirectUri)

    // Initialize core orchestrator
    this.orchestrator = new OAuth2Orchestrator({
      oauth2: {
        authServerUrl: options.authServerUrl,
        clientId: options.clientId,
        clientSecret: options.clientSecret,
        scopes: this.scopes,
        debug: process.env.OAUTH2_DEBUG === 'true'
      },
      db: options.db || {}, // Database config (not used directly, pg-client is global)
      port
    })

    // Track initialization state
    this.initialized = false
  }

  /**
   * Initialize OAuth2 service
   *
   * Performs discovery and client registration.
   * Called automatically by other methods if not already initialized.
   *
   * @private
   */
  async _ensureInitialized() {
    if (this.initialized) {
      return
    }

    // Connect to MySQL
    await this.orchestrator.connect()

    // Discover OAuth2 endpoints
    await this.orchestrator.discoverOAuth2Endpoints()

    // Obtain client credentials (dynamic registration or pre-configured)
    await this.orchestrator.obtainClientCredentials()

    this.initialized = true
  }

  /**
   * Revoke a token
   *
   * Note: Not all authorization servers support revocation.
   *
   * @param {string} token - Token to revoke
   */
  async revokeToken(token) {
    await this._ensureInitialized()

    const metadata = this.orchestrator.oauth2Metadata?.authServerMetadata

    if (!metadata?.revocation_endpoint) {
      this.orchestrator.logger.warn(
        'TOKEN_REVOCATION',
        'Authorization server does not support token revocation'
      )
      return
    }

    this.orchestrator.logger.info('TOKEN_REVOCATION', 'Revoking token', {
      endpoint: metadata.revocation_endpoint
    })

    const credentials = this.orchestrator.clientCredentials

    const response = await fetch(metadata.revocation_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        ...(credentials.clientSecret && {
          Authorization: `Basic ${Buffer.from(
            `${credentials.clientId}:${credentials.clientSecret}`
          ).toString('base64')}`
        })
      },
      body: new URLSearchParams({
        token,
        client_id: credentials.clientId
      }).toString()
    })

    if (!response.ok) {
      throw new Error(`Token revocation failed: ${response.status}`)
    }

    this.orchestrator.logger.info('TOKEN_REVOCATION', 'Token revoked successfully')
  }

  /**
   * Exchange the token a client presented for a token for the backend
   * (RFC 8693), at the token endpoint, as this server's client. Uncached:
   * the production service caches by principal and client-token digest;
   * here `principal` is only part of the signature.
   *
   * @param {string} subjectToken - The token the client presented
   * @param {string} principal - The principal that token names
   * @returns {Promise<string>} The backend token
   */
  async backendToken(subjectToken, principal) {
    await this._ensureInitialized()

    const metadata = this.orchestrator.oauth2Metadata?.authServerMetadata
    const credentials = this.orchestrator.clientCredentials
    const accessTokenType = 'urn:ietf:params:oauth:token-type:access_token'

    this.orchestrator.logger.info('TOKEN_EXCHANGE', 'Exchanging a token for the backend', {
      endpoint: metadata.token_endpoint,
      principal
    })

    const response = await fetch(metadata.token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        Authorization: `Basic ${Buffer.from(
          `${credentials.clientId}:${credentials.clientSecret}`
        ).toString('base64')}`
      },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: subjectToken,
        subject_token_type: accessTokenType,
        requested_token_type: accessTokenType,
        ...(this.backend?.resource && { resource: this.backend.resource }),
        ...(this.backend?.audience && { audience: this.backend.audience }),
        ...(this.backend?.scope && { scope: this.backend.scope })
      }).toString()
    })

    const body = await response.json()
    if (!response.ok) {
      throw new Error(`Token exchange failed: ${response.status} ${body.error}`)
    }
    if (
      body.issued_token_type !== accessTokenType ||
      String(body.token_type).toLowerCase() !== 'bearer'
    ) {
      throw new Error('Token exchange answered with something other than a bearer access token')
    }
    return body.access_token
  }

  /**
   * Extract port from redirect URI
   * @private
   */
  _extractPort(redirectUri) {
    try {
      const url = new URL(redirectUri)
      return parseInt(url.port || '3456', 10)
    } catch (_err) {
      return 3456
    }
  }

  /**
   * Disconnect from MySQL
   */
  async disconnect() {
    await this.orchestrator.disconnect()
  }
}
