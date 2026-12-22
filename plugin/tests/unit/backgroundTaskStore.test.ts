import { IDBFactory } from 'fake-indexeddb'
import { expect, it } from 'vitest'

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
