import { StdioServer } from '#src/mcp/stdio-server.js'

import { createBookshelfServer, SERVER_NAME } from './bookshelf-server.js'

await new StdioServer({
  accessToken: 'bookshelf-token',
  mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
}).start()
