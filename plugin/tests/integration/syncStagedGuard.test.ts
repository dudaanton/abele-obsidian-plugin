import { expect, it } from 'vitest'
import {
  applyStaged,
  ExpectedWrites,
  MemoryFileSystem,
  MemoryStateStore,
  sha256,
  type EngineClient,
} from '@abele/sync-sdk/core'

it.each(['metadata', 'content', 'watcher'] as const)(
  'explains a staged settings hold caused by %s without overwriting local bytes',
  async (reason) => {
    const fs = new MemoryFileSystem()
    const state = new MemoryStateStore()
    const path = '.obsidian/hotkeys.json'
    const original = new TextEncoder().encode('{"sample":1}')
    const incoming = new TextEncoder().encode('{"sample":2}')
    const edited = new TextEncoder().encode('{"sample":3}')
    await fs.writeAtomic(path, original, 1000)
    const entry = {
      path,
      wirePath: path,
      fileId: 'sample-file',
      versionId: 'sample-base',
      sha: await sha256(original),
      size: original.length,
      mtime: 1000,
    }
    await state.put(entry)
    // A host save can rewrite identical bytes; a same-stat edit must also stay safe.
    const local = reason === 'content' ? edited : original
    await fs.writeAtomic(path, local, reason === 'metadata' ? 1001 : 1000)
    const log: string[] = []
    const report = await applyStaged(
      { getBlob: async () => incoming } as unknown as EngineClient,
      fs,
      state,
      [
        {
          seq: 2,
          file_id: entry.fileId,
          version_id: 'sample-incoming',
          path,
          prev_path: null,
          op: 'modify',
          kind: 'settings',
          sha: await sha256(incoming),
          size: incoming.length,
          mtime: 2000,
          actor: { kind: 'token', id: 'sample-peer', name: 'Sample peer' },
          at: new Date(2000).toISOString(),
        },
      ],
      {
        filter: { excluded: () => false },
        dirty: new Set(reason === 'watcher' ? [path] : []),
        expected: new ExpectedWrites(),
        log: (line) => log.push(line),
      }
    )
    expect(report.applied).toBe(0)
    expect(report.held).toHaveLength(1)
    expect(await fs.read(path)).toEqual(local)
    expect(await state.get(path)).toEqual(entry)
    const diagnostic = log.find((line) => line.startsWith('pull: local guard '))
    expect(diagnostic).toBeDefined()
    expect(JSON.parse(diagnostic!.slice('pull: local guard '.length))).toMatchObject({
      reason: reason === 'watcher' ? 'dirty' : reason,
      path,
      base: entry,
      ...(reason === 'watcher'
        ? {}
        : { local: { size: local.length, mtime: reason === 'metadata' ? 1001 : 1000 } }),
      ...(reason === 'content' ? { sha: await sha256(edited) } : {}),
    })
  }
)
