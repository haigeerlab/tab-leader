import { IDBDatabase, IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAtomicLab } from '../src/atomic-lab'

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('an aborted reservation transaction rejects instead of reporting a claim', async () => {
  const original = IDBDatabase.prototype.transaction
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = original.apply(this, args)
    Promise.resolve().then(() => tx.abort())
    return tx
  })
  await expect(createAtomicLab().claim('job', 'guest', 1000, 100, 'seed')).rejects.toThrow()
})
