import { StdioServer } from '#src/mcp/stdio-server.js'

import { APP_RESULTS_SERVER_NAME, createAppResultsServer } from './app-results-server.js'

await new StdioServer({
  accessToken: 'bookshelf-token',
  mcp: { name: APP_RESULTS_SERVER_NAME, createServer: createAppResultsServer }
}).start()
