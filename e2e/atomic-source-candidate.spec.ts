import { expect, test } from '@playwright/test'

for (const delay of [500, 1500]) {
  test(`atomic interval actual source survives ${delay}ms delayed legacy record`, async ({ context }) => {
    const a = await context.newPage(),
      b = await context.newPage()
    await Promise.all([a.goto('/demo/'), b.goto('/demo/')])
    const name = `source-delay-${delay}`
    await a.evaluate(async (name) => {
      const url = '/dist/index.js'
      const api = await import(url)
      const w = window as any
      w.calls = []
      w.task = api.createTabInterval({
        name,
        interval: 180000,
        releaseOnFreeze: true,
        atomicReservation: true,
        key: () => 'guest',
        run: (token: string) => w.calls.push(token),
      })
      w.task.start()
    }, name)
    await expect.poll(() => a.evaluate(() => (window as any).calls.length)).toBe(1)
    await b.evaluate(
      async ({ name }) => {
        const original = Storage.prototype.getItem
        const w = window as any
        w.maskActive = false
        w.maskedReads = 0
        w.maskUntil = 0
        Storage.prototype.getItem = function (key: string) {
          if (key === `${name}:last` && w.maskActive && (w.maskedReads === 0 || Date.now() < w.maskUntil)) {
            w.maskedReads++
            return null
          }
          return original.call(this, key)
        }
        const url = '/dist/index.js'
        const api = await import(url)
        w.calls = []
        w.task = api.createTabInterval({
          name,
          interval: 180000,
          releaseOnFreeze: true,
          atomicReservation: true,
          key: () => 'guest',
          run: (token: string) => w.calls.push(token),
        })
        w.task.start()
      },
      { name },
    )
    await a.evaluate(() => document.dispatchEvent(new Event('freeze')))
    expect(await a.evaluate(() => (window as any).task.isLeader)).toBe(true)
    expect(await b.evaluate(() => (window as any).task.isLeader)).toBe(false)
    await b.evaluate((delay) => {
      const w = window as any
      w.maskActive = true
      w.maskUntil = Date.now() + delay
    }, delay)
    await a.close()
    await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
    await expect.poll(() => b.evaluate(() => (window as any).maskedReads)).toBeGreaterThan(0)
    await b.waitForTimeout(delay + 100)
    expect(await b.evaluate(() => (window as any).calls.length)).toBe(0)
  })
}

test('current leader can release a proven-unsent token after owner closes', async ({ context }) => {
  const a = await context.newPage(),
    b = await context.newPage()
  await Promise.all([a.goto('/demo/'), b.goto('/demo/')])
  for (const page of [a, b])
    await page.evaluate(async () => {
      const url = '/dist/index.js'
      const api = await import(url)
      const w = window as any
      w.calls = []
      w.task = api.createTabInterval({
        name: 'source-unsent',
        interval: 180000,
        releaseOnFreeze: true,
        atomicReservation: true,
        key: () => 'guest',
        run: (token: string) => w.calls.push(token),
      })
      w.task.start()
    })
  await expect.poll(() => a.evaluate(() => (window as any).calls.length)).toBe(1)
  const token = await a.evaluate(() => (window as any).calls[0] as string)
  await a.close()
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
  expect(await b.evaluate((token) => (window as any).task.releaseKnownUnsent(token, 'other'), token)).toBe(
    false,
  )
  expect(await b.evaluate((token) => (window as any).task.releaseKnownUnsent(token, 'guest'), token)).toBe(
    true,
  )
  await expect.poll(() => b.evaluate(() => (window as any).calls.length), { timeout: 3000 }).toBe(1)
  expect(await b.evaluate((token) => (window as any).task.releaseKnownUnsent(token, 'guest'), token)).toBe(
    false,
  )
})

test('a token from one named task cannot release another task reservation', async ({ page }) => {
  await page.goto('/demo/')
  await page.evaluate(async () => {
    const url = '/dist/index.js'
    const api = await import(url)
    const w = window as any
    w.tokens = {}
    w.one = api.createTabInterval({
      name: 'proof-task-one',
      interval: 180000,
      releaseOnFreeze: true,
      atomicReservation: true,
      key: () => 'guest',
      run: (token: string) => {
        w.tokens.one = token
      },
    })
    w.two = api.createTabInterval({
      name: 'proof-task-two',
      interval: 180000,
      releaseOnFreeze: true,
      atomicReservation: true,
      key: () => 'guest',
      run: (token: string) => {
        w.tokens.two = token
      },
    })
    w.one.start()
    w.two.start()
  })
  await expect.poll(() => page.evaluate(() => Object.keys((window as any).tokens).length)).toBe(2)
  const token = await page.evaluate(() => (window as any).tokens.one as string)
  expect(await page.evaluate((value) => (window as any).two.releaseKnownUnsent(value, 'guest'), token)).toBe(
    false,
  )
  expect(await page.evaluate((value) => (window as any).one.releaseKnownUnsent(value, 'guest'), token)).toBe(
    true,
  )
})

test('missing unsent proof conservatively keeps claim after owner closes', async ({ context }) => {
  const a = await context.newPage(),
    b = await context.newPage()
  await Promise.all([a.goto('/demo/'), b.goto('/demo/')])
  for (const page of [a, b])
    await page.evaluate(async () => {
      const url = '/dist/index.js'
      const api = await import(url)
      const w = window as any
      w.calls = []
      w.task = api.createTabInterval({
        name: 'source-unknown',
        interval: 180000,
        releaseOnFreeze: true,
        atomicReservation: true,
        key: () => 'guest',
        run: (token: string) => w.calls.push(token),
      })
      w.task.start()
    })
  await expect.poll(() => a.evaluate(() => (window as any).calls.length)).toBe(1)
  await a.close()
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
  await b.waitForTimeout(1300)
  expect(await b.evaluate(() => (window as any).calls.length)).toBe(0)
})

test('atomic mode works with freeze release disabled', async ({ context }) => {
  const a = await context.newPage(),
    b = await context.newPage()
  await Promise.all([a.goto('/demo/'), b.goto('/demo/')])
  const name = 'source-atomic-without-freeze-release'
  await a.evaluate(async (name) => {
    const url = '/dist/index.js'
    const api = await import(url)
    const w = window as any
    w.calls = []
    w.task = api.createTabInterval({
      name,
      interval: 180000,
      releaseOnFreeze: false,
      atomicReservation: true,
      key: () => 'guest',
      run: (token: string) => w.calls.push(token),
    })
    w.task.start()
  }, name)
  await expect.poll(() => a.evaluate(() => (window as any).calls.length)).toBe(1)
  await b.evaluate(async (name) => {
    const original = Storage.prototype.getItem
    Storage.prototype.getItem = function (key: string) {
      return key === `${name}:last` ? null : original.call(this, key)
    }
    const url = '/dist/index.js'
    const api = await import(url)
    const w = window as any
    w.calls = []
    w.task = api.createTabInterval({
      name,
      interval: 180000,
      releaseOnFreeze: false,
      atomicReservation: true,
      key: () => 'guest',
      run: (token: string) => w.calls.push(token),
    })
    w.task.start()
  }, name)
  await a.evaluate(() => document.dispatchEvent(new Event('freeze')))
  expect(await a.evaluate(() => (window as any).task.isLeader)).toBe(true)
  await a.close()
  await expect.poll(() => b.evaluate(() => (window as any).task.isLeader)).toBe(true)
  await b.waitForTimeout(300)
  expect(await b.evaluate(() => (window as any).calls.length)).toBe(0)
})
