import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAtomicLab } from '../src/atomic-lab'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())

async function put(key: IDBValidKey, value: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tab-leader-atomic-v1-isolated', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('reservations')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('reservations', 'readwrite')
    tx.objectStore('reservations').put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
  db.close()
}

test('reservation, identity change and exact release share one atomic record', async () => {
  const db = createAtomicLab()
  const first = await db.claim('job', 'guest', 1000, 100, 'seed')
  expect(first).toBe('seed:1')
  expect(await db.claim('job', 'guest', 1099, 100, 'seed')).toBe(false)
  const next = await db.claim('job', 'member', 1099, 100, 'seed')
  expect(next).toBe('seed:2')
  expect(await db.release('job', 'seed:1', 'guest')).toBe(false)
  expect(await db.release('job', 'seed:2', 'guest')).toBe(false)
  expect(await db.release('job', 'seed:2', 'member')).toBe(true)
  expect(await db.release('job', 'seed:2', 'member')).toBe(false)
  expect(await db.claim('job', 'member', 1100, 100, 'seed')).toBe('seed:3')
})

test('backward clock resets the reservation without changing identity or token', async () => {
  const db = createAtomicLab()
  expect(await db.claim('job', 'guest', 1000, 100, 'seed')).toBe('seed:1')
  expect(await db.claim('job', 'member', 500, 100, 'other')).toBe(false)
  expect(await db.claim('job', 'guest', 599, 100, 'seed')).toBe(false)
  expect(await db.claim('job', 'guest', 600, 100, 'seed')).toBe('seed:2')
})

test('a pre-generation reservation upgrades without reusing its token or losing the interval', async () => {
  await put('job', { at: 1000, id: 'guest', token: 'old:1' })
  const db = createAtomicLab()
  expect(await db.claim('job', 'guest', 1099, 100, 'old:1')).toBe(false)
  const token = await db.claim('job', 'guest', 1100, 100, 'old:1')
  expect(token).toBe('old:1:1')
  expect(await db.release('job', 'old:1', 'guest')).toBe(false)
  expect(await db.release('job', 'old:1:1', 'guest')).toBe(true)
  expect(await db.claim('job', 'guest', 1101, 100, 'old:1')).toBe('old:1:2')
})

test.each([
  null,
  { at: 'invalid', id: 'other', token: 'old' },
  { at: 1, id: 42, token: 'old' },
  { at: 1, id: 'old', token: '' },
  { at: Infinity, id: 'old', token: 'old' },
])('invalid reservation is retained and fails closed: %j', async (record) => {
  await put('job', record)
  const db = createAtomicLab()
  expect(await db.claim('job', 'guest', 1000, 100, 'seed')).toBe(false)
  expect(await db.release('job', 'old', 'old')).toBe(false)
})

test.each([-1, 1.5, 'bad', Number.MAX_SAFE_INTEGER])(
  'invalid or exhausted generation fails closed: %s',
  async (generation) => {
    await put(['generation', 'job'], generation)
    expect(await createAtomicLab().claim('job', 'guest', 1000, 100, 'seed')).toBe(false)
  },
)

test('database open failures propagate to the caller', async () => {
  vi.stubGlobal('indexedDB', {
    open: () => {
      throw new Error('unavailable')
    },
  })
  await expect(createAtomicLab().claim('job', 'guest', 1000, 100, 'seed')).rejects.toThrow('unavailable')
})
