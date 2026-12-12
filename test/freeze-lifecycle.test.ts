import { describe, expect, test, vi } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

describe('interval freeze opt-in', () => {
  test('releaseOnFreeze opt-in keeps healthy holder on freeze and hands off on close', async () => {
    const world = createWorld()
    const log = createLog()
    const a = openTask(world, log, { releaseOnFreeze: true })
    const b = openTask(world, log, { releaseOnFreeze: true })
    await world.advance(1)
    expect(a.task.isLeader).toBe(true)
    a.tab.document.dispatch('freeze')
    world.freeze(a.tab)
    await world.advance(20)
    expect(a.task.isLeader).toBe(true)
    expect(b.task.isLeader).toBe(false)
    expect(log.times()).toHaveLength(1)
    world.unfreeze(a.tab)
    a.tab.document.dispatch('resume')
    await world.advance(20)
    expect(a.task.isLeader).toBe(true)
    expect(b.task.isLeader).toBe(false)
    expect(log.times()).toHaveLength(1)
    world.closeTab(a.tab)
    await world.advance(20)
    expect(a.task.isLeader).toBe(false)
    expect(b.task.isLeader).toBe(true)
    expect(log.times()).toHaveLength(1)
  })
  test('hidden or freeze event without opt-in does not release healthy holder', async () => {
    const world = createWorld()
    const a = openTask(world, createLog())
    await world.advance(1)
    a.tab.document.visibilityState = 'hidden'
    a.tab.document.dispatch('visibilitychange')
    a.tab.document.dispatch('freeze')
    await world.advance(20)
    expect(a.task.isLeader).toBe(true)
  })
  test('freeze then bfcache must wait for pageshow, not resume', async () => {
    const world = createWorld()
    const a = openTask(world, createLog(), { releaseOnFreeze: true })
    const b = openTask(world, createLog(), { releaseOnFreeze: true })
    await world.advance(1)
    a.tab.document.dispatch('freeze')
    world.hide(a.tab)
    await world.advance(20)
    expect(b.task.isLeader).toBe(true)
    a.tab.document.dispatch('resume')
    await world.advance(20)
    world.closeTab(b.tab)
    await world.advance(20)
    expect(a.task.isLeader).toBe(false)
    world.show(a.tab)
    await world.advance(20)
    expect(a.task.isLeader).toBe(true)
  })
  test('freeze and resume before bfcache still suspends until pageshow', async () => {
    const world = createWorld()
    const a = openTask(world, createLog(), { releaseOnFreeze: true })
    const b = openTask(world, createLog(), { releaseOnFreeze: true })
    await world.advance(1)
    a.tab.document.dispatch('freeze')
    a.tab.document.dispatch('resume')
    world.hide(a.tab)
    await world.advance(30)
    expect(b.task.isLeader).toBe(true)
    world.closeTab(b.tab)
    await world.advance(30)
    expect(a.task.isLeader).toBe(false)
    world.show(a.tab)
    await world.advance(30)
    expect(a.task.isLeader).toBe(true)
  })
})

test('a frozen waiting page must not block an active page after the holder closes', async () => {
  const world = createWorld()
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true })
  const b = openTask(world, log, { releaseOnFreeze: true })
  const c = openTask(world, log, { releaseOnFreeze: true })
  await world.advance(10)
  expect(a.task.isLeader).toBe(true)
  b.tab.document.dispatch('freeze')
  world.freeze(b.tab)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(c.task.isLeader).toBe(true)
  expect(log.times()).toHaveLength(1)
})

