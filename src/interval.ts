import { createCore } from './core'
import { isRecord, readJson, writeJson } from './env'
import type { TabInterval, TabIntervalOptions } from './types'

/** Fixed delay before asking `canRun` again after a skip (I7 step 4). */
const RETRY_DELAY = 1000

/**
 * After taking the lock over (Web Locks steal), wait this long before the first tick. The previous holder
 * may still run at the same moment (all tabs woken together by background throttling), and its write to
 * `${name}:last` takes a few milliseconds to reach this tab's localStorage.
 */
const TAKEOVER_DELAY = 1000

interface Last {
  at: number
  id: string
}

/** Run `options.run` at most once per `options.interval` across all tabs sharing `options.name`. */
export function createTabInterval(options: TabIntervalOptions): TabInterval {
  const { interval, run, key, canRun } = options
  if (!Number.isFinite(interval) || interval <= 0) {
    throw new RangeError('interval must be a positive finite number')
  }
  const lastKey = options.name + ':last'
  let memory: Last | null = null
  let storageWriteFailed = false
  let timer: unknown = null
  /** Bumped whenever leadership changes, so a stale timer cannot act. */
  let term = 0
  /** Waiting out TAKEOVER_DELAY: no tick runs until it has passed. */
  let settling = false

  const core = createCore(options, {
    // No available capability proves that every present and future peer participates.
    // Keep freeze handoff disabled until an end-to-end admission protocol is verified.
    releaseOnFreeze: false,
    // A frozen waiter must not hold the queue ahead of an active page when the leader closes.
    suspendWaitingOnFreeze: options.releaseOnFreeze === true,
    onLeader() {
      term++
      if (!core.tookOver) return tick()
      settling = true
      const myTerm = term
      clear()
      timer = core.env!.setTimeout(() => {
        timer = null
        if (myTerm !== term) return
        settling = false
        tick()
      }, TAKEOVER_DELAY)
    },
    onFollower() {
      term++
      settling = false
      clear()
    },
    onActive: () => tick(),
  })

  function clear(): void {
    if (timer !== null && core.env) core.env.clearTimeout(timer)
    timer = null
  }

  function schedule(delay: number): void {
    clear()
    const myTerm = term
    timer = core.env!.setTimeout(() => {
      timer = null
      if (myTerm === term) tick()
    }, delay)
  }

  /** Shared record from storage; falls back to memory when storage fails, holds garbage, or rejects writes (I5). */
  function readLast(): Last | null {
    const storage = core.storage
    if (!storage) return memory
    const read = readJson(storage, lastKey)
    if (!read.ok) return memory
    const v = read.value
    const shared =
      v !== null && isRecord(v) && typeof v.at === 'number' && typeof v.id === 'string'
        ? { at: v.at, id: v.id }
        : null
    if (storageWriteFailed && memory) {
      if (!shared || shared.at < memory.at || (shared.at === memory.at && shared.id !== memory.id)) {
        return memory
      }
    }
    if (v === null) return null
    return shared ?? memory
  }

  function writeLast(value: Last): void {
    memory = value
    storageWriteFailed = core.storage ? !writeJson(core.storage, lastKey, value) : false
  }

  function currentId(last: Last | null): string {
    if (!key) return ''
    try {
      return String(key())
    } catch {
      // Keep the previous identity: a throwing key() must not trigger a run (I1 step 2).
      return last ? last.id : memory ? memory.id : ''
    }
  }

  function fire(): void {
    try {
      Promise.resolve(run()).catch(() => {})
    } catch {
      // A synchronous throw does not affect later cycles (I4).
    }
  }

  /** Only a strict `false` skips; a throwing canRun() counts as true (I7 step 3). */
  function blocked(): boolean {
    if (!canRun) return false
    try {
      return canRun() === false
    } catch {
      return false
    }
  }

  function tick(): void {
    if (settling || !core.isLeader || !core.verify()) return
    const myTerm = term
    // Skip without touching the record, key() or run(); ask again shortly (I7).
    if (blocked()) {
      if (myTerm === term && core.isLeader) schedule(RETRY_DELAY)
      return
    }
    if (myTerm !== term || !core.isLeader) return
    const last = readLast()
    const id = currentId(last)
    if (myTerm !== term || !core.isLeader) return
    const now = core.env!.now()
    // Clock moved back: do not run (even if key changed); restart the interval from now (I1 step 4).
    if (last !== null && now < last.at) {
      writeLast({ at: now, id: last.id })
      schedule(interval)
      return
    }
    let lastAt = last ? last.at : now
    const due = last === null || last.id !== id || now - last.at >= interval
    if (due) {
      writeLast({ at: now, id })
      lastAt = now
      fire()
      if (myTerm !== term || !core.isLeader) return
    }
    schedule(Math.max(0, lastAt + interval - now))
  }

  return {
    start: core.start,
    check: () => tick(),
    destroy() {
      term++
      settling = false
      clear()
      core.destroy()
    },
    get isLeader() {
      return core.isLeader
    },
    get mode() {
      return core.mode
    },
  }
}
