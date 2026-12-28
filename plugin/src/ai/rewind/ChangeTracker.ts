/**
 * Invocation-owned file facades over the vault, adapter and file manager. A chat receives only
 * mutations issued through its facade, including native link updates. No async ambient owner
 * is installed, so concurrent chats and human edits cannot borrow each other's identity.
 * Nested layers share one tracker and suppress duplicate snapshots of the same path. The
 * root observes unowned mutations only to invalidate overlapping snapshots; it does not send
 * them to a chat. Configuration, trash and chat files are never recorded.
 */
import { Platform, type App, type TAbstractFile } from 'obsidian'
import { caseKey } from '@abele/sync-sdk/protocol'
import { guardTrashRevision, registerRevisionTrash } from '@/services/revisionTrash'
import { nanoid } from 'nanoid'
import { contentHash } from '../readGuard'
import { VaultFs, bytesHash, isTextPath } from './vaultFs'
import type { After, Before, Change } from './types'
import { checkedMutation } from './checkedMutation'
import {
  adapterEngineReceiver,
  adapterInstallationEpoch,
  adapterPathGate,
  folderMutations,
  hasAdapterPathGate,
  observeNativeMutations,
  setGatedAdapterMethod,
  UNGATED_ADAPTER,
  TRACKER_ORIGINAL,
  ungatedAdapterMethod,
} from '@/sync/vaultPathLinks'

/** Where an operation's changes go: a chat's log, which also keeps the copies of binaries. */
export interface Recording {
  record(op: string, changes: Change[], blobs: Map<string, ArrayBuffer>): void
  /** Whether an operation starting now is this recording's; asked once, before it runs. What a
   * move that was accepted goes on to write belongs with it and is not asked about. */
  accepts?(): boolean
}

/** Opportunistic binary snapshots above this are not copied; explicit prepared writes retain theirs. */
export const MAX_BLOB_BYTES = 20 * 1024 * 1024

interface Spec {
  /** Paths the operation writes, creates or removes. */
  paths: string[]
  /** A move, whose source is kept by where it went rather than by a copy. */
  move?: { from: string; to: string }
  /** Removes whatever is at these paths: a folder's files are captured with it. */
  removes?: boolean
  /** Folder creation affects the entry itself, including when its parent already exists. */
  exact?: boolean
  issued?: unknown
  process?: boolean
}

interface IssuedWrite {
  bytes: string
  text?: string
  withoutBom?: string
}

interface InFlight {
  issued: IssuedWrite[] | null
}

interface MutationPaths {
  paths: readonly string[]
  exact?: boolean
}

function overlaps(left: MutationPaths, right: MutationPaths): boolean {
  return left.paths.some((a) =>
    right.paths.some(
      (b) =>
        a &&
        b &&
        (a === b ||
          (!right.exact && a.startsWith(`${b}/`)) ||
          (!left.exact && b.startsWith(`${a}/`)))
    )
  )
}

interface PreparedBinary {
  path: string
  before: Before
  blobs: Map<string, ArrayBuffer>
  didWrite: () => boolean
}

type AnyFn = (...args: unknown[]) => unknown

const pathOf = (file: unknown): string =>
  typeof file === 'string' ? file : ((file as TAbstractFile | null)?.path ?? '')

// A conservative overlap key may refuse an ambiguous alias, but never probes the vault.
const overlapKey = (path: string): string => {
  const folded = caseKey(path)
  return Platform.isWin ? folded.replace(/[. ]+(?=\/|$)/g, '') : folded
}

const wholeWrite = (args: unknown[]): Spec => ({ paths: [pathOf(args[0])], issued: args[1] })
const processWrite = (args: unknown[]): Spec => ({ paths: [pathOf(args[0])], process: true })

function issuedWrite(path: string, value: unknown): IssuedWrite | undefined {
  const data = typeof value === 'string' ? new TextEncoder().encode(value).buffer : value
  if (!(data instanceof ArrayBuffer)) return undefined
  const bytes = bytesHash(data)
  if (!isTextPath(path)) return { bytes }
  // The text reader can hide an initial BOM. The byte comparison still checks it,
  // along with the exact line endings, independently of the text fingerprint.
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(data)
  return {
    bytes,
    text: contentHash(text),
    ...(text.startsWith('\uFEFF') ? { withoutBom: contentHash(text.slice(1)) } : {}),
  }
}

