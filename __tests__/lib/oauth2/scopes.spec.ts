import { missingScopes } from '#src/oauth2/scopes.js'

describe('lib/oauth2/scopes', () => {
  it('a scope implication is followed transitively', () => {
    const implications = { 'tasks:admin': ['tasks:write'], 'tasks:write': ['tasks:read'] }

    expect(missingScopes(['tasks:admin'], ['tasks:read'], implications)).toEqual([])
  })

  it('a cycle of implications still settles which scopes are missing', () => {
    const implications = { 'tasks:write': ['tasks:read'], 'tasks:read': ['tasks:write'] }

    expect(missingScopes(['tasks:read'], ['tasks:write', 'books:read'], implications)).toEqual([
      'books:read'
    ])
  })
})
