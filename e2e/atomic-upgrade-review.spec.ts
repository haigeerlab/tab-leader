import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('two distinct candidates preserve a same-protocol reservation through update and rollback', async ({
  context,
}) => {
  const previous = await readFile('e2e/fixtures/atomic-previous-b627.txt')
  const current = await readFile('dist/index.js')
  const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
  expect(sha(previous)).toBe('b627508373c11960159ad6ed6a11eae7e14db5b83f57bf01c91cb1621ff3e264')
  expect(sha(current)).toBe('34ebee43edd98648c5a79dc4d22d5535fd78530aac6af510656959a4a582e2c1')

  await context.route('**/dist/atomic-previous.js', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: previous,
    }),
  )
  async function open(url: string) {
    const page = await context.newPage()
    await page.goto('/demo/')
    await page.evaluate(async (moduleUrl) => {
      const w = window as any
      const api = await import(moduleUrl)
      w.calls = 0
      w.task = api.createTabInterval({
        name: 'atomic-upgrade-review',
        interval: 180_000,
        atomicReservation: true,
        releaseOnFreeze: false,
        key: () => 'guest',
        run: () => {
          w.calls++
        },
      })
      w.task.start()
    }, url)
    await expect.poll(() => page.evaluate(() => (window as any).task.isLeader)).toBe(true)
    return page
  }
  const before = await open('/dist/atomic-previous.js')
  await expect.poll(() => before.evaluate(() => (window as any).calls)).toBe(1)
  await before.close()
  const updated = await open('/dist/index.js')
  await updated.waitForTimeout(1_300)
  expect(await updated.evaluate(() => (window as any).calls)).toBe(0)
  await updated.close()
  const rolledBack = await open('/dist/atomic-previous.js')
  await rolledBack.waitForTimeout(1_300)
  expect(await rolledBack.evaluate(() => (window as any).calls)).toBe(0)
})
