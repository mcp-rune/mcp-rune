/**
 * OAuth2 Reference Implementation - Main Export
 *
 * A from-scratch OAuth 2.0 client that walks through the flows a client
 * runs (discovery, PKCE authorization, token storage and refresh, dynamic
 * registration) without an OAuth library, for study. It is not published
 * and is not a replacement for `OAuthService` (`src/oauth2/service.ts`):
 * it validates no token (no introspection, no audience or issuer check),
 * discovers only the RFC 8414 document, at a URL appended to the issuer
 * rather than inserted, and has no default resource, so `HttpServer` must
 * not be given it. What it shares with `OAuthService` is the signatures
 * `__tests__/lib/oauth2-interchangeability.spec.ts` checks, nothing more.
 *
 * Exports:
 * - OAuth2ReferenceService: Main service, the client flows behind the shared signatures
 * - Core modules: For advanced use cases and customization
 */

export { OAuth2ReferenceService } from './adapters/oauth-service-adapter.js'

// Export core modules for advanced usage
export { OAuth2Orchestrator } from './core/oauth2-orchestrator.js'
export { OAuth2AuthorizationFlowService } from './core/authorization-flow.js'
export { OAuth2TokenManager } from './core/token-manager.js'
export { OAuth2DiscoveryService } from './core/discovery.js'
export { OAuth2ClientRegistrationService } from './core/client-registration.js'
export { OAuth2Logger, OAUTH2_PHASES } from './core/logger.js'
