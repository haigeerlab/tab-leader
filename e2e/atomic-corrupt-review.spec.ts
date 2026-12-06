import { expect, test } from '@playwright/test'

test('a malformed reservation must not be replaced by a new identity', async ({ page }) => {
  await page.goto('/demo/')
  await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('tab-leader-atomic-v1-isolated', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('reservations')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('reservations', 'readwrite')
      tx.objectStore('reservations').put({ at: 'invalid', id: 'old', token: 'old' }, 'corrupt-review')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
    const url = '/dist/index.js'
    const api = await import(url)
    const w = window as any
    w.calls = 0
    w.task = api.createTabInterval({
      name: 'corrupt-review',
      interval: 180_000,
      atomicReservation: true,
      key: () => 'guest',
      run: () => {
        w.calls++
      },
    })
    w.task.start()
  })
  await page.waitForTimeout(1_300)
  expect(await page.evaluate(() => (window as any).calls)).toBe(0)
})
