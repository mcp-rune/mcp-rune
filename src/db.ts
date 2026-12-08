// mcp-rune/db — PostgreSQL client
// `pg` is an optional peer: a deployer who uses a database installs `pg` `^8.0.0` and passes its pool to `setPool`.
export { getPool, query, setPool } from './db/pg-client.js'
