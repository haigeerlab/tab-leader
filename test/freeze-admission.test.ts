import { expect, test } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('without proof, a default waiting page cannot receive a freeze handoff', async () => {
  const world = createWorld({ storageLag: 500 })
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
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

test('without proof, a default page arriving after freeze cannot acquire the held lock', async () => {
  const world = createWorld({ storageLag: 500 })
  const log = createLog()
  const a = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true })
  await world.advance(10)
  a.tab.document.dispatch('freeze')
  world.freeze(a.tab)
  await world.advance(10)
  const b = openTask(world, log)
  await world.advance(100)
  expect(b.task.isLeader).toBe(false)
  expect(log.runs).toHaveLength(1)
})

test('even configured atomic peers do not establish proof for future pages', async () => {
  const world = createWorld()
  const log = createLog()
  const options = { releaseOnFreeze: true, atomicReservation: true } as const
  const a = openTask(world, log, options)
  const b = openTask(world, log, options)
  await world.advance(10)
  a.tab.document.dispatch('freeze')
  world.freeze(a.tab)
  await world.advance(100)
  expect(a.task.isLeader).toBe(true)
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

test('unavailable reservation capability keeps task stopped and does not release on freeze', async () => {
  const world = createWorld()
  const log = createLog()
  const tab = world.openTab()
  tab.env.atomicLab = undefined
  const a = openTask(world, log, { releaseOnFreeze: true, atomicReservation: true }, tab)
  const b = openTask(world, log, { atomicReservation: true })
  await world.advance(10)
  a.tab.document.dispatch('freeze')
  world.freeze(a.tab)
  await world.advance(100)
  expect(a.task.isLeader).toBe(true)
  expect(b.task.isLeader).toBe(false)
  expect(log.runs).toHaveLength(0)
})
