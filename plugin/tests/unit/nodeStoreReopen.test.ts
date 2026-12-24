import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { NodeClientStore } from '@/node/NodeClientStore'
import { NodeDeviceKeyStore } from '@/node/NodeDeviceKeyStore'

/** A factory that hands out its real connections, and refuses the first opens when asked. */
function watched(refusals = 0) {
  const factory = new IDBFactory()
  const databases: IDBDatabase[] = []
  let opens = 0
  const open = factory.open.bind(factory)
  factory.open = ((name: string, version?: number) => {
    if (opens++ < refusals) {
      const request = {
        error: new DOMException('Sample storage failure', 'UnknownError'),
      } as unknown as IDBOpenDBRequest
      queueMicrotask(() => request.onerror?.(new Event('error')))
      return request
    }
    const request = open(name, version)
    request.addEventListener('success', () => databases.push(request.result))
    return request
  }) as typeof factory.open
  return { factory, databases, opens: () => opens }
}
const save = (store: NodeClientStore, text: string) =>
  store.transaction((state) => {
    state.chatDrafts = { 'sample-session': { text, notice: '' } }
  })
const draft = (store: NodeClientStore) =>
  store.read((state) => state.chatDrafts?.['sample-session']?.text)

it('saves and reads again after the browser closed the connection', async () => {
  const { factory, databases } = watched()
  const store = new NodeClientStore('sample-lost', factory)
  await save(store, 'before')
  databases[0].close()
  await save(store, 'after')
  expect(await draft(store)).toBe('after')
  databases[1].close()
  expect(await draft(store)).toBe('after')
  store.close()
})

it('opens a new connection after another window forced this one closed', async () => {
  const { factory, databases } = watched()
  const store = new NodeClientStore('sample-version-change', factory)
  await save(store, 'before')
  databases[0].onversionchange!(new Event('versionchange') as IDBVersionChangeEvent)
  await save(store, 'after')
  expect(await draft(store)).toBe('after')
  expect(databases).toHaveLength(2)
  store.close()
})

it('tries again after the first open failed', async () => {
  const { factory } = watched(1)
  const store = new NodeClientStore('sample-refused', factory)
  await expect(save(store, 'first')).rejects.toThrow('Sample storage failure')
  await save(store, 'second')
  expect(await draft(store)).toBe('second')
  store.close()
})

it('never repeats work that had started, and stays closed after an explicit close', async () => {
  const { factory, opens } = watched()
  const store = new NodeClientStore('sample-once', factory)
  const work = vi.fn(() => {
    throw new DOMException('Connection to Indexed Database server lost', 'UnknownError')
  })
  await expect(store.transaction(work)).rejects.toThrow('server lost')
  expect(work).toHaveBeenCalledOnce()
  await save(store, 'kept')
  expect(await draft(store)).toBe('kept')
  const before = opens()
  store.close()
  await expect(draft(store)).rejects.toThrow()
  expect(opens()).toBe(before)
})

it('reads device keys again after a lost connection and a failed first open', async () => {
  const { factory, databases } = watched(1)
  const store = new NodeDeviceKeyStore('sample-keys', factory, {
    request: (_name, work) => work(),
  })
  await expect(store.load('sample-node')).rejects.toThrow('Sample storage failure')
  expect(await store.load('sample-node')).toBeUndefined()
  databases[0].close()
  expect(await store.pending()).toEqual([])
  store.close()
})
