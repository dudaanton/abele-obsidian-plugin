import { expect, it } from 'vitest'
import { MemoryFileSystem, MemoryStateStore } from '@abele/sync-sdk/core'
import { recoverPendingPullWrites } from '../../node_modules/@abele/sync-sdk/dist/internal/core/pullRecovery.js'

const bytes = (value: string) => new TextEncoder().encode(value)
const A = 'a'.repeat(64),
  B = 'b'.repeat(64)
const file = (fileId: string, path: string, sha: string) => ({
  ...{ fileId, path, wirePath: path, sha, versionId: fileId + '-1', size: 1, mtime: 1000 },
})
const intent = (fileId: string, target: string, base: ReturnType<typeof file> | null) => ({
  ...{ fileId, target, wirePath: target, versionId: fileId + '-2', sha: A, size: 1, mtime: 1000 },
  ...{ seq: 5, from: base?.path ?? null, base, receiptId: crypto.randomUUID() },
})

it.each([
  ['a move whose old place another file took', file('one', 'old.bin', A), 'old.bin'],
  ['a new file whose place another file took', null, 'new.bin'],
])('gives up %s, for the change comes again', async (_, base, taken) => {
  const fs = Object.assign(new MemoryFileSystem(), { conditionalFile: async () => false }),
    state = new MemoryStateStore()
  await fs.writeAtomic('new.bin', bytes('n'), 1000)
  await state.put(file('two', taken, B))
  await state.setCursor(4)
  await state.setMeta('pull-write:one', JSON.stringify(intent('one', 'new.bin', base)))
  await recoverPendingPullWrites(fs, state, ['one'])
  expect(await state.getMeta('pull-write:one')).toBeNull()
  // Nothing on the disk or in the ledger was decided by that.
  expect(await fs.read('new.bin')).toEqual(bytes('n'))
  expect((await state.get(taken))?.fileId).toBe('two')
})

it('keeps such a write for review when its change would not come again', async () => {
  const fs = new MemoryFileSystem(),
    state = new MemoryStateStore()
  await state.setCursor(9)
  const saved = JSON.stringify(intent('one', 'new.bin', file('one', 'old.bin', A)))
  await state.setMeta('pull-write:one', saved)
  await expect(recoverPendingPullWrites(fs, state, ['one'])).rejects.toThrow('recovery-required')
  expect(await state.getMeta('pull-write:one')).toBe(saved)
})
