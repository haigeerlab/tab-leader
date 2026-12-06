import { expect, test } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('a delayed claim from an old term must not stall a page that became leader again', async () => {
  const world = createWorld()
  const tab = world.openTab()
  const original = tab.env.atomicLab!
  let finish!: (value: string | false) => void
  let calls = 0
  tab.env.atomicLab = {
    ...original,
    claim(...args) {
      calls++
      if (calls === 1)
        return new Promise<string | false>((resolve) => {
          finish = resolve
        })
      return original.claim(...args)
    },
  }
  const log = createLog()
  const a = openTask(world, log, { atomicReservation: true, releaseOnFreeze: true }, tab)
  await world.advance(20)
  expect(calls).toBe(1)
  tab.document!.dispatch('freeze')
  await world.advance(20)
  tab.document!.dispatch('resume')
  await world.advance(20)
  expect(a.task.isLeader).toBe(true)
  finish(false)
  await world.advance(2_100)
  expect(log.runs).toHaveLength(1)
})

test('a successful late claim is released with its assigned token before the new term retries', async () => {
  const world = createWorld()
  const tab = world.openTab()
  const original = tab.env.atomicLab!
  let finish!: () => Promise<void>
  let calls = 0
  tab.env.atomicLab = {
    ...original,
    claim(...args) {
      calls++
      if (calls === 1)
        return new Promise<string | false>((resolve) => {
          finish = async () => resolve(await original.claim(...args))
        })
      return original.claim(...args)
    },
  }
  const log = createLog()
  const a = openTask(world, log, { atomicReservation: true, releaseOnFreeze: true }, tab)
  await world.advance(20)
  tab.document!.dispatch('freeze')
  await world.advance(20)
  tab.document!.dispatch('resume')
  await world.advance(20)
  expect(a.task.isLeader).toBe(true)
  await finish()
  await world.advance(2_100)
  expect(log.runs).toHaveLength(1)
})

test('an old claim completing during stolen-lock settling does not cancel the settling timer', async () => {
  const world = createWorld()
  const tab = world.openTab()
  const original = tab.env.atomicLab!
  let finish!: (value: string | false) => void
  let calls = 0
  tab.env.atomicLab = {
    ...original,
    claim(...args) {
      calls++
      if (calls === 1)
        return new Promise<string | false>((resolve) => {
          finish = resolve
        })
      return original.claim(...args)
    },
  }
  const log = createLog()
  const opts = { atomicReservation: true, aliveInterval: 100, stallTimeout: 200 } as const
  const a = openTask(world, log, opts, tab)
  const b = openTask(world, createLog(), opts)
  await world.advance(20)
  world.freeze(tab)
  await world.advance(500)
  expect(b.task.isLeader).toBe(true)
  world.freeze(b.tab)
  world.unfreeze(tab)
  await world.advance(500)
  expect(a.task.isLeader).toBe(true)
  finish(false)
  await world.advance(2_100)
  expect(log.runs).toHaveLength(1)
})

test('atomic mode starts a fresh interval after clock rollback', async () => {
  const world = createWorld()
  const log = createLog()
  const a = openTask(world, log, { atomicReservation: true, releaseOnFreeze: false })
  await world.advance(20)
  expect(log.runs).toHaveLength(1)
  world.jumpClock(-360_000)
  a.task.check()
  await world.advance(180_100)
  expect(log.runs).toHaveLength(2)
})

test('a claim from an earlier term cannot run after the same page regains leadership', async () => {
  const world = createWorld()
  const tab = world.openTab()
  const original = tab.env.atomicLab!
  let finish!: () => Promise<void>
  const claims: string[] = []
  let calls = 0
  tab.env.atomicLab = {
    ...original,
    claim(...args) {
      calls++
      const doClaim = async () => {
        const token = await original.claim(...args)
        if (token) claims.push(token)
        return token
      }
      if (calls === 1)
        return new Promise<string | false>((resolve) => {
          finish = async () => resolve(await doClaim())
        })
      return doClaim()
    },
  }
  const runs: string[] = []
  const options = { atomicReservation: true, aliveInterval: 100, stallTimeout: 200 } as const
  const a = openTask(world, createLog(), { ...options, run: (token) => runs.push(token!) }, tab)
  const b = openTask(world, createLog(), { ...options, canRun: () => false })
  await world.advance(20)
  world.freeze(a.tab)
  await world.advance(500)
  expect(b.task.isLeader).toBe(true)
  world.closeTab(b.tab)
  world.unfreeze(a.tab)
  await world.advance(100)
  expect(a.task.isLeader).toBe(true)
  await finish()
  await world.advance(2100)
  expect(claims).toHaveLength(2)
  expect(runs).toEqual([claims[1]])
})
