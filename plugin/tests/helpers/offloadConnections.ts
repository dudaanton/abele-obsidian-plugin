import { vi } from 'vitest'
import type { App } from 'obsidian'
import { IDBFactory } from 'fake-indexeddb'
import { MemoryStateStore, sha256 } from '@abele/sync-sdk/core'
import { encodeAccessToken } from '@abele/sync-sdk/protocol'
import { TokenEngines } from '@/sync/tokenEngines'
import { TokenUi } from '@/sync/tokenUi'
import { TokenConnectionRegistry } from '@/sync/tokenConnectionRegistry'
import { HostSyncStorage } from '@/sync/hostSyncStorage'
import { DATABASE } from '@/sync/hostSyncSchema'
import { ExecutableReview } from '@/sync/executableReview'
import { AttachmentConsent } from '@/sync/attachmentConsent'
import { openTokenLedger } from '@/sync/tokenLedger'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import type { ExternalDocument } from '@/sync/external/records'
import { buildFakeVault } from './fakeVault'
import { withDesktopFs } from './fakeDesktopFs'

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
  base_version_id?: string
  sha?: string
  size?: number
  mtime?: number
  prefer?: 'mine' | 'theirs'
}
type Scope = { kind: 'folder' | 'file'; id: string; path: string }
type Token = {
  id: string
  key: string
  label: string
  item: { id: string; scope: Scope; removed: boolean }
  revoked: boolean
}
const AT = '2025-01-01T00:00:00Z'
const encode = (text: string) => new TextEncoder().encode(text)

