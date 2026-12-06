/** Which mechanism to start from; unavailable mechanisms fall through to the next one. */
export type TabLeaderStrategy = 'auto' | 'lease' | 'solo'

/** The mechanism actually in use. `'none'` before `start()` and outside a browser. */
export type TabLeaderMode = 'locks' | 'lease' | 'solo' | 'none'

/** Minimal Web Locks surface the library relies on. */
export interface TabLeaderLockManager {
  request(
    name: string,
    options: { steal?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => unknown,
  ): Promise<unknown>
}

/** Browser globals used by the library. Injected in tests; defaults to the real globals. */
export interface TabLeaderEnv {
  /** Isolated atomic coordination experiment; not part of the published contract. */
  atomicLab?: {
    claim(name: string, id: string, now: number, interval: number, token: string): Promise<string | false>
    release(name: string, token: string, id?: string): Promise<boolean>
  }
  window: {
    addEventListener(type: string, listener: (event: any) => void): void
    removeEventListener(type: string, listener: (event: any) => void): void
  }
  document?: {
    addEventListener(type: string, listener: (event: any) => void): void
    removeEventListener(type: string, listener: (event: any) => void): void
    readonly visibilityState?: string
  } | null
  navigator?: { locks?: TabLeaderLockManager | null } | null
  localStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

export interface TabLeaderOptions {
  /** Tabs sharing a name elect one leader. Used verbatim as the lock name and storage key prefix. */
  name: string
  /** Called when this tab becomes the leader. */
  onLeader?: () => void
  /** Called when this tab stops being the leader. Always paired with a preceding `onLeader`. */
  onFollower?: () => void
  /** Mechanism to start from. Default `'auto'` (Web Locks, then lease, then solo). */
  strategy?: TabLeaderStrategy
  /** Lease time-to-live in ms. Default 150000. */
  leaseTtl?: number
  /** Lease renewal / follower check interval in ms. Default 60000. */
  leaseRenewInterval?: number
  /** Delay before reading a freshly written lease back, in ms. Default 50. */
  leaseConfirmDelay?: number
  /** Interval of the leader's alive record (Web Locks mode) and of follower stall checks, in ms. Default 60000. */
  aliveInterval?: number
  /** An alive record older than this means the leader stalled and may be taken over, in ms. Default 180000. */
  stallTimeout?: number
  /** For tests only. */
  env?: TabLeaderEnv
}

export interface TabLeader {
  /** Detect capabilities, register lifecycle listeners and join the election. Only the first call has effect. */
  start(): void
  /** Step down and rejoin the election. No effect when not the leader or in solo mode. */
  relinquish(): void
  /**
   * Take leadership from the current leader when this tab is not the leader: steals the lock (Web Locks)
   * or overwrites the lease. The old leader steps down and gets `onFollower`. Asynchronous: `onLeader` is
   * called once this tab has been elected. No effect when already the leader, in solo mode, before
   * `start()`, while paused (back/forward cache) or after `destroy()`. A paused old leader may still act
   * as leader for a moment after it resumes.
   */
  requestLeadership(): void
  /** Leave the election, remove all listeners, release the lock or own lease. Cannot be restarted. */
  destroy(): void
  /** Whether this tab is currently the leader. */
  readonly isLeader: boolean
  /** Mechanism in use. */
  readonly mode: TabLeaderMode
}

export interface TabIntervalOptions extends Omit<TabLeaderOptions, 'onLeader' | 'onFollower'> {
  /** Experimental: suspend this interval when a native page freeze event is delivered. */
  releaseOnFreeze?: boolean
  /** Experimental: require a participating shared atomic reservation. */
  atomicReservation?: boolean
  /** Minimum time between two runs across all tabs and reloads, in ms. */
  interval: number
  /** The work. Return value is ignored; sync throws and rejections are swallowed and not retried. */
  run: (claimToken?: string) => unknown
  /** Optional context identity; a change triggers an immediate run. */
  key?: () => string
  /**
   * Optional: whether this tab may run right now. Asked on every tick before the shared record is read.
   * Returning `false` skips the tick entirely (no record read or written, no `key()`, no run) and asks
   * again after 1 s. A throw counts as `true`. Keep it synchronous and cheap.
   */
  canRun?: () => boolean
}

export interface TabInterval {
  start(): void
  /** Run now if this tab is the leader and the interval elapsed or the key changed. Never forces a run. */
  check(): void
  destroy(): void
  readonly isLeader: boolean
  readonly mode: TabLeaderMode
}

/** A created interval also exposes the experimental explicit unsent-proof operation. */
export interface AtomicTabInterval extends TabInterval {
  /** Experimental: caller must prove this exact attempt never invoked its transport. */
  releaseKnownUnsent(claimToken: string, identity: string): Promise<boolean>
}
