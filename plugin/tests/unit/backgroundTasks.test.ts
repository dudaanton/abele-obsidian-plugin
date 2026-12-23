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

it('reconciles an admitted marker after an acknowledgement interruption', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  let fail = false
  const store: TaskStore = {
    async update(change) {
      if (fail) throw new Error('interrupted')
      return change(state)
    },
  }
  const tasks = new BackgroundTasks(store)
  await tasks.register('task', 'chat', { wake: 'completion' })
  await tasks.ingest('task', 0, 1, [{ kind: 'exit', code: 0 }])
  await expect(
    tasks.deliver('chat', {
      async admit() {
        return false
      },
    })
  ).resolves.toBe(false)
  const markers = new Set<string>()
  const target = {
    async admit(_chat: string, batch: { id: string }) {
      if (!markers.has(batch.id)) {
        markers.add(batch.id)
        fail = true
      }
      return true
    },
  }
  await expect(tasks.deliver('chat', target)).rejects.toThrow('interrupted')
  fail = false
  const restarted = new BackgroundTasks(store)
  expect(await restarted.deliver('chat', target)).toBe(true)
  expect(await restarted.claim('chat')).toBeUndefined()
  expect([...markers]).toEqual(['1'])
})

it('replays the same read on retry, keeps wake order, and records an offline stop', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const tasks = new BackgroundTasks({
    async update(change) {
      return change(state)
    },
  })
  await tasks.registerCommand(
    'job',
    'chat',
    { wake: 'output' },
    {
      node: 'sample',
      nodeIdentity: 'sample-node',
      stream: 'sample-stream',
      path: 'sample.abchat',
    },
    50
  )
  await tasks.ingest('job', 50, 51, [
    { kind: 'stdout', text: 'first' },
    { kind: 'stdout', text: 'second' },
  ])
  const one = await tasks.readCommand('chat', 'job', undefined, 0, 'call-one')
  const two = await tasks.readCommand('chat', 'job', undefined, 0, 'call-two')
  expect(one.record).toEqual({ kind: 'stdout', text: 'first' })
  expect(two.record).toEqual({ kind: 'stdout', text: 'second' })
  expect(await tasks.readCommand('chat', 'job', undefined, 0, 'call-one')).toEqual(one)
  await tasks.stopCommand('chat', 'job')
  expect((await tasks.commands('chat'))[0].command?.stopRequested).toBe(true)
  await tasks.ingest('job', 51, 52, [{ kind: 'exit', code: null }])
  const batch = await tasks.claim('chat')
  expect(batch?.sequences).toEqual([1, 2])
  await tasks.pause('chat')
  expect(await tasks.claim('chat')).toBeUndefined()
  await tasks.resume('chat')
  expect(await tasks.claim('chat')).toEqual(batch)
})

it('advances the unread position on a contiguous paged tool read', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const tasks = new BackgroundTasks({
    async update(change) {
      return change(state)
    },
  })
  await tasks.registerCommand(
    'job',
    'owner',
    { wake: 'completion' },
    {
      node: 'node',
      nodeIdentity: 'node',
      stream: 'stream',
      path: 'sample.abchat',
      title: 'Validate the report',
      commandLine: 'node -e "console.log(123)"',
    },
    0
  )
  await tasks.ingest('job', 0, 1, [
    { kind: 'stdout', text: 'first' },
    { kind: 'stdout', text: 'second' },
  ])
  const first = await tasks.readCommand('owner', 'job', 0, 0, 'first-call')
  await tasks.readCommand('owner', 'job', first.through, first.offset, 'second-call')
  expect((await tasks.commands('owner'))[0].unread).toBe(0)
  expect(
    (await tasks.readCommand('owner', 'job', undefined, 0, 'third-call')).record
  ).toBeUndefined()
  await tasks.ingest('job', 1, 2, [{ kind: 'exit', code: 3 }])
  expect((await tasks.claim('owner'))?.summary).toEqual({
    title: 'Validate the report',
    exitCode: 3,
    lines: 0,
  })
})

it('includes the safe HTTP address in the wake summary', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const tasks = new BackgroundTasks({
    async update(change) {
      return change(state)
    },
  })
  await tasks.registerCommand(
    'request',
    'owner',
    { wake: 'completion' },
    {
      node: '',
      nodeIdentity: '',
      stream: '',
      path: 'sample.abchat',
      title: 'Read shipment updates',
      commandLine: 'GET https://example.test/events',
      http: {},
    },
    0
  )
  await tasks.ingest('request', 0, 1, [{ kind: 'exit', code: 0 }])
  expect((await tasks.claim('owner'))?.summary).toMatchObject({
    title: 'Read shipment updates',
    httpAddress: 'GET https://example.test/events',
  })
})

