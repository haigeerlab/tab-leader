import type { TabLeaderEnv } from './types'

interface Reservation {
  at: number
  id: string
  token: string
}

function validReservation(value: unknown): value is Reservation {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Partial<Reservation>
  return (
    typeof record.at === 'number' &&
    Number.isFinite(record.at) &&
    typeof record.id === 'string' &&
    typeof record.token === 'string' &&
    record.token.length > 0
  )
}

/** Experimental shared reservations; all participants must opt into the same protocol. */
export function createAtomicLab(): NonNullable<TabLeaderEnv['atomicLab']> {
  async function change(
    name: string,
    operation: 'claim' | 'release',
    id: string | undefined,
    now: number,
    interval: number,
    token: string,
  ): Promise<string | boolean> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tab-leader-atomic-v1-isolated', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('reservations')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed'))
    })
    return new Promise<string | boolean>((resolve, reject) => {
      const tx = db.transaction('reservations', 'readwrite')
      const rows = tx.objectStore('reservations')
      const read = rows.get(name)
      let result: string | boolean = false
      read.onsuccess = () => {
        const value: unknown = read.result
        if (value !== undefined && !validReservation(value)) return
        const previous = value
        if (operation === 'claim') {
          if (previous && now < previous.at) {
            rows.put({ at: now, id: previous.id, token: previous.token }, name)
          } else if (!previous || previous.id !== id || now - previous.at >= interval) {
            const counterKey: IDBValidKey = ['generation', name]
            const counter = rows.get(counterKey)
            counter.onsuccess = () => {
              const value: unknown = counter.result
              if (value !== undefined && (!Number.isSafeInteger(value) || (value as number) < 0)) return
              const generation = (value === undefined ? 0 : (value as number)) + 1
              if (!Number.isSafeInteger(generation)) return
              const claimedToken = token + ':' + generation
              rows.put(generation, counterKey)
              rows.put({ at: now, id, token: claimedToken }, name)
              result = claimedToken
            }
          }
        } else if (previous && previous.token === token && (id === undefined || previous.id === id)) {
          rows.delete(name)
          result = true
        }
      }
      tx.oncomplete = () => {
        db.close()
        resolve(result)
      }
      tx.onerror = () => {
        db.close()
        reject(tx.error || new Error('IndexedDB transaction failed'))
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error || new Error('IndexedDB transaction aborted'))
      }
    })
  }
  return {
    claim: async (name, id, now, interval, token) => {
      const result = await change(name, 'claim', id, now, interval, token)
      return typeof result === 'string' ? result : false
    },
    release: async (name, token, id) => (await change(name, 'release', id, 0, 0, token)) === true,
  }
}