const VAULT_OPS: Record<string, (args: unknown[]) => Spec> = {
  create: wholeWrite,
  createBinary: wholeWrite,
  createFolder: (a) => ({ paths: [pathOf(a[0])], exact: true }),
  modify: wholeWrite,
  modifyBinary: wholeWrite,
  append: (a) => ({ paths: [pathOf(a[0])] }),
  appendBinary: (a) => ({ paths: [pathOf(a[0])] }),
  process: processWrite,
  delete: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  trash: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  rename: (a) => ({ paths: [], move: { from: pathOf(a[0]), to: pathOf(a[1]) } }),
  copy: (a) => ({ paths: [pathOf(a[1])] }),
}

const ADAPTER_OPS: Record<string, (args: unknown[]) => Spec> = {
  write: wholeWrite,
  writeBinary: wholeWrite,
  append: (a) => ({ paths: [pathOf(a[0])] }),
  appendBinary: (a) => ({ paths: [pathOf(a[0])] }),
  process: processWrite,
  mkdir: (a) => ({ paths: [pathOf(a[0])], exact: true }),
  remove: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  rmdir: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  trashSystem: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  trashLocal: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  rename: (a) => ({ paths: [], move: { from: pathOf(a[0]), to: pathOf(a[1]) } }),
  copy: (a) => ({ paths: [pathOf(a[1])] }),
}

const FILE_MANAGER_OPS: Record<string, (args: unknown[]) => Spec> = {
  renameFile: (a) => ({ paths: [], move: { from: pathOf(a[0]), to: pathOf(a[1]) } }),
  trashFile: (a) => ({ paths: [pathOf(a[0])], removes: true }),
  processFrontMatter: (a) => ({ paths: [pathOf(a[0])] }),
}

const afterOf = (before: Before): After =>
  before.t === 'missing' ? null : before.t === 'folder' ? 'folder' : before.hash

export class ChangeTracker {
  private static instance: ChangeTracker | null = null
  private static readonly scopes = new WeakMap<App, ChangeTracker>()
  private static readonly originals = new WeakMap<AnyFn, AnyFn>()
  private readonly active = new Set<MutationPaths & { uncertain: boolean }>()
  private readonly unowned = new Set<MutationPaths>()
  private ownerRoot: ChangeTracker = this
  private checks: Map<string, After> | null = null
  private emptyFolders = new Set<string>()

  checkedApp(expected: Map<string, After>, emptyFolders = new Set<string>()): App {
    const scope = this.scope({ record: () => {} })
    const tracker = ChangeTracker.scopes.get(scope.app)!
    tracker.recordings.clear()
    tracker.checks = expected
    tracker.emptyFolders = emptyFolders
    return scope.app
  }

