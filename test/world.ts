/**
 * A fake browser shared by several tabs: one wall clock, one localStorage, one Web Locks manager.
 *
 * - localStorage writes dispatch `storage` events to the OTHER tabs only, like real browsers.
 * - Web Locks queue per name; the holder keeps the lock until its callback's promise settles.
 *   `{ steal: true }` takes the lock and rejects the previous holder's request with an AbortError.
 * - `freeze(tab)` pauses the tab's timers; storage events, lock callbacks and steal rejections are queued
 *   and delivered in order on `unfreeze` (real frozen pages run their tasks only after resuming).
 * - Closing a tab drops its held lock and queued lock requests; `crash` does so without `pagehide`.
 * - `jumpClock(ms)` changes the wall clock only; scheduled timers still fire after the real elapsed time.
 * - `throttle` models Chrome with every tab hidden: timers fire on whole seconds, and chained timers
 *   (nesting level 5 or more) only on whole minutes, so a timer chain wakes once a minute.
 * - `storageLag` models localStorage across renderer processes: another tab's write becomes visible
 *   to a tab's reads only after that many milliseconds; a tab always sees its own writes at once.
 * - `wakeSeed` models tabs in separate renderer processes waking at the same moment: when several tabs
 *   have timers due at the same time, which tab runs first is picked by a seeded random order instead of
 *   timer creation order. A tab's own timers still run in creation order.
 */
import type { TabLeaderEnv, TabLeaderLockManager } from '../src/types'

type Listener = (event: any) => void

export interface FakeTarget {
  addEventListener(type: string, fn: Listener): void
  removeEventListener(type: string, fn: Listener): void
  dispatch(type: string, event?: object): void
  listenerCount(): number
}

export interface Tab {
  id: number
  closed: boolean
  pending: Array<() => void>
  window: FakeTarget
  document: FakeTarget & { visibilityState: string }
  env: TabLeaderEnv
}

interface Timer {
  at: number
  fn: () => void
  owner: Tab
  /** Timer nesting level: 1 when created outside a timer task, parent + 1 inside one. */
  level: number
}

interface LockEntry {
  owner: Tab
  callback: (lock: unknown) => unknown
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  stolen: boolean
  cleanupAbort?: () => void
}

export interface WorldOptions {
  /** Provide navigator.locks. Default true. */
  locks?: boolean
  /**
   * navigator.locks exists but every request() rejects at once, before any callback runs
   * (Chrome with all site data blocked, in a secure context). After 1000 rejections it stops
   * rejecting and never settles, so a retry loop shows up as a high `lockRequests` count
   * instead of hanging the test run.
   */
  locksReject?: boolean
  /** 'ok' (default), 'none' (localStorage getter throws) or 'broken' (every call throws). */
  storage?: 'ok' | 'none' | 'broken'
  /** Provide a global document. Default true. */
  document?: boolean
  /** All tabs hidden with Chrome's intensive throttling (see the header). Default false. */
  throttle?: boolean
  /** Milliseconds before another tab's localStorage write is visible (see the header). Default 0. */
  storageLag?: number
  /** Seed for a random order between tabs whose timers are due at the same time (see the header). */
  wakeSeed?: number
}

