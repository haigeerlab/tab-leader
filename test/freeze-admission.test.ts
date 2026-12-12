import { expect, test } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('without peer admission, a frozen leader keeps its lock and does not hand off', async () => {
  const world = createWorld({ storageLag: 500 })
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true })
  const b = openTask(world, log)
  await world.advance(10)
  expect(log.runs).toHaveLength(1)
  a.tab.document.dispatch('freeze')
  world.freeze(a.tab)
  await world.advance(100)
  expect(a.task.isLeader).toBe(true)
  expect(b.task.isLeader).toBe(false)
  expect(log.runs).toHaveLength(1)
})

test('a page arriving after a leader freezes cannot acquire the held lock', async () => {
  const world = createWorld({ storageLag: 500 })
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true })
  await world.advance(10)
  a.tab.document.dispatch('freeze')
  world.freeze(a.tab)
  await world.advance(10)
  const b = openTask(world, log)
  await world.advance(100)
  expect(b.task.isLeader).toBe(false)
  expect(log.runs).toHaveLength(1)
})

test('normal close still allows another page to take over', async () => {
  const world = createWorld()
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true })
  const b = openTask(world, log)
  await world.advance(10)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})
