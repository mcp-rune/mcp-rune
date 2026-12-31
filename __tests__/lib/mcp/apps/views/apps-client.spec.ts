// @vitest-environment happy-dom
/**
 * The options every view's App is created with (`createApp` in
 * `src/mcp/apps/shared/apps-client.ts`), each held by a test that fails when
 * it is dropped: no suite of a view's journey notices an option that only
 * makes a misuse loud or keeps an optional feature off.
 */

import type { Transport } from '@modelcontextprotocol/client'

import { createApp } from '../../../../../src/mcp/apps/shared/apps-client.js'

/** A host that answers `ui/initialize` and nothing else. */
function initializingHost(onInitialize?: (params: unknown) => void): Transport {
  const transport: Transport = {
    async start() {},
    async close() {},
    async send(message) {
      const request = message as { id?: number; method?: string; params?: unknown }
      if (request.method !== 'ui/initialize') return
      onInitialize?.(request.params)
      transport.onmessage?.({
        jsonrpc: '2.0',
        id: request.id!,
        result: {
          protocolVersion: '2026-01-26',
          hostInfo: { name: 'host', version: '1.0.0' },
          hostCapabilities: {},
          hostContext: {}
        }
      } as never)
    }
  }
  return transport
}

describe('createApp', () => {
  it('a listener registered after connect is refused', async () => {
    const app = createApp({ name: 'Fixture', version: '1.0.0' })
    await app.connect(initializingHost())

    expect(() => app.addEventListener('toolcancelled', () => {})).toThrow(
      /registered after connect/
    )
  })

  it('a tool the view registers is not mirrored into the page model context', async () => {
    const registerTool = vi.fn()
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: { registerTool, unregisterTool: vi.fn() }
    })
    try {
      const app = createApp({ name: 'Fixture', version: '1.0.0' })
      app.registerTool('fixture_tool', { description: 'A fixture' }, async () => ({ content: [] }))
      await app.connect(initializingHost())

      expect(registerTool).not.toHaveBeenCalled()
    } finally {
      delete (document as unknown as Record<string, unknown>).modelContext
    }
  })
})
