import { MOBILE_LARGE_SOURCE } from './mobileLargeFileGate'
import { INSTALL_BATCH, type InstallItem } from './nativeInstallBatch'
import { sha256 } from './external/hash'
import {
  type FileSystem,
  type FileInfo,
  type StateStore,
  type StateEntry,
  type ChunkSource,
} from '@abele/sync-sdk/core'
import { caseKey } from '@abele/sync-sdk/protocol'
import type { PathCoordinator } from './pathCoordinator'
import type { Projection } from './external/projection'
import { OffloadedHeadUnavailable, WAITING_KEY, waitingFiles } from './external/waitingPlacements'

export type ExternalDescription = Projection & { changed: boolean; available: boolean }
/** A file with no original here. `deleted`: its own server has deleted it since. */
type AbsentFile = FileInfo & { fileId?: string; sha?: string; deleted?: boolean }
/** Asked by a check of a file's content, with the content the asking ledger knows it by. */
export const OFFLOADED_CONTENT = Symbol.for('abele.sync.offloaded-content-v1')
export type TransferProgress = { done: number; total: number }

/** A transfer moved on, or anything else about a file changed. */
export type OffloadChange = 'progress' | 'changed'
/** A reader follows a transfer well enough at this pace; every chunk would be a redraw. */
const PROGRESS_INTERVAL_MS = 250
const PROVIDER_WAIT_MS = 5000
// The SDK watches streaming byte progress. This backstop is for opaque or
// unresponsive providers, and gives a buffered read time at 1 KiB/s.
const opaqueReadDeadline = (bytes: number) => 30_000 + Math.ceil(bytes / 1024) * 1000

async function providerWait<T>(
  work: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  deadline: number | null = PROVIDER_WAIT_MS
): Promise<T> {
  signal?.throwIfAborted()
  const attempt = new AbortController()
  const cancel = () => attempt.abort(signal?.reason)
  let reject!: (reason: unknown) => void
  const interrupted = new Promise<never>((_, fail) => {
    reject = fail
  })
  const aborted = () => reject(attempt.signal.reason)
  attempt.signal.addEventListener('abort', aborted, { once: true })
  signal?.addEventListener('abort', cancel, { once: true })
  const timer =
    deadline === null
      ? undefined
      : window.setTimeout(
          () => attempt.abort(new Error('File content source did not respond')),
          deadline
        )
  try {
    return await Promise.race([work(attempt.signal), interrupted])
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    attempt.signal.removeEventListener('abort', aborted)
  }
}

/** Brings a file back and says where it is, unless that is the path it was asked for. */
type Hydrate = (path: string, signal?: AbortSignal, requester?: string) => Promise<string | void>

type Provider = {
  space?: { endpoint: string; vaultId: string }
  ledger: StateStore
  assertOwned(): void
  includes(path: string): boolean
  available?(): boolean
  verify(head: StateEntry): Promise<void>
  download(head: StateEntry): Promise<Uint8Array>
  openVersion?(head: StateEntry, signal?: AbortSignal): Promise<ChunkSource>
  describe?(path: string): Promise<ExternalDescription | null>
  published?(fileId: string, path: string): Promise<void>
}
/** A shared view of journalled intentional absence. Sources remain independently authorized;
 * content is never selected by digest alone and network work never owns a placement lease. */
