import { expect, test } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('after ordinary close, a failed in-flight attempt is not immediately retried', async () => {
  const world = createWorld()
  const log = createLog()
  let rejectAttempt!: (error: Error) => void
  const a = openTask(world, log, {
    atomicReservation: true,
    releaseOnFreeze: true,
    run: () =>
      new Promise((_resolve, reject) => {
        rejectAttempt = reject
      }),
  })
  const b = openTask(world, log, { atomicReservation: true, releaseOnFreeze: true })
  await world.advance(20)
  rejectAttempt(new Error('outcome unknown'))
  world.closeTab(a.tab)
  await world.advance(1_000)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(0)
  await world.advance(180_000)
  expect(log.runs).toHaveLength(1)
})

test('after ordinary close, identity changes can run while the earlier attempt remains pending', async () => {
  const world = createWorld()
  const log = createLog()
  let pending = false
  const a = openTask(world, log, {
    atomicReservation: true,
    releaseOnFreeze: true,
    run: () => {
      pending = true
      return new Promise(() => {})
    },
  })
  const b = openTask(world, log, { atomicReservation: true, releaseOnFreeze: true })
  await world.advance(20)
  b.identity = 'member'
  world.closeTab(a.tab)
  await world.advance(100)
  expect(pending).toBe(true)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
  expect(log.runs[0]!.identity).toBe('member')
})

test('after ordinary close, atomic peers suppress a run despite 1500ms last propagation', async () => {
  const world = createWorld({ storageLag: 1500 })
  const log = createLog()
  const options = { atomicReservation: true, releaseOnFreeze: true } as const
  const a = openTask(world, log, options)
  const b = openTask(world, log, options)
  await world.advance(20)
  expect(log.runs).toHaveLength(1)
  world.closeTab(a.tab)
  await world.advance(100)
  expect(b.task.isLeader).toBe(true)
  expect(log.runs).toHaveLength(1)
})
