import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'

import { BackgroundTasks } from '../../src/automations/BackgroundTasks'
import { BackgroundTaskStore } from '../../src/automations/BackgroundTaskStore'

it('recovers committed claims across database reopen and rolls back incomplete pages', async () => {
  const factory = new IDBFactory()
  const store = new BackgroundTaskStore(factory, 'example')
  const tasks = new BackgroundTasks(store)
  await tasks.register('task', 'chat', { wake: 'output' })
  await expect(
    tasks.ingest('task', 0, 1, [
      { kind: 'exit', code: 0 },
      { kind: 'stdout', text: 'invalid' },
    ])
  ).rejects.toThrow('Record after task termination')
  await tasks.ingest('task', 0, 1, [{ kind: 'stdout', text: 'first' }], {
    stdout: 'partial',
    stderr: '',
  })
  const batch = await tasks.claim('chat')
  expect(batch?.sequences).toEqual([1])
  await store.close()

  const reopened = new BackgroundTaskStore(factory, 'example')
  const recovered = new BackgroundTasks(reopened)
  expect(await recovered.checkpoint('task')).toEqual({ cursor: 1, stdout: 'partial', stderr: '' })
  expect(await recovered.claim('chat')).toEqual(batch)
  await recovered.acknowledge('chat', batch!.id)
  expect(await recovered.claim('chat')).toBeUndefined()
  await reopened.close()
})

it('does no disk work for unchanged snapshots and appends only new output', async () => {
  const committed = vi.fn()
  const store = new BackgroundTaskStore(new IDBFactory(), 'example', committed)
  const tasks = new BackgroundTasks(store)
  const writes = vi.spyOn(IDBObjectStore.prototype, 'put')
  const reads = vi.spyOn(IDBObjectStore.prototype, 'get')
  try {
    await tasks.register('task', 'chat', { wake: 'completion' })
    await tasks.ingest('task', 0, 1, [{ kind: 'stdout', text: 'first' }])
    writes.mockClear()
    reads.mockClear()
    committed.mockClear()
    await tasks.checkpoint('task')
    await tasks.commands()
    await tasks.claim('chat')
    expect(writes).not.toHaveBeenCalled()
    expect(reads).not.toHaveBeenCalled()
    expect(committed).not.toHaveBeenCalled()
    await tasks.ingest('task', 1, 2, [{ kind: 'stdout', text: 'second' }])
    expect(committed).toHaveBeenCalledOnce()
    expect(writes.mock.calls.map(([, key]) => key)).toEqual(['state', 2])
  } finally {
    writes.mockRestore()
    reads.mockRestore()
    await store.close()
  }
})

const command = {
  node: 'sample-node',
  nodeIdentity: 'sample-identity',
  stream: 'sample-stream',
  path: 'Chats/sample.abchat',
}
const chunk = 'x'.repeat(7 * 1024 * 1024)

it('frees the output of finished tasks when they are cleared, and keeps the call known', async () => {
  const factory = new IDBFactory()
  const store = new BackgroundTaskStore(factory, 'example')
  const tasks = new BackgroundTasks(store)
  const policy = { wake: 'completion' as const }
  await tasks.registerCommand('done', 'chat', policy, command, 0)
  await tasks.registerCommand('going', 'chat', policy, command, 0)
  await tasks.ingest('done', 0, 1, [
    { kind: 'stdout', text: 'finished output' },
    { kind: 'exit', code: 0 },
  ])
  await tasks.ingest('going', 0, 1, [{ kind: 'stdout', text: 'still coming' }])
  await tasks.deliver('chat', { admit: async () => true })
  await tasks.readCommand('chat', 'done', undefined, 0, 'reading')

  await tasks.clearFinished(command.path)
  await store.close()

  const reopened = new BackgroundTaskStore(factory, 'example')
  const recovered = new BackgroundTasks(reopened)
  const { rows, bytes } = await reopened.inspect((state) => ({
    rows: state.inbox.map((row) => row.task),
    bytes: state.bytes,
  }))
  expect(rows).toEqual(['going'])
  expect(bytes).toBe('still coming'.length + 32)
  expect(await recovered.readCommand('chat', 'done')).toMatchObject({ cleared: true, more: false })
  expect(await recovered.readCommand('chat', 'going')).toMatchObject({
    record: { text: 'still coming' },
  })
  // The same call arriving again finds the task it already started.
  await recovered.registerCommand('done', 'chat', policy, command, 0)
  expect(await recovered.checkpoint('done')).toBeUndefined()
  await reopened.close()
})

