// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { open } from '@abele/sync-sdk'
import Database from 'better-sqlite3'
import { openReplica } from '../../node_modules/@abele/sync-sdk/dist/node-replica.js'
import { NodeFileSystem } from '../../node_modules/@abele/sync-sdk/dist/internal/node/nodeFs.js'
import { encodeAccessToken } from '@abele/sync-sdk/protocol'
import {
  assertDesktopReplicaReady,
  createDesktopGateRoot,
  syncDesktopGateReplica,
} from '../e2e/helpers/syncPhoneDesktop'

const databaseOpens = vi.hoisted(() => ({ count: 0 }))
vi.mock('better-sqlite3', async (importOriginal) => {
  const original = await importOriginal<typeof import('better-sqlite3')>()
  return {
    ...original,
    default: new Proxy(original.default, {
      construct(target, args) {
        databaseOpens.count++
        return Reflect.construct(target, args)
      },
    }),
  }
})

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  uptime: () => 3600,
}))

it('reports a missing desktop ledger binding before phone work starts', () => {
  expect(() =>
    assertDesktopReplicaReady(() => {
      throw new Error('Could not locate the bindings file')
    })
  ).toThrow(/better-sqlite3 native binding/)
})

const withoutNativeSqlite = process.env.ABELE_TEST_NO_NATIVE_SQLITE === '1'
if (withoutNativeSqlite)
  console.info(
    'Skipping desktop replica open: native SQLite intentionally absent; covered by native CI job'
  )

const sqliteIt = it.skipIf(withoutNativeSqlite)

it('keeps replica files and ledger on the checkout volume instead of the system temp disk', () => {
  const root = createDesktopGateRoot()
  try {
    const scratch = fileURLToPath(new URL('../../../.scratch/', import.meta.url))
    expect(dirname(root) + '/').toBe(scratch)
    expect(existsSync(root)).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

sqliteIt('opens a separate desktop SDK replica using the phone gate connection shape', async () => {
  assertDesktopReplicaReady()
  mkdirSync('../.scratch', { recursive: true })
  const root = mkdtempSync('../.scratch/desktop-replica-')
  const files = join(root, 'files')
  mkdirSync(files)
  const scope = { kind: 'folder' as const, id: 'root', path: '/' }
  const key = encodeAccessToken({
    v: 1,
    address: 'https://sync.example',
    key: 'a'.repeat(43),
    scope,
  })
  const routes: string[] = []
  const fetcher: typeof fetch = async (input) => {
    const path = new URL(String(input)).pathname
    routes.push(path)
    if (path === '/capabilities') return Response.json({ protocol: 2 })
    if (path === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: 'sample-token',
        space_id: 'sample-space',
        scope,
        status: 'active',
        limits: { max_file_bytes: 104857600, quota_bytes: null },
      })
    throw new Error(`Unexpected fixture route: ${path}`)
  }
  let client: Awaited<ReturnType<typeof open>> | undefined
  let replica: Awaited<ReturnType<typeof openReplica>> | undefined
  try {
    client = await open({
      key,
      dir: files,
      stateDir: join(root, 'state'),
      transport: { fetch: fetcher },
    })
    expect(routes).toEqual(['/capabilities', '/v2/connection', '/v2/connection'])
    expect(existsSync(join(root, 'state', 'state.db'))).toBe(true)
    await client.close()
    client = undefined
    replica = await openReplica({ key, dir: files, stateDir: join(root, 'state'), fetch: fetcher })
    const before = databaseOpens.count
    for (let i = 0; i < 20; i++) replica.recovery!.assertReady()
    // Every effect still inspects current evidence, using one owned read connection.
    expect(databaseOpens.count - before).toBe(0)
    const writer = new Database(join(root, 'state', 'state.db'))
    try {
      writer
        .prepare('insert into meta (key, value) values (?, ?)')
        .run('daemon:external-disconnect-ready', 'retained')
      expect(() => replica!.recovery!.assertReady()).toThrow(/retained disconnect/)
    } finally {
      writer.close()
    }
  } finally {
    replica?.close()
    await client?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

sqliteIt(
  'resumes an interrupted desktop pull without downloading installed bytes again',
  async () => {
    mkdirSync('../.scratch', { recursive: true })
    const root = mkdtempSync('../.scratch/desktop-pull-')
    const dir = join(root, 'files')
    mkdirSync(dir)
    const scope = { kind: 'folder' as const, id: 'root', path: '/' }
    const items = Array.from({ length: 32 }, (_, i) => {
      const bytes = Buffer.from(`synthetic content ${i}\n`)
      return {
        file_id: `file-${i}`,
        path: `sample-${i}.md`,
        kind: 'note',
        version_id: `version-${i}`,
        sha: createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length,
        mtime: 1700000000000,
      }
    })
    const key = encodeAccessToken({
      v: 1,
      address: 'https://sync.example',
      key: 'a'.repeat(43),
      scope,
    })
    const controller = new AbortController()
    const downloads: string[] = []
    let installations = 0
    const conditionalFile = NodeFileSystem.prototype.conditionalFile
    const install = vi
      .spyOn(NodeFileSystem.prototype, 'conditionalFile')
      .mockImplementation(async function (operation) {
        const applied = await conditionalFile.call(this, operation)
        if (applied && ++installations === 8) controller.abort()
        return applied
      })
    const fetcher: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/v2/connection')
        return Response.json({
          protocol: 2,
          token_id: 'sample-token',
          space_id: 'sample-space',
          scope,
          status: 'active',
          limits: { max_file_bytes: 104857600, quota_bytes: null },
        })
      if (path === '/v2/manifest') return Response.json({ items, cursor: items.length, next: null })
      if (path === '/v2/changes')
        return Response.json({ items: [], cursor: items.length, next: null })
      const match = /\/v2\/files\/file-(\d+)\/content/.exec(path)
      if (!match) throw new Error(`Unexpected fixture route: ${path}`)
      downloads.push(`sample-${match[1]}.md`)
      init?.signal?.throwIfAborted()
      const bytes = Buffer.from(`synthetic content ${match[1]}\n`)
      const offset = Number(new Headers(init?.headers).get('range')?.match(/bytes=(\d+)/)?.[1] ?? 0)
      return new Response(bytes.subarray(offset), {
        status: 206,
        headers: { 'content-range': `bytes ${offset}-${bytes.length - 1}/${bytes.length}` },
      })
    }
    const options = { key, dir, stateDir: join(root, 'state'), fetch: fetcher }
    try {
      await expect(
        syncDesktopGateReplica({ ...options, signal: controller.signal })
      ).rejects.toThrow()
      const installed = items.filter((item) => existsSync(join(dir, item.path)))
      expect(installed.length).toBeGreaterThan(0)
      install.mockRestore()
      downloads.length = 0
      await syncDesktopGateReplica(options)
      for (const item of installed) expect(downloads).not.toContain(item.path)
      for (const [i, item] of items.entries())
        expect(readFileSync(join(dir, item.path), 'utf8')).toBe(`synthetic content ${i}\n`)
      downloads.length = 0
      await syncDesktopGateReplica(options)
      expect(downloads).toEqual([])
    } finally {
      install.mockRestore()
      rmSync(root, { recursive: true, force: true })
    }
  },
  60_000
)
