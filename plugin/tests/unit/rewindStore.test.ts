import { expect, it, vi } from 'vitest'
import type { RewindEntry } from '@/ai/rewind/types'
import { adapterStore, rewindDir } from '@/ai/rewind/RewindStore'
import { bytesHash } from '@/ai/rewind/vaultFs'
import { buildFakeVault } from '../helpers/fakeVault'

it('writes portable blob filenames while retaining the fingerprint in the log', async () => {
  const app = buildFakeVault([])
  const store = adapterStore(app as never)
  const bytes = new Uint8Array([2, 4, 6]).buffer
  const name = bytesHash(bytes)
  await store.writeBlob('sample-chat', name, bytes)
  const { files } = await app.vault.adapter.list(rewindDir(app as never) + '/sample-chat')
  expect(files).toHaveLength(1)
  expect(files[0].split('/').pop()).not.toMatch(/[\\:*?"<>|]/)
  expect(await store.readBlob('sample-chat', name)).toEqual(bytes)
  await store.removeBlob('sample-chat', name)
  expect(await store.readBlob('sample-chat', name)).toBeNull()
})

it('reads old blob filenames without moving or rewriting history', async () => {
  const bytes = new Uint8Array([3, 5, 7]).buffer
  const name = bytesHash(bytes)
  const app = buildFakeVault([
    { path: `.obsidian/plugins/abele/rewind/sample-chat/${name}.bin`, content: '' },
  ])
  const store = adapterStore(app as never)
  const legacy = `${rewindDir(app as never)}/sample-chat/${name}.bin`
  await app.vault.adapter.writeBinary(legacy, bytes)
  expect(await store.readBlob('sample-chat', name)).toEqual(bytes)
  expect(await app.vault.adapter.exists(legacy)).toBe(true)
  const updated = new Uint8Array([8, 9, 10]).buffer
  await store.writeBlob('sample-chat', name, updated)
  expect(await store.readBlob('sample-chat', name)).toEqual(updated)
  expect(await app.vault.adapter.readBinary(legacy)).toEqual(bytes)
  await store.removeBlob('sample-chat', name)
  expect(await store.readBlob('sample-chat', name)).toBeNull()
  expect(await app.vault.adapter.exists(legacy)).toBe(false)
})

const long = (i: number) => `version ${i} ` + 'x'.repeat(20_000)
const entry = (i: number, texts = [long(i)]): RewindEntry => ({
  id: `entry-${i}`,
  turn: 'sample-turn',
  at: i,
  op: 'modify',
  changes: texts.map((text, n) => ({
    path: `Notes/sample-${n}.md`,
    before: { t: 'text', hash: `hash-${i}-${n}`, text },
    after: `after-${i}`,
  })),
})
const listed = async (app: ReturnType<typeof buildFakeVault>) =>
  (await app.vault.adapter.list(rewindDir(app as never) + '/sample-chat')).files

it('writes each long text once, however many changes follow it', async () => {
  const app = buildFakeVault([])
  const store = adapterStore(app as never)
  const write = vi.spyOn(app.vault.adapter, 'write')
  const stat = vi.spyOn(app.vault.adapter, 'stat')
  const entries: RewindEntry[] = []
  const costs: { bytes: number; stats: number }[] = []
  for (let i = 0; i < 30; i++) {
    write.mockClear()
    stat.mockClear()
    entries.push(entry(i))
    await store.writeLog('sample-chat', { version: 1, entries: [...entries] })
    await store.usage()
    costs.push({
      bytes: write.mock.calls.reduce((sum, [, data]) => sum + data.length, 0),
      stats: stat.mock.calls.length,
    })
  }
  expect(costs[29].bytes).toBeLessThan(costs[0].bytes * 1.5)
  expect(costs[29].stats).toBeLessThanOrEqual(costs[0].stats)
  const [{ bytes }] = await store.usage()
  expect((await store.usage(true))[0].bytes).toBe(bytes)
  expect(await store.readLog('sample-chat')).toEqual({ version: 1, entries })
})

it('keeps each remaining change with its own text when others leave the log', async () => {
  const app = buildFakeVault([])
  const store = adapterStore(app as never)
  const whole = entry(1, [long(10), long(11), 'short'])
  await store.writeLog('sample-chat', { version: 1, entries: [whole, entry(2)] })
  expect(await listed(app)).toHaveLength(4)

  const reopened = adapterStore(app as never)
  const log = (await reopened.readLog('sample-chat'))!
  const left = { ...log.entries[0], changes: log.entries[0].changes.slice(1) }
  await reopened.writeLog('sample-chat', { version: 1, entries: [left] })

  const files = await listed(app)
  expect(files).toHaveLength(2) // the log and the one long text it still names
  expect((await store.readLog('sample-chat'))!.entries).toEqual([
    { ...whole, changes: whole.changes.slice(1) },
  ])
})

it('reads a log written with its texts inside, and never restores a text that is gone', async () => {
  const app = buildFakeVault([])
  const store = adapterStore(app as never)
  await store.writeLog('sample-chat', { version: 1, entries: [] })
  const path = `${rewindDir(app as never)}/sample-chat/log.json`
  await app.vault.adapter.write(path, JSON.stringify({ version: 1, entries: [entry(1)] }))
  const old = (await store.readLog('sample-chat'))!
  expect(old.entries).toEqual([entry(1)])

  await store.writeLog('sample-chat', old)
  const text = (await listed(app)).find((file) => file.includes('/text-'))!
  await app.vault.adapter.remove(text)
  const before = (await store.readLog('sample-chat'))!.entries[0].changes[0].before
  expect(before).toMatchObject({ t: 'binary', hash: 'hash-1-0' })
  expect(before).not.toHaveProperty('blob')
})

it('has a text back that could not be read once, even after the log was written since', async () => {
  const app = buildFakeVault([])
  const store = adapterStore(app as never)
  await store.writeLog('sample-chat', { version: 1, entries: [entry(1)] })
  const read = app.vault.adapter.read.bind(app.vault.adapter)
  const failing = vi.spyOn(app.vault.adapter, 'read').mockImplementation((path: string) => {
    if (path.includes('/text-')) return Promise.reject(new Error('Sample read failure'))
    return read(path)
  })
  const log = (await store.readLog('sample-chat'))!
  expect(log.entries[0].changes[0].before.t).toBe('binary')
  await store.writeLog('sample-chat', { version: 1, entries: [...log.entries, entry(2)] })
  failing.mockRestore()
  expect((await store.readLog('sample-chat'))!.entries).toEqual([entry(1), entry(2)])
})