it('keeps cleared output the agent was told about and has not read to its end', async () => {
  const store = new BackgroundTaskStore(new IDBFactory(), 'example')
  const tasks = new BackgroundTasks(store)
  await tasks.registerCommand('done', 'chat', { wake: 'completion' }, command, 0)
  await tasks.ingest('done', 0, 1, [
    { kind: 'stdout', text: 'x'.repeat(1500) },
    { kind: 'exit', code: 0 },
  ])
  await tasks.deliver('chat', { admit: async () => true })
  await tasks.clearFinished(command.path)
  const first = await tasks.readCommand('chat', 'done', undefined, 0, 'first')
  expect(first).toMatchObject({ record: { kind: 'stdout' }, offset: 1024 })

  // Half of it is not all of it.
  await tasks.clearFinished(command.path)
  const rest = await tasks.readCommand('chat', 'done', undefined, 0, 'second')
  expect(rest).toMatchObject({ record: { text: 'x'.repeat(476) } })

  // Only the exit is left, which the wake already told.
  await tasks.clearFinished(command.path)
  expect(await tasks.readCommand('chat', 'done')).toMatchObject({ cleared: true })
  await store.close()
})

it('makes room with cleared output that was read before what was not', async () => {
  const store = new BackgroundTaskStore(new IDBFactory(), 'example')
  const tasks = new BackgroundTasks(store)
  const policy = { wake: 'completion' as const }
  for (const id of ['unread', 'read', 'c', 'd', 'e'])
    await tasks.registerCommand(id, 'chat', policy, command, 0)
  for (const id of ['unread', 'read', 'c', 'd'])
    await tasks.ingest(id, 0, 1, [
      { kind: 'stdout', text: chunk },
      ...(id === 'c' || id === 'd' ? [] : [{ kind: 'exit' as const, code: 0 }]),
    ])
  await tasks.deliver('chat', { admit: async () => true })
  await tasks.clearFinished(command.path)
  const { through } = await tasks.readCommand('chat', 'read', 0, 7 * 1024 * 1024 - 10)
  await store.update((state) => {
    state.tasks.get('read')!.readPosition = { through, offset: 0 }
  })

  await tasks.ingest('e', 0, 1, [{ kind: 'stdout', text: chunk }])
  expect(await tasks.readCommand('chat', 'read')).toMatchObject({ cleared: true })
  expect(await tasks.readCommand('chat', 'unread')).toMatchObject({ record: { kind: 'stdout' } })
  expect(await tasks.readCommand('chat', 'e')).toMatchObject({ record: { kind: 'stdout' } })
  await store.close()
})

it('tells the chat how a cleared task ended before its output goes', async () => {
  const store = new BackgroundTaskStore(new IDBFactory(), 'example')
  const tasks = new BackgroundTasks(store)
  const policy = { wake: 'completion' as const }
  for (const id of ['a', 'b', 'c', 'd', 'e'])
    await tasks.registerCommand(id, 'chat', policy, command, 0)
  for (const id of ['a', 'b', 'c', 'd'])
    await tasks.ingest(id, 0, 1, [
      { kind: 'stdout', text: chunk },
      { kind: 'exit', code: 0 },
    ])
  await tasks.clearFinished(command.path)
  const admitted: number[] = []
  await tasks.deliver('chat', {
    admit: async (_chat, batch) => {
      admitted.push(...batch.sequences)
      return true
    },
  })
  expect(admitted).toHaveLength(4)
  expect(await tasks.readCommand('chat', 'a')).toMatchObject({ record: { kind: 'stdout' } })

  // Room is needed: what was cleared goes, and the new task keeps its own output.
  await tasks.ingest('e', 0, 1, [{ kind: 'stdout', text: chunk }])
  expect(await tasks.readCommand('chat', 'e')).toMatchObject({ record: { kind: 'stdout' } })
  expect(await tasks.readCommand('chat', 'a')).toMatchObject({ cleared: true })
  await store.close()
})

it('goes on after the system drops its connection', async () => {
  const factory = new IDBFactory()
  const opened: IDBDatabase[] = []
  const open = factory.open.bind(factory)
  vi.spyOn(factory, 'open').mockImplementation((...args) => {
    const request = open(...args)
    request.addEventListener('success', () => opened.push(request.result))
    return request
  })
  const store = new BackgroundTaskStore(factory, 'example')
  const tasks = new BackgroundTasks(store)
  await tasks.register('task', 'chat', { wake: 'output' })
  opened[0].close()

  await tasks.ingest('task', 0, 1, [{ kind: 'stdout', text: 'after the return' }])
  expect(opened).toHaveLength(2)
  await store.close()

  const reopened = new BackgroundTaskStore(factory, 'example')
  expect(await new BackgroundTasks(reopened).checkpoint('task')).toMatchObject({ cursor: 1 })
  await reopened.close()
})

it('tries again after the storage could not be opened', async () => {
  const factory = new IDBFactory()
  const failure = new DOMException('Sample failure', 'UnknownError')
  vi.spyOn(factory, 'open').mockImplementationOnce(() => {
    const request = { error: failure } as unknown as IDBOpenDBRequest
    queueMicrotask(() => request.onerror?.(new Event('error')))
    return request
  })
  const store = new BackgroundTaskStore(factory, 'example')
  const tasks = new BackgroundTasks(store)
  await expect(tasks.register('task', 'chat', { wake: 'output' })).rejects.toBe(failure)
  await tasks.register('task', 'chat', { wake: 'output' })
  expect(await tasks.checkpoint('task')).toMatchObject({ cursor: 0 })
  await store.close()
})
