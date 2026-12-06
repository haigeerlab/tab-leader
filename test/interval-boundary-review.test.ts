import { expect, test } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('a task runs exactly at its interval without a zero-delay retry loop', async () => {
  const world = createWorld()
  const tab = world.openTab()
  const original = tab.env.setTimeout
  let zeroDelays = 0
  tab.env.setTimeout = (fn, ms) => {
    if (ms === 0 && ++zeroDelays > 5) throw new Error('excessive zero-delay timers')
    return original(fn, ms)
  }
  const log = createLog()
  openTask(world, log, { interval: 3000 }, tab)
  await world.advance(3000)
  expect(world.errors).toEqual([])
  expect(log.runs).toHaveLength(2)
})

test('a skipped task waits before checking again instead of spinning at zero delay', async () => {
  const world = createWorld()
  const tab = world.openTab()
  const original = tab.env.setTimeout
  let zeroDelays = 0
  tab.env.setTimeout = (fn, ms) => {
    if (ms === 0 && ++zeroDelays > 5) throw new Error('excessive zero-delay timers')
    return original(fn, ms)
  }
  let checks = 0
  openTask(
    world,
    createLog(),
    {
      canRun: () => {
        checks++
        return false
      },
    },
    tab,
  )
  await world.advance(10)
  expect(world.errors).toEqual([])
  expect(checks).toBe(1)
})