/** A server holding one folder, answering over the real protocol. */
export class SampleServer {
  readonly items = new Map<string, Item>()
  readonly bytes = new Map<string, Uint8Array>()
  readonly events: Record<string, unknown>[] = []
  readonly downloads: string[] = []
  readonly commits: Op[] = []
  /** Answer a route differently for one test. */
  intercept: ((route: string, init?: RequestInit) => Response | Promise<Response> | null) | null =
    null
  /** Which part of the same space each access key opens. */
  readonly access = new Map<string, Scope>()
  /** Keys that stopped working, and what the server answers to each. */
  readonly revoked = new Map<string, 'scope_deleted' | 'unauthorized'>()
  /** What a key is told after the deletion of its folder. An older server cannot say why. */
  deletedKeysAre: 'scope_deleted' | 'unauthorized' = 'scope_deleted'
  /** Whether it refuses to confirm a version or a path that a file has left since. */
  confirmsOnlyCurrent = false
  readonly tokens = new Map<string, Token>()
  /** Deletions that were applied, each once. */
  readonly deletions: string[] = []
  /** Requests to end a key that were made with a key that had itself ended. */
  readonly futileRevocations: string[] = []
  private readonly versions: (Item & { seq: number; op: string })[] = []
  private readonly receipts = new Map<string, unknown>()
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
  async create(path: string, content: string): Promise<void> {
    const sha = await sha256(encode(content))
    this.bytes.set(sha, encode(content))
    const item = { file_id: crypto.randomUUID(), path, kind: 'attachment' as const, sha }
    this.put({ ...item, size: encode(content).length, mtime: 1000 })
  }
  /** Every file it has, by path. */
  contents(): Record<string, string> {
    return Object.fromEntries(
      [...this.items.values()]
        .map((one) => [one.path, new TextDecoder().decode(this.bytes.get(one.sha))] as const)
        .sort(([a], [b]) => a.localeCompare(b))
    )
  }
  rename(path: string, to: string, update?: Pick<Item, 'sha' | 'size' | 'mtime'>): void {
    const old = [...this.items.values()].find((one) => one.path === path)
    if (!old) throw new Error('No such sample file')
    this.put({ ...old, ...update, path: to }, path)
  }
  delete(path: string): Item {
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
    return old
  }
  /** Bring a deleted file back under its own identity, where it was unless told otherwise. */
  restore(item: Item, path = item.path): void {
    this.put({ ...item, path })
  }
  private put(item: Omit<Item, 'version_id'>, prev: string | null = null): Item {
    const next = { ...item, version_id: crypto.randomUUID() }
    this.versions.push({ ...next, seq: this.cursor + 1, op: prev === null ? 'modify' : 'move' })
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
  /** Another access to part of this space, as its owner would issue it. */
  issue(scope: Scope, label: string): Token {
    const id = 'issued-' + (this.tokens.size + 1)
    const token = {
      id,
      key: String.fromCharCode(65 + this.tokens.size).repeat(43),
      label,
      item: { id: 'item-' + id, scope, removed: false },
      revoked: false,
    }
    this.tokens.set(id, token)
    this.access.set(token.key, scope)
    return token
  }
  private info(token: Token) {
    return {
      id: token.id,
      scope: token.item.scope,
      label: token.label,
      issued_by_token_id: null,
      read_only: false,
      created_at: AT,
      revoked_at: token.revoked ? AT : null,
    }
  }
  private itemOf(token: Token) {
    const { id, scope, removed } = token.item
    return { id, scope_id: scope.id, scope, added_at: AT, removed_at: removed ? AT : null }
  }
  /** Everything in a scope goes away together with the keys that open only parts of it. */
  private deleteScope(scope: Scope, except: string[]) {
    const inside = (path: string) =>
      scope.path === '/' || path === scope.path || path.startsWith(scope.path + '/')
    const lost = [...this.items.values()].filter((one) => inside(one.path))
    for (const one of lost) this.delete(one.path)
    const ended: string[] = []
    for (const [key, one] of this.access)
      if (!except.includes(key) && inside(one.path) && !this.revoked.has(key)) {
        this.revoked.set(key, this.deletedKeysAre)
        ended.push([...this.tokens.values()].find((o) => o.key === key)?.id ?? 'token-' + one.id)
      }
    this.deletions.push(scope.path)
    return { cursor: this.cursor, files: lost.length, revoked_tokens: ended }
  }
  async respond(url: URL, init?: RequestInit): Promise<Response> {
    const route = url.pathname
    const special = this.intercept?.(route, init)
    if (special) return special
    const key = (new Headers(init?.headers).get('authorization') ?? '').replace('Bearer ', '')
    const scope = this.access.get(key) ?? this.scope
    const inside = (path: string) =>
      scope.path === '/' || path === scope.path || path.startsWith(scope.path + '/')
    const request = key + new Headers(init?.headers).get('idempotency-key')
    if (this.receipts.has(request)) return Response.json(this.receipts.get(request))
    const refused = this.revoked.get(key)
    if (refused) {
      if (init?.method === 'DELETE') this.futileRevocations.push(route)
      return Response.json(
        { error: { code: refused, message: 'This access has ended', details: {} } },
        { status: 401 }
      )
    }
    // A key reads only files that are inside its scope now, whatever it could read before.
    const file = /^\/v2\/files\/([^/]+)\//.exec(route)
    const fileId = file && decodeURIComponent(file[1])
    // What was at a version stays readable after the file is deleted.
    const past = url.searchParams.has('version_id') || route.endsWith('/history')
    const asked =
      file &&
      (this.items.get(fileId!) ??
        (past ? this.versions.findLast((one) => one.file_id === fileId) : undefined))
    if (file && (!asked || !inside(asked.path)))
      return Response.json(
        { error: { code: 'not_found', message: 'No such file here', details: {} } },
        { status: 404 }
      )
    const own = [...this.tokens.values()].find((one) => one.key === key)
    if (route === '/v2/connection/delete') {
      const receipt = this.deleteScope(scope, [])
      this.receipts.set(request, receipt)
      return Response.json(receipt)
    }
    if (route === '/v2/connection/items' && own)
      return Response.json({ items: own.item.removed ? [] : [this.itemOf(own)] })
    const deleting = /^\/v2\/connection\/items\/([^/]+)\/delete$/.exec(route)
    if (deleting) {
      const token = [...this.tokens.values()].find((one) => one.item.id === deleting[1])!
      const receipt = this.deleteScope(token.item.scope, [key, token.key])
      token.item.removed = true
      this.receipts.set(request, receipt)
      return Response.json(receipt)
    }
    if (route === '/v2/tokens' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { scope: Scope; label: string }
      const path = this.items.get(body.scope.id)?.path ?? this.scope.path
      const token = this.issue({ ...body.scope, path }, body.label)
      return Response.json({
        token: encodeAccessToken({
          v: 2,
          address: this.address,
          key: token.key,
          items: [{ id: token.item.id, kind: body.scope.kind, scope_id: body.scope.id, path }],
        }),
        info: this.info(token),
      })
    }
    if (route === '/v2/tokens')
      return Response.json({ items: [...this.tokens.values()].map((one) => this.info(one)) })
    const about = /^\/v2\/tokens\/([^/]+)(?:\/(.*))?$/.exec(route)
    const token = about && this.tokens.get(about[1])
    if (token && init?.method === 'DELETE') {
      token.revoked = true
      this.revoked.set(token.key, 'unauthorized')
      return Response.json({ revoked: true })
    }
    if (token && about[2] === 'items') return Response.json({ items: [this.itemOf(token)] })
    if (token && about[2]?.endsWith('preview')) {
      const { path } = token.item.scope
      const files = [...this.items.values()].filter((one) => one.path.startsWith(path + '/'))
      const totals = {
        file_count: files.length,
        total_bytes: files.reduce((sum, one) => sum + one.size, 0),
      }
      const item = {
        ...this.itemOf(token),
        ...totals,
        status: token.item.removed ? 'removed' : 'active',
        files: files.map((one) => ({
          file_id: one.file_id,
          path: one.path,
          bytes: one.size,
          overlap_count: 0,
          overlaps: [],
        })),
      }
      return Response.json(
        about[2] === 'preview' ? { token_id: token.id, ...totals, items: [item] } : item
      )
    }
    if (route === '/v2/connection')
      return Response.json({
        protocol: 2,
        token_id: own?.id ?? 'token-' + scope.id,
        read_only: false,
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
        // Where a file was before is not told to a key that could not see it there.
        items: this.events
          .filter((one) => (one.cursor as number) > since && inside(one.path as string))
          .map((one) =>
            one.prev_path && !inside(one.prev_path as string) ? { ...one, prev_path: null } : one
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
    if (route.endsWith('/head') && asked) return Response.json({ ...asked, seq: this.cursor })
    if (route.endsWith('/external/verify')) {
      const id = decodeURIComponent(route.split('/')[3])
      const expected = JSON.parse(String(init?.body)) as Record<string, unknown>
      const { version_id, path, sha, size } = this.items.get(id)!
      if (
        this.confirmsOnlyCurrent &&
        JSON.stringify(Object.entries({ version_id, path, sha, size }).sort()) !==
          JSON.stringify(Object.entries(expected).sort())
      )
        return Response.json(
          { error: { code: 'stale_base', message: 'The file has changed', details: {} } },
          { status: 412 }
        )
      return Response.json({ ...expected, file_id: id, verified: true })
    }
    if (route.startsWith('/v2/uploads/')) {
      if (init?.method === 'HEAD') return new Response(null, { status: 404 })
      const body = await new Response(init?.body).arrayBuffer()
      this.bytes.set(route.split('/')[3], new Uint8Array(body))
      return new Response(null, { status: 201 })
    }
    if (file && route.endsWith('/history'))
      return Response.json(
        this.versions
          .filter((one) => one.file_id === asked!.file_id)
          .map(({ version_id, seq, op, path, sha, size, mtime }, index) => ({
            ...{ version_id, no: index + 1, seq, op, path, sha, size, mtime, at: AT },
            actor: { kind: 'key', id: 'sample', name: 'Sample key' },
            merge: null,
          }))
          .reverse()
      )
    if (route.endsWith('/content')) {
      const version = url.searchParams.get('version_id')
      const item = this.versions.find((one) => one.version_id === version) ?? asked!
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
        const occupied =
          op.op === 'create'
            ? [...this.items.values()].find(
                (item) => item.path.toLowerCase() === op.path?.toLowerCase()
              )
            : undefined
        const old = op.file_id ? this.items.get(op.file_id) : occupied
        const known = this.versions.findLast((one) => one.file_id === op.file_id)
        const refused = (code: string) => ({ status: 'rejected', code, message: 'Refused' })
        const settled = (status: string, item: Item) => {
          const { kind: _, ...head } = item
          return { ...head, status, seq: this.cursor }
        }
        if (occupied) {
          if (occupied.path !== op.path) return refused('path_taken')
          if (occupied.sha === op.sha) return settled('applied', occupied)
          if (op.prefer === 'theirs' || (op.prefer !== 'mine' && (op.mtime ?? 0) <= occupied.mtime))
            return settled('merged', occupied)
        }
        if (op.file_id && !known) return refused('not_found')
        if (!old && known) {
          if (op.to_path) return refused('not_found')
          if (!op.sha) return { ...settled('applied', known), op: undefined, sha: null }
        }
        // Someone else changed the file since this device last heard of it.
        const base = this.versions.find((one) => one.version_id === op.base_version_id)
        if (old && base && old.version_id !== base.version_id) {
          if (op.to_path) {
            if (old.path === op.to_path) return settled('applied', old)
            if (old.path !== base.path) return refused('path_taken')
          } else if (!op.sha) return settled('merged', old)
          else if (old.sha !== base.sha && (op.mtime ?? 0) <= old.mtime)
            return settled('merged', old)
        }
        const destination = op.to_path ?? (!op.file_id ? op.path : undefined)
        if (destination && [...this.items.values()].some((one) => one.path === destination))
          return refused('path_taken')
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
          file_id: op.file_id ?? occupied?.file_id ?? crypto.randomUUID(),
          path: op.to_path ?? op.path ?? (old ?? known)?.path ?? '',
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

type StoreHook = (store: IndexedDbStateStore, ledger: string) => void
const storeHooks = new WeakMap<IDBFactory, StoreHook>()
let restoreStoreOpen: (() => void) | undefined
let observedFactories = 0

function observeStores(factory: IDBFactory, hook: StoreHook): () => void {
  if (!restoreStoreOpen) {
    const open = IndexedDbStateStore.open.bind(IndexedDbStateStore)
    const spy = vi.spyOn(IndexedDbStateStore, 'open').mockImplementation(async (...args) => {
      const store = await open(...args)
      storeHooks.get(args[0])?.(store, args[1])
      return store
    })
    restoreStoreOpen = () => spy.mockRestore()
  }
  storeHooks.set(factory, hook)
  observedFactories++
  return () => {
    if (!storeHooks.delete(factory)) return
    if (--observedFactories === 0) {
      restoreStoreOpen?.()
      restoreStoreOpen = undefined
    }
  }
}

/** Several real connections in one vault, each to its own server and folder. `committing`: they
 * are saved as in the app, where a save returns before it is durable. `everyStep`: the app can also
 * be killed after any single change of a file and any commit of what a connection remembers.
 * `desktop`: the disk is one with hard links and file identities, as on a computer. */
export async function offloadConnections(
  files: { path: string; content: string }[],
  {
    committing = false,
    everyStep = false,
    desktop = false,
    startupTimeout = 5000,
    afterExternalPhase,
    afterLedgerRead,
  }: {
    committing?: boolean
    everyStep?: boolean
    desktop?: boolean
    startupTimeout?: number
    afterExternalPhase?: (
      batch: Parameters<IndexedDbStateStore['commitExternalPhase']>[0]
    ) => Promise<void> | undefined
    afterLedgerRead?: (
      ledger: string,
      path: string,
      entry: Awaited<ReturnType<IndexedDbStateStore['get']>>
    ) => void
  } = {}
) {
  const app = buildFakeVault(files, { movesFolders: true })
  if (desktop) withDesktopFs(app, { root: `/vault-${crypto.randomUUID()}/` })
  Object.assign(app.workspace, { iterateAllLeaves: () => {} })
  /** What the running app only remembers, which a killed one takes with it. */
  const remembered = () =>
    [app, app.vault].flatMap((host) =>
      Object.getOwnPropertySymbols(host).map((slot) => ({ host, slot }))
    )
  const initial = new Set(remembered().map((one) => one.slot))
  const hostFactory = new IDBFactory()
  const openStorage = async () =>
    committing ? HostSyncStorage.open(hostFactory, 'sample-vault', app) : null
  const keys = new Map<string, string>()
  const servers = new Map<string, SampleServer>()
  const metadata = new MemoryStateStore()
  /** The app can be killed after any durable step: nothing it does later reaches anything. */
  let killAt: ((step: string) => boolean) | undefined
  let left = Infinity,
    killed: string | null = null
  const alive = () => {
    if (killed !== null) throw new Error('The app is gone')
  }
  const uncommitted = new Set<IDBTransaction>()
  const step = (name: string) => {
    if (killed !== null || (!killAt?.(name) && (left === Infinity || --left > 0))) return
    killAt = undefined
    left = Infinity
    killed = name
    // What was not committed by now never will be.
    for (const one of uncommitted) one.abort()
    // Nobody is there to wait for its connections to stop.
    ui.runtimeStopLimitMs = 50
  }
  const save = app.saveLocalStorage.bind(app),
    load = app.loadLocalStorage.bind(app)
  /** A killed app goes on believing in its last writes, but none of them was made. */
  const lost = new Map<string, unknown>()
  app.loadLocalStorage = (key) => (lost.has(key) ? lost.get(key) : load(key))
  app.saveLocalStorage = (key, value) => {
    if (killed !== null) return void lost.set(key, structuredClone(value))
    const changed = JSON.stringify(load(key)) !== JSON.stringify(value)
    save(key, structuredClone(value))
    if (changed) step('saving ' + key)
  }
  for (const effect of ['write', 'writeBinary', 'append', 'rename', 'remove', 'mkdir'] as const) {
    const adapter = app.vault.adapter as unknown as Record<
      string,
      (...args: unknown[]) => Promise<unknown>
    >
    const original = adapter[effect]
    if (original)
      // The receiver matters: a write that holds its path calls the others through it.
      adapter[effect] = async function (...args) {
        alive()
        const answer = await original.apply(this, args)
        if (everyStep) {
          step(`${effect} ${args.filter((one) => typeof one === 'string').join(' to ')}`)
          alive()
        }
        return answer
      }
  }
  // A computer's disk is also changed past the adapter, through links and open files.
  if (desktop) {
    type Work = (...args: unknown[]) => Promise<unknown>
    const port = Reflect.get(app.vault.adapter, 'fsPromises') as Record<string, Work>
    const counted =
      (name: string, work: Work): Work =>
      async (...args) => {
        alive()
        const answer = await work(...args)
        if (everyStep) {
          step(name === 'link' ? `${name} to ${String(args[1])}` : name)
          alive()
        }
        return answer
      }
    for (const effect of ['link', 'rmdir']) port[effect] = counted(effect, port[effect].bind(port))
    const open = port.open.bind(port)
    port.open = async (...args) => {
      alive()
      const file = (await open(...args)) as Record<string, Work>
      for (const effect of ['write', 'truncate'])
        file[effect] = counted(`${effect} ${String(args[0])}`, file[effect].bind(file))
      return file
    }
  }
  // Observe each opened connection, so a timed-out fixture cannot intercept another vault.
  const observeTransactions = (factory: IDBFactory) => {
    const open = factory.open.bind(factory)
    factory.open = (...args) => {
      const request = open(...args)
      request.addEventListener('success', () => {
        const db = request.result
        const transact = db.transaction.bind(db)
        db.transaction = (...args) => {
          if (args[1] === 'readwrite') alive()
          const transaction = transact(...args)
          if (args[1] === 'readwrite' && db.name === DATABASE) {
            uncommitted.add(transaction)
            transaction.addEventListener('abort', () => uncommitted.delete(transaction))
            transaction.addEventListener('complete', () => {
              uncommitted.delete(transaction)
              step('committing what the connections saved')
            })
          } else if (everyStep && args[1] === 'readwrite')
            transaction.addEventListener('complete', () => step('committing to ' + db.name))
          return transaction
        }
      })
      return request
    }
  }
  observeTransactions(hostFactory)
  let storage = await openStorage()
  let registry = TokenConnectionRegistry.open(app)
  let unanswered: string | null = null
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    // An answer nobody retries: a killed app would otherwise wait between its attempts.
    if (killed !== null) return new Response(null, { status: 404 })
    const url = new URL(String(input))
    const response = await servers.get(url.origin)!.respond(url, init)
    if (url.pathname === unanswered) {
      unanswered = null
      throw new TypeError('The response was lost')
    }
    if (init?.method === 'DELETE' || (init?.method === 'POST' && !url.pathname.endsWith('/verify')))
      step('the server answered ' + url.pathname)
    alive()
    return response
  })
  const secrets = {
    get: (id: string) => keys.get(id) ?? null,
    set: (id: string, key: string) => void (killed === null && keys.set(id, key)),
    remove: (id: string) => void (killed === null && keys.delete(id)),
  }
  const open = () =>
    new TokenUi(registry, secrets, transport, {
      executables: new ExecutableReview(metadata),
      attachments: new AttachmentConsent(metadata),
      close: () => {},
    })
  let ui = open()
  const factory = new IDBFactory()
  observeTransactions(factory)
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
  const stopObserving = observeStores(factory, (store, ledger) => {
    if (afterLedgerRead) {
      const get = store.get.bind(store)
      store.get = async (path) => {
        const entry = await get(path)
        afterLedgerRead(ledger, path, entry)
        return entry
      }
    }
    const setMeta = store.setMeta.bind(store)
    store.setMeta = async (key, value) => {
      alive()
      await setMeta(key, value)
      if (everyStep && killAt && key.startsWith('pull-write:') && value !== null) {
        step('saving pull intent ' + value)
        alive()
      }
    }
    const commit = store.commitExternalPhase.bind(store)
    store.commitExternalPhase = async (batch) => {
      alive()
      if (dies === 'dead') throw new Error('The app is gone')
      const moment = dies?.(JSON.parse(batch.next) as ExternalDocument)
      if (moment) dies = 'dead'
      if (moment === 'before') throw new Error('The app is gone')
      await commit(rewrite ? { ...batch, next: rewrite(batch.next) } : batch)
      const gate = afterExternalPhase?.(batch)
      if (gate) await gate
      if (moment === 'after') throw new Error('The app is gone')
      const last = (JSON.parse(batch.next) as ExternalDocument).operations.at(-1)
      step(`recording ${last?.kind} ${last?.phase}`)
      alive()
    }
  })
  const running = (id: string) =>
    vi.waitFor(() => {
      if (!ui.runtimes.has(id))
        throw new Error(
          'Not running: ' + JSON.stringify(ui.activity.value[id]?.error ?? 'starting')
        )
    }, startupTimeout)
  return {
    app,
    get registry() {
      return registry
    },
    get ui() {
      return ui
    },
    factory,
    servers,
    /** The server handles the next request to this route, but its answer never arrives. */
    loseAnswer: (route: string) => {
      unanswered = route
    },
    /** Kill the app after this many more durable steps. */
    killAfter: (steps: number) => {
      left = steps
    },
    killAt: (matches: (step: string) => boolean) => {
      killAt = matches
    },
    /** The step after which the app was killed, if it was. */
    get killed() {
      return killed
    },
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
      if (killed === null) await host.close()
      else {
        await host.close().catch(() => {})
        for (const { host: owner, slot } of remembered())
          if (!initial.has(slot)) Reflect.deleteProperty(owner, slot)
      }
      if (killed === null) await storage?.flush()
      storage?.close()
      killed = null
      left = Infinity
      lost.clear()
      await meanwhile?.()
      dies = null
      rewrite = null
      ui.itemSets.uninstall()
      storage = await openStorage()
      registry = TokenConnectionRegistry.open(app)
      ui = open()
      host = makeHost()
      host.start()
    },
    withLedger: async <T>(id: string, work: (store: IndexedDbStateStore) => Promise<T>) => {
      const record = registry.records().find((one) => one.id === id)!
      const store = await openTokenLedger(factory, registry, record, () => {})
      try {
        return await work(store)
      } finally {
        store.close()
      }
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
      if (killed !== null) await host.close().catch(() => {})
      killed = null
      left = Infinity
      lost.clear()
      try {
        await host.close()
      } finally {
        storage?.close()
        stopObserving()
      }
    },
  }
}
