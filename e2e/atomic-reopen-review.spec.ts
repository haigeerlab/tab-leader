import { expect, test } from '@playwright/test'

test('same protocol reopen keeps reservation and avoids a second run', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await Promise.all([a.goto('/demo/'), b.goto('/demo/')])
  async function start(page: typeof a) {
    await page.evaluate(async () => {
      const w = window as any
      const url = '/dist/index.js'
      const api = await import(url)
      w.calls = 0
      w.task = api.createTabInterval({
        name: 'atomic-reopen-review',
        interval: 180_000,
        atomicReservation: true,
        releaseOnFreeze: false,
        key: () => 'guest',
        run: () => {
          w.calls++
        },
      })
      w.task.start()
    })
  }
  await start(a)
  await expect.poll(() => a.evaluate(() => (window as any).calls)).toBe(1)
  await start(b)
  await a.close()
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
  expect(await b.evaluate(() => (window as any).calls)).toBe(0)
  await b.reload()
  await start(b)
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
  await b.waitForTimeout(1_300)
  expect(await b.evaluate(() => (window as any).calls)).toBe(0)
})
