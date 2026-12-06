import { expect, test } from '@playwright/test'

test('a frozen waiter withdraws before a healthy leader closes', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  const c = await context.newPage()
  await Promise.all([a.goto('/demo/'), b.goto('/demo/'), c.goto('/demo/')])
  test.skip(!(await a.evaluate(() => Boolean(navigator.locks))), 'Web Locks unavailable')
  const name = 'frozen-waiter-review'
  for (const page of [a, b, c]) {
    await page.evaluate(async (taskName) => {
      const url = '/dist/index.js'
      const api = await import(url)
      const w = window as any
      w.calls = 0
      w.task = api.createTabInterval({
        name: taskName,
        interval: 180_000,
        atomicReservation: true,
        releaseOnFreeze: false,
        key: () => 'guest',
        run: () => {
          w.calls++
        },
      })
      w.task.start()
    }, name)
    if (page === a) await expect.poll(() => a.evaluate(() => (window as any).calls)).toBe(1)
  }
  await expect
    .poll(
      async () =>
        (await c.evaluate(() => navigator.locks.query())).pending?.filter((l) => l.name === name).length,
    )
    .toBe(2)
  await b.evaluate(() => document.dispatchEvent(new Event('freeze')))
  await expect
    .poll(
      async () =>
        (await c.evaluate(() => navigator.locks.query())).pending?.filter((l) => l.name === name).length,
    )
    .toBe(1)
  expect(await a.evaluate(() => (window as any).task.isLeader)).toBe(true)
  await a.close()
  await expect.poll(() => c.evaluate(() => (window as any).task.isLeader)).toBe(true)
  expect(await c.evaluate(() => (window as any).calls)).toBe(0)
  await b.evaluate(() => document.dispatchEvent(new Event('resume')))
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(false)
})
