// @vitest-environment node
import { expect, it } from 'vitest'
import {
  MemoryFileSystem,
  MemoryStateStore,
  SyncEngine,
  V2EngineClient,
  selectiveDefaults,
  sha256,
} from '@abele/sync-sdk/core'
import { encodeAccessToken, type V2CommitOp, type V2ManifestItem } from '@abele/sync-sdk/protocol'

it.each([
  { mode: 'running', count: 60 },
  { mode: 'paused', count: 60 },
  { mode: 'restarted', count: 60 },
  { mode: 'running', count: 3 },
])('guards a $count-file folder removed while $mode', async ({ mode, count }) => {
  const folder = 'Sample/bulk'
  const bytes = new TextEncoder().encode('sample content')
  const sha = await sha256(bytes)
  const fs = new MemoryFileSystem()
  let present = true
  const files = Object.assign(fs, {
    async *listDirectories() {
      if (present) yield { path: folder, identity: 'sample-directory', mtime: 1000 }
    },
    async mkdir() {
      present = true
    },
  })
  const paths = Array.from({ length: count }, (_, index) => `${folder}/note-${index}.md`)
  for (const path of paths) await files.writeAtomic(path, bytes, 1000)

  const scope = { kind: 'folder' as const, id: 'sample-root', path: 'Sample' }
  const token = encodeAccessToken({
    v: 1,
    address: 'https://sync.example',
    key: 'a'.repeat(43),
    scope,
  })
  const items = new Map<string, V2ManifestItem>()
  const published: V2CommitOp[] = []
  let cursor = 1
  const transport: typeof fetch = async (input, init) => {
    const route = new URL(String(input)).pathname
    if (route === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: 'sample-token',
        space_id: 'sample-space',
        scope,
        status: 'active',
        limits: { max_file_bytes: 1000000, quota_bytes: null },
      })
    if (route === '/v2/manifest' || route === '/v2/changes')
      return Response.json({
        items: route === '/v2/manifest' ? [...items.values()] : [],
        cursor,
        next: null,
      })
    if (route === '/v2/uploads/' + sha && init?.method === 'HEAD')
      return new Response(null, { status: 200 })
    if (route.endsWith('/content')) return new Response(bytes)
    if (route !== '/v2/commit') throw new Error('Unexpected sample route: ' + route)
    const { ops } = JSON.parse(String(init?.body)) as { ops: V2CommitOp[] }
    const results = ops.map((op) => {
      published.push(op)
      const seq = ++cursor
      const version_id = 'version-' + seq
      if (op.op === 'create' || op.op === 'mkdir') {
        const file_id = 'file-' + seq
        const item = { file_id, version_id, path: op.path, mtime: op.mtime ?? 0 }
        items.set(
          file_id,
          op.op === 'mkdir'
            ? { ...item, kind: 'directory' }
            : { ...item, kind: 'note', sha, size: bytes.length }
        )
        return {
          ...item,
          seq,
          status: 'applied',
          sha: op.op === 'create' ? sha : null,
          size: op.op === 'create' ? bytes.length : 0,
        }
      }
      if (op.op !== 'delete' && op.op !== 'delete_directory')
        throw new Error('Unexpected sample operation')
      const target = items.get(op.file_id)!
      if (op.op === 'delete_directory') {
        expect(op.empty_only).toBe(true)
        expect([...items.values()].some((item) => item.path.startsWith(target.path + '/'))).toBe(
          false
        )
      }
      items.delete(op.file_id)
      return {
        file_id: op.file_id,
        version_id,
        path: target.path,
        status: 'applied',
        seq,
        sha: null,
        size: 0,
        mtime: 0,
      }
    })
    return Response.json({ cursor, results })
  }

  const state = new MemoryStateStore()
  const open = () =>
    new SyncEngine({
      fs: files,
      state,
      client: new V2EngineClient(token, { fetch: transport }),
      selective: selectiveDefaults(),
    })
  let engine = open()
  try {
    await engine.sync()
    expect(
      [...items.values()]
        .filter((item) => item.kind !== 'directory')
        .map((item) => item.path)
        .sort()
    ).toEqual([...paths].sort())
    expect(
      [...items.values()].some((item) => item.kind === 'directory' && item.path === folder)
    ).toBe(true)
    if (mode === 'paused') engine.pause()
    if (mode === 'restarted') await engine.stop()
    present = false
    for (const path of paths) await files.remove(path)
    if (mode === 'restarted') engine = open()
    if (mode === 'paused') engine.resume()
    await engine.sync()

    const deletes = () =>
      published.filter((op) => op.op === 'delete' || op.op === 'delete_directory')
    if (count === 60) {
      expect(deletes()).toHaveLength(0)
      const held = await engine.heldDeletes()
      expect(held.map((item) => item.path).sort()).toEqual([...paths].sort())
      expect(items.size).toBe(count + 1)

      if (mode === 'restarted') {
        await engine.stop()
        engine = open()
        await engine.sync()
        expect(await engine.heldDeletes()).toEqual(held)
        expect(deletes()).toHaveLength(0)
      }

      const confirm = mode === 'running'
      await engine.decideDeletes(
        confirm ? 'confirm' : 'restore',
        held.map((item) => item.fileId)
      )
      await engine.sync()
      expect(await engine.heldDeletes()).toEqual([])
      if (confirm) {
        expect(deletes().filter((op) => op.op === 'delete')).toHaveLength(count)
        expect(items.size).toBe(0)
      } else {
        expect(deletes()).toHaveLength(0)
        expect(items.size).toBe(count + 1)
        for (const path of paths) expect(await files.stat(path)).not.toBeNull()
      }
    } else {
      expect(deletes().map((op) => op.op)).toEqual([
        'delete',
        'delete',
        'delete',
        'delete_directory',
      ])
      expect(await engine.heldDeletes()).toEqual([])
      expect(items.size).toBe(0)
    }
  } finally {
    await engine.stop()
  }
})
