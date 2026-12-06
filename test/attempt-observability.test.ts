import { expect, test } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('a recorded attempt is indistinguishable after a synchronous send failure', async () => {
  async function observe(send: () => void) {
    const world = createWorld()
    const a = openTask(world, createLog(), { releaseOnFreeze: true, run: send })
    await world.advance(10)
    a.tab.document.dispatch('freeze')
    world.freeze(a.tab)
    return world.store.get('app:last')
  }
  const recordedAfterSend = await observe(() => {})
  const recordedBeforeFailedSend = await observe(() => {
    throw new Error('not sent')
  })
  expect(recordedAfterSend).toBeDefined()
  expect(recordedBeforeFailedSend).toEqual(recordedAfterSend)
})
