/**
 * The metadata a tool attaches to an input field with Zod's `.meta()`, as a
 * client meets it over a real `HttpServer`.
 *
 * The contract: `tools/list` carries each field's metadata unchanged into the
 * field's JSON Schema, so a tool declares `x-mcp-header` there, and a
 * 2026-07-28 call must then mirror that argument into its `Mcp-Param-*`
 * header, which the SDK checks against the body. The conformance suite's
 * custom-header scenario depends on it; this states it in the framework's
 * own suite.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { z, type ZodTypeAny } from 'zod'

import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

import { postModernRpc, rpcMessages } from '../../__fixtures__/oauth-http-server.js'

class ShelfTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'find_shelf'
  }
  override get baseDescription(): string {
    return 'Find the shelf of a region'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { region: z.string().meta({ 'x-mcp-header': 'Region' }) }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    return textResult(`Shelf of ${args.region}`)
  }
}

const listener = await new Promise<http.Server>((resolve) => {
  const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
})
const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
const mcpUrl = `${baseUrl}/mcp`
const toolRegistry = new ToolRegistry({ models: {}, toolClasses: { find_shelf: ShelfTool } })

listener.on(
  'request',
  new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: {
      name: 'bookshelf',
      createServer: (request) =>
        createServer({ name: 'bookshelf', version: '1.0.0', ...request, toolRegistry })
    }
  }).app
)

afterAll(async () => {
  listener.closeAllConnections()
  await new Promise<void>((resolve) => listener.close(() => resolve()))
})

it("tools/list carries an input field's metadata into its JSON Schema", async () => {
  const [message] = await rpcMessages(await postModernRpc(mcpUrl, 'tools/list', {}))
  const { tools } = message!.result as {
    tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>
  }

  expect(tools.find((tool) => tool.name === 'find_shelf')?.inputSchema.properties.region).toEqual(
    expect.objectContaining({ type: 'string', 'x-mcp-header': 'Region' })
  )
})

it('a call must mirror an x-mcp-header argument into its Mcp-Param header', async () => {
  const call = { name: 'find_shelf', arguments: { region: 'north' } }

  const mirrored = await postModernRpc(mcpUrl, 'tools/call', call, {
    'mcp-param-region': 'north'
  })
  const disagreeing = await postModernRpc(mcpUrl, 'tools/call', call, {
    'mcp-param-region': 'south'
  })

  expect(mirrored.status).toBe(200)
  expect(await rpcMessages(mirrored)).toContainEqual(
    expect.objectContaining({
      result: expect.objectContaining({ content: [{ type: 'text', text: 'Shelf of north' }] })
    })
  )
  expect(disagreeing.status).toBe(400)
})
