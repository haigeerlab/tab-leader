import { expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { createTabInterval } from '../src/interval'
import { createWorld } from './world'
// Test fixture is the previously verified published 0.3.1 runtime.
const legacyBytes = await readFile(new URL('./tab-leader-031-lab-fixture.txt', import.meta.url))
const legacyUrl = 'data:text/javascript;base64,' + legacyBytes.toString('base64')
const { createTabInterval: legacyInterval } = await import(legacyUrl)

test('an old page attempt that sent or failed before sending leaves the same last record', async () => {
  async function scenario(oldActuallySent: boolean) {
    const world = createWorld({ storageLag: 500 })
    const a = world.openTab()
    const b = world.openTab()
    const egress: string[] = []
    const old = legacyInterval({
      name: 'app',
      interval: 180000,
      key: () => 'guest',
      env: a.env,
      run: () => {
        if (oldActuallySent) egress.push('old')
        else throw new Error('before send')
      },
    })
    const next = createTabInterval({
      name: 'app',
      interval: 180000,
      key: () => 'guest',
      env: b.env,
      releaseOnFreeze: true,
      run: () => {
        egress.push('new')
      },
    })
    old.start()
    await world.advance(10)
    next.start()
    await world.advance(10)
    const last = world.store.get('app:last')
    world.closeTab(a)
    await world.advance(100)
    return { last, egress }
  }
  const sent = await scenario(true)
  const cancelled = await scenario(false)
  expect(sent.last).toBe(cancelled.last)
  expect(sent.egress).toEqual(['old', 'new'])
  expect(cancelled.egress).toEqual(['new'])
})