  /** An invocation owns its file facade; no ambient async "current chat" is involved. */
  scope(recording: Recording): { app: App; close: () => void } {
    // The facade can outlive a sync connection. Capture the lifetime entries now
    // so enabling sync later never leaves the facade outside its observation or gate.
    adapterInstallationEpoch(this.app.vault.adapter)
    adapterPathGate(this.app.vault.adapter)
    folderMutations(this.app.vault)
    const app = Object.create(this.app) as App
    const tracker = new ChangeTracker(this.app)
    tracker.ownerRoot = this.ownerRoot
    const layer = (
      source: object,
      ops: Record<string, (args: unknown[]) => Spec>,
      name: string
    ) => {
      const facade = Object.create(source) as Record<string, unknown>
      // Non-writing methods stay bound to the real host (including native private state).
      tracker.wrap(facade, ops, name)
      return facade
    }
    app.vault = layer(this.app.vault, VAULT_OPS, 'vault') as unknown as App['vault']
    app.vault.adapter = layer(
      this.app.vault.adapter,
      ADAPTER_OPS,
      'adapter'
    ) as unknown as App['vault']['adapter']
    app.fileManager = layer(
      this.app.fileManager,
      FILE_MANAGER_OPS,
      'fileManager'
    ) as unknown as App['fileManager']
    const bindHost = (target: object) =>
      Object.defineProperties(Object.create(target), {
        app: { value: app },
        vault: { value: app.vault },
      })
    Object.defineProperties(app.fileManager, {
      app: { value: app },
      vault: { value: app.vault },
    })
    // Native rename rewrites links through MetadataCache, not FileManager's vault field.
    // Keep its shared indexes, but route those writes (including Canvas links) through the owner.
    app.metadataCache = bindHost(this.app.metadataCache)
    const cache = this.app.metadataCache as unknown as { linkUpdaters?: Record<string, object> }
    if (cache.linkUpdaters)
      Object.defineProperty(app.metadataCache, 'linkUpdaters', {
        value: Object.fromEntries(
          Object.entries(cache.linkUpdaters).map(([key, updater]) => [key, bindHost(updater)])
        ),
      })
    ChangeTracker.scopes.set(app, tracker)
    const close = tracker.open(recording)
    return { app, close }
  }

  private readonly fs: VaultFs
  private readonly recordings = new Map<Recording, number>()
  private readonly inFlight = new Map<string, InFlight>()
  /** Moves under way, each with the recordings that took it. */
  private readonly moving = new Set<Recording[]>()
  private readonly restores: (() => void)[] = []
  private muted = 0

  private constructor(private readonly app: App) {
    this.fs = new VaultFs(app)
  }

  /** Wraps the app's file layers. Once per app; a second call returns the first tracker. */
  static install(app: App): ChangeTracker {
    if (ChangeTracker.instance?.app === app) return ChangeTracker.instance
    ChangeTracker.instance?.uninstall()
    const tracker = new ChangeTracker(app)
    tracker.wrap(app.vault as unknown as Record<string, unknown>, VAULT_OPS, 'vault')
    tracker.wrap(app.vault.adapter as unknown as Record<string, unknown>, ADAPTER_OPS, 'adapter')
    tracker.wrap(
      app.fileManager as unknown as Record<string, unknown>,
      FILE_MANAGER_OPS,
      'fileManager'
    )
    tracker.restores.push(registerRevisionTrash(app.vault.adapter))
    tracker.restores.push(
      observeNativeMutations(app.vault.adapter, (paths, exact) =>
        tracker.beginUnowned(paths, exact)
      )
    )
    ChangeTracker.instance = tracker
    return tracker
  }

  static aliasApp(app: App, alias: App): void {
    const tracker = ChangeTracker.get(app)
    if (tracker) ChangeTracker.scopes.set(alias, tracker)
  }

  static get(app?: App): ChangeTracker | null {
    return (
      (app && ChangeTracker.scopes.get(app)) ??
      (app && ChangeTracker.instance?.app !== app ? null : ChangeTracker.instance)
    )
  }

  /** Keep an edit's original bytes before its final check, without another snapshot read later. */
  prepareBinaryWrite(
    path: string,
    data: Uint8Array,
    didWrite: () => boolean
  ): <T>(run: () => Promise<T>) => Promise<T> {
    if (this.muted > 0 || !this.recordings.size || this.excluded(path)) return (run) => run()
    const copy = data.slice().buffer as ArrayBuffer
    const hash = bytesHash(copy)
    const prepared: PreparedBinary = {
      path,
      before: { t: 'binary', hash, size: copy.byteLength, blob: hash },
      blobs: new Map([[hash, copy]]),
      didWrite,
    }
    // Explicitly prepared edits retain their snapshot even above the generic opportunistic cap.
    return (run) => this.around('vault.modifyBinary', { paths: [path] }, run, prepared)
  }

