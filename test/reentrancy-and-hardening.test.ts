import { describe, expect, test } from 'vitest'
import { createTabInterval } from '../src/interval'
import { createTabLeader } from '../src/leader'
import { join } from './helpers'
import { createWorld } from './world'

describe('reentrancy and state machine hardening', () => {
  test('onFollower sees isLeader === false and destroy inside onFollower prevents resurrection on lose', async () => {
    const world = createWorld()
    let seenIsLeaderOnFollower: boolean | null = null
    const aTab = world.openTab()
    const a = createTabLeader({
      name: 'app',
      env: aTab.env,
      onFollower() {
        seenIsLeaderOnFollower = a.isLeader
        a.destroy()
      },
    })
    a.start()
    await world.advance(10)
    expect(a.isLeader).toBe(true)

    const b = join(world)
    b.leader.requestLeadership()
    await world.advance(10)

    expect(seenIsLeaderOnFollower).toBe(false)
    expect(a.isLeader).toBe(false)
    expect(aTab.window.listenerCount()).toBe(0)
    expect(aTab.document.listenerCount()).toBe(0)

    world.closeTab(b.tab)
    await world.advance(10)
    expect(a.isLeader).toBe(false)
  })

  test('destroy inside onFollower during relinquish, degrade, suspend, and destroy does not resurrect or double-leave', async () => {
    // 1. relinquish
    {
      const world = createWorld()
      const tab = world.openTab()
      const leader = createTabLeader({
        name: 'app',
        env: tab.env,
        onFollower: () => leader.destroy(),
      })
      leader.start()
      await world.advance(10)
      leader.relinquish()
      await world.advance(100)
      expect(leader.isLeader).toBe(false)
      expect(tab.window.listenerCount()).toBe(0)
    }

    // 2. degrade (lease write failure)
    {
      const world = createWorld({ locks: false })
      const tab = world.openTab()
      const real = tab.env.localStorage!
      let writes = 0
      const failingStorage = {
        getItem: (k: string) => real.getItem(k),
        removeItem: (k: string) => real.removeItem(k),
        setItem(k: string, v: string) {
          if (++writes > 2) throw new Error('quota')
          real.setItem(k, v)
        },
      }
      const env = { ...tab.env, localStorage: failingStorage }
      const leader = createTabLeader({
        name: 'app',
        env,
        onFollower: () => leader.destroy(),
      })
      leader.start()
      await world.advance(60)
      expect(leader.isLeader).toBe(true)
      await world.advance(60_000)
      expect(leader.isLeader).toBe(false)
      expect(tab.window.listenerCount()).toBe(0)
    }

    // 3. suspend (pagehide) followed by pageshow(persisted)
    {
      const world = createWorld()
      const tab = world.openTab()
      const leader = createTabLeader({
        name: 'app',
        env: tab.env,
        onFollower: () => leader.destroy(),
      })
      leader.start()
      await world.advance(10)
      world.hide(tab)
      world.show(tab)
      await world.advance(10)
      expect(leader.isLeader).toBe(false)
      expect(tab.window.listenerCount()).toBe(0)
    }

    // 4. destroy() re-entrancy inside onFollower
    {
      const world = createWorld()
      const tab = world.openTab()
      let followerCalls = 0
      const leader = createTabLeader({
        name: 'app',
        env: tab.env,
        onFollower() {
          followerCalls++
          leader.destroy()
        },
      })
      leader.start()
      await world.advance(10)
      leader.destroy()
      expect(followerCalls).toBe(1)
      expect(leader.isLeader).toBe(false)
    }
  })

  test('destroy inside canRun, key, or run prevents further writes, execution, and residual timers', async () => {
    for (const stage of ['canRun', 'key', 'run'] as const) {
      const world = createWorld()
      const tab = world.openTab()
      let runs = 0
      const task = createTabInterval({
        name: 'app',
        interval: 1000,
        env: tab.env,
        canRun: () => {
          if (stage === 'canRun') task.destroy()
          return true
        },
        key: () => {
          if (stage === 'key') task.destroy()
          return 'k1'
        },
        run: () => {
          runs++
          if (stage === 'run') task.destroy()
        },
      })
      task.start()
      await world.advance(5000)
      expect(runs).toBe(stage === 'run' ? 1 : 0)
      if (stage !== 'run') expect(world.store.has('app:last')).toBe(false)
      expect(tab.window.listenerCount()).toBe(0)
    }
  })

  test('clock rollback suppresses run even when key() identity changes in the same tick', async () => {
    const world = createWorld()
    const tab = world.openTab()
    let id = 'user-a'
    let runs = 0
    const task = createTabInterval({
      name: 'app',
      interval: 60_000,
      env: tab.env,
      key: () => id,
      run: () => {
        runs++
      },
    })
    task.start()
    await world.advance(10)
    expect(runs).toBe(1)

    world.jumpClock(-30_000)
    id = 'user-b'
    task.check()
    expect(runs).toBe(1)
    expect(JSON.parse(world.store.get('app:last')!)).toEqual({ at: world.now, id: 'user-a' })

    await world.advance(59_999)
    expect(runs).toBe(1)
    await world.advance(1)
    expect(runs).toBe(2)
  })

  test('memory fallback rate-limits when localStorage writes fail while reads still succeed', async () => {
    const world = createWorld()
    const tab = world.openTab()
    const real = tab.env.localStorage!
    const writeFailingStorage = {
      getItem: (k: string) => real.getItem(k),
      removeItem: (k: string) => real.removeItem(k),
      setItem(k: string, v: string) {
        if (k.endsWith(':last')) throw new Error('quota exceeded')
        real.setItem(k, v)
      },
    }
    let runs = 0
    const task = createTabInterval({
      name: 'app',
      interval: 60_000,
      env: { ...tab.env, localStorage: writeFailingStorage },
      run: () => {
        runs++
      },
    })
    task.start()
    await world.advance(10)
    expect(runs).toBe(1)

    task.check()
    task.check()
    await world.advance(30_000)
    task.check()
    expect(runs).toBe(1)

    await world.advance(30_000)
    expect(runs).toBe(2)
  })

  test('locks driver cleans up its own alive record on leave so a legacy leader is not stolen', async () => {
    const world = createWorld()
    const a = join(world)
    await world.advance(10)
    expect(world.store.has('app:alive')).toBe(true)

    // A legacy tab queues for the lock without writing :alive, then A steps down cleanly.
    const legacy = world.openTab()
    let legacyHolding = false
    void legacy.env.navigator!.locks!.request('app', {}, () => {
      legacyHolding = true
      return new Promise(() => {})
    })
    a.leader.destroy()
    await world.advance(10)
    expect(legacyHolding).toBe(true)
    expect(world.store.has('app:alive')).toBe(false)

    // New tab joins and waits: since no alive record exists, it never steals from legacy.
    const c = join(world)
    await world.advance(10 * 60_000)
    expect(c.leader.isLeader).toBe(false)
    expect(legacyHolding).toBe(true)
  })

  test('localStorage.clear() storage event (key === null) triggers lease re-check', async () => {
    const world = createWorld({ locks: false })
    const a = join(world)
    await world.advance(60)
    expect(a.leader.isLeader).toBe(true)

    world.store.clear()
    a.tab.window.dispatch('storage', { key: null })
    await world.advance(10)
    expect(a.leader.isLeader).toBe(false)
    expect(a.events).toEqual(['L', 'F'])
  })

  test('lease stale renewal writes once per renewal tick', async () => {
    const world = createWorld({ locks: false })
    let leaseWrites = 0

    const tab = world.openTab()
    const base = tab.env.localStorage!
    const spiedEnv = {
      ...tab.env,
      localStorage: {
        getItem: (k: string) => base.getItem(k),
        removeItem: (k: string) => base.removeItem(k),
        setItem(k: string, v: string) {
          if (k === 'app2:lease') leaseWrites++
          base.setItem(k, v)
        },
      },
    }
    const leader = createTabLeader({
      name: 'app2',
      strategy: 'lease',
      leaseTtl: 10_000,
      leaseRenewInterval: 20_000,
      env: spiedEnv,
    })
    leader.start()
    await world.advance(100)
    expect(leader.isLeader).toBe(true)
    const writesAfterElected = leaseWrites
    expect(writesAfterElected).toBe(1)

    // Advance past 1 renewal tick (leaseTtl 10s < leaseRenewInterval 20s => stale at renewal)
    await world.advance(20_000)
    expect(leader.isLeader).toBe(true)
    expect(leaseWrites - writesAfterElected).toBe(1)
  })

  test('createTabInterval rejects non-positive or non-finite interval', () => {
    const world = createWorld()
    const tab = world.openTab()
    for (const bad of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createTabInterval({ name: 'app', interval: bad, env: tab.env, run: () => {} })).toThrow(
        RangeError,
      )
    }
  })

  test('lease degrade to solo does not leave stale loop timers or lose solo leadership', async () => {
    // 1. Degrade on initial join write failure: stays solo leader across renewal intervals.
    {
      const world = createWorld({ locks: false })
      const tab = world.openTab()
      const base = tab.env.localStorage!
      const events: string[] = []
      const env = {
        ...tab.env,
        localStorage: {
          getItem: (k: string) => base.getItem(k),
          removeItem: (k: string) => base.removeItem(k),
          setItem() {
            throw new Error('quota')
          },
        },
      }
      const leader = createTabLeader({
        name: 'app',
        env,
        leaseRenewInterval: 2000,
        onLeader: () => events.push('L'),
        onFollower: () => events.push('F'),
      })
      leader.start()
      await world.advance(10_000)
      expect(leader.isLeader).toBe(true)
      expect(leader.mode).toBe('solo')
      expect(events).toEqual(['L'])
    }

    // 2. destroy() inside onLeader during lease -> solo degrade leaves no residual timers.
    {
      const world = createWorld({ locks: false })
      const tab = world.openTab()
      const base = tab.env.localStorage!
      let destroyed = false
      let scheduledAfterDestroy = 0
      const env = {
        ...tab.env,
        setTimeout(fn: () => void, ms: number) {
          if (destroyed) scheduledAfterDestroy++
          return tab.env.setTimeout(fn, ms)
        },
        localStorage: {
          getItem: (k: string) => base.getItem(k),
          removeItem: (k: string) => base.removeItem(k),
          setItem() {
            throw new Error('quota')
          },
        },
      }
      const leader = createTabLeader({
        name: 'app',
        env,
        leaseRenewInterval: 2000,
        onLeader() {
          destroyed = true
          leader.destroy()
        },
      })
      leader.start()
      await world.advance(10_000)
      expect(leader.isLeader).toBe(false)
      expect(scheduledAfterDestroy).toBe(0)
      expect(tab.window.listenerCount()).toBe(0)
    }
  })
})
