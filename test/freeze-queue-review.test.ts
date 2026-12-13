import { expect, test, vi } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('frozen waiting page does not prevent ordinary close handoff to an active page', async () => {
  const world = createWorld()
  const log = createLog()
  const options = { releaseOnFreeze: true } as const
  const a = openTask(world, log, options)
  const b = openTask(world, log, options)
  const c = openTask(world, log, options)
  await world.advance(20)
  expect(a.task.isLeader).toBe(true)
  b.tab.document.dispatch('freeze')
  world.freeze(b.tab)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(c.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})

test('without abort capability a frozen queue head may still delay ordinary close handoff', async () => {
  vi.stubGlobal('AbortController', undefined)
  try {
    const world = createWorld()
    const log = createLog()
    const options = { releaseOnFreeze: true } as const
    const a = openTask(world, log, options)
    const b = openTask(world, log, options)
    const c = openTask(world, log, options)
    await world.advance(20)
    b.tab.document.dispatch('freeze')
    world.freeze(b.tab)
    world.closeTab(a.tab)
    await world.advance(100)
    expect(c.task.isLeader).toBe(false)
    expect(log.runs).toHaveLength(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a resumed waiting page rejoins without releasing the healthy holder', async () => {
  const world = createWorld()
  const log = createLog()
  const options = { releaseOnFreeze: true } as const
  const a = openTask(world, log, options)
  const b = openTask(world, log, options)
  await world.advance(20)
  b.tab.document.dispatch('freeze')
  world.freeze(b.tab)
  await world.advance(20)
  expect(a.task.isLeader).toBe(true)
  world.unfreeze(b.tab)
  b.tab.document.dispatch('resume')
  await world.advance(20)
  expect(a.task.isLeader).toBe(true)
  expect(b.task.isLeader).toBe(false)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})

test('a granted but not yet delivered lock may remain blocked until the frozen page resumes', async () => {
  const world = createWorld()
  const log = createLog()
  const options = { releaseOnFreeze: true } as const
  const a = openTask(world, log, options)
  const b = openTask(world, log, options)
  const c = openTask(world, log, options)
  await world.advance(20)
  world.closeTab(a.tab)
  expect(world.lockHolder('app')).toBe(b.tab)
  b.tab.document.dispatch('freeze')
  world.freeze(b.tab)
  await world.advance(100)
  expect(c.task.isLeader).toBe(false)
  expect(log.runs).toHaveLength(1)
  world.unfreeze(b.tab)
  b.tab.document.dispatch('resume')
  await world.advance(100)
  expect(c.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})
