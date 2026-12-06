import { expect, test } from '@playwright/test'

test('atomic IndexedDB reservation waits one interval from a backward clock adjustment', async ({ page }) => {
  await page.goto('/demo/')
  await page.evaluate(async () => {
    const w = window as any
    w.clock = Date.now()
    Date.now = () => w.clock
    const url = '/dist/index.js'
    const api = await import(url)
    w.calls = 0
    w.task = api.createTabInterval({
      name: 'atomic-clock-review',
      interval: 3000,
      atomicReservation: true,
      releaseOnFreeze: false,
      key: () => 'guest',
      run: () => {
        w.calls++
      },
    })
    w.task.start()
  })
  await expect.poll(() => page.evaluate(() => (window as any).calls)).toBe(1)
  await page.evaluate(() => {
    const w = window as any
    w.clock -= 60_000
    w.task.check()
  })
  await page.waitForTimeout(150)
  await page.evaluate(() => {
    const w = window as any
    w.clock += 2_999
    w.task.check()
  })
  await page.waitForTimeout(150)
  expect(await page.evaluate(() => (window as any).calls)).toBe(1)
  await page.evaluate(() => {
    const w = window as any
    w.clock += 2
    w.task.check()
  })
  await expect.poll(() => page.evaluate(() => (window as any).calls)).toBe(2)
})