/** Let queued promise callbacks run (real macrotask; independent of the fake clock). */
export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export function createWorld(options: WorldOptions = {}) {
  const {
    locks = true,
    locksReject = false,
    storage = 'ok',
    document = true,
    throttle = false,
    storageLag = 0,
    wakeSeed,
  } = options
  // Deterministic PRNG (mulberry32) so a failing seed can be replayed.
  let seed = wakeSeed ?? 0
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  let now = 1_000_000_000_000
  let seq = 0
  /** Nesting level of the timer task running right now; 0 outside timer tasks. */
  let level = 0
  /** Every write per key, for `storageLag` reads. */
  const history = new Map<string, Array<{ owner: Tab; at: number; value: string | null }>>()
  let tabSeq = 0
  const timers = new Map<number, Timer>()
  const frozen = new Set<Tab>()
  const store = new Map<string, string>()
  const atomicLab = new Map<string, { id: string; at: number; token: string }>()
  const atomicGenerations = new Map<string, number>()
  const tabs: Tab[] = []
  const queues = new Map<string, { held: LockEntry | null; waiting: LockEntry[] }>()

  function runIn(tab: Tab, fn: () => void): void {
    if (tab.closed) return
    if (frozen.has(tab)) tab.pending.push(fn)
    else fn()
  }

  function createTarget(): FakeTarget {
    const listeners = new Map<string, Listener[]>()
    return {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type)!.push(fn)
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type)
        if (!list) return
        const index = list.indexOf(fn)
        if (index >= 0) list.splice(index, 1)
      },
      dispatch(type, event = {}) {
        for (const fn of (listeners.get(type) || []).slice()) fn(event)
      },
      listenerCount() {
        let count = 0
        for (const list of listeners.values()) count += list.length
        return count
      },
    }
  }

  function lockQueue(name: string) {
    if (!queues.has(name)) queues.set(name, { held: null, waiting: [] })
    return queues.get(name)!
  }

  function release(name: string, entry: LockEntry): void {
    const queue = lockQueue(name)
    if (queue.held === entry) {
      queue.held = null
      pump(name)
    }
  }

  function pump(name: string): void {
    const queue = lockQueue(name)
    if (queue.held || queue.waiting.length === 0) return
    const entry = queue.waiting.shift()!
    entry.cleanupAbort?.()
    queue.held = entry
    // The callback runs in the holder's own task queue: a frozen tab holds the lock without running it.
    void Promise.resolve().then(() =>
      runIn(entry.owner, () => {
        Promise.resolve()
          .then(() => entry.callback({ name }))
          .then(
            (value) => {
              if (entry.stolen) return
              release(name, entry)
              entry.resolve(value)
            },
            (error: unknown) => {
              if (entry.stolen) return
              release(name, entry)
              entry.reject(error)
            },
          )
      }),
    )
  }

  function createLockManager(owner: Tab): TabLeaderLockManager {
    return {
      request(name, opts, callback) {
        world.lockRequests++
        if (locksReject) {
          if (world.lockRequests > 1000) return new Promise(() => {})
          const error = new Error('The request was denied.')
          error.name = 'SecurityError'
          return Promise.reject(error)
        }
        return new Promise((resolve, reject) => {
          const queue = lockQueue(name)
          const entry: LockEntry = { owner, callback, resolve, reject, stolen: false }
          if (opts.signal) {
            const signal = opts.signal
            const abort = () => {
              const index = queue.waiting.indexOf(entry)
              if (index < 0) return
              queue.waiting.splice(index, 1)
              const error = new Error('Pending lock request aborted')
              error.name = 'AbortError'
              reject(error)
              pump(name)
            }
            entry.cleanupAbort = () => signal.removeEventListener('abort', abort)
            if (signal.aborted) {
              const error = new Error('Pending lock request aborted')
              error.name = 'AbortError'
              reject(error)
              return
            }
            signal.addEventListener('abort', abort, { once: true })
          }
          if (opts && opts.steal) {
            const old = queue.held
            if (old) {
              old.stolen = true
              queue.held = null
              const abort = new Error('Lock broken by another request with the "steal" option.')
              abort.name = 'AbortError'
              runIn(old.owner, () => old.reject(abort))
            }
            queue.waiting.unshift(entry)
          } else {
            queue.waiting.push(entry)
          }
          pump(name)
        })
      },
    }
  }

  function createStorage(owner: Tab): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
    const broadcast = (key: string, oldValue: string | null, newValue: string | null) => {
      for (const tab of tabs) {
        if (tab !== owner) runIn(tab, () => tab.window.dispatch('storage', { key, oldValue, newValue }))
      }
    }
    const check = () => {
      if (world.storageBroken) throw new Error('storage broken')
    }
    const record = (key: string, value: string | null) => {
      if (!history.has(key)) history.set(key, [])
      history.get(key)!.push({ owner, at: now, value })
    }
    return {
      getItem(key) {
        check()
        if (storageLag > 0) {
          const writes = history.get(key) || []
          for (let i = writes.length - 1; i >= 0; i--) {
            const w = writes[i]!
            if (w.owner === owner || w.at + storageLag <= now) return w.value
          }
          return null
        }
        return store.has(key) ? store.get(key)! : null
      },
      setItem(key, value) {
        check()
        const oldValue = store.has(key) ? store.get(key)! : null
        store.set(key, String(value))
        record(key, String(value))
        broadcast(key, oldValue, String(value))
      },
      removeItem(key) {
        check()
        const oldValue = store.has(key) ? store.get(key)! : null
        store.delete(key)
        record(key, null)
        broadcast(key, oldValue, null)
      },
    }
  }

  function dropLocks(tab: Tab): void {
    for (const [name, queue] of queues) {
      queue.waiting = queue.waiting.filter((entry) => entry.owner !== tab)
      if (queue.held && queue.held.owner === tab) {
        queue.held.stolen = true
        queue.held = null
        pump(name)
      }
    }
  }

  const world = {
    storageBroken: storage === 'broken',
    /** Number of navigator.locks.request() calls across all tabs. */
    lockRequests: 0,
    /** Exceptions thrown by timer tasks (what a browser would report to the console). */
    errors: [] as unknown[],
    store,
    tabs,
    get now() {
      return now
    },

    /** Advance the fake clock, running due timers of non-frozen tabs in order. */
    async advance(ms: number): Promise<void> {
      const end = now + ms
      for (;;) {
        await flush()
        let next: { id: number; timer: Timer } | null = null
        for (const [id, timer] of timers) {
          if (frozen.has(timer.owner) || timer.owner.closed || timer.at > end) continue
          if (!next || timer.at < next.timer.at) next = { id, timer }
        }
        if (!next) break
        if (wakeSeed !== undefined) {
          // Each tab's earliest timer due at the same moment; pick the tab at random.
          const first = new Map<Tab, { id: number; timer: Timer }>()
          for (const [id, timer] of timers) {
            if (frozen.has(timer.owner) || timer.owner.closed || timer.at !== next.timer.at) continue
            if (!first.has(timer.owner)) first.set(timer.owner, { id, timer })
          }
          const due = [...first.values()]
          next = due[Math.floor(random() * due.length)]!
        }
        timers.delete(next.id)
        now = Math.max(now, next.timer.at)
        // Like a browser: an exception in a task is reported, later tasks still run.
        level = next.timer.level
        try {
          next.timer.fn()
        } catch (error) {
          world.errors.push(error)
        } finally {
          level = 0
        }
      }
      now = end
      await flush()
    },

    freeze(tab: Tab): void {
      frozen.add(tab)
    },

    unfreeze(tab: Tab): void {
      frozen.delete(tab)
      for (const fn of tab.pending.splice(0)) fn()
    },

    jumpClock(ms: number): void {
      now += ms
      for (const timer of timers.values()) timer.at += ms
    },

    openTab(): Tab {
      const tab = { id: ++tabSeq, closed: false, pending: [] } as unknown as Tab
      tab.window = createTarget()
      tab.document = Object.assign(createTarget(), { visibilityState: 'visible' })
      const localStorage = createStorage(tab)
      const env: TabLeaderEnv = {
        window: tab.window,
        document: document ? tab.document : null,
        navigator: locks ? { locks: createLockManager(tab) } : {},
        get localStorage() {
          if (storage === 'none') throw new Error('SecurityError: localStorage is disabled')
          return localStorage
        },
        now: () => now,
        atomicLab: {
          async claim(name, id, at, interval, token) {
            const last = atomicLab.get(name)
            if (last && at < last.at) {
              atomicLab.set(name, { ...last, at })
              return false
            }
            if (last && last.id === id && at - last.at < interval) return false
            const generation = (atomicGenerations.get(name) || 0) + 1
            atomicGenerations.set(name, generation)
            const claimedToken = token + ':' + generation
            atomicLab.set(name, { id, at, token: claimedToken })
            return claimedToken
          },
          async release(name, token, id) {
            const last = atomicLab.get(name)
            if (!last || last.token !== token || (id !== undefined && last.id !== id)) return false
            atomicLab.delete(name)
            return true
          },
        },
        setTimeout(fn, ms) {
          const id = ++seq
          const timerLevel = level + 1
          let at = now + Math.max(0, ms)
          if (throttle) {
            const align = timerLevel >= 5 ? 60_000 : 1000
            at = Math.ceil(at / align) * align
          }
          timers.set(id, { at, fn, owner: tab, level: timerLevel })
          return id
        },
        clearTimeout(id) {
          timers.delete(id as number)
        },
      }
      tab.env = env
      tabs.push(tab)
      return tab
    },

    /** Close or reload: `pagehide` first, then the page and its locks are gone. */
    closeTab(tab: Tab): void {
      tab.window.dispatch('pagehide', { persisted: false })
      world.crash(tab)
    },

    /** The page disappears without `pagehide` (crash, killed process). */
    crash(tab: Tab): void {
      tab.closed = true
      dropLocks(tab)
    },

    /** Enter the back/forward cache. */
    hide(tab: Tab): void {
      tab.window.dispatch('pagehide', { persisted: true })
    },

    /** Restore from the back/forward cache. */
    show(tab: Tab): void {
      tab.window.dispatch('pageshow', { persisted: true })
    },

    /** Bring a tab to the foreground (visibilitychange + focus). */
    activate(tab: Tab): void {
      tab.document.visibilityState = 'visible'
      tab.document.dispatch('visibilitychange')
      tab.window.dispatch('focus')
    },

    lockHolder(name: string): Tab | null {
      const queue = queues.get(name)
      return queue && queue.held ? queue.held.owner : null
    },
  }
  return world
}

export type World = ReturnType<typeof createWorld>
