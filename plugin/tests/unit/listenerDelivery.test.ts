import { expect, it } from 'vitest'
import { BackgroundTasks, type TaskState } from '../../src/automations/BackgroundTasks'

function fixture() {
  let state: TaskState = { tasks: new Map(), batches: new Map(), sequence: 0, inbox: [] }
  return () =>
    new BackgroundTasks({
      async update(change) {
        const next = structuredClone(state)
        const result = change(next)
        state = next
        return result
      },
    })
}

const definition = {
  script: 'sample.js',
  revision: 'v1',
  params: { key: 'sample-a' },
  device: 'sample',
}
const command = {
  node: '',
  nodeIdentity: '',
  stream: '',
  path: 'a',
  scriptTool: 'script_sample',
  branchAnchor: 'root',
}
const page = (cursor: string, count = 1) => ({
  cursor,
  more: false,
  items: Array.from({ length: count }, (_, i) => ({ id: String(i), data: cursor })),
})

it('delivers new tasks without unpausing work that existed when the chat closed', async () => {
  const tasks = fixture()()
  await tasks.registerCommand('old', 'chat', { wake: 'completion' }, command, 0)
  await tasks.pauseChat('chat')
  await tasks.resume('chat', false)
  await tasks.registerCommand('new', 'chat', { wake: 'completion' }, command, 0)
  await tasks.ingest('old', 0, 1, [{ kind: 'exit', code: 0 }])
  await tasks.ingest('new', 0, 1, [{ kind: 'exit', code: 0 }])
  expect(await tasks.claim('chat')).toMatchObject({ taskIds: ['new'] })
})

it('confirms pages in order after all their turns succeed across restarts', async () => {
  const open = fixture()
  const tasks = open()
  await tasks.registerListener('a', 'chat', command, definition)
  await tasks.receivePage('a', undefined, page('first', 33))
  const batch = await open().claim('chat')
  expect(batch?.external).toHaveLength(32)
  await tasks.receivePage('a', 'first', page('second', 0))
  expect(await open().deliver('chat', { admit: async () => false })).toBe(false)
  expect(await open().claim('chat')).toEqual(batch)
  await open().deliver('chat', { admit: async () => true })
  expect(await tasks.nextConfirmation('a')).toBeUndefined()
  await open().deliver('chat', { admit: async () => true })
  expect(await tasks.nextConfirmation('a')).toBe('first')
  await expect(tasks.confirmPage('a', 'second')).rejects.toThrow()
  await tasks.confirmPage('a', 'first')
  expect(await open().nextConfirmation('a')).toBe('second')
  await tasks.confirmPage('a', 'second')
  expect(await tasks.nextConfirmation('a')).toBeUndefined()
})

it('isolates overlapping ids, stop and cursors, and rejects partial or stale pages', async () => {
  const tasks = fixture()()
  await tasks.registerListener('a', 'chat', command, definition)
  await tasks.registerListener(
    'b',
    'other',
    { ...command, path: 'b' },
    { ...definition, params: { key: 'sample-b' } }
  )
  await tasks.receivePage('a', undefined, page('first'))
  await tasks.receivePage('a', 'first', page('second'))
  await expect(tasks.receivePage('a', 'first', page('stale'))).rejects.toThrow()
  await expect(
    tasks.receivePage('b', undefined, {
      ...page('bad'),
      items: [...page('bad').items, { id: '', data: 1 }],
    })
  ).rejects.toThrow()
  await tasks.receivePage('b', undefined, page('other'))
  expect((await tasks.claim('chat'))?.external).toHaveLength(1)
  await tasks.stopCommand('chat', 'a')
  expect(await tasks.claim('chat')).toBeUndefined()
  expect((await tasks.claim('other'))?.external).toEqual([{ id: '0', data: 'other' }])
  expect((await tasks.commands('other'))[0].listener?.received).toBe('other')
})