  /**
   * A create-only operation has a known-missing before-state: never snapshot a collision.
   * Validate inside the prepared operation, after tracker preparation and immediately before
   * issuance. The public vault call is nested/suppressed normally; the invocation's recording
   * receives successful changes. Validation also runs while tracking is inactive or muted.
   */
  prepareCreate(
    path: string,
    kind: 'binary' | 'folder',
    validate: () => void
  ): <T>(run: () => Promise<T>) => Promise<T> {
    const prepared: PreparedBinary = {
      path,
      before: { t: 'missing' },
      blobs: new Map(),
      didWrite: () => false,
    }
    return (run) =>
      this.around(
        kind === 'binary' ? 'vault.createBinary' : 'vault.createFolder',
        { paths: [path] },
        () => {
          validate()
          return run()
        },
        prepared
      )
  }

  /** Puts every wrapped method back as it was. */
  uninstall(): void {
    for (const restore of this.restores.splice(0).reverse()) restore()
    if (ChangeTracker.instance === this) ChangeTracker.instance = null
  }

  /** Starts sending changes to `recording`; the function returned stops it. */
  open(recording: Recording): () => void {
    this.recordings.set(recording, (this.recordings.get(recording) ?? 0) + 1)
    let closed = false
    return () => {
      if (closed) return
      closed = true
      const left = (this.recordings.get(recording) ?? 1) - 1
      if (left > 0) this.recordings.set(recording, left)
      else this.recordings.delete(recording)
    }
  }

  /** Runs `fn` with nothing recorded — a restore's own writes are not the agent's. */
  async mute<T>(fn: () => Promise<T>): Promise<T> {
    this.muted++
    try {
      return await fn()
    } finally {
      this.muted--
    }
  }

  private wrap(
    target: Record<string, unknown> | undefined,
    ops: Record<string, (args: unknown[]) => Spec>,
    layer: string
  ): void {
    if (!target) return
    for (const [name, spec] of Object.entries(ops)) {
      const original = target[name]
      if (typeof original !== 'function') continue
      const own = Object.prototype.hasOwnProperty.call(target, name)
      const raw: AnyFn =
        ChangeTracker.originals.get(original as AnyFn) ??
        Reflect.get(original, TRACKER_ORIGINAL) ??
        (original as AnyFn)
      const bound = raw.bind(target)
      const wrap =
        (bound: AnyFn) =>
        (...args: unknown[]) =>
          this.around(`${layer}.${name}`, spec(args), () => {
            const mutate = () => Promise.resolve(bound(...args))
            if (layer === 'adapter' && this.checks) {
              const operation = spec(args)
              return checkedMutation(
                this.app.vault.adapter,
                this.checks,
                [
                  ...operation.paths,
                  ...(operation.move ? [operation.move.from, operation.move.to] : []),
                ],
                this.emptyFolders,
                mutate
              )
            }
            return layer === 'adapter' && (name === 'trashLocal' || name === 'trashSystem')
              ? guardTrashRevision(target, pathOf(args[0]), mutate)
              : mutate()
          })
      // A checked chat append carries its leased adapter on the vault receiver.
      // Binding it back to the host would queue the write behind its own lease.
      const wrapped =
        layer === 'vault' && (name === 'append' || name === 'appendBinary')
          ? function (this: object | undefined, ...args: unknown[]) {
              return wrap(raw.bind(this ?? target))(...args)
            }
          : wrap(bound)
      if (layer === 'adapter')
        Reflect.set(
          wrapped,
          UNGATED_ADAPTER,
          wrap((...args) => ungatedAdapterMethod(raw).apply(adapterEngineReceiver(target), args))
        )
      ChangeTracker.originals.set(wrapped, raw)
      if (
        layer === 'adapter' ||
        (layer === 'vault' && ['delete', 'trash', 'rename'].includes(name))
      )
        Reflect.set(wrapped, TRACKER_ORIGINAL, raw)
      if (layer === 'adapter') setGatedAdapterMethod(target, name, wrapped)
      else target[name] = wrapped
      const installed = target[name]
      this.restores.push(() => {
        const current = target[name]
        if (current !== installed) {
          // A cooperating observer installed later supplies its entry without
          // this tracker. Keep that layer rather than restoring the old host method.
          const entry = typeof current === 'function' && Reflect.get(current, TRACKER_ORIGINAL)
          if (typeof entry !== 'function') return
          if (layer === 'adapter') setGatedAdapterMethod(target, name, entry)
          else target[name] = entry
          return
        }
        if (layer === 'adapter' && (own || hasAdapterPathGate(target)))
          setGatedAdapterMethod(target, name, original)
        else if (own) target[name] = original
        else delete target[name]
      })
    }
  }

