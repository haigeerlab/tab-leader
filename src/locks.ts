import type { Core, Driver } from './core'
import { isRecord, readJson, removeKey, writeJson } from './env'

interface Alive {
  tab: string
  at: number
}

function asAlive(value: unknown): Alive | null {
  return isRecord(value) && typeof value.tab === 'string' && typeof value.at === 'number'
    ? { tab: value.tab, at: value.at }
    : null
}

/** Web Locks mode (R4–R8): hold the lock while leader; alive record + steal to take over a frozen leader. */
export function createLocksDriver(core: Core): Driver {
  const aliveKey = core.name + ':alive'
  let release: (() => void) | null = null
  let pending: AbortController | null = null
  /** Time of this tab's last alive write in the current term; null before the first write. */
  let lastWrite: number | null = null

  function request(steal: boolean, trySignal = true, startWatch = true): void {
    const myGen = core.gen
    let granted = false
    let controller: AbortController | null = null
    if (!steal && trySignal && core.cancelPendingLock && typeof AbortController !== 'undefined') {
      try {
        controller = new AbortController()
      } catch {
        controller = null
      }
    }
    if (controller) pending = controller
    const fail = (): void => {
      if (pending === controller) pending = null
      if (myGen !== core.gen) return
      if (!granted && controller) {
        request(false, false, false)
      } else if (!granted) core.degrade()
      else core.lose()
    }
    try {
      core
        .locks!.request(
          core.name,
          steal ? { steal: true } : controller ? { signal: controller.signal } : {},
          () => {
            if (pending === controller) pending = null
            granted = true
            if (myGen !== core.gen || core.state !== 'waiting') return undefined
            return new Promise<void>((resolve) => {
              release = resolve
              lastWrite = null
              core.becomeLeader(steal)
              if (core.state === 'leader' && myGen === core.gen) beat()
            })
          },
        )
        .then(() => {}, fail)
    } catch {
      fail()
    }
    if (!steal && startWatch && myGen === core.gen) watch()
  }

  /** Leader: write the alive record (R5), first checking it was not taken over. */
  function writeAlive(): boolean {
    const storage = core.storage
    if (!storage) return true
    if (lastWrite !== null) {
      const read = readJson(storage, aliveKey)
      const record = read.ok ? asAlive(read.value) : null
      if (record && record.tab !== core.tabId && record.at >= lastWrite) {
        core.lose()
        return false
      }
    }
    const at = core.env.now()
    if (writeJson(storage, aliveKey, { tab: core.tabId, at })) lastWrite = at
    return true
  }

  function beat(): void {
    if (!writeAlive()) return
    core.later(beat, core.settings.aliveInterval)
  }

  /** Follower: check periodically whether the leader stalled (R6). */
  function watch(): void {
    core.later(() => {
      if (core.state !== 'waiting') return
      if (!checkStall()) watch()
    }, core.settings.aliveInterval)
  }

  function checkStall(): boolean {
    const storage = core.storage
    if (!storage || core.state !== 'waiting') return false
    const read = readJson(storage, aliveKey)
    const record = read.ok ? asAlive(read.value) : null
    const now = core.env.now()
    // Missing, corrupt or future-dated records never count as a stall.
    if (!record || record.at > now || now - record.at <= core.settings.stallTimeout) return false
    steal()
    return true
  }

  /** Take the lock from its holder (R6 stall takeover, R17 requestLeadership). */
  function steal(): void {
    // A new generation invalidates the queued normal request; when it is granted it returns at once.
    core.newGeneration()
    if (pending) {
      pending.abort()
      pending = null
    }
    request(true)
  }

  function clearOwnAlive(): void {
    const storage = core.storage
    if (!storage || lastWrite === null) return
    const read = readJson(storage, aliveKey)
    const record = read.ok ? asAlive(read.value) : null
    if (record && record.tab === core.tabId) removeKey(storage, aliveKey)
    lastWrite = null
  }

  return {
    join: () => request(false),
    leave() {
      if (pending) {
        pending.abort()
        pending = null
      }
      clearOwnAlive()
      if (release) {
        release()
        release = null
      }
    },
    verify: () => true,
    onActive() {
      if (core.state === 'leader') writeAlive()
      else checkStall()
    },
    onStorage: () => {},
    takeOver: steal,
    rejoinDelay: 0,
  }
}
