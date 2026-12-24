import { vi } from 'vitest'
import type { App } from 'obsidian'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import { encodeAccessToken } from '@abele/sync-sdk/protocol'
import { TokenEngines } from '@/sync/tokenEngines'
import { TokenUi } from '@/sync/tokenUi'
import { TokenConnectionRegistry } from '@/sync/tokenConnectionRegistry'
import { ExecutableReview } from '@/sync/executableReview'
import { AttachmentConsent } from '@/sync/attachmentConsent'
import { openTokenLedger } from '@/sync/tokenLedger'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import type { ExternalDocument } from '@/sync/external/records'
import { buildFakeVault } from './fakeVault'

type Item = {
  file_id: string
  version_id: string
  path: string
  kind: 'attachment'
  sha: string
  size: number
  mtime: number
}
type Op = {
  op?: string
  path?: string
  to_path?: string
  file_id?: string
  sha?: string
  size?: number
  mtime?: number
}
const encode = (text: string) => new TextEncoder().encode(text)

/** A server holding one folder, answering over the real protocol. */
export class SampleServer {
  readonly items = new Map<string, Item>()
  readonly bytes = new Map<string, Uint8Array>()
  readonly events: Record<string, unknown>[] = []
  readonly downloads: string[] = []
  readonly commits: Op[] = []
  /** Answer a route differently for one test. */
  intercept: ((route: string, init?: RequestInit) => Response | null) | null = null
  /** Which part of the same space each access key opens. */
  readonly access = new Map<string, { kind: 'folder'; id: string; path: string }>()
  private cursor = 1
  constructor(
    readonly address: string,
    readonly scope: { kind: 'folder'; id: string; path: string }
  ) {}
  async edit(path: string, content: string): Promise<void> {
    const old = [...this.items.values()].find((one) => one.path === path)
    if (!old) throw new Error('No such sample file')
    const sha = await sha256(encode(content))
    this.bytes.set(sha, encode(content))
    this.put({ ...old, sha, size: encode(content).length, mtime: old.mtime + 1000 })
  }
  rename(path: string, to: string): void {
    const old = [...this.items.values()].find((one) => one.path === path)
    if (!old) throw new Error('No such sample file')
    this.put({ ...old, path: to }, path)
  }
  delete(path: string): void {
    const old = [...this.items.values()].find((one) => one.path === path)
    if (!old) throw new Error('No such sample file')
    this.items.delete(old.file_id)
    this.events.push({
      cursor: ++this.cursor,
      file_id: old.file_id,
      path,
      type: 'delete',
      at: new Date(0).toISOString(),
      version_id: old.version_id,
    })
  }
  private put(item: Omit<Item, 'version_id'>, prev: string | null = null): Item {
    const next = { ...item, version_id: crypto.randomUUID() }
    this.items.set(item.file_id, next)
    this.events.push({
      cursor: ++this.cursor,
      file_id: item.file_id,
      path: item.path,
      type: 'content',
      at: new Date(0).toISOString(),
      prev_path: prev,
      item: next,
    })
    return next
  }
  async respond(url: URL, init?: RequestInit): Promise<Response> {
    const route = url.pathname
    const special = this.intercept?.(route, init)
    if (special) return special
    const key = (new Headers(init?.headers).get('authorization') ?? '').replace('Bearer ', '')
    const scope = this.access.get(key) ?? this.scope
    const inside = (path: string) =>
      scope.path === '/' || path === scope.path || path.startsWith(scope.path + '/')
    if (route === '/v2/connection/delete') {
      const lost = [...this.items.values()].filter((one) => inside(one.path))
      for (const one of lost) this.delete(one.path)
      return Response.json({ cursor: this.cursor, files: lost.length, revoked_tokens: [] })
    }
    if (route === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: 'token-' + scope.id,
        space_id: 'space-' + this.scope.id,
        scope,
        status: 'active',
        limits: { max_file_bytes: 100000, quota_bytes: null },
      })
    if (route === '/v2/manifest')
      return Response.json({
        items: [...this.items.values()].filter((one) => inside(one.path)),
        cursor: this.cursor,
        next: null,
      })
    if (route === '/v2/changes') {
      const since = Number(url.searchParams.get('since') ?? 0)
      return Response.json({
        items: this.events.filter(
          (one) => (one.cursor as number) > since && inside(one.path as string)
        ),
        cursor: this.cursor,
        next: null,
      })
    }
    if (route === '/v2/external-files/capabilities')
      return Response.json({
        extension_version: 1,
        projection_schema: 1,
        token: true,
        verification: {
          live_head: true,
          sha256: true,
          actual_size: true,
          authorization_rechecked: true,
        },
        max_file_size: 100000,
      })
    if (route.endsWith('/external/verify')) {
      const id = decodeURIComponent(route.split('/')[3])
      const expected = JSON.parse(String(init?.body)) as Record<string, unknown>
      return Response.json({ ...expected, file_id: id, verified: true })
    }
    if (route.startsWith('/v2/uploads/')) {
      if (init?.method === 'HEAD') return new Response(null, { status: 404 })
      const body = await new Response(init?.body).arrayBuffer()
      this.bytes.set(route.split('/')[3], new Uint8Array(body))
      return new Response(null, { status: 201 })
    }
    if (route.endsWith('/content')) {
      const item = this.items.get(decodeURIComponent(route.split('/')[3]))!
      this.downloads.push(item.path)
      const bytes = this.bytes.get(item.sha)!
      const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '')
      if (!range) return new Response(bytes.slice())
      const end = Math.min(Number(range[2]), bytes.length - 1)
      return new Response(bytes.slice(Number(range[1]), end + 1), {
        status: 206,
        headers: {
          'content-range': `bytes ${range[1]}-${end}/${bytes.length}`,
          'content-length': String(end - Number(range[1]) + 1),
        },
      })
    }
    if (route === '/v2/commit') {
      const { ops } = JSON.parse(String(init?.body)) as { ops: Op[] }
      const results = ops.map((op) => {
        this.commits.push(op)
        if (op.op === 'mkdir')
          return {
            status: 'applied',
            file_id: crypto.randomUUID(),
            version_id: crypto.randomUUID(),
            seq: ++this.cursor,
            path: op.path,
            sha: null,
            size: 0,
            mtime: op.mtime ?? 0,
          }
        const old = op.file_id ? this.items.get(op.file_id) : undefined
        if (old && !op.sha && !op.to_path) {
          this.items.delete(old.file_id)
          this.events.push({
            cursor: ++this.cursor,
            file_id: old.file_id,
            path: old.path,
            type: 'delete',
            at: new Date(0).toISOString(),
            version_id: old.version_id,
          })
          return { ...old, status: 'applied', seq: this.cursor, sha: null, kind: undefined }
        }
        const { kind: _, ...item } = this.put({
          file_id: old?.file_id ?? crypto.randomUUID(),
          path: op.to_path ?? op.path ?? old?.path ?? '',
          kind: 'attachment',
          sha: op.sha ?? old?.sha ?? '',
          size: op.size ?? old?.size ?? 0,
          mtime: op.mtime ?? old?.mtime ?? 0,
        })
        return { ...item, status: 'applied', seq: this.cursor }
      })
      return Response.json({ cursor: this.cursor, results })
    }
    return Response.json({ items: [], cursor: this.cursor, next: null })
  }
}

