import type { TabLeaderEnv } from './types'

/** Experimental shared reservations; all participants must opt into the same protocol. */
export function createAtomicLab(): NonNullable<TabLeaderEnv['atomicLab']> {
  async function change(name: string, operation: 'claim' | 'release', id: string | undefined, now: number, interval: number, token: string): Promise<boolean> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tab-leader-atomic-v1-isolated', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('reservations')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed'))
    })
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction('reservations', 'readwrite')
      const rows = tx.objectStore('reservations')
      const read = rows.get(name)
      let result = false
      read.onsuccess = () => {
        const previous = read.result as { at: number; id: string; token: string } | undefined
        if (operation === 'claim') {
          if (previous && now < previous.at) {
            rows.put({ at: now, id: previous.id, token: previous.token }, name)
          } else if (!previous || previous.id !== id || now - previous.at >= interval) {
            rows.put({ at: now, id, token }, name)
            result = true
          }
        } else if (previous && previous.token === token && (id === undefined || previous.id === id)) {
          rows.delete(name)
          result = true
        }
      }
      tx.oncomplete = () => { db.close(); resolve(result) }
      tx.onerror = () => { db.close(); reject(tx.error || new Error('IndexedDB transaction failed')) }
      tx.onabort = () => { db.close(); reject(tx.error || new Error('IndexedDB transaction aborted')) }
    })
  }
  return {
    claim: (name, id, now, interval, token) => change(name, 'claim', id, now, interval, token),
    release: (name, token, id) => change(name, 'release', id, 0, 0, token),
  }
}