export class TokenOffloadCoordinator {
  private providers = new Map<string, Provider>()
  private absent = new Map<
    string,
    { files: AbsentFile[]; artifacts: string[]; deleted: AbsentFile[] }
  >()
  /** What a connection has news of its own about, so that no other ledger speaks for it there. */
  private known = new Map<string, Set<string>>()
  private readonly publicationTargets = new Map<string, Map<string, string>>()
  private hydration = new Map<string, Hydrate>()
  private inflight = new Map<string, Promise<string | void>>()
  private listeners = new Set<(change: OffloadChange) => void>()
  private pathListeners = new Map<string, Set<(change: OffloadChange) => void>>()
  private transfers = new Map<string, TransferProgress>()
  private announced = new Map<string, number>()
  private cancellations = new Map<string, () => void>()
  private descriptions = new Map<string, ExternalDescription>()
  rememberDescription(description: ExternalDescription): void {
    const key = caseKey(description.path)
    const same = JSON.stringify(this.descriptions.get(key)) === JSON.stringify(description)
    this.descriptions.set(key, { ...description })
    if (!same) this.changed([description.path])
  }
  cancellable(path: string, cancel: () => void): () => void {
    const key = caseKey(path)
    this.cancellations.set(key, cancel)
    return () => {
      if (this.cancellations.get(key) === cancel) this.cancellations.delete(key)
    }
  }
  cancel(path: string): void {
    this.cancellations.get(caseKey(path))?.()
  }
  /** With a path, only news about that file arrives; without one, news about any. */
  subscribe(listener: (change: OffloadChange) => void, path?: string): () => void {
    if (path === undefined) {
      this.listeners.add(listener)
      return () => this.listeners.delete(listener)
    }
    // A stub and its original are one file to whoever shows it.
    const key = caseKey(path.replace(/\.abele-ref$/i, ''))
    const known = this.pathListeners.get(key) ?? new Set()
    this.pathListeners.set(key, known.add(listener))
    return () => {
      known.delete(listener)
      if (!known.size && this.pathListeners.get(key) === known) this.pathListeners.delete(key)
    }
  }
  changed(paths?: readonly string[], change: OffloadChange = 'changed'): void {
    for (const listener of [...this.listeners]) listener(change)
    const concerned = paths
      ? [...new Set(paths.map(caseKey))].map((key) => this.pathListeners.get(key))
      : [...this.pathListeners.values()]
    for (const listeners of concerned)
      for (const listener of [...(listeners ?? [])]) listener(change)
  }
  transfer(path: string): TransferProgress | undefined {
    return this.transfers.get(caseKey(path))
  }
  progress(path: string, value?: TransferProgress): void {
    const key = caseKey(path)
    if (!value) {
      this.transfers.delete(key)
      this.announced.delete(key)
      this.changed([path])
      return
    }
    this.transfers.set(key, value)
    const now = performance.now(),
      last = this.announced.get(key)
    if (last !== undefined && value.done < value.total && now - last < PROGRESS_INTERVAL_MS) return
    this.announced.set(key, now)
    this.changed([path], 'progress')
  }
  async describe(path: string): Promise<ExternalDescription | null> {
    const providers = [...this.providers.values()].sort(
      (a, b) => Number(b.available?.() ?? true) - Number(a.available?.() ?? true)
    )
    for (const provider of providers) {
      if (provider.includes(path) && provider.describe) {
        try {
          provider.assertOwned()
        } catch {
          continue
        }
        const detail = await provider.describe(path)
        if (detail) {
          // Whoever asked is told by the answer; announcing it would only make them ask again.
          this.descriptions.set(caseKey(detail.path), { ...detail })
          return detail
        }
      }
    }
    const cached = this.descriptions.get(caseKey(path))
    return cached ? { ...cached, available: false } : null
  }
  constructor(readonly locks: PathCoordinator) {}
  /** Two connections may reach the same abandoned file; only one of them may take it over. Entered
   * from inside a connection's own queue and never the other way round. */
  private takingOver: Promise<unknown> = Promise.resolve()
  takeOver<T>(work: () => Promise<T>): Promise<T> {
    const next = this.takingOver.then(work)
    this.takingOver = next.catch(() => {})
    return next
  }
  /** Ledgers that hold files on the server while no connection of theirs is running. */
  unattended(): string[] {
    return [...this.absent].flatMap(([id, one]) =>
      one.files.length && !this.providers.has(id) ? [id] : []
    )
  }
  /** Another ledger answers for these files now. */
  release(id: string, files: AbsentFile[]): void {
    const known = this.absent.get(id)
    if (known) this.remember(id, files, known.artifacts, known.deleted)
  }
  /** Pool reset drains providers first. Keep the object held by registered UI handlers. */
  clearDrainedState(): void {
    if (this.providers.size || this.inflight.size)
      throw new Error('External file access must be drained before clearing state')
    this.absent.clear()
    this.known.clear()
    this.publicationTargets.clear()
    this.descriptions.clear()
    this.transfers.clear()
    this.announced.clear()
    this.cancellations.clear()
    this.hydration.clear()
    this.changed()
  }
  register(id: string, provider: Provider): () => void {
    this.providers.set(id, provider)
    return () => {
      if (this.providers.get(id) === provider) this.providers.delete(id)
      this.hydration.delete(id)
      this.changed()
    }
  }
  remember(id: string, files: AbsentFile[], artifacts: string[], deleted: AbsentFile[] = []): void {
    // A file that is offloaded again is this ledger's to speak for, whatever was heard before.
    const were = new Set(this.absent.get(id)?.files.map((file) => file.fileId))
    for (const { fileId } of files)
      if (fileId && !were.has(fileId)) for (const heard of this.known.values()) heard.delete(fileId)
    const row = (file: FileInfo) =>
      [caseKey(file.path), JSON.stringify([file.path, file.size, file.mtime])] as const
    const before = new Map(this.absent.get(id)?.files.map(row)),
      after = new Map(files.map(row))
    const first = !this.absent.has(id)
    this.absent.set(id, {
      files: structuredClone(files),
      artifacts: [...artifacts],
      deleted: deleted.map((file) => ({ ...file, deleted: true })),
    })
    const differing = [...new Set([...before.keys(), ...after.keys()])].filter(
      (key) => before.get(key) !== after.get(key)
    )
    for (const key of before.keys()) {
      const targets = this.publicationTargets.get(key)
      targets?.delete(id)
      if (!targets?.size) this.publicationTargets.delete(key)
    }
    for (const file of files) {
      if (!file.fileId) continue
      const key = caseKey(file.path)
      const targets = this.publicationTargets.get(key) ?? new Map<string, string>()
      targets.set(id, file.fileId)
      this.publicationTargets.set(key, targets)
    }
    if (first || differing.length) this.changed(first ? undefined : differing)
  }
  async published(path: string): Promise<void> {
    const targets = this.publicationTargets.get(caseKey(path))
    if (!targets) return
    await Promise.all(
      [...targets].map(([id, fileId]) => this.providers.get(id)?.published?.(fileId, path))
    )
  }
  hydrator(id: string, work: Hydrate): void {
    this.hydration.set(id, work)
  }
  originalPath(path: string): string {
    return (
      [...this.absent.values()]
        .flatMap((one) => one.files)
        .find((one) => caseKey(one.path + '.abele-ref') === caseKey(path))?.path ?? path
    )
  }
  isOffloaded(path: string): boolean {
    return [...this.absent.values()].some((one) =>
      one.files.some((file) => caseKey(file.path) === caseKey(path))
    )
  }
  /** A connection to one file or a group knows its paths only after its first sync, but the files
   * it offloaded itself were in its reach. Whether they still are, the server says each time. */
  private reaches(id: string, provider: Provider, path: string): boolean {
    return (
      provider.includes(path) ||
      !!this.absent.get(id)?.files.some((file) => caseKey(file.path) === caseKey(path))
    )
  }
  files(): FileInfo[] {
    const files = new Map<string, FileInfo>()
    for (const snapshot of this.absent.values())
      for (const file of snapshot.files) files.set(caseKey(file.path), { ...file })
    return [...files.values()]
  }
  async download(preferred: string, head: StateEntry): Promise<Uint8Array> {
    const candidates = [...this.providers].sort(
      ([a, first], [b, second]) =>
        Number(second.available?.() ?? true) - Number(first.available?.() ?? true) ||
        Number(b === preferred) - Number(a === preferred)
    )
    for (const [id, provider] of candidates) {
      try {
        provider.assertOwned()
        if (!this.reaches(id, provider, head.path)) continue
        const own = await provider.ledger.get(head.path)
        if (!own || own.sha !== head.sha || own.size !== head.size) continue
        await provider.verify(own)
        provider.assertOwned()
        const bytes = await provider.download(own)
        provider.assertOwned()
        if (bytes.length !== head.size || (await sha256(bytes)) !== head.sha) continue
        return bytes
      } catch {
        /* An independent authorized source may still be available. */
      }
    }
    throw new Error('File content is unavailable through the current connections')
  }
  async openVersion(
    preferred: string,
    head: StateEntry,
    signal?: AbortSignal,
    requester?: string,
    tried: ReadonlySet<string> = new Set()
  ): Promise<ChunkSource> {
    const space = this.providers.get(preferred)?.space
    const candidates = [...this.providers].sort(
      ([a, first], [b, second]) =>
        Number(second.available?.() ?? true) - Number(first.available?.() ?? true) ||
        Number(b === preferred) - Number(a === preferred) ||
        Number(b === requester) - Number(a === requester)
    )
    const attempted = new Set(tried)
    for (const [id, provider] of candidates) {
      if (attempted.has(id)) continue
      attempted.add(id)
      try {
        signal?.throwIfAborted()
        provider.assertOwned()
        if (
          requester &&
          (provider.available?.() === false ||
            !space ||
            provider.space?.endpoint !== space.endpoint ||
            provider.space?.vaultId !== space.vaultId)
        )
          continue
        if (!this.reaches(id, provider, head.path) || !provider.openVersion) continue
        const own = await provider.ledger.get(head.path)
        if (
          !own ||
          own.sha !== head.sha ||
          own.size !== head.size ||
          (requester && own.fileId !== head.fileId)
        )
          continue
        if (requester || signal)
          await providerWait(
            () => provider.verify(own),
            signal,
            requester ? PROVIDER_WAIT_MS : null
          )
        else await provider.verify(own)
        provider.assertOwned()
        const open = provider.openVersion.bind(provider)
        const source = requester
          ? await providerWait(
              async (attempt) => {
                const opened = await open(own, signal)
                if (attempt.aborted) {
                  await opened.close()
                  attempt.throwIfAborted()
                }
                return opened
              },
              signal,
              opaqueReadDeadline(head.size)
            )
          : await open(own, signal)
        try {
          provider.assertOwned()
          let done = 0
          let substitute: ChunkSource | undefined
          const gated = Reflect.get(source, MOBILE_LARGE_SOURCE)
          return Object.assign(
            {
              size: source.size,
              signal: source.signal,
              ...(source.stamp ? { stamp: source.stamp } : {}),
              read: async (offset: number, length: number, cancellation?: AbortSignal) => {
                if (substitute) return substitute.read(offset, length, cancellation)
                let bytes: Uint8Array
                try {
                  // A gated source starts the SDK's stall watch after it acquires
                  // the phone slot. A timer here would include that queue wait.
                  bytes =
                    requester && !gated
                      ? await providerWait(
                          (attempt) => source.read(offset, length, attempt),
                          cancellation ?? signal,
                          opaqueReadDeadline(length)
                        )
                      : await source.read(offset, length, cancellation)
                } catch (error) {
                  if (!requester) throw error
                  cancellation?.throwIfAborted()
                  signal?.throwIfAborted()
                  // Closing a stalled provider can itself wait for its outstanding response.
                  // Its read has been cancelled and has no access to the staging file.
                  void source.close().catch(() => {})
                  substitute = await this.openVersion(preferred, head, signal, requester, attempted)
                  return substitute.read(offset, length, cancellation)
                }
                done = Math.max(done, offset + bytes.length)
                this.progress(head.path, { done, total: head.size })
                return bytes
              },
              assertUnchanged: async () => {
                if (substitute) return substitute.assertUnchanged()
                await source.assertUnchanged()
                if (!requester) return
                signal?.throwIfAborted()
                provider.assertOwned()
                if (
                  this.providers.get(id) !== provider ||
                  provider.available?.() === false ||
                  !this.reaches(id, provider, head.path)
                )
                  throw new Error('File content source is no longer available')
                await providerWait(() => provider.verify(own), signal)
                provider.assertOwned()
              },
              close: async () => {
                if (substitute) return substitute.close()
                if (requester) await providerWait(() => source.close()).catch(() => {})
                else await source.close()
              },
            },
            { [MOBILE_LARGE_SOURCE]: gated }
          )
        } catch (error) {
          await source.close()
          throw error
        }
      } catch {
        signal?.throwIfAborted()
      }
    }
    throw new Error('File content is unavailable through the current connections')
  }
  async authorize(
    head: { path: string; sha: string; size: number; fileId?: string },
    { owner, signal }: { owner?: string; signal?: AbortSignal } = {}
  ): Promise<void> {
    const space = owner && this.providers.get(owner)?.space
    const candidates = [...this.providers].sort(
      ([, first], [, second]) =>
        Number(second.available?.() ?? true) - Number(first.available?.() ?? true)
    )
    for (const [id, provider] of candidates) {
      try {
        signal?.throwIfAborted()
        provider.assertOwned()
        if (
          owner &&
          (!space ||
            provider.available?.() === false ||
            provider.space?.endpoint !== space.endpoint ||
            provider.space?.vaultId !== space.vaultId)
        )
          continue
        const own = await provider.ledger.get(head.path)
        if (
          !this.reaches(id, provider, head.path) ||
          !own ||
          own.sha !== head.sha ||
          own.size !== head.size ||
          (owner && own.fileId !== head.fileId)
        )
          continue
        if (owner || signal)
          await providerWait(() => provider.verify(own), signal, owner ? PROVIDER_WAIT_MS : null)
        else await provider.verify(own)
        provider.assertOwned()
        return
      } catch {
        signal?.throwIfAborted()
        /* Other authorized sources are independent. */
      }
    }
    throw new Error('File content is unavailable through the current connections')
  }
  /** This source's absent files are settled as metadata by its representation client.
   * Other sources and parent placements still need the ordinary content preparation. */
  async prepareIncoming(
    owner: string,
    paths: readonly string[],
    physical?: Pick<FileSystem, 'stat'>,
    /** Whether a ledger's connection has left for good. What it holds cannot come back through
     * it, and what this connection could take over is its own by now. */
    left?: (id: string) => boolean,
    /** Files this connection's server has just deleted. */
    gone: readonly string[] = []
  ): Promise<void> {
    const known = this.known.get(owner) ?? new Set<string>()
    this.known.set(owner, known)
    for (const id of gone) known.add(id)
    for (const { deleted } of this.absent.values())
      for (const file of deleted)
        if (file.fileId && paths.some((path) => caseKey(path) === caseKey(file.path)))
          known.add(file.fileId)
    const absent = this.absent.get(owner)?.files ?? []
    await this.prepare(
      paths.filter((path) => !absent.some((file) => caseKey(file.path) === caseKey(path))),
      undefined,
      physical,
      left,
      new Set(gone),
      owner
    )
  }
  /** Which connections an exchange waits for. It keeps its own queue meanwhile, so two that wait
   * for each other would wait for ever: the later one gives way and tries again. */
  private readonly awaits = new Map<string, string>()
  private async awaiting<T>(owner: string | undefined, id: string, work: () => Promise<T>) {
    if (owner === undefined || owner === id) return work()
    for (let next: string | undefined = id; next !== undefined; next = this.awaits.get(next))
      if (next === owner)
        throw Object.assign(new Error('Another connection is bringing files back'), {
          code: 'EBUSY',
        })
    this.awaits.set(owner, id)
    try {
      return await work()
    } finally {
      this.awaits.delete(owner)
    }
  }
  /** Returns where the downloaded files are now: a rename elsewhere may have moved them. */
  async prepare(
    paths: readonly string[],
    signal?: AbortSignal,
    physical?: Pick<FileSystem, 'stat'>,
    left?: (id: string) => boolean,
    gone?: ReadonlySet<string>,
    owner?: string
  ): Promise<string[]> {
    const placed: string[] = []
    for (const [id, snapshot] of this.absent) {
      if (snapshot.files.length && left?.(id)) continue
      for (const file of snapshot.files)
        if (
          paths.some(
            (path) =>
              caseKey(path) === caseKey(file.path) ||
              caseKey(file.path).startsWith(caseKey(path) + '/')
          )
        ) {
          // A hydration collision can leave durable absence metadata beside a new local edit.
          // Preserve that recovery evidence, but let ordinary placement handle the real file.
          // Only a physically absent original needs materializing before incoming placement.
          if (physical && (await physical.stat(file.path))) continue
          // Nothing can bring back what the server no longer has.
          if (file.fileId && gone?.has(file.fileId)) continue
          const key = caseKey(file.path)
          // A file the server renamed is listed under both names; one download brings it back.
          if (!this.absent.get(id)?.files.some((one) => caseKey(one.path) === key)) continue
          const at = await this.awaiting(owner, id, async () => {
            let running = this.inflight.get(key)
            if (running === undefined) {
              const hydrate = this.hydration.get(id)
              if (!hydrate)
                throw new Error('File content is unavailable until its connection recovers')
              const canSwitch = owner && owner !== id && this.providers.get(id)?.space
              running = canSwitch
                ? hydrate(file.path, signal, owner)
                : signal
                  ? hydrate(file.path, signal)
                  : hydrate(file.path)
              this.inflight.set(key, running)
              void running
                .finally(() => {
                  if (this.inflight.get(key) === running) this.inflight.delete(key)
                })
                .catch(() => {})
            }
            return running
          }).catch(async (error: unknown) => {
            if (owner && file.fileId && error instanceof OffloadedHeadUnavailable) {
              const ledger = this.providers.get(id)?.ledger
              // The source is intentionally unplaced while another file holds its
              // destination. Let this feed apply the changes that free that place.
              if (ledger && waitingFiles(await ledger.getMeta?.(WAITING_KEY)).has(file.fileId)) {
                if (gone) return null
                // A byte read cannot treat a deferred original as present.
                throw Object.assign(
                  new Error('The offloaded move is still being placed', {
                    cause: error,
                  }),
                  { code: 'EBUSY' }
                )
              }
            }
            throw error
          })
          if (at === null) continue
          placed.push(typeof at === 'string' ? at : file.path)
        }
    }
    return placed
  }
  /** A placement may read a path it holds, when another connection offloaded the file a moment
   * ago. The download would wait for that very hold, so the reader lets go and tries again. */
  private async prepareRead(path: string, owner?: string): Promise<void> {
    if (this.isOffloaded(path) && this.locks.held(path))
      throw Object.assign(new Error('The file is being offloaded or brought back'), {
        code: 'EBUSY',
      })
    await this.prepare([path], undefined, undefined, undefined, undefined, owner)
  }
  fileSystem(
    fs: FileSystem,
    includes: (path: string) => boolean,
    owner?: string,
    /** Whether a file of another ledger means nothing to this connection: its own connection has
     * left for good, and this one never had it. */
    stale?: (id: string, file: AbsentFile) => Promise<boolean>
  ): FileSystem {
    const virtual = () =>
      [...this.absent]
        .filter(([id]) => id !== owner)
        .flatMap(([, one]) => one.files)
        .filter((one) => includes(one.path))
    const present = async (wanted: (file: FileInfo) => boolean) => {
      const files: FileInfo[] = []
      const own = owner && this.known.get(owner)
      for (const [id, one] of [...this.absent])
        if (id !== owner)
          for (const file of [...one.files, ...one.deleted])
            if (
              includes(file.path) &&
              wanted(file) &&
              !(own && file.fileId && own.has(file.fileId)) &&
              !(await stale?.(id, file))
            ) {
              const { size, mtime } = file
              files.push({ path: file.path, size, mtime })
            }
      return files
    }
    const artifact = (path: string) =>
      [...this.absent.values()].some((one) =>
        one.artifacts.some((item) => caseKey(item) === caseKey(path))
      )
    return new Proxy(fs, {
      get: (target, method) => {
        if (method === INSTALL_BATCH) {
          const install = Reflect.get(target, method)
          if (typeof install !== 'function') return install
          return (
            items: InstallItem[],
            work: (view: FileSystem, flush: () => Promise<void>) => Promise<unknown>
          ) => {
            const absent = new Set(virtual().map((file) => caseKey(file.path)))
            if (
              items.some(
                (item) =>
                  !includes(item.path) || artifact(item.path) || absent.has(caseKey(item.path))
              )
            )
              return Promise.resolve(undefined)
            return install.call(target, items, (view: FileSystem, flush: () => Promise<void>) =>
              work(this.fileSystem(view, includes, owner, stale), flush)
            )
          }
        }
        if (
          (method === 'listChildren' ||
            method === Symbol.for('abele.sync.inventory-children-v1')) &&
          Reflect.get(target, method)
        )
          return async (parent: string, path?: string) => {
            const children = (
              (await Reflect.get(target, method).call(target, parent, path)) as {
                path: string
                kind: 'file' | 'directory'
                identity?: string
              }[]
            ).filter((one) => !artifact(one.path))
            const seen = new Set(children.map((one) => caseKey(one.path)))
            for (const info of await present(
              (one) => one.path.slice(0, Math.max(0, one.path.lastIndexOf('/'))) === parent
            ))
              if (!seen.has(caseKey(info.path))) {
                seen.add(caseKey(info.path))
                children.push({ path: info.path, kind: 'file' })
              }
            return children
          }
        if (method === 'list')
          return async function* () {
            const seen = new Set<string>()
            for await (const info of target.list())
              if (!artifact(info.path)) {
                seen.add(caseKey(info.path))
                yield info
              }
            for (const info of await present((one) => !seen.has(caseKey(one.path))))
              if (!seen.has(caseKey(info.path))) {
                seen.add(caseKey(info.path))
                yield { ...info }
              }
          }
        // A content check needs no download when the file is away with exactly what was expected.
        if (method === OFFLOADED_CONTENT)
          return async (path: string, sha: string) => {
            if (artifact(path) || (await target.stat(path))) return null
            const away = virtual().find((one) => caseKey(one.path) === caseKey(path))
            return away?.sha === sha ? { size: away.size, sha } : null
          }
        if (method === 'stat')
          return async (path: string) =>
            artifact(path)
              ? null
              : ((await target.stat(path)) ??
                (await present((one) => caseKey(one.path) === caseKey(path)))[0] ??
                null)
        if (
          method === 'read' ||
          method === 'openRead' ||
          method === 'fingerprint' ||
          (method === 'fingerprintAfterAcceptance' &&
            typeof Reflect.get(target, method) === 'function')
        )
          return async (path: string, ...args: unknown[]) => {
            if (artifact(path)) throw new Error('Projection is not file content')
            if (!(await target.stat(path))) await this.prepareRead(path, owner)
            return Reflect.get(target, method).call(target, path, ...args)
          }
        const value = Reflect.get(target, method)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
}
const SHARED = Symbol.for('abele.sync.token-offloads-v1')
export function tokenOffloadsOf(vault: object, locks: PathCoordinator): TokenOffloadCoordinator {
  const host = vault as { [SHARED]?: TokenOffloadCoordinator }
  return (host[SHARED] ??= new TokenOffloadCoordinator(locks))
}
