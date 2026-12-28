import { readEach } from '../../../../src/mcp/apps/lib/find-record.js'

describe('readEach', () => {
  it('has at most five reads in flight, and answers in the order asked', async () => {
    let inFlight = 0
    let most = 0
    const items = Array.from({ length: 12 }, (_, i) => i)

    const results = await readEach(items, async (item) => {
      most = Math.max(most, ++inFlight)
      await new Promise((resolve) => setTimeout(resolve, item % 3))
      inFlight--
      return item * 2
    })

    expect(most).toBe(5)
    expect(results).toEqual(items.map((item) => item * 2))
  })
})
