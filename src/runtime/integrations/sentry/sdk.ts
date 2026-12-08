/**
 * The `@sentry/node` module once `initialize` has loaded it, or null.
 *
 * `@sentry/node` is an optional peer, imported only when a DSN is configured;
 * every function that reaches Sentry reads it from here and does nothing
 * while it is null.
 */

import type * as SentryNode from '@sentry/node'

import { importOptionalPackage } from '../optional-package.js'

export type SentrySdk = typeof SentryNode

let sdk: SentrySdk | null = null

export function sentrySdk(): SentrySdk | null {
  return sdk
}

export function setSentrySdk(value: SentrySdk | null): void {
  sdk = value
}

export async function loadSentrySdk(): Promise<SentrySdk> {
  return importOptionalPackage(
    '@sentry/node',
    'Error tracking',
    ['@sentry/node'],
    () => import('@sentry/node')
  )
}
