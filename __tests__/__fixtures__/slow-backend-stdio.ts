import { StdioServer } from '#src/mcp/stdio-server.js'

import { createSlowBackendServer, SLOW_SERVER_NAME } from './slow-backend-server.js'

await new StdioServer({
  accessToken: 'bookshelf-token',
  mcp: { name: SLOW_SERVER_NAME, createServer: createSlowBackendServer }
}).start()