/** Several real connections in one vault, each to its own server and folder. */
export async function offloadConnections(files: { path: string; content: string }[]) {
  const app = buildFakeVault(files)
  Object.assign(app.workspace, { iterateAllLeaves: () => {} })
  const registry = TokenConnectionRegistry.open(app)
  const keys = new Map<string, string>()
  const servers = new Map<string, SampleServer>()
  const metadata = new MemoryStateStore()
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    return servers.get(url.origin)!.respond(url, init)
  })
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, key: string) => void keys.set(id, key),
    remove: (id: string) => void keys.delete(id),
  }
  const ui = new TokenUi(registry, secrets, transport, {
    executables: new ExecutableReview(metadata),
    attachments: new AttachmentConsent(metadata),
    close: () => {},
  })
  const factory = new IDBFactory()
  const makeHost = () =>
    new TokenEngines(app as unknown as App, ui, secrets.get, {
      fetch: transport,
      indexedDB: factory,
      WebSocket: class {
        constructor() {
          throw new Error('No test socket')
        }
      } as unknown as typeof WebSocket,
    })
  let host = makeHost()
  let dies: ((document: ExternalDocument) => 'before' | 'after' | null) | 'dead' | null = null
  let rewrite: ((document: string) => string) | null = null
  const commit = Reflect.get(IndexedDbStateStore.prototype, 'commitExternalPhase')
  const spy = vi
    .spyOn(IndexedDbStateStore.prototype, 'commitExternalPhase')
    .mockImplementation(async function (this: IndexedDbStateStore, batch) {
      if (dies === 'dead') throw new Error('The app is gone')
      const moment = dies?.(JSON.parse(batch.next) as ExternalDocument)
      if (moment) dies = 'dead'
      if (moment === 'before') throw new Error('The app is gone')
      await commit.call(this, rewrite ? { ...batch, next: rewrite(batch.next) } : batch)
      if (moment === 'after') throw new Error('The app is gone')
    })
  const running = (id: string) =>
    vi.waitFor(() => {
      if (!ui.runtimes.has(id))
        throw new Error(
          'Not running: ' + JSON.stringify(ui.activity.value[id]?.error ?? 'starting')
        )
    })
  return {
    app,
    registry,
    ui,
    factory,
    servers,
    running,
    get host() {
      return host
    },
    /** With a server given, another access to the same space of that server. */
    add: async (name: string, folder: string, shared?: SampleServer) => {
      const scope = { kind: 'folder' as const, id: name, path: folder }
      const server = shared ?? new SampleServer(`https://${name}.example`, scope)
      const key = String.fromCharCode(97 + server.access.size).repeat(43)
      server.access.set(key, scope)
      servers.set(server.address, server)
      const before = new Set(registry.records().map((one) => one.id))
      await ui.connect(
        encodeAccessToken({
          v: 1,
          address: server.address,
          key,
          scope,
        })
      )
      const { id } = registry.records().find((one) => !before.has(one.id))!
      await running(id)
      await ui.sync(id)
      return { id, server }
    },
    dieWhen: (at: typeof dies) => {
      dies = at
    },
    /** Save the ledger as an earlier version of the plugin would have. */
    saveAs: (change: typeof rewrite) => {
      rewrite = change
    },
    /** `meanwhile` happens while the app is not running. */
    restart: async (meanwhile?: () => void | Promise<void>) => {
      await host.close()
      await meanwhile?.()
      dies = null
      rewrite = null
      host = makeHost()
      host.start()
    },
    document: async (id: string) => {
      const record = registry.records().find((one) => one.id === id)!
      const store = await openTokenLedger(factory, registry, record, () => {})
      try {
        return JSON.parse((await store.getExternalState())!) as ExternalDocument
      } finally {
        store.close()
      }
    },
    close: async () => {
      dies = null
      await host.close()
      spy.mockRestore()
    },
  }
}