test('without abort support a frozen queue head may block active followers', async () => {
  vi.stubGlobal('AbortController', undefined)
  try {
    const world = createWorld()
    const log = createLog()
    const a = openTask(world, log, { releaseOnFreeze: true })
    const b = openTask(world, log, { releaseOnFreeze: true })
    const c = openTask(world, log, { releaseOnFreeze: true })
    await world.advance(10)
    b.tab.document.dispatch('freeze')
    world.freeze(b.tab)
    a.tab.document.dispatch('freeze')
    world.freeze(a.tab)
    await world.advance(100)
    expect(c.task.isLeader).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('destroyed interval cannot rejoin on resume', async () => {
  const world = createWorld()
  const a = openTask(world, createLog(), { releaseOnFreeze: true })
  const b = openTask(world, createLog(), { releaseOnFreeze: true })
  await world.advance(1)
  a.tab.document.dispatch('freeze')
  a.task.destroy()
  a.tab.document.dispatch('resume')
  await world.advance(50)
  expect(a.task.isLeader).toBe(false)
  expect(b.task.isLeader).toBe(true)
})

test('an in-flight failed run is an attempt, not an immediate retry on handoff', async () => {
  const world = createWorld()
  let firstCalls = 0
  let secondCalls = 0
  let failFirst!: (reason: Error) => void
  const a = openTask(world, createLog(), {
    releaseOnFreeze: true,
    run: () => {
      firstCalls++
      return new Promise((_resolve, reject) => {
        failFirst = reject
      })
    },
  })
  const b = openTask(world, createLog(), {
    releaseOnFreeze: true,
    run: () => {
      secondCalls++
    },
  })
  await world.advance(10)
  expect(firstCalls).toBe(1)
  world.closeTab(a.tab)
  failFirst(new Error('network failed'))
  await world.advance(1000)
  expect(b.task.isLeader).toBe(true)
  expect(secondCalls).toBe(0)
  await world.advance(180000)
  expect(secondCalls).toBe(1)
})

test('freeze with releaseOnFreeze opt-in does not trigger early handoff or duplicate under delayed propagation', async () => {
  const world = createWorld({ storageLag: 500 })
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true })
  const b = openTask(world, log, { releaseOnFreeze: true })
  await world.advance(10)
  expect(log.runs).toHaveLength(1)
  a.tab.document.dispatch('freeze')
  world.freeze(a.tab)
  await world.advance(100)
  expect(a.task.isLeader).toBe(true)
  expect(b.task.isLeader).toBe(false)
  expect(log.runs).toHaveLength(1)
})

test('an old in-flight run may coexist with a new identity after handoff', async () => {
  const world = createWorld()
  let oldPending = false
  let newCalls = 0
  const a = openTask(world, createLog(), {
    releaseOnFreeze: true,
    run: () => {
      oldPending = true
      return new Promise(() => {})
    },
  })
  const b = openTask(world, createLog(), {
    releaseOnFreeze: true,
    run: () => {
      newCalls++
    },
  })
  await world.advance(10)
  b.identity = 'user'
  world.closeTab(a.tab)
  await world.advance(100)
  expect(oldPending).toBe(true)
  expect(newCalls).toBe(1)
})

for (const strategy of ['lease', 'solo'] as const) {
  test(`${strategy} does not release on freeze opt-in`, async () => {
    const world = createWorld()
    const a = openTask(world, createLog(), { strategy, releaseOnFreeze: true })
    await world.advance(200)
    expect(a.task.mode).toBe(strategy)
    expect(a.task.isLeader).toBe(true)
    a.tab.document.dispatch('freeze')
    await world.advance(20)
    expect(a.task.isLeader).toBe(true)
  })
}

test('atomic opt-in: proven unsent claim can be released by the current leader after owner closes', async () => {
  const world = createWorld({ storageLag: 500 })
  let token = ''
  const log = createLog()
  const a = openTask(world, log, {
    releaseOnFreeze: true,
    atomicReservation: true,
    run: (claim?: string) => {
      token = claim || ''
    },
  })
  await world.advance(10)
  expect(token).not.toBe('')
  const b = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
  await world.advance(10)
  world.closeTab(a.tab)
  await world.advance(20)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(0)
  expect(await b.task.releaseKnownUnsent(token, 'other')).toBe(false)
  expect(await b.task.releaseKnownUnsent(token, 'guest')).toBe(true)
  await world.advance(20)
  expect(log.runs).toHaveLength(1)
  expect(await b.task.releaseKnownUnsent(token, 'guest')).toBe(false)
})

test('atomic opt-in handles 1500ms last propagation without waiting', async () => {
  const world = createWorld({ storageLag: 1500 })
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
  const b = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
  await world.advance(10)
  expect(log.runs).toHaveLength(1)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})

test('atomic opt-in does not retry an unknown outcome without a proven-unsent release', async () => {
  const world = createWorld({ storageLag: 500 })
  let first = 0
  const log = createLog()
  const a = openTask(world, log, {
    releaseOnFreeze: true,
    atomicReservation: true,
    run: () => {
      first++
      return Promise.reject(new Error('unknown'))
    },
  })
  await world.advance(10)
  const b = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
  world.closeTab(a.tab)
  await world.advance(1100)
  expect(b.task.isLeader).toBe(true)
  expect(first).toBe(1)
  expect(log.runs).toHaveLength(0)
})

for (const outcome of ['not-sent-proof-lost', 'sent-outcome-unknown'] as const) {
  test(`atomic opt-in: ${outcome} waits for natural interval and runs once`, async () => {
    const world = createWorld()
    let attempts = 0
    const log = createLog()
    const a = openTask(world, log, {
      releaseOnFreeze: true,
      atomicReservation: true,
      run: () => {
        attempts++
        return Promise.reject(new Error(outcome))
      },
    })
    await world.advance(10)
    const b = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
    await world.advance(10)
    world.closeTab(a.tab)
    await world.advance(179_000)
    expect(attempts).toBe(1)
    expect(log.runs).toHaveLength(0)
    await world.advance(1_100)
    expect(b.task.isLeader).toBe(true)
    expect(log.runs).toHaveLength(1)
    await world.advance(3_000)
    expect(log.runs).toHaveLength(1)
  })
}

test('atomic reservation can be enabled without releasing lock on freeze', async () => {
  const world = createWorld({ storageLag: 500 })
  const log = createLog()
  const opts = { atomicReservation: true, releaseOnFreeze: false } as any
  const a = openTask(world, log, opts)
  const b = openTask(world, log, opts)
  await world.advance(10)
  expect(log.runs).toHaveLength(1)
  a.tab.document.dispatch('freeze')
  await world.advance(10)
  expect(a.task.isLeader).toBe(true)
  expect(b.task.isLeader).toBe(false)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})

for (const outcome of ['not-sent-proof-lost', 'sent-outcome-unknown'] as const) {
  test(`atomic reservation without freeze release: ${outcome} resumes once at the natural interval`, async () => {
    const world = createWorld()
    let attempts = 0
    const log = createLog()
    const options = { atomicReservation: true, releaseOnFreeze: false } as const
    const a = openTask(world, log, {
      ...options,
      run: () => {
        attempts++
        return Promise.reject(new Error(outcome))
      },
    })
    await world.advance(10)
    const b = openTask(world, log, options)
    await world.advance(10)
    world.closeTab(a.tab)
    await world.advance(179_000)
    expect(b.task.isLeader).toBe(true)
    expect(attempts).toBe(1)
    expect(log.runs).toHaveLength(0)
    await world.advance(1_100)
    expect(log.runs).toHaveLength(1)
    await world.advance(3_000)
    expect(log.runs).toHaveLength(1)
  })
}

for (const strategy of ['lease', 'solo'] as const) {
  test(`atomic reservation fails closed without Web Locks in ${strategy} mode`, async () => {
    const world = createWorld()
    const log = createLog()
    const a = openTask(world, log, { strategy, atomicReservation: true })
    await world.advance(1200)
    expect(a.task.mode).toBe(strategy)
    expect(log.runs).toHaveLength(0)
  })
}
