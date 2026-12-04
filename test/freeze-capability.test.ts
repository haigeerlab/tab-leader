import { describe, expect, test, vi } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld, flush } from './world'

describe('freeze opt-in compatibility', () => {
  test('default intervals do not pass AbortSignal to lock requests', async () => {
    const world = createWorld()
    const tab = world.openTab()
    const original = tab.env.navigator!.locks!
    let sawSignal = false
    tab.env.navigator = {
      locks: {
        request(name, options, callback) {
          sawSignal ||= !!options.signal
          return original.request(name, options, callback)
        },
      },
    }
    const task = openTask(world, createLog(), {}, tab)
    await world.advance(50)
    expect(sawSignal).toBe(false)
    expect(task.task.mode).toBe('locks')
  })
  for (const kind of ['throw', 'reject'] as const) {
    test(`opt-in retries without signal when lock request ${kind}s on signal`, async () => {
      const world = createWorld()
      const tab = world.openTab()
      const original = tab.env.navigator!.locks!
      const attempts: boolean[] = []
      tab.env.navigator = {
        locks: {
          request(name, options, callback) {
            attempts.push(!!options.signal)
            if (options.signal) {
              if (kind === 'throw') throw new TypeError('unsupported signal')
              return Promise.reject(new TypeError('unsupported signal'))
            }
            return original.request(name, options, callback)
          },
        },
      }
      const task = openTask(world, createLog(), { releaseOnFreeze: true }, tab)
      await flush()
      await world.advance(50)
      await flush()
      expect(attempts).toEqual([true, false])
      expect(task.task.mode).toBe('locks')
      expect(task.task.isLeader).toBe(true)
    })
  }
  test('permission rejection retries once without signal and then degrades', async () => {
    const world = createWorld()
    const tab = world.openTab()
    const attempts: boolean[] = []
    tab.env.navigator = {
      locks: {
        request(_name, options, _callback) {
          attempts.push(!!options.signal)
          return Promise.reject(new Error('permission denied'))
        },
      },
    }
    const task = openTask(world, createLog(), { releaseOnFreeze: true }, tab)
    await flush()
    await world.advance(200)
    await flush()
    expect(attempts).toEqual([true, false])
    expect(task.task.mode).toBe('lease')
  })
  test('missing AbortController falls back to original requests', async () => {
    vi.stubGlobal('AbortController', undefined)
    try {
      const world = createWorld()
      const tab = world.openTab()
      const original = tab.env.navigator!.locks!
      let sawSignal = false
      tab.env.navigator = {
        locks: {
          request(name, options, callback) {
            sawSignal ||= !!options.signal
            return original.request(name, options, callback)
          },
        },
      }
      const task = openTask(world, createLog(), { releaseOnFreeze: true }, tab)
      await world.advance(50)
      expect(sawSignal).toBe(false)
      expect(task.task.mode).toBe('locks')
      expect(task.task.isLeader).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  test('aborting pending request during freeze must not degrade mode', async () => {
    const world = createWorld()
    const tab = world.openTab()
    let requests = 0
    const original = tab.env.navigator!.locks!
    tab.env.navigator = {
      locks: {
        request(name, options, callback) {
          requests++
          if (requests === 1)
            return new Promise((_resolve, reject) =>
              options.signal!.addEventListener('abort', () => reject(new Error('abort'))),
            )
          return original.request(name, options, callback)
        },
      },
    }
    const task = openTask(world, createLog(), { releaseOnFreeze: true }, tab)
    tab.document.dispatch('freeze')
    await flush()
    expect(task.task.mode).toBe('locks')
    tab.document.dispatch('resume')
    await flush()
    await world.advance(50)
    expect(requests).toBe(2)
    expect(task.task.mode).toBe('locks')
    expect(task.task.isLeader).toBe(true)
  })
  test('late rejection of old request cannot clear the new pending abort controller', async () => {
    const world = createWorld()
    const tab = world.openTab()
    const signals: AbortSignal[] = []
    const rejects: Array<(e: Error) => void> = []
    tab.env.navigator = {
      locks: {
        request(_name, options, _callback) {
          signals.push(options.signal!)
          return new Promise((_resolve, reject) => {
            rejects.push(reject)
          })
        },
      },
    }
    const task = openTask(world, createLog(), { releaseOnFreeze: true }, tab)
    tab.document.dispatch('freeze')
    expect(signals[0]!.aborted).toBe(true)
    tab.document.dispatch('resume')
    expect(signals).toHaveLength(2)
    rejects[0]!(new Error('late abort'))
    await flush()
    expect(task.task.mode).toBe('locks')
    tab.document.dispatch('freeze')
    expect(signals[1]!.aborted).toBe(true)
    rejects[1]!(new Error('abort second'))
    await flush()
    expect(task.task.mode).toBe('locks')
  })
})
