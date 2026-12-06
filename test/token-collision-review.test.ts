import { expect, test, vi } from 'vitest'
import { createLog, openTask } from './interval-helpers'
import { createWorld } from './world'

test('a stale proof must not release a later claim when random prefixes collide', async () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
  try {
    const world = createWorld()
    let firstToken = ''
    const tokens: string[] = []
    const options = { atomicReservation: true, releaseOnFreeze: false } as const
    const a = openTask(world, createLog(), {
      ...options,
      run: (token) => {
        firstToken = token!
      },
    })
    await world.advance(20)
    world.closeTab(a.tab)
    await world.advance(180_000)
    const b = openTask(world, createLog(), {
      ...options,
      run: (token) => {
        tokens.push(token!)
      },
    })
    await world.advance(20)
    expect(b.task.isLeader).toBe(true)
    expect(tokens).toHaveLength(1)
    expect(await b.task.releaseKnownUnsent(firstToken, 'guest')).toBe(false)
  } finally {
    random.mockRestore()
  }
})
