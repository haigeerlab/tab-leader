import { expect, test } from '@playwright/test'

declare global {
  interface Window {
    task: { isLeader: boolean; mode: string; destroy(): void }
    runs: number[]
    ready: boolean
  }
}

test('interval opt-in keeps a frozen holder and hands over after ordinary close', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await a.goto('/demo/interval-freeze-test.html?name=e2e-freeze-opt-in&enabled=true')
  await a.waitForFunction(() => window.ready && window.task.isLeader)
  await b.goto('/demo/interval-freeze-test.html?name=e2e-freeze-opt-in&enabled=true')
  await b.waitForFunction(() => window.ready && window.task.mode !== 'none')
  test.skip((await a.evaluate(() => window.task.mode)) !== 'locks', 'Web Locks not available in this browser')
  await a.evaluate(() => document.dispatchEvent(new Event('freeze')))
  expect(await a.evaluate(() => window.task.isLeader)).toBe(true)
  expect(await b.evaluate(() => window.task.isLeader)).toBe(false)
  await a.evaluate(() => document.dispatchEvent(new Event('resume')))
  expect(await a.evaluate(() => window.task.isLeader)).toBe(true)
  const previousRuns = await a.evaluate(() => window.runs.length)
  await a.close()
  await expect.poll(() => b.evaluate(() => window.task.isLeader)).toBe(true)
  expect(await b.evaluate(() => window.task.isLeader)).toBe(true)
  expect(previousRuns + (await b.evaluate(() => window.runs.length))).toBe(1)
})
