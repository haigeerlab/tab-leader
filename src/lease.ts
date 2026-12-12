import type { Core, Driver } from './core'
import { isRecord, readJson, removeKey, writeJson } from './env'

/** 'stale': still this tab's lease (same tab and generation, nobody overwrote it) but past `exp`. */
type LeaseState = 'mine' | 'stale' | 'held' | 'free' | 'failed'

/** localStorage lease mode (R9–R11). Best effort: localStorage has no atomic compare-and-set. */
export function createLeaseDriver(core: Core): Driver {
  const leaseKey = core.name + ':lease'
  let competing = false
  let acquiring = false

  /** `exp` is set only for another tab's expired lease (state 'free'), else 0. */
  function readLease(): { state: LeaseState; exp: number } {
    const read = readJson(core.storage!, leaseKey)
    if (!read.ok) return { state: 'failed', exp: 0 }
    const lease = read.value
    if (!isRecord(lease) || typeof lease.exp !== 'number') return { state: 'free', exp: 0 }
    const own = lease.tab === core.tabId && lease.gen === core.gen
    if (lease.exp <= core.env.now())
      return own ? { state: 'stale', exp: 0 } : { state: 'free', exp: lease.exp }
    return { state: own ? 'mine' : 'held', exp: 0 }
  }

  function leaseState(): LeaseState {
    return readLease().state
  }

  function writeLease(): boolean {
    return writeJson(core.storage!, leaseKey, {
      tab: core.tabId,
      gen: core.gen,
      exp: core.env.now() + core.settings.leaseTtl,
    })
  }

  /**
   * `due`: when the renewal tick that calls this was meant to run (other triggers pass the current time).
   * Another tab's lease that expired only after `due` expired while our own timer was overdue: its holder was
   * probably throttled just like us (every hidden tab wakes at the same moment, in no fixed order), so leave it
   * for one more tick to renew or confirm; take it at the next tick if it is still there (R10).
   */
  function tryAcquire(due = core.env.now()): void {
    if (!competing || acquiring || core.state !== 'waiting') return
    const current = readLease()
    if (current.state === 'failed') return core.degrade()
    if (current.state === 'held') return
    if (current.exp > due) return
    if (!writeLease()) return core.degrade()
    confirmLater()
  }

  /**
   * Read back after a moment: when two tabs write at once, the last writer wins (R10).
   * Background throttling can delay the read-back past `exp`; if the lease is still ours, nobody overwrote
   * it, so we won: renew it, then lead.
   */
  function confirmLater(): void {
    acquiring = true
    core.later(() => {
      acquiring = false
      if (core.state !== 'waiting') return
      const confirmed = leaseState()
      if (confirmed === 'failed') core.degrade()
      else if (confirmed === 'stale' && !writeLease()) core.degrade()
      else if (confirmed === 'mine' || confirmed === 'stale') core.becomeLeader()
    }, core.settings.leaseConfirmDelay)
  }

  /** R17: overwrite the lease whoever holds it, confirm, and keep competing as usual if that fails. */
  function takeOver(): void {
    // Drops pending renewal, confirmation and rejoin timers; the loop is restarted below.
    core.newGeneration()
    competing = true
    acquiring = false
    if (!writeLease()) return core.degrade()
    confirmLater()
    loop()
  }

  /** Leader: renew after checking ownership. Follower: try to acquire. (R10, R11) */
  function loop(): void {
    const due = core.env.now() + core.settings.leaseRenewInterval
    core.later(() => {
      const myGen = core.gen
      if (core.state === 'leader') {
        if (!verify(false)) return
        if (!writeLease()) return core.degrade()
      } else {
        tryAcquire(due)
      }
      if (competing && myGen === core.gen) loop()
    }, core.settings.leaseRenewInterval)
  }

  /**
   * Leader still owns the lease? Otherwise lose leadership (or degrade if storage failed).
   * A lease that expired while throttled timers kept us from renewing is still ours if nobody overwrote it:
   * renew it at once instead of stepping down (R11).
   */
  function verify(renewStale = true): boolean {
    const current = leaseState()
    if (current === 'mine') return true
    if (current === 'stale') {
      if (!renewStale) return true
      if (writeLease()) return true
      core.degrade()
      return false
    }
    if (current === 'failed') core.degrade()
    else core.lose()
    return false
  }

  return {
    join() {
      const myGen = core.gen
      competing = true
      acquiring = false
      tryAcquire()
      if (competing && myGen === core.gen) loop()
    },
    leave() {
      competing = false
      acquiring = false
      // Called after the generation changed, so match on the tab only: any lease of this tab is ours to drop.
      const read = readJson(core.storage!, leaseKey)
      if (read.ok && isRecord(read.value) && read.value.tab === core.tabId) removeKey(core.storage!, leaseKey)
    },
    verify: () => verify(),
    onActive() {
      if (core.state === 'leader') verify()
      else tryAcquire()
    },
    onStorage(key) {
      if ((key !== null && key !== leaseKey) || !competing) return
      if (core.state === 'leader') verify()
      else tryAcquire()
    },
    takeOver,
    rejoinDelay: core.settings.leaseRenewInterval,
  }
}
