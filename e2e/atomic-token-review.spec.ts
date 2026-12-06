import { expect, test } from '@playwright/test'

test('a replayed proof cannot release a later reservation when random prefixes collide', async ({
  context,
}) => {
  async function open(clock: number) {
    const page = await context.newPage()
    await page.goto('/demo/')
    await page.evaluate(async (now) => {
      const w = window as any
      Math.random = () => 0.5
      Date.now = () => now
      const url = '/dist/index.js'
      const api = await import(url)
      w.tokens = []
      w.task = api.createTabInterval({
        name: 'token-generation-review',
        interval: 180_000,
        atomicReservation: true,
        releaseOnFreeze: false,
        key: () => 'guest',
        run: (token: string) => {
          w.tokens.push(token)
        },
      })
      w.task.start()
    }, clock)
    await expect.poll(() => page.evaluate(() => (window as any).tokens.length)).toBe(1)
    return page
  }
  const a = await open(1_000_000_000_000)
  const oldToken = await a.evaluate(() => (window as any).tokens[0] as string)
  await a.close()
  const b = await open(1_000_000_180_001)
  const newToken = await b.evaluate(() => (window as any).tokens[0] as string)
  expect(newToken).not.toBe(oldToken)
  expect(await b.evaluate((token) => (window as any).task.releaseKnownUnsent(token, 'guest'), oldToken)).toBe(
    false,
  )
})