it.each([5, 37, 91])('keeps the renamed owner across interrupted admission (%i)', async (seed) => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const store: TaskStore = {
    async update(change) {
      return change(state)
    },
  }
  const policy = { wake: 'completion' as const }
  const initial = { node: 'node', nodeIdentity: 'identity', stream: '', path: 'old.abchat' }
  let tasks = new BackgroundTasks(store)
  await tasks.registerCommand('job', 'stable-owner', policy, initial, 0)
  for (let iteration = 0; iteration < 4; iteration++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    if (seed % 2 === 0) tasks = new BackgroundTasks(store)
    await tasks.movedChat(
      iteration === 0 ? initial.path : `sample-${iteration - 1}.abchat`,
      `sample-${iteration}.abchat`
    )
  }
  await tasks.registerCommand('job', 'stable-owner', policy, { ...initial, stream: 'stream' }, 9)
  tasks = new BackgroundTasks(store)
  await tasks.registerCommand('job', 'stable-owner', policy, initial, 0)
  expect((await tasks.commands('stable-owner'))[0]).toMatchObject({
    cursor: 9,
    command: { path: 'sample-3.abchat', stream: 'stream' },
  })
})

it('records a gap and delivers the exit when output reaches local capacity', async () => {
  let state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const tasks = new BackgroundTasks({
    async update(change) {
      const next = structuredClone(state)
      const result = change(next)
      state = next
      return result
    },
  })
  await tasks.register('job', 'chat', { wake: 'output' })
  await tasks.ingest('job', 0, 1, [{ kind: 'stdout', text: 'first' }])
  await tasks.ingest('job', 1, 2, [{ kind: 'stderr', text: 'x'.repeat(8 * 1024 * 1024) }])
  expect((await tasks.checkpoint('job'))?.cursor).toBe(2)
  await tasks.ingest('job', 2, 3, [{ kind: 'exit', code: 0 }])
  expect(state.inbox.map((row) => row.record.kind)).toEqual(['stdout', 'gap', 'exit'])
  expect((await tasks.claim('chat'))?.sequences).toEqual([1, 2, 3])
})

it('parks a reserved wake when switching branches and recovers it after reopen', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const store: TaskStore = {
    async update(change) {
      return change(state)
    },
  }
  const tasks = new BackgroundTasks(store)
  for (const id of ['first', 'second']) {
    await tasks.register(id, 'chat', { wake: 'completion' })
    await tasks.ingest(id, 0, 1, [{ kind: 'exit', code: 0 }])
  }
  const a = await tasks.claim('chat', new Set(['first']))
  expect(a?.sequences).toEqual([1])
  const reopened = new BackgroundTasks(store)
  const b = await reopened.claim('chat', new Set(['second']))
  expect(b?.sequences).toEqual([2])
  await reopened.acknowledge('chat', b!.id)
  expect(await reopened.claim('chat', new Set(['first']))).toEqual(a)
})

it('does not jump over another eligible task when batching a wake', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const tasks = new BackgroundTasks({
    async update(change) {
      return change(state)
    },
  })
  for (const id of ['one', 'two']) await tasks.register(id, 'chat', { wake: 'output' })
  await tasks.ingest('one', 0, 1, [{ kind: 'stdout', text: 'first' }])
  await tasks.ingest('two', 0, 1, [{ kind: 'stdout', text: 'second' }])
  await tasks.ingest('one', 1, 2, [{ kind: 'stdout', text: 'third' }])
  const eligible = new Set(['one', 'two'])
  const first = await tasks.claim('chat', eligible)
  expect(first?.sequences).toEqual([1])
  await tasks.acknowledge('chat', first!.id)
  expect((await tasks.claim('chat', eligible))?.sequences).toEqual([2])
})

it('reclaims deleted chat output while keeping the cancellation intent', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const tasks = new BackgroundTasks({
    async update(change) {
      return change(state)
    },
  })
  await tasks.registerCommand(
    'job',
    'owner',
    { wake: 'output' },
    { node: 'node', nodeIdentity: 'node', stream: 'stream', path: 'sample.abchat' },
    0
  )
  await tasks.ingest('job', 0, 1, [{ kind: 'stdout', text: 'first' }])
  await tasks.claim('owner')
  await tasks.deletedChat('sample.abchat')
  expect(state.bytes).toBe(0)
  expect(state.inbox).toEqual([])
  expect(await tasks.claim('owner')).toBeUndefined()
  expect((await tasks.commands('owner'))[0].command?.stopRequested).toBe(true)
})
it('notifies the running source immediately when a stop or chat deletion commits', async () => {
  const state: TaskState = { tasks: new Map(), inbox: [], sequence: 0, batches: new Map() }
  const stopped: string[] = []
  const tasks = new BackgroundTasks(
    { async update(change) { return change(state) } },
    Date.now,
    (id) => stopped.push(id)
  )
  const command = { node: '', nodeIdentity: '', stream: '', path: 'Sample.abchat', http: {} }
  await tasks.registerHttp('stream', 'chat', { wake: 'completion' }, command)
  await tasks.stopCommand('chat', 'stream')
  expect(stopped).toEqual(['stream'])
  await tasks.registerHttp('second', 'chat', { wake: 'completion' }, { ...command, path: 'Second.abchat' })
  await tasks.deletedChat('Second.abchat')
  expect(stopped).toEqual(['stream', 'second'])
})
