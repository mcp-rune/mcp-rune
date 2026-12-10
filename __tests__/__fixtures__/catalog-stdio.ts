import { StdioServer } from '#src/mcp/stdio-server.js'

import { CATALOG_NAME, createCatalogServer } from './catalog-server.js'

await new StdioServer({
  accessToken: 'catalog-token',
  mcp: { name: CATALOG_NAME, createServer: createCatalogServer }
}).start()
