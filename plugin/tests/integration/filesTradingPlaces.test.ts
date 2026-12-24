import { expect, it } from 'vitest'
import {
  type CommitOp,
  type EngineClient,
  MemoryFileSystem,
  MemoryStateStore,
  selectiveDefaults,
  sha256,
  SyncEngine,
} from '@abele/sync-sdk/core'
import { VaultSettingsSchema } from '@abele/sync-sdk/protocol'

const encode = (text: string) => new TextEncoder().encode(text)
const contents = { A: 'first', B: 'other' }

/** Two files changed places on the server. `disk` is what this device already has. */
async function swapped(disk: Record<string, string>, reversed: boolean) {
  const fs = new MemoryFileSystem(),
    state = new MemoryStateStore(),
    blobs = new Map<string, Uint8Array>(),
    shas: Record<string, string> = {}
  for (const [id, text] of Object.entries(contents)) {
    shas[id] = await sha256(encode(text))
    blobs.set(shas[id], encode(text))
  }
  for (const [path, text] of Object.entries(disk)) await fs.writeAtomic(path, encode(text), 1000)
  const known = { 'one.bin': 'A', 'two.bin': 'B' }
  for (const [path, fileId] of Object.entries(known))
    await state.put({
      ...{ path, wirePath: path, fileId, versionId: fileId + '1' },
      ...{ sha: shas[fileId], size: 5, mtime: 1000 },
    })
  await state.setCursor(1)
  const moves = [
    { file_id: 'A', prev_path: 'one.bin', path: 'two.bin' },
    { file_id: 'B', prev_path: 'two.bin', path: 'one.bin' },
  ]
  if (reversed) moves.reverse()
  const items = moves.map((move, index) => ({
    ...{ ...move, seq: index + 2, op: 'move', version_id: move.file_id + '2' },
    ...{ sha: shas[move.file_id], size: 5, mtime: 1000, kind: 'attachment' },
  }))
  const sent: CommitOp[] = []
  const engine = new SyncEngine({
    fs,
    state,
    selective: selectiveDefaults(),
    client: {
      state: async () => ({ head_seq: 3, settings: VaultSettingsSchema.parse({}), usage: {} }),
      changes: async (since: number) => ({
        ...{ items: items.filter((one) => one.seq > since), head_seq: 3, next_since: 3 },
      }),
      subscribe: () => () => {},
      hasBlob: async () => true,
      putBlob: async () => {},
      getBlob: async (sha: string) => blobs.get(sha),
      commitRaw: async (ops: CommitOp[]) => {
        sent.push(...ops)
        throw new Error('No answer from the server')
      },
    } as unknown as EngineClient,
  })
  await engine.sync().catch(() => {})
  await engine.stop()
  const placed: Record<string, string> = {}
  for await (const row of state.all()) placed[row.path] = row.fileId
  const read = async (path: string) => new TextDecoder().decode(await fs.read(path))
  return { sent, placed, read }
}

for (const reversed of [false, true]) {
  const order = reversed ? 'the second file first' : 'the first file first'

  it(`takes files another program already put in each other's place, hearing of ${order}`, async () => {
    const { sent, placed } = await swapped({ 'one.bin': 'other', 'two.bin': 'first' }, reversed)
    expect(sent).toEqual([])
    expect(placed).toEqual({ 'one.bin': 'B', 'two.bin': 'A' })
  })

  it(`never takes an edit for the file that belongs there now, hearing of ${order}`, async () => {
    const { placed, read } = await swapped({ 'one.bin': 'mine!', 'two.bin': 'first' }, reversed)
    expect(await read('one.bin')).toBe('mine!')
    expect(placed).not.toMatchObject({ 'one.bin': 'B' })
  })
}