  private excluded(path: string): boolean {
    if (!path) return true
    const config = this.app.vault.configDir
    return (
      path === config ||
      path.startsWith(`${config}/`) ||
      path === '.trash' ||
      path.startsWith('.trash/') ||
      path.endsWith('.abchat')
    )
  }

  private beginUnowned(paths: readonly string[], exact?: boolean): () => void {
    const root = this.ownerRoot
    const mutation = { paths: paths.map(overlapKey).filter(Boolean), exact }
    if (!mutation.paths.length) return () => {}
    for (const other of root.active) if (overlaps(mutation, other)) other.uncertain = true
    root.unowned.add(mutation)
    return () => root.unowned.delete(mutation)
  }

  private async runUnowned<T>(
    paths: readonly string[],
    exact: boolean | undefined,
    run: () => Promise<T>
  ): Promise<T> {
    const end = this.beginUnowned(paths, exact)
    try {
      return await run()
    } finally {
      end()
    }
  }

  private async around<T>(
    op: string,
    spec: Spec,
    run: () => Promise<T>,
    prepared?: PreparedBinary
  ): Promise<T> {
    const move = spec.move
    const touched = [...spec.paths, ...(move ? [move.from, move.to] : [])]
    const excludedMove = move && (this.excluded(move.from) || this.excluded(move.to))
    if (excludedMove || this.muted > 0 || this.recordings.size === 0) {
      return this.runUnowned(touched, spec.exact, run)
    }

    const direct = spec.paths.filter((p) => !this.excluded(p))
    const mine = [...direct, ...(move ? [move.from, move.to] : [])].filter(
      (p) => !this.inFlight.has(p)
    )
    const issuedPath = spec.paths[0]
    if (!mine.length) {
      const flight = this.inFlight.get(issuedPath)
      return flight ? this.withIssuedWrite(spec, flight, run) : run()
    }
    // A move goes on to rewrite the links in other notes. Those writes are part of it even when a
    // stop came between them, or taking the move back would leave every link behind.
    const recordings = [...this.recordings.keys()].filter(
      (r) => (r.accepts?.() ?? true) || [...this.moving].some((taken) => taken.includes(r))
    )
    if (!recordings.length) {
      // The invocation was refused at admission. Its nested calls must not
      // acquire an owner if the recording starts accepting again meanwhile.
      for (const path of mine) this.inFlight.set(path, { issued: null })
      try {
        return await this.runUnowned(mine, spec.exact, run)
      } finally {
        for (const path of mine) this.inFlight.delete(path)
      }
    }
    if (op === 'fileManager.renameFile') this.moving.add(recordings)
    const root = this.ownerRoot
    const active = {
      paths: mine.map(overlapKey),
      exact: spec.exact,
      uncertain: false,
    }
    for (const other of root.active) {
      if (!overlaps(active, other)) continue
      other.uncertain = true
      active.uncertain = true
    }
    if (!active.uncertain)
      for (const other of root.unowned) {
        if (!overlaps(active, other)) continue
        active.uncertain = true
        break
      }
    root.active.add(active)
    for (const p of mine) this.inFlight.set(p, { issued: [] })
    try {
      const blobs = new Map<string, ArrayBuffer>()
      const befores = new Map<string, Before>()
      try {
        if (move && mine.includes(move.from)) {
          befores.set(move.from, await this.capture(move.from, blobs, move.to))
        }
        if (move && mine.includes(move.to)) befores.set(move.to, await this.capture(move.to, blobs))
        for (const path of direct) {
          if (!mine.includes(path)) continue
          if (prepared?.path === path) {
            befores.set(path, prepared.before)
            for (const [hash, data] of prepared.blobs) blobs.set(hash, data)
          } else befores.set(path, await this.capture(path, blobs))
          if (spec.removes && (await this.fs.kind(path)) === 'folder') {
            for (const inner of await this.fs.filesUnder(path)) {
              if (!this.excluded(inner) && !befores.has(inner)) {
                befores.set(inner, await this.capture(inner, blobs))
              }
            }
          }
        }
      } catch (err) {
        // Recording must never stop the write it is watching.
        console.warn('[Abele] Rewind could not read a file before it changed', err)
        return run()
      }

      let completed = false
      try {
        const flight = mine.includes(issuedPath) ? this.inFlight.get(issuedPath) : undefined
        // A prepared snapshot gets its proof from the nested write that issues the bytes.
        const result = await (flight && !prepared ? this.withIssuedWrite(spec, flight, run) : run())
        completed = true
        return result
      } finally {
        // A post-write conflict must still leave the original bytes available for rewind.
        if (completed || prepared?.didWrite()) {
          const changes: Change[] = []
          for (const [path, before] of befores) {
            const after = await this.fingerprint(path).catch((): After => null)
            const issued = this.inFlight.get(path)?.issued
            const different = issued?.length && !(await this.matchesIssued(path, after, issued))
            if (after !== afterOf(before) || different)
              changes.push({
                path,
                before,
                after,
                ...(active.uncertain || different || !completed || (spec.removes && after !== null)
                  ? { uncertain: true }
                  : {}),
              })
          }
          if (changes.length)
            for (const recording of recordings) recording.record(op, changes, blobs)
        }
      }
    } finally {
      this.moving.delete(recordings)
      root.active.delete(active)
      for (const p of mine) this.inFlight.delete(p)
    }
  }

