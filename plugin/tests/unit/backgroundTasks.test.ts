import { expect, it } from 'vitest'

import {
  BackgroundTasks,
  type TaskState,
  type TaskStore,
} from '../../src/automations/BackgroundTasks'

it.each([12, 57, 283])('preserves ordered wake claims across interruptions (%i)', async (seed) => {
  let state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const store: TaskStore = {
    async update(change) {
      const next = structuredClone(state)
      const result = change(next)
      state = next
      return result
    },
  }
  const open = () => new BackgroundTasks(store)
  let tasks = open()
  await tasks.register('run', 'chat', { wake: 'output', contains: 'match' })
  for (let cursor = 1; cursor <= 432; cursor++) {
    const records = [{ kind: 'stdout' as const, text: 'match' }]
    await tasks.ingest('run', cursor - 1, cursor, records)
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    if (seed % 3 === 0) {
      tasks = open()
      await tasks.ingest('run', cursor - 1, cursor, records)
    }
  }
  await tasks.ingest('run', 432, 433, [
    { kind: 'stderr', text: 'final partial line' },
    { kind: 'exit', code: 7 },
  ])
  const delivered: number[] = []
  for (;;) {
    const batch = await tasks.claim('chat')
    if (!batch) break
    tasks = open()
    expect(await tasks.claim('chat')).toEqual(batch)
    delivered.push(...batch.sequences)
    await tasks.acknowledge('chat', batch.id)
  }
  expect(delivered).toEqual([...Array.from({ length: 432 }, (_, index) => index + 1), 434])
  expect(state.inbox).toHaveLength(434)
  expect(state.tasks.get('run')?.cursor).toBe(433)
})

it('paces automatic turns and preserves the paused backlog', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  let now = 0
  const tasks = new BackgroundTasks(
    {
      async update(change) {
        return change(state)
      },
    },
    () => now
  )
  await tasks.register('run', 'chat', { wake: 'output' })
  for (let cursor = 1; cursor <= 121; cursor++) {
    await tasks.ingest('run', cursor - 1, cursor, [{ kind: 'stdout', text: 'line' }])
    const batch = await tasks.claim('chat')
    if (cursor === 21) {
      expect(batch).toBeUndefined()
      now += 30_000
      const paced = await tasks.claim('chat')
      expect(paced?.sequences).toEqual([21])
      await tasks.acknowledge('chat', paced!.id)
    } else if (cursor === 121) {
      expect(batch).toBeUndefined()
    } else {
      expect(batch?.sequences).toEqual([cursor])
      await tasks.acknowledge('chat', batch!.id)
    }
    if (cursor >= 21) now += 30_000
  }
  await tasks.resume('chat')
  expect((await tasks.claim('chat'))?.sequences).toEqual([121])
})