it('resumes identical stopped subscriptions and drops replaced backlog', async () => {
  const tasks = fixture()()
  await tasks.registerListener('a', 'chat', command, definition)
  await tasks.receivePage('a', undefined, page('first'))
  await tasks.stopCommand('chat', 'a')
  expect(await tasks.registerListener('b', 'chat', command, definition)).toBe('a')
  expect((await tasks.claim('chat'))?.external).toHaveLength(1)
  await tasks.stopCommand('chat', 'a')
  expect(
    await tasks.registerListener('c', 'chat', command, {
      ...definition,
      params: { key: 'sample-b' },
    })
  ).toBe('c')
  expect(await tasks.claim('chat')).toBeUndefined()
  expect(await tasks.commands('chat')).toHaveLength(1)
})
it('prunes confirmed call positions', async () => {
  const tasks = fixture()()
  await tasks.registerListener('a', 'chat', command, definition)
  await tasks.receivePage('a', undefined, page('one'))
  await tasks.readCommand('chat', 'a', undefined, 0, 'read')
  await tasks.deliver('chat', { admit: async () => true })
  await tasks.confirmPage('a', 'one')
  expect((await tasks.commands())[0].readCalls?.size ?? 0).toBe(0)
})

it('moves a listener with its chat and removes the entire inbox on deletion', async () => {
  const tasks = fixture()()
  await tasks.registerListener('a', 'chat', { ...command, path: 'sample/a' }, definition)
  await tasks.receivePage('a', undefined, page('one'))
  await tasks.movedChat('sample', 'moved')
  expect((await tasks.commands())[0].command?.path).toBe('moved/a')
  await tasks.deletedChat('moved')
  expect(await tasks.commands()).toEqual([])
  expect(await tasks.claim('chat')).toBeUndefined()
})

it('replays from the confirmed cursor on a different branch without transferring a parked batch', async () => {
  const tasks = fixture()()
  await tasks.registerListener('a', 'chat', command, definition)
  await tasks.receivePage('a', undefined, page('confirmed', 0))
  await tasks.confirmPage('a', 'confirmed')
  await tasks.receivePage('a', 'confirmed', page('pending'))
  await tasks.claim('chat')
  await tasks.stopCommand('chat', 'a')
  const id = await tasks.registerListener(
    'b',
    'chat',
    { ...command, branchAnchor: 'other' },
    definition
  )
  expect(id).toBe('b')
  expect(await tasks.claim('chat')).toBeUndefined()
  expect((await tasks.commands())[0].listener?.received).toBe('confirmed')
})
it('reads from the beginning after confirming a partially read item', async () => {
  const tasks = fixture()()
  await tasks.registerListener('a', 'chat', command, definition)
  await tasks.receivePage('a', undefined, {
    ...page('one'),
    items: [{ id: 'large', data: 'x'.repeat(2000) }],
  })
  expect((await tasks.readCommand('chat', 'a', undefined, 0, 'first')).offset).toBe(1024)
  await tasks.deliver('chat', { admit: async () => true })
  await tasks.confirmPage('a', 'one')
  await tasks.receivePage('a', 'one', page('two'))
  expect((await tasks.readCommand('chat', 'a')).record).toMatchObject({
    text: JSON.stringify({ id: '0', data: 'two' }),
  })
})

it('keeps listener position and command output through a durable chat pause', async () => {
  const open = fixture()
  const tasks = open()
  await tasks.registerListener('listener', 'chat', command, definition)
  await tasks.receivePage('listener', undefined, page('first'))
  await tasks.registerCommand(
    'command',
    'chat',
    { wake: 'completion' },
    { ...command, scriptTool: undefined },
    0
  )
  await tasks.pauseChat('chat')
  await open().ingest('command', 0, 1, [{ kind: 'exit', code: 0 }])
  await open().resume('chat', false)
  expect(await open().claim('chat')).toBeUndefined()
  expect(await open().commands('chat')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'command',
        terminal: { kind: 'exit', code: 0 },
        hasPending: true,
      }),
      expect.objectContaining({
        id: 'listener',
        command: expect.objectContaining({ stopRequested: true }),
        listener: expect.objectContaining({ autoStart: false, received: 'first' }),
      }),
    ])
  )
  await open().setListener('listener', { paused: false })
  await open().resume('chat')
  expect(await open().deliver('chat', { admit: async () => true })).toBe(true)
  expect(await open().nextConfirmation('listener')).toBe('first')
  expect(await open().claim('chat')).toMatchObject({ taskIds: ['command'] })
  expect(await open().deliver('chat', { admit: async () => true })).toBe(true)
  expect(await open().claim('chat')).toBeUndefined()
})
