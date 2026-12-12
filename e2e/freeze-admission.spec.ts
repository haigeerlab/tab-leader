import { expect, test } from '@playwright/test'

async function start(page: import('@playwright/test').Page, releaseOnFreeze: boolean) {
  await page.goto('/demo/')
  await page.evaluate(async (opt) => {
    const w = window as any
    const url = '/dist/index.js'
    const api = await import(url)
    w.calls = 0
    w.freezes = 0
    document.addEventListener('freeze', () => {
      w.freezes++
    })
    w.task = api.createTabInterval({
      name: 'freeze-admission',
      interval: 180_000,
      releaseOnFreeze: opt,
      key: () => 'guest',
      run: () => {
        w.calls++
      },
    })
    w.task.start()
  }, releaseOnFreeze)
}

test('a frozen leader does not hand off; a normal close still hands off', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await start(a, true)
  await expect.poll(() => a.evaluate(() => (window as any).calls)).toBe(1)
  await start(b, false)
  await a.evaluate(() => document.dispatchEvent(new Event('freeze')))
  await b.waitForTimeout(200)
  expect(await b.evaluate(() => (window as any).task.isLeader)).toBe(false)
  expect(await b.evaluate(() => (window as any).calls)).toBe(0)
  await a.close()
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
  expect(await b.evaluate(() => (window as any).calls)).toBe(0)
})

test('native Chromium freeze does not hand off without peer admission proof', async ({
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Native lifecycle control requires Chromium CDP')
  const a = await context.newPage()
  const b = await context.newPage()
  await start(a, true)
  await expect.poll(() => a.evaluate(() => (window as any).calls)).toBe(1)
  await start(b, true)
  await b.bringToFront()
  test.skip(
    (await a.evaluate(() => document.visibilityState)) !== 'hidden',
    'Native lifecycle control requires a genuinely hidden page',
  )
  const cdp = await context.newCDPSession(a)
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
  await b.waitForTimeout(500)
  expect(await b.evaluate(() => (window as any).task.isLeader)).toBe(false)
  expect(await b.evaluate(() => (window as any).calls)).toBe(0)
  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  expect(await a.evaluate(() => (window as any).freezes)).toBeGreaterThan(0)
  expect(await a.evaluate(() => (window as any).task.isLeader)).toBe(true)
})
