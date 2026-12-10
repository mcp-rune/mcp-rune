/**
 * The server the official MCP conformance suite runs against.
 *
 * It implements each fixture the suite's server scenarios name (tools,
 * prompts and resources called `test_*` or `test://…`) through the
 * framework's public building blocks only: `BaseTool`, `BasePrompt` and their
 * registries, `createServer` and `HttpServer` in token mode. A fixture the
 * framework gives no way to build is left out rather than registered on the
 * SDK directly, so its scenario fails and the revision's baseline names the
 * reason.
 *
 * It also serves one app, whose `ui://` view is the only resource the
 * framework models, so the `caching` scenario can read the hints of
 * `resources/list`, `resources/templates/list` and `resources/read`.
 *
 * Run by `run.mjs` through `source-loader.mjs`; listens on `PORT`.
 */

import { z, type ZodTypeAny } from 'zod'

import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { BasePrompt } from '#src/mcp/prompts/base-prompt.js'
import { BasePromptRegistry } from '#src/mcp/prompts/prompt-registry.js'
import type { PromptMessage } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
const WAV = 'UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAAB9AAACABAAZGF0YQIAAAA='

function fixtureTool(
  name: string,
  description: string,
  run: (tool: BaseTool) => Promise<ToolResult>
): typeof BaseTool {
  return class extends BaseTool {
    static override requiresAuth = false
    override get name(): string {
      return name
    }
    override get baseDescription(): string {
      return description
    }
    override get inputSchema(): Record<string, ZodTypeAny> {
      return {}
    }
    override async execute(): Promise<ToolResult> {
      return run(this)
    }
  }
}

class ProgressTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'test_tool_with_progress'
  }
  override get baseDescription(): string {
    return 'Reports progress notifications'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    for (const progress of [0, 50, 100]) {
      await this.sendProgress({
        progress,
        total: 100,
        message: `Completed step ${progress} of 100`
      })
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return textResult('Progress reported')
  }
}

class LoggingTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'test_logging_tool'
  }
  override get baseDescription(): string {
    return 'Sends a log message'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    await this._extra?.sendNotification?.({
      method: 'notifications/message',
      params: { level: 'info', data: 'A log message for testing' }
    })
    return textResult('Logged')
  }
}

class HeaderTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'test_header_tool'
  }
  override get baseDescription(): string {
    return 'Echoes a parameter its request mirrors into the Mcp-Param-Region header'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { region: z.string().meta({ 'x-mcp-header': 'Region' }) }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    return textResult(String(args.region))
  }
}

const toolClasses = {
  test_simple_text: fixtureTool('test_simple_text', 'Returns simple text', async () =>
    textResult('This is a simple text response for testing.')
  ),
  test_image_content: fixtureTool('test_image_content', 'Returns an image', async () => ({
    content: [{ type: 'image', data: PNG, mimeType: 'image/png' }]
  })),
  test_audio_content: fixtureTool('test_audio_content', 'Returns audio', async () => ({
    content: [{ type: 'audio', data: WAV, mimeType: 'audio/wav' }]
  })),
  test_embedded_resource: fixtureTool(
    'test_embedded_resource',
    'Returns an embedded resource',
    async () => ({
      content: [
        {
          type: 'resource',
          resource: {
            uri: 'test://embedded-resource',
            mimeType: 'text/plain',
            text: 'This is an embedded resource content.'
          }
        }
      ]
    })
  ),
  test_multiple_content_types: fixtureTool(
    'test_multiple_content_types',
    'Returns text, an image and an embedded resource',
    async () => ({
      content: [
        { type: 'text', text: 'Multiple content types test:' },
        { type: 'image', data: PNG, mimeType: 'image/png' },
        {
          type: 'resource',
          resource: {
            uri: 'test://mixed-content-resource',
            mimeType: 'application/json',
            text: JSON.stringify({ test: 'data', value: 123 })
          }
        }
      ]
    })
  ),
  test_error_handling: fixtureTool('test_error_handling', 'Fails', async () => {
    throw new Error('This tool intentionally returns an error for testing')
  }),
  test_tool_with_progress: ProgressTool,
  test_logging_tool: LoggingTool,
  test_header_tool: HeaderTool
}

class SimplePrompt extends BasePrompt {
  override get promptContent(): string {
    return 'This is a simple prompt for testing.'
  }
}

class PromptWithArguments extends BasePrompt {
  static override arguments = [
    { name: 'arg1', description: 'First test argument', required: true },
    { name: 'arg2', description: 'Second test argument', required: true }
  ]
  override get promptContent(): string {
    return `Prompt with arguments: arg1='${this.args.arg1}', arg2='${this.args.arg2}'`
  }
}

class PromptWithEmbeddedResource extends BasePrompt {
  static override arguments = [
    { name: 'resourceUri', description: 'URI of the resource to embed', required: true }
  ]
  override get promptContent(): PromptMessage[] {
    return [
      {
        role: 'user',
        content: {
          type: 'resource',
          resource: {
            uri: this.args.resourceUri!,
            mimeType: 'text/plain',
            text: 'Embedded resource content for testing.'
          }
        }
      },
      {
        role: 'user',
        content: { type: 'text', text: 'Please process the embedded resource above.' }
      }
    ]
  }
}

class PromptWithImage extends BasePrompt {
  override get promptContent(): PromptMessage[] {
    return [
      { role: 'user', content: { type: 'image', data: PNG, mimeType: 'image/png' } },
      { role: 'user', content: { type: 'text', text: 'Please analyze the image above.' } }
    ]
  }
}

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('test_simple_prompt', SimplePrompt, {
  description: 'A simple prompt without arguments'
})
promptRegistry.register('test_prompt_with_arguments', PromptWithArguments, {
  description: 'A prompt with arguments'
})
promptRegistry.register('test_prompt_with_embedded_resource', PromptWithEmbeddedResource, {
  description: 'A prompt with an embedded resource'
})
promptRegistry.register('test_prompt_with_image', PromptWithImage, {
  description: 'A prompt with an image'
})

const appRegistry = new AppRegistry([
  {
    toolName: 'show_conformance_app',
    resourceUri: 'ui://mcp-rune-conformance/show-app',
    name: 'Conformance view',
    description: 'A static view',
    toolDescription: 'Show a static view',
    toolInputSchema: {},
    handleToolCall: async () => textResult('{}'),
    getHtml: () => '<!doctype html><html><head></head><body>Conformance</body></html>'
  }
])

const toolRegistry = new ToolRegistry({ models: {}, promptRegistry, toolClasses })

await new HttpServer({
  port: Number(process.env.PORT),
  accessToken: 'conformance-token',
  mcp: {
    name: 'mcp-rune-conformance',
    createServer: (options) =>
      createServer({
        name: 'mcp-rune-conformance',
        version: '1.0.0',
        ...options,
        toolRegistry,
        promptRegistry,
        appRegistry
      })
  }
}).start()
