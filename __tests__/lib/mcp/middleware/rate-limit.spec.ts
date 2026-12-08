const { mockRateLimit, mockIpKeyGenerator } = vi.hoisted(() => ({
  mockRateLimit: vi.fn((opts) => ({ __mock: 'limiter', opts })),
  mockIpKeyGenerator: vi.fn((ip) => `ip:${ip}`)
}))

vi.mock('express-rate-limit', () => ({
  default: mockRateLimit,
  ipKeyGenerator: mockIpKeyGenerator
}))

import {
  ADDRESS_LIMIT,
  createRateLimitMiddleware,
  PRINCIPAL_LIMIT
} from '../../../../src/mcp/middleware/rate-limit.js'

describe('lib/mcp/middleware/rate-limit', () => {
  let opts

  beforeEach(() => {
    vi.clearAllMocks()
    createRateLimitMiddleware()
    opts = mockRateLimit.mock.calls[0][0]
  })

  it('configures a 15-minute window with draft-7 headers', () => {
    expect(opts.windowMs).toBe(15 * 60 * 1000)
    expect(opts.standardHeaders).toBe('draft-7')
    expect(opts.legacyHeaders).toBe(false)
  })

  it('uses a JSON-RPC-shaped error body so MCP clients can surface it', () => {
    expect(opts.message).toEqual({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Too many requests, please try again later' },
      id: null
    })
  })

  it('keys an authenticated request on its principal, whatever its token or address', () => {
    const key = opts.keyGenerator({
      principal: 'sub:reader',
      headers: { authorization: 'Bearer abc.def.ghi' },
      ip: '10.0.0.1'
    })
    expect(key).toBe('principal:sub:reader')
    expect(mockIpKeyGenerator).not.toHaveBeenCalled()
  })

  it('keys a request without a principal on its address, whatever its token', () => {
    const key = opts.keyGenerator({
      headers: { authorization: 'Bearer forged' },
      ip: '192.168.1.5'
    })
    expect(mockIpKeyGenerator).toHaveBeenCalledWith('192.168.1.5')
    expect(key).toBe('address:ip:192.168.1.5')
  })

  it('allows a principal PRINCIPAL_LIMIT requests and an address ADDRESS_LIMIT', () => {
    expect(opts.limit({ principal: 'sub:reader' })).toBe(PRINCIPAL_LIMIT)
    expect(opts.limit({})).toBe(ADDRESS_LIMIT)
  })
})