  private async withIssuedWrite<T>(
    spec: Spec,
    flight: InFlight,
    run: () => Promise<T>
  ): Promise<T> {
    if (!flight.issued) return run()
    const remember = (value: unknown) => {
      const issued = issuedWrite(spec.paths[0], value)
      if (issued) flight.issued?.push(issued)
      else flight.issued = null
    }
    if (!spec.process) remember(spec.issued)
    const result = await run()
    if (spec.process) remember(result)
    return result
  }

  private async matchesIssued(path: string, after: After, issued: IssuedWrite[]): Promise<boolean> {
    if (!isTextPath(path)) return issued.some(({ bytes }) => after === bytes)
    const candidates = issued.filter(
      ({ text, withoutBom }) => after === text || after === withoutBom
    )
    if (!candidates.length) return false
    return this.fs.readBinary(path).then(
      (data) => {
        const hash = bytesHash(data)
        return candidates.some(({ bytes }) => hash === bytes)
      },
      () => false
    )
  }

  /** The path as it is, kept well enough to be put back. */
  private async capture(
    path: string,
    blobs: Map<string, ArrayBuffer>,
    movedTo?: string
  ): Promise<Before> {
    const kind = await this.fs.kind(path)
    if (kind === null) return { t: 'missing' }
    if (kind === 'folder') return movedTo ? { t: 'folder', movedTo } : { t: 'folder' }
    if (isTextPath(path)) {
      const text = await this.fs.readText(path)
      return { t: 'text', hash: contentHash(text), text, ...(movedTo ? { movedTo } : {}) }
    }
    const data = await this.fs.readBinary(path)
    const hash = bytesHash(data)
    // A binary that is only moved comes back by moving it back; no copy is needed for that.
    const keep = !movedTo && data.byteLength <= MAX_BLOB_BYTES
    if (keep) blobs.set(hash, data)
    return {
      t: 'binary',
      hash,
      size: data.byteLength,
      ...(keep ? { blob: hash } : {}),
      ...(movedTo ? { movedTo } : {}),
    }
  }

  private async fingerprint(path: string): Promise<After> {
    const kind = await this.fs.kind(path)
    if (kind === null) return null
    if (kind === 'folder') return 'folder'
    if (isTextPath(path)) return contentHash(await this.fs.readText(path))
    return bytesHash(await this.fs.readBinary(path))
  }

  /** A fresh id for an entry. */
  static entryId(): string {
    return nanoid(10)
  }
}
