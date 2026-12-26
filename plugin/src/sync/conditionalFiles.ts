import { EngineError, MAX_CHUNK_BYTES, sha256 } from '@abele/sync-sdk/core'
import { waitForSyncRead } from './syncTaskBudget'
import { RETENTION_MS, MemoryRetention, type RetentionIndex } from './retentionIndex'
import { fitGeneratedName } from '@abele/sync-sdk/protocol'

export const CONDITIONAL_RETENTION_MS = RETENTION_MS
export const CONDITIONAL_RETENTION_BYTES = 512 * 1024 * 1024
export const CONDITIONAL_MIN_AGE_MS = 24 * 60 * 60 * 1000
const RETAINED_RECORD_OVERHEAD = 16 * 1024

/** Structurally matches the next SDK's host port while the current SDK remains pinned. */
export interface FileVersion {
  identity?: string
  size: number
  mtime: number
  sha: string
}
export interface ConditionalFileOperation {
  path: string
  expected: FileVersion | null
  effect:
    | { kind: 'remove'; retainAt?: string }
    | { kind: 'move'; to: string }
    | { kind: 'write'; bytes: Uint8Array; mtime: number; receipt?: string }
    | { kind: 'install'; stageId: string }
}
interface Intent {
  checked?: boolean
  unverifiedVictim?: boolean
  incoming?: { size: number; sha: string }
  receipt?: boolean
  path: string
  expected: FileVersion | null
  destination: string
  data: string
  kind: ConditionalFileOperation['effect']['kind']
}
/** The most a checked replacement hashes while the file is out of its place. */
const LEASED_HASH_MAX_BYTES = 8 * 1024 * 1024
interface CheckedLease {
  (): void
  check?(): void
  wait?<T>(work: Promise<T>): Promise<T>
}
export interface ConditionalFileHost {
  fileIdentity?(path: string): Promise<string | null>
  withMutationCheck?(check: () => void): ConditionalFileHost
  checked?: {
    maxBytes: number
    wait(path: string): Promise<void>
    acquire(paths: string[]): Promise<CheckedLease>
    publicationCheck(path: string, capturedAt?: string): () => boolean
  }
  retention?: RetentionIndex
  /** Exact host-owned control records, never public files or retained payloads. */
  replaceableMetadata?(path: string): boolean
  root: string
  active: Set<string>
  check(): void
  validate(path: string, recovery?: boolean): void
  stat(path: string): Promise<{ type: string; size: number; mtime: number; ctime?: number } | null>
  retirementStat?(
    path: string
  ): Promise<{ type: string; size: number; mtime: number; ctime?: number } | null>
  fingerprint(path: string, signal?: AbortSignal): Promise<FileVersion>
  /** False when only a whole read could hash a large file, which `fingerprint` refuses. */
  readsInChunks?(): Promise<boolean>
  create(path: string, bytes: Uint8Array, mtime: number): Promise<void>
  read(path: string): Promise<Uint8Array>
  mkdir(path: string): Promise<void>
  list(path: string): Promise<{ files: string[]; folders: string[] }>
  capture(from: string, to: string): Promise<void>
  install(from: string, to: string): Promise<void>
  restoreDirectory?(from: string, to: string): Promise<void>
  flush(path: string, parentsOnly?: boolean): Promise<void>
  /** Native content barrier, without publishing any directory entry. */
  flushContents?(path: string): Promise<void>
  resumeNamespace?(paths: readonly string[]): void
  sameObject?(a: string, b: string): Promise<boolean>
  stage(
    id: string
  ): Promise<{ path: string; target: string; sealed: { size: number; sha: string } }>
  changed(paths: string[], known?: 'file' | null): void
  remove(path: string): Promise<void>
  rmdir?(path: string): Promise<void>
}
const idOf = (id: string) => {
  if (!/^[a-zA-Z0-9-]{1,128}$/.test(id))
    throw new EngineError('protocol', 'invalid installation receipt')
  return id
}
/** Sync records a date before 1970 as 0, so every comparison must read the disk that way.
 * Two such dates compare equal: a match at 0 never proves that the bytes are unchanged. */
export const wireMtime = (mtime: number) => Math.max(0, Math.round(mtime))
const missing = (error: unknown) =>
  (error as { code?: string })?.code === 'ENOENT' ||
  /^ENOENT\b/.test((error as { message?: string })?.message ?? '')

const operationRevisions = new WeakMap<Set<string>, { value: number; review: number }>()
/** A listing interrupted by a local effect is retried before any entries are published. */
export class ScanInterrupted extends Error {}
export class ConditionalEntryActive extends Error {
  constructor(readonly receipt: string) {
    super('conditional entry is active; retry cleanup later')
  }
}
function revisionOf(active: Set<string>): { value: number; review: number } {
  let revision = operationRevisions.get(active)
  if (!revision) operationRevisions.set(active, (revision = { value: 0, review: 0 }))
  return revision
}

/** Every continuation must revalidate its lease before starting another host effect. */
function leasedHost(
  host: ConditionalFileHost,
  current: () => CheckedLease | undefined,
  pending?: Map<Promise<unknown>, string>
): ConditionalFileHost {
  const checked = host.withMutationCheck?.(() => current()?.check?.()) ?? host
  return new Proxy(checked, {
    get(target, key) {
      const value = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        const lease = current()
        lease?.check?.()
        const result = value.apply(target, args)
        if (result && typeof result.then === 'function') {
          if (lease && pending) {
            const work = Promise.resolve(result)
            pending.set(work, String(key))
            void work.then(
              () => pending.delete(work),
              () => pending.delete(work)
            )
          }
          return (lease?.wait ? lease.wait(Promise.resolve(result)) : result).then(
            (answer: unknown) => {
              lease?.check?.()
              return answer
            }
          )
        }
        lease?.check?.()
        return result
      }
    },
  })
}

/** Quarantine is retained evidence, never disposable staging or an equality receipt. */
export class ConditionalFiles {
  // In-process proof only. Recovery always re-establishes content durability.
  private readonly durableIntents = new Set<string>()
  /** Identity and date stand in for the content of a dated file. A file recorded at 0 is
   * read instead, so the answer can carry other bytes than expected: callers compare it. */
  private async pairedVersion(
    path: string,
    expected: FileVersion | null
  ): Promise<FileVersion | null> {
    if (!expected?.identity || !this.host.fileIdentity) return null
    const info = await this.host.stat(path)
    if (
      info?.type !== 'file' ||
      info.size !== expected.size ||
      wireMtime(info.mtime) !== wireMtime(expected.mtime)
    )
      return null
    let have = expected
    if (wireMtime(info.mtime) === 0)
      try {
        have = await this.host.fingerprint(path)
      } catch (error) {
        // Bytes that changed or cannot be verified are not proved to be this version.
        if (error instanceof EngineError && error.code === 'conflict' && !error.cause) return null
        throw error
      }
    return (await this.host.fileIdentity(path)) === expected.identity ? have : null
  }
  private readonly lateRepairs = new Set<Promise<void>>()
  private reviewsInspected?: number
  private readonly fallback = new MemoryRetention()
  private migration?: { paths: string[]; at: number }
  private softWarning = false
  private get index(): RetentionIndex {
    return this.host.retention ?? this.fallback
  }
  constructor(
    private readonly host: ConditionalFileHost,
    private readonly retentionBytes = CONDITIONAL_RETENTION_BYTES
  ) {}
  assertSettled(previous?: number): number {
    const revision = revisionOf(this.host.active).value
    if (this.host.active.size || (previous !== undefined && previous !== revision))
      throw new ScanInterrupted('scan held while conditional file effects are in flight')
    return revision
  }
  async waitSettled(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    while (this.host.active.size)
      await waitForSyncRead(
        new Promise<void>((resolve) => {
          if (typeof window !== 'undefined') window.setTimeout(resolve, 10)
          else self.setTimeout(resolve, 10)
        }),
        signal
      )
    signal?.throwIfAborted()
  }
  async waitInactive(receipt: string): Promise<void> {
    const key = this.host.root + '/' + idOf(receipt)
    while (this.host.active.has(key))
      await new Promise<void>((resolve) => {
        if (typeof window !== 'undefined') window.setTimeout(resolve, 10)
        else self.setTimeout(resolve, 10)
      })
  }
  private async record(path: string, value: unknown) {
    await this.host.create(path, new TextEncoder().encode(JSON.stringify(value)), 0)
    await this.host.flush(path)
    if (path.endsWith('/intent.json')) this.durableIntents.add(path)
  }
  private async flushMove(from: string, to: string, durableControl = false): Promise<void> {
    const h = this.host
    if (!h.flushContents) {
      await h.flush(to, durableControl)
      await h.flush(from, true)
      return
    }
    // Content precedes namespace publication. Once it is durable, the two
    // independent directory-entry barriers can settle together. Never return
    // early on failure with another barrier still using the ownership lease.
    if (!durableControl) await h.flushContents(to)
    const settled = await Promise.allSettled([
      Promise.resolve().then(() => h.flush(to, true)),
      Promise.resolve().then(() => h.flush(from, true)),
    ])
    const failed = settled.find((one) => one.status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
  }
  private async retireVictim(folder: string, intent: Intent): Promise<void> {
    const h = this.host,
      id = idOf(folder.split('/').at(-1)),
      victim = folder + '/victim'
    const retained = h.root + '/trash/' + id,
      pointer = h.root + '/retained/' + id + '.json'
    if (!(await h.stat(victim))) {
      const info = await h.stat(retained + '/victim')
      if (info && !(await h.stat(retained + '/ready'))) {
        await h.flush(retained + '/victim')
        await this.flushFormerParent(folder)
        await this.index.put({
          id,
          at: Date.now(),
          size: info.size + RETAINED_RECORD_OVERHEAD,
          intent,
        })
        await this.record(retained + '/ready', true)
      }
      return
    }
    if (await h.stat(retained + '/victim'))
      throw new EngineError('io', 'retained victim destination is occupied')
    // Unresolved legacy captures keep their existing review semantics. Equality
    // authorizes retention as a settled base, never immediate unlinking.
    if (!intent.expected) return
    const info = await h.stat(victim)
    let have: FileVersion | null = null
    if (!intent.unverifiedVictim && info?.type === 'file')
      try {
        have = intent.expected.identity
          ? await this.pairedVersion(victim, intent.expected)
          : await h.fingerprint(victim)
      } catch (error) {
        // Setting the file aside ended the receipt that vouched for it, and this host cannot
        // read it again. Its size and date still match: retain it without an equality claim.
        // The journal is not rewritten; a restart reaches the same answer from the same facts.
        if (
          !intent.checked ||
          !(error instanceof EngineError && error.code === 'conflict' && !error.cause) ||
          !h.readsInChunks ||
          (await h.readsInChunks())
        )
          throw error
        if (
          info.size === intent.expected.size &&
          wireMtime(info.mtime) === wireMtime(intent.expected.mtime)
        )
          intent = { ...intent, unverifiedVictim: true }
      }
    if (
      !info ||
      info.type !== 'file' ||
      (!intent.unverifiedVictim &&
        (!have ||
          have.sha !== intent.expected.sha ||
          have.size !== intent.expected.size ||
          wireMtime(info.mtime) !== wireMtime(intent.expected.mtime)))
    ) {
      await this.restore(victim, intent.path)
      return
    }
    if (
      intent.kind === 'write' &&
      !intent.receipt &&
      intent.incoming &&
      intent.incoming.size <= MAX_CHUNK_BYTES &&
      h.replaceableMetadata?.(intent.path)
    ) {
      // The replacement and complete marker are already durable. Recheck bytes,
      // rather than treating an inode/stat match as permission to retire metadata.
      const successorInfo = await h.stat(intent.destination)
      const successor =
        successorInfo?.type === 'file' && successorInfo.size === intent.incoming.size
          ? await h.read(intent.destination)
          : null
      const successorMatches =
        successor !== null &&
        successor.length === intent.incoming.size &&
        (await sha256(successor)) === intent.incoming.sha
      const verified = await h.fingerprint(victim)
      if (
        successorMatches &&
        verified.size === intent.expected.size &&
        verified.sha === intent.expected.sha
      ) {
        await h.remove(victim)
        await h.flush(victim, true)
        return
      }
    }
    await h.mkdir(retained)
    await h.mkdir(h.root + '/retained')
    let existing = false
    let retainedAt = Date.now()
    if (await h.stat(pointer)) {
      try {
        const value = JSON.parse(new TextDecoder().decode(await h.read(pointer)))
        retainedAt = value.at
        existing = true
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        // A partial pre-move record owns no captured bytes at its destination yet.
        if (await h.stat(retained + '/victim')) throw error
        await h.remove(pointer)
      }
    }
    if (!existing) {
      await this.record(pointer, { intent, at: retainedAt })
    }
    await this.index.put({ id, at: retainedAt, size: info.size + RETAINED_RECORD_OVERHEAD, intent })
    await h.capture(victim, retained + '/victim')
    await this.flushMove(victim, retained + '/victim')
    // A crash before capture acknowledgement must not backdate the minimum age.
    await this.index.put({ id, at: Date.now(), size: info.size + RETAINED_RECORD_OVERHEAD, intent })
    await this.record(retained + '/ready', true)
    const summary = await this.index.summary()
    if (summary.bytes > this.retentionBytes && !this.softWarning) {
      this.softWarning = true
      console.debug(
        '[abele-sync] retained files exceed soft target; minimum age protects them',
        summary.bytes,
        this.retentionBytes
      )
    }
  }

  /** One victim (or eight legacy metadata records) per idle tick. Never called by startup. */
  async maintenanceStep(assertIdle: () => void = () => {}, signal?: AbortSignal): Promise<void> {
    assertIdle()
    const h = new Proxy(this.host, {
        get(target, key) {
          const value =
            key === 'stat' && target.retirementStat
              ? target.retirementStat.bind(target)
              : Reflect.get(target, key)
          if (typeof value !== 'function') return value
          return (...args: unknown[]) => {
            assertIdle()
            const result = value.apply(target, args)
            if (result && typeof result.then === 'function')
              return result.then((value: unknown) => {
                assertIdle()
                return value
              })
            assertIdle()
            return result
          }
        },
      }),
      summary = await this.index.summary()
    const maintenance = new ConditionalFiles(h, this.retentionBytes)
    h.check()
    if (!summary.migrated) {
      if (!this.migration) {
        const root = h.root + '/retained'
        this.migration = { paths: (await h.stat(root)) ? (await h.list(root)).files : [], at: 0 }
      }
      for (let n = 0; n < 8 && this.migration.at < this.migration.paths.length; n++) {
        const pointer = this.migration.paths[this.migration.at],
          id = idOf(
            pointer
              .split('/')
              .at(-1)
              .replace(/\.json$/, '')
          )
        // Only import legacy pointers. A durable index entry already supplies
        // the retention age and intent for captures made by this version.
        if (await this.index.find(id)) {
          this.migration.at++
          continue
        }
        const value = JSON.parse(new TextDecoder().decode(await h.read(pointer)))
        if (!value.intent || !Number.isFinite(value.at))
          throw new EngineError('io', 'invalid retained victim record')
        const info =
          (await h.stat(h.root + '/trash/' + id + '/victim')) ??
          (await h.stat(h.root + '/trash/' + id + '/dying')) ??
          (await h.stat(h.root + '/objects/' + id + '/victim'))
        if (!(await this.index.find(id)))
          await this.index.put({
            id,
            // Legacy pointers precede capture and adapter ctime may be creation time.
            // Without a durable capture acknowledgement, start a fresh retention age.
            at: Math.max(Date.now(), value.at, info?.ctime ?? value.at),
            size: (info?.size ?? 0) + RETAINED_RECORD_OVERHEAD,
            intent: value.intent,
          })
        this.migration.at++
      }
      if (this.migration.at === this.migration.paths.length) {
        await this.index.migrated()
        this.migration = undefined
      }
      return
    }
    const now = Date.now(),
      over = summary.bytes > this.retentionBytes
    if (!over && (summary.earliestExpiry === null || summary.earliestExpiry > now)) return
    const item = await this.index.oldest()
    if (!item || h.active.has(h.root + '/' + item.id)) return
    const key = h.root + '/' + item.id
    h.active.add(key)
    try {
      if (now - item.at < CONDITIONAL_MIN_AGE_MS) {
        console.debug(
          '[abele-sync] retained files exceed soft target; minimum age protects them',
          summary.bytes,
          this.retentionBytes
        )
        return
      }
      const intent = item.intent as Intent,
        folder = h.root + '/trash/' + idOf(item.id)
      const victim = folder + '/victim',
        dying = folder + '/dying'
      h.validate(intent.path, true)
      if (!(await h.stat(folder + '/ready')) && !(await h.stat(dying))) {
        const source = h.root + '/objects/' + item.id + '/victim'
        if (!(await h.stat(victim)) && (await h.stat(source))) {
          await h.mkdir(folder)
          await h.capture(source, victim)
        }
        const info = await h.stat(victim)
        if (info) {
          await h.flush(victim)
          await h.flush(source, true)
          await this.index.put({ ...item, at: Date.now() })
          await maintenance.record(folder + '/ready', true)
          return
        }
      }
      if (!(await h.stat(victim)) && !(await h.stat(dying))) {
        const source = h.root + '/objects/' + item.id + '/victim'
        if (await h.stat(source)) {
          await h.mkdir(folder)
          if (await h.stat(folder + '/ready')) {
            await h.remove(folder + '/ready')
            await h.flush(folder + '/ready', true)
          }
          await h.capture(source, victim)
          await h.flush(victim)
          await this.index.put({ ...item, at: Date.now() })
          await maintenance.record(folder + '/ready', true)
          return
        }
      }
      if (await h.stat(victim)) {
        if (await h.stat(dying))
          throw new EngineError('io', 'retirement contains two retained occupants')
        await h.capture(victim, dying)
        await h.flush(dying)
        await h.flush(victim, true)
      }
      const info = await h.stat(dying)
      if (info) {
        let have: FileVersion | null = null
        try {
          if (info.type === 'file') have = await h.fingerprint(dying, signal)
        } catch (error) {
          if (!(error instanceof EngineError && error.code === 'conflict' && !error.cause))
            throw error
        }
        const last = await h.stat(dying),
          expected = intent.expected
        const changed =
          !have ||
          !expected ||
          !last ||
          !Number.isFinite(info.ctime) ||
          !Number.isFinite(last.ctime) ||
          last.type !== 'file' ||
          have.sha !== expected.sha ||
          have.size !== expected.size ||
          wireMtime(info.mtime) !== wireMtime(expected.mtime) ||
          last.size !== info.size ||
          last.mtime !== info.mtime ||
          last.ctime !== info.ctime
        if (changed) {
          const name = intent.path.slice(intent.path.lastIndexOf('/') + 1),
            dot = name.lastIndexOf('.')
          const target = fitGeneratedName(
            intent.path.slice(0, intent.path.lastIndexOf('/') + 1).normalize('NFC'),
            dot > 0 ? name.slice(0, dot) : name,
            dot > 0 ? name.slice(dot) : '',
            ' (Recovered copy ' + item.id + ')'
          )
          await maintenance.restore(dying, target, true)
        }
        // A descriptor may still write after this last check and before unlink. That residual
        // native window (normally microseconds) is accepted only after at least 24 hours;
        // the soft byte target never shortens that minimum age. Rename precedes fresh proof.
        h.check()
        if (!changed || (await h.stat(dying))) await h.remove(dying)
        await h.flush(dying, true)
      }
      await maintenance.clearPlans(folder)
      for (const name of ['restored', 'ready'])
        if (await h.stat(folder + '/' + name)) await h.remove(folder + '/' + name)
      if (h.rmdir && (await h.stat(folder))) await h.rmdir(folder)
      await h.flush(folder, true)
      const pointer = h.root + '/retained/' + item.id + '.json'
      if (await h.stat(pointer)) await h.remove(pointer)
      await h.flush(pointer, true)
      await this.index.drop(item.id)
    } finally {
      h.active.delete(key)
    }
  }
  async maintenanceDelay(): Promise<number | null> {
    const summary = await this.index.summary()
    if (!summary.migrated) return 0
    if (summary.bytes > this.retentionBytes) {
      const first = await this.index.oldest()
      return first ? Math.max(0, first.at + CONDITIONAL_MIN_AGE_MS - Date.now()) : null
    }
    return summary.earliestExpiry === null ? null : Math.max(0, summary.earliestExpiry - Date.now())
  }
  private async clearPlans(folder: string): Promise<void> {
    const h = this.host,
      plans = folder + '/restore-plans'
    if (!(await h.stat(plans))) return
    const listed = await h.list(plans)
    if (listed.folders.length) throw new EngineError('io', 'unexpected recovery plan directory')
    for (const path of listed.files) {
      idOf(path.slice(plans.length + 1).replace(/\.json$/, ''))
      await h.remove(path)
    }
    if (h.rmdir) await h.rmdir(plans)
  }
  private async flushFormerParent(folder: string): Promise<void> {
    while (!(await this.host.stat(folder))) {
      if (folder === this.host.root) throw new EngineError('io', 'conditional root is missing')
      folder = folder.slice(0, folder.lastIndexOf('/'))
    }
    await this.host.flush(folder)
  }
  private async install(
    from: string,
    to: string,
    published?: (value: boolean) => void,
    durability: { durableControl?: boolean; transientSentinel?: boolean } = {}
  ): Promise<boolean> {
    published?.(true) // Treat a lost acknowledgement as possibly published until disproved.
    try {
      await this.host.install(from, to)
    } catch (error) {
      if (
        this.host.checked &&
        (error as { code?: string })?.code !== 'EEXIST' &&
        !/^(EEXIST\b|File already exists|Destination file already exists)/.test(
          (error as Error)?.message ?? ''
        )
      )
        throw error
      if ((await this.host.stat(to)) === null) {
        published?.(false)
        throw error
      }
      if (!(await this.host.sameObject?.(from, to))) {
        published?.(false)
        return false
      }
    }
    // An immutable control inode was flushed before linking this new name.
    // Keep the namespace barrier; public/recovered bytes still get a full flush.
    if (!durability.transientSentinel) await this.host.flush(to, durability.durableControl ?? false)
    return true
  }
  private async restore(from: string, to: string, retained = false, evidenceFolder?: string) {
    const folder = evidenceFolder ?? from.slice(0, from.lastIndexOf('/'))
    const restored =
      folder +
      (from === folder + '/victim'
        ? '/restored'
        : evidenceFolder || from === folder + '/data'
          ? '/data-restored'
          : '/restored')
    if (await this.host.stat(restored)) return
    const id = folder.split('/').at(-1)
    // The existing durable review pointer is also restoration's settlement record.
    // Keep reading the old marker for records written by earlier hosts.
    if (!retained && (await this.host.stat(this.host.root + '/review/' + id + '.json'))) return
    const info = await this.host.stat(from)
    if (!info) return
    const allocation = folder + '/allocation'
    if ((await this.host.stat(allocation)) && (await this.host.sameObject?.(from, allocation))) {
      await this.host.remove(from)
      await this.host.flush(from, true)
      return
    }
    this.host.check()
    const plans = folder + '/restore-plans'
    const finish = async (destination: string, durable = false) => {
      if (!durable) await this.host.flush(destination)
      if (retained) await this.record(restored, true)
      else await this.archive(folder, id, false)
      this.host.changed([destination])
    }
    // A durable plan also finds a randomly named publication after restart.
    const findPublished = async (): Promise<string | null> => {
      if (info.type === 'file' && this.host.sameObject && (await this.host.stat(plans))) {
        for (const plan of (await this.host.list(plans)).files) {
          const bytes = await this.host.read(plan)
          let destination: string
          try {
            const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
            if (
              !value ||
              typeof value !== 'object' ||
              !('destination' in value) ||
              typeof value.destination !== 'string'
            )
              throw new Error('invalid restore plan')
            destination = value.destination
          } catch (error) {
            this.host.check()
            // Publication is never attempted until record() has populated and flushed
            // the plan. A partial/invalid plan cannot authorize an installation.
            console.debug('[abele-sync] ignoring incomplete restore plan', plan, error)
            continue
          }
          // Runtime validation (including reservations) is not malformed metadata.
          // Uncertainty about an earlier publication must keep this record pending.
          this.host.validate(destination, true)
          if (
            (await this.host.stat(destination)) &&
            (await this.host.sameObject(from, destination))
          ) {
            return destination
          }
        }
      }
      return null
    }
    const previous = await findPublished()
    if (previous !== null) {
      await finish(previous)
      return
    }
    let rootFallback = false
    const parents = to.split('/').slice(0, -1)
    try {
      for (let end = 1; end <= parents.length; end++) {
        const parent = await this.host.stat(parents.slice(0, end).join('/'))
        if (parent === null) break
        if (parent.type !== 'folder') {
          rootFallback = true
          break
        }
      }
    } catch (error) {
      this.host.check()
      console.debug('[abele-sync] sibling inspection failed; restoring at vault root', error)
      rootFallback = true
    }
    let rootAttempts = 0
    for (let attempt = 0; attempt < 16; attempt++) {
      if (attempt >= 8) rootFallback = true
      this.host.check()
      let published = false
      try {
        const file = to.slice(to.lastIndexOf('/') + 1),
          dot = file.lastIndexOf('.')
        const stem = dot > 0 ? file.slice(0, dot) : file,
          ext = dot > 0 ? file.slice(dot) : ''
        const suffix =
          ' (Conflicted copy restored ' +
          ((rootFallback ? rootAttempts++ === 0 : attempt === 1) ? id : crypto.randomUUID()) +
          ')'
        // Fit the protocol's NFC spelling, then keep the actual disk parent's spelling.
        // Normalising a physical parent can select a different directory on some hosts.
        const physicalParent = to.slice(0, to.lastIndexOf('/') + 1)
        const fitted =
          attempt === 0 && !rootFallback
            ? to
            : fitGeneratedName(
                rootFallback ? '' : physicalParent.normalize('NFC'),
                stem.normalize('NFC'),
                ext.normalize('NFC'),
                suffix
              )
        let destination =
          fitted.includes('/') && !(attempt === 0 && !rootFallback)
            ? physicalParent + fitted.slice(fitted.lastIndexOf('/') + 1)
            : fitted
        this.host.validate(
          destination,
          rootFallback || (!destination.includes('/') && to.includes('/'))
        )
        const parent = destination.slice(0, Math.max(0, destination.lastIndexOf('/')))
        if (parent) await this.host.mkdir(parent)
        if ((await this.host.stat(destination)) !== null) {
          if (info.type === 'file' && (await this.host.sameObject?.(from, destination))) {
            published = true
            await finish(destination)
            return
          }
          continue
        }
        if (info.type === 'file') {
          await this.host.mkdir(plans)
          await this.record(plans + '/' + crypto.randomUUID() + '.json', { destination })
          // Re-read all operation destinations after the awaited preparations.
          // A failed probe must not be turned into another fallback publication.
          published = true
          const existing = await findPublished()
          if (existing !== null) {
            await finish(existing)
            return
          }
          published = false
          if (
            !(await this.install(from, destination, (value) => {
              published = value
            }))
          )
            continue
        } else {
          if (!this.host.restoreDirectory)
            throw new EngineError('io', 'directory restoration unavailable')
          try {
            await this.host.restoreDirectory(from, destination)
            published = true
          } catch (error) {
            if ((await this.host.stat(destination)) !== null) continue
            throw error
          }
          await this.host.flush(destination, true)
          await this.host.flush(from, true)
        }
        await finish(destination, true)
        return
      } catch (error) {
        this.host.check()
        if (published || rootFallback) throw error
        console.debug('[abele-sync] sibling restoration failed; restoring at vault root', error)
        rootFallback = true
      }
    }
    throw new EngineError('io', 'visible recovery destinations are occupied')
  }
  private async archive(folder: string, id: string, successful: boolean) {
    let source = this.host.root + '/active/' + id + '.json'
    if (!(await this.host.stat(source))) {
      if (successful) return
      source = this.host.root + '/completed/' + id + '.json'
      if (!(await this.host.stat(source))) return
    }
    const parent = this.host.root + (successful ? '/completed' : '/review')
    await this.host.mkdir(parent)
    const intent = folder + '/intent.json'
    const durableControl =
      this.durableIntents.has(intent) && !!(await this.host.sameObject?.(source, intent))
    try {
      await this.host.capture(source, parent + '/' + id + '.json')
      await this.flushMove(source, parent + '/' + id + '.json', durableControl)
    } finally {
      // A lost acknowledgement can still have created a review. Every view of
      // this vault shares the epoch; cached absence never outlives that effect.
      if (!successful) revisionOf(this.host.active).review++
    }
    this.durableIntents.delete(intent)
  }
  /** Finish an operation that was cut between its publication and the record of it. Putting the
   * displaced file back then would only show the replaced version beside the new one. */
  private async finishPublished(folder: string): Promise<boolean> {
    const h = this.host,
      record = folder + '/intent.json',
      victim = folder + '/victim'
    if ((await h.stat(record)) === null) return false
    const intent = JSON.parse(new TextDecoder().decode(await h.read(record))) as Intent
    if (intent.kind === 'remove') return false
    // The displaced file has to be at hand: retirement checks it and keeps it.
    if (intent.expected && intent.kind !== 'move' && (await h.stat(victim)) === null) return false
    const destination = intent.destination ?? intent.path,
      standing = await h.stat(destination)
    if (standing?.type !== 'file') return false
    const source = intent.kind === 'move' ? victim : intent.data
    if (h.sameObject) {
      if (!(await h.stat(source)) || !(await h.sameObject(source, destination))) return false
    } else {
      // Without object identity, only a consumed source and its exact bytes say so.
      if (!intent.incoming || standing.size !== intent.incoming.size) return false
      if ((await h.stat(source)) !== null) return false
      if ((await h.fingerprint(destination)).sha !== intent.incoming.sha) return false
    }
    await h.flush(destination)
    await this.record(folder + '/complete', true)
    console.debug('[abele-sync] finished an interrupted publication', destination)
    return true
  }
  private async repairIntent(folder: string, id: string, interrupted = false) {
    const h = this.host
    const intent = JSON.parse(
      new TextDecoder().decode(await h.read(folder + '/intent.json'))
    ) as Intent
    h.validate(intent.path)
    h.resumeNamespace?.([
      intent.path,
      intent.destination ?? intent.path,
      intent.data,
      folder + '/intent.json',
    ])
    h.check()
    // The server still has what was only being received, and private metadata is written again.
    // As a visible file either would go to the server as somebody's new one.
    const replayed = (interrupted && intent.receipt) || h.replaceableMetadata?.(intent.path)
    let restoreIncoming = intent.checked && !replayed && intent.data !== folder + '/victim'
    if (restoreIncoming && intent.incoming && (await h.stat(intent.data))) {
      const have = await h.fingerprint(intent.data)
      if (have.size !== intent.incoming.size || have.sha !== intent.incoming.sha) {
        // A failed payload write is retained evidence, never a public recovered file.
        restoreIncoming = false
        console.debug('[abele-sync] incomplete incoming bytes retained privately', intent.path)
      } else if (await this.standsAt(intent.path, have)) restoreIncoming = false
    }
    // Both restorations share one recovery intent. Settle the victim independently
    // without archiving that intent before the incoming copy has a public home.
    await this.restore(folder + '/victim', intent.path, restoreIncoming)
    if (restoreIncoming) await this.restore(intent.data, intent.path, true, folder)
    await this.archive(folder, id, false)
    h.changed([intent.path])
  }
  /** Whether these very bytes are already there, as when two connections receive one file. */
  private async standsAt(
    path: string,
    incoming: Pick<FileVersion, 'size' | 'sha'>
  ): Promise<boolean> {
    const standing = await this.host.stat(path)
    if (standing?.type !== 'file' || standing.size !== incoming.size) return false
    const have = await this.host.fingerprint(path)
    return have.size === incoming.size && have.sha === incoming.sha
  }
  private repairAfterSettlement(
    folder: string,
    id: string,
    pending: Map<Promise<unknown>, string>
  ) {
    const h = this.host,
      key = h.root + '/' + id
    const calls = [...pending]
    const repair = (async () => {
      await Promise.allSettled(calls.map(([work]) => work))
      h.check()
      const intent = JSON.parse(
        new TextDecoder().decode(await h.read(folder + '/intent.json'))
      ) as Intent
      const victim = folder + '/victim'
      let captured: FileVersion | null = null
      try {
        if ((await h.stat(victim))?.type === 'file') captured = await h.fingerprint(victim)
      } catch (error) {
        // A diagnostic hash is not authority to strand captured user bytes. Restore
        // them conservatively even when bounded verification is unavailable.
        console.debug(
          '[abele-sync] late capture cannot be fingerprinted; restoring retained bytes',
          error
        )
      }
      // The active intent predates the effect. This additional record describes its
      // late settlement; a crash before it is written still recovers from the intent.
      if (!(await h.stat(folder + '/late-effect.json')))
        await this.record(folder + '/late-effect.json', {
          methods: [...new Set(calls.map(([, method]) => method))],
          captured,
          matchesExpected:
            captured !== null &&
            captured.sha === intent.expected?.sha &&
            captured.size === intent.expected?.size,
        })
      console.debug(
        '[abele-sync] conditional refusal: repairing late effect',
        intent.path,
        calls.map(([, method]) => method)
      )
      await this.repairIntent(folder, id)
    })()
      .catch((error: unknown) => {
        console.debug('[abele-sync] late effect repair remains pending', id, error)
      })
      .finally(() => {
        h.active.delete(key)
        this.lateRepairs.delete(repair)
      })
    this.lateRepairs.add(repair)
  }
  /** Host recovery may preserve any current bytes, but never overwrite or discard them. */
  async retainUncertain(path: string, to: string): Promise<boolean> {
    const info = await this.host.stat(path)
    if (!info || info.type !== 'file') return false
    return this.apply(
      {
        path,
        expected: { size: info.size, mtime: wireMtime(info.mtime), sha: '' },
        effect: { kind: 'move', to },
      },
      true
    )
  }
  async apply(op: ConditionalFileOperation, retainUnknown = false): Promise<boolean> {
    const revision = revisionOf(this.host.active)
    revision.value++
    try {
      return await this.applyOwned(op, retainUnknown)
    } finally {
      revision.value++
    }
  }
  private async applyOwned(op: ConditionalFileOperation, retainUnknown: boolean): Promise<boolean> {
    const h = this.host
    h.check()
    h.validate(op.path)
    if (op.effect.kind === 'move') h.validate(op.effect.to)
    if (op.expected?.identity !== undefined) {
      const have = await this.pairedVersion(op.path, op.expected)
      if (!have || have.sha !== op.expected.sha || have.size !== op.expected.size) return false
    }
    if (retainUnknown && op.effect.kind !== 'move')
      throw new EngineError('protocol', 'Retention requires an exclusive move')
    if (!h.sameObject && h.checked) return this.applyChecked(op, retainUnknown)
    // Object identity distinguishes allocation sentinels from captured empty files.
    if (op.expected !== null && !h.sameObject)
      throw new EngineError('io', 'conditional capture requires durable object identity')
    const id = idOf(
      (op.effect.kind === 'write' ? op.effect.receipt : undefined) ?? crypto.randomUUID()
    )
    const folder = h.root + '/objects/' + id,
      victim = folder + '/victim'
    const activeKey = h.root + '/' + id
    if (h.active.has(activeKey)) return false
    h.active.add(activeKey)
    let captured = false,
      recorded = false
    const restore = async () => {
      await this.restore(victim, op.path)
    }
    try {
      if ((await h.stat(folder)) !== null) return false
      let source = victim
      if (op.effect.kind === 'install') {
        const stage = await h.stage(op.effect.stageId)
        if (stage.target !== op.path) throw new EngineError('conflict', 'stage target changed')
        const have = await h.fingerprint(stage.path)
        if (have.size !== stage.sealed.size || have.sha !== stage.sealed.sha)
          throw new EngineError('conflict', 'sealed stage changed')
        source = stage.path
      }
      const intent: Intent = {
        ...(op.effect.kind === 'write' &&
        op.effect.bytes.length <= MAX_CHUNK_BYTES &&
        h.replaceableMetadata?.(op.path)
          ? { incoming: { size: op.effect.bytes.length, sha: await sha256(op.effect.bytes) } }
          : {}),
        receipt: op.effect.kind === 'write' && op.effect.receipt !== undefined,
        path: op.path,
        expected: op.expected,
        destination: op.effect.kind === 'move' ? op.effect.to : op.path,
        data: op.effect.kind === 'write' ? folder + '/data' : source,
        kind: op.effect.kind,
      }
      await h.mkdir(folder)
      if (op.expected !== null) {
        await h.create(folder + '/allocation', new Uint8Array(), 0)
        if (h.flushContents) await h.flushContents(folder + '/allocation')
        else await h.flush(folder + '/allocation')
      }
      // This barrier publishes both the intent and its pre-flushed allocation,
      // before any active pointer or public-file effect is allowed.
      await this.record(folder + '/intent.json', intent)
      await h.mkdir(h.root + '/active')
      if (h.sameObject) {
        // The active pointer has exactly the already durable intent's bytes.
        // Exclusive linking preserves its old recovery format without another
        // content write/flush. Do not use this on portable hosts without inode proof.
        if (
          !(await this.install(
            folder + '/intent.json',
            h.root + '/active/' + id + '.json',
            undefined,
            { durableControl: true }
          ))
        )
          throw new EngineError('io', 'conditional active pointer is occupied')
      } else await this.record(h.root + '/active/' + id + '.json', intent)
      recorded = true
      h.check()
      if (op.expected !== null) {
        // Never move a directory tree out of the user's namespace as a file victim.
        const before = await h.stat(op.path)
        if (before !== null && before.type !== 'file') {
          await this.archive(folder, id, false)
          return false
        }
        try {
          // The filesystem refuses a directory substituted at the capture boundary.
          // The sentinel name is transient, not an acknowledged file effect.
          // Its durable allocation and intent already precede capture. The
          // captured victim's barrier below persists the final directory state.
          if (
            !(await this.install(folder + '/allocation', victim, undefined, {
              durableControl: true,
              transientSentinel: !!h.flushContents,
            }))
          )
            throw new EngineError('io', 'capture sentinel is occupied')
          await h.capture(op.path, victim)
          captured = true
        } catch (error) {
          const standing = await h.stat(op.path)
          if (!missing(error) && standing?.type !== 'folder') throw error
          await restore()
          const removed = op.effect.kind === 'remove' && (await h.stat(op.path)) === null
          if (removed) await this.record(folder + '/complete', true)
          await this.archive(folder, id, removed)
          if (removed) await this.discardOwned(id, intent)
          return removed
        }
        await this.flushMove(op.path, victim)
        const info = await h.stat(victim)
        if (
          op.expected.identity !== undefined &&
          (!h.fileIdentity || (await h.fileIdentity(victim)) !== op.expected.identity)
        ) {
          await restore()
          await this.archive(folder, id, false)
          return false
        }
        const have =
          !retainUnknown && info?.type === 'file'
            ? op.expected.identity
              ? await this.pairedVersion(victim, op.expected)
              : await h.fingerprint(victim)
            : null
        if (
          !retainUnknown &&
          (!have ||
            have.size !== op.expected.size ||
            wireMtime(info.mtime) !== op.expected.mtime ||
            have.sha !== op.expected.sha)
        ) {
          await restore()
          await this.archive(folder, id, false)
          return false
        }
      } else if ((await h.stat(op.path)) !== null) {
        await this.archive(folder, id, false)
        return false
      }
      h.check()
      if (op.effect.kind !== 'remove') {
        if (op.effect.kind === 'move' && !captured) {
          await this.archive(folder, id, false)
          return false
        }
        if (op.effect.kind === 'write') {
          source = folder + '/data'
          await h.create(source, op.effect.bytes, op.effect.mtime)
          await h.flush(source)
        }
        const parent = intent.destination.slice(0, Math.max(0, intent.destination.lastIndexOf('/')))
        if (parent) await h.mkdir(parent)
        h.check()
        if (
          !(await this.install(source, intent.destination, undefined, {
            durableControl: op.effect.kind === 'write' && !!h.replaceableMetadata?.(op.path),
          }))
        ) {
          await restore()
          await this.archive(folder, id, false)
          return false
        }
      }
      if (
        retainUnknown &&
        op.effect.kind === 'move' &&
        (await h.sameObject?.(victim, op.effect.to))
      )
        await h.remove(victim) // Only an alias; the acknowledged retained destination owns the inode.
      // New bytes have a public home even if later journal settlement fails.
      if (op.effect.kind === 'write' || op.effect.kind === 'install') h.changed([op.path], 'file')
      // A completed marker is durable before the operation leaves the recovery queue.
      await this.record(folder + '/complete', true)
      await this.retireVictim(folder, intent)
      await this.archive(folder, id, true)
      if (!intent.receipt) await this.discardOwned(id, intent)
      if (op.effect.kind === 'move') {
        h.changed([op.path], null)
        h.changed([op.effect.to], 'file')
      } else if (op.effect.kind === 'remove') h.changed([op.path], null)
      return true
    } catch (error) {
      // Capture itself may have reached disk before its acknowledgement was lost.
      // Publication is already durable. Leave retirement in the active queue
      // instead of archiving it through victim restoration after a later failure.
      if (recorded && !(await h.stat(folder + '/complete'))) await restore()
      throw error
    } finally {
      h.active.delete(activeKey)
      this.durableIntents.delete(folder + '/intent.json')
    }
  }
  /** Content decision plus a pending-save/stat fence; no object-identity claim. */
  private async applyChecked(
    op: ConditionalFileOperation,
    retainUnknown = false
  ): Promise<boolean> {
    const pending = new Map<Promise<unknown>, string>()
    const h = leasedHost(this.host, () => release, pending),
      checked = h.checked
    const operation = new ConditionalFiles(h)
    const observe = async (path: string): Promise<FileVersion | null> => {
      try {
        return await h.fingerprint(path)
      } catch (error) {
        if (error instanceof EngineError && error.code === 'conflict' && !error.cause) return null
        throw error
      }
    }
    const id = idOf(
      (op.effect.kind === 'write' ? op.effect.receipt : undefined) ?? crypto.randomUUID()
    )
    const folder = h.root + '/objects/' + id,
      victim = folder + '/victim',
      key = h.root + '/' + id
    if (h.active.has(key)) return false
    h.active.add(key)
    let recorded = false,
      repairing = false
    let release: CheckedLease | undefined
    try {
      if (await h.stat(folder)) return false
      let payload: Uint8Array | undefined
      let stagePath: string | undefined
      let mtime = 0
      if (op.effect.kind === 'write') {
        payload = op.effect.bytes
        mtime = op.effect.mtime
      } else if (op.effect.kind === 'install') {
        const stage = await h.stage(op.effect.stageId)
        if (stage.target !== op.path) throw new EngineError('conflict', 'stage target changed')
        if (stage.sealed.size > checked.maxBytes) return false
        const have = await h.fingerprint(stage.path)
        if (have.size !== stage.sealed.size || have.sha !== stage.sealed.sha)
          throw new EngineError('conflict', 'sealed stage changed')
        stagePath = stage.path
        mtime = (await h.stat(stage.path))?.mtime ?? 0
      }
      if (payload && payload.length > checked.maxBytes) return false
      const publicationAllowed = checked.publicationCheck(op.path, op.expected ? victim : undefined)
      const destination = op.effect.kind === 'move' ? op.effect.to : op.path
      const parent = destination.slice(0, Math.max(0, destination.lastIndexOf('/')))
      if (parent) await h.mkdir(parent)
      const first = await h.stat(op.path)
      const replaces = op.effect.kind === 'write' || op.effect.kind === 'install'
      // A replacement can preserve unreadable old bytes by capture. Only destructive
      // equality decisions require reading them; a stat is never an equality receipt.
      if (
        first &&
        (first.type !== 'file' ||
          (!retainUnknown && !replaces && !op.expected?.identity && first.size > checked.maxBytes))
      )
        return false
      if (op.expected && first === null && op.effect.kind === 'remove') {
        await checked.wait(op.path)
        return (await h.stat(op.path)) === null
      }
      if (op.expected === null ? first !== null : first === null) return false
      let unverifiedVictim = false
      if (op.expected && !retainUnknown) {
        const have = op.expected.identity
          ? await operation.pairedVersion(op.path, op.expected)
          : await observe(op.path)
        if (!have) {
          if (!replaces) return false
          unverifiedVictim = true
        } else if (have.sha !== op.expected.sha || have.size !== op.expected.size) return false
      }
      const intent: Intent = {
        checked: true,
        ...(unverifiedVictim ? { unverifiedVictim: true } : {}),
        ...(payload ? { incoming: { size: payload.length, sha: await sha256(payload) } } : {}),
        receipt: op.effect.kind === 'write' && op.effect.receipt !== undefined,
        path: op.path,
        expected: op.expected && { ...op.expected, mtime: wireMtime(first.mtime) },
        destination,
        data: stagePath ?? (payload ? folder + '/data' : victim),
        kind: op.effect.kind,
      }
      await h.mkdir(folder)
      await operation.record(folder + '/intent.json', intent)
      await h.mkdir(h.root + '/active')
      await operation.record(h.root + '/active/' + id + '.json', intent)
      recorded = true
      if (payload) {
        await h.create(intent.data, payload, mtime)
        await h.flush(intent.data)
      }
      await checked.wait(op.path)
      if (destination !== op.path) await checked.wait(destination)
      release = await checked.acquire([op.path, destination])
      const last = await h.stat(op.path)
      if (
        (op.expected?.identity !== undefined &&
          (!h.fileIdentity || (await h.fileIdentity(op.path)) !== op.expected.identity)) ||
        (first === null
          ? last !== null
          : !last || last.type !== 'file' || last.size !== first.size || last.mtime !== first.mtime)
      ) {
        console.debug('[abele-sync] conditional file changed locally; retry later', op.path)
        // No public mutation was attempted; this intent owns no retained user bytes.
        await operation.record(folder + '/complete', true)
        await operation.archive(folder, id, true)
        await operation.discardOwned(id, intent)
        return false
      }
      h.check()
      if (op.expected) {
        await h.capture(op.path, victim)
        // The pre-gate hash is only a decision hint. Authenticate the captured bytes
        // before publication or retirement, including same-size, same-time edits.
        const info = await h.stat(victim)
        // Hashing a large file here would leave its path empty for as long as that takes, and a
        // waiting save or a killed app would then put the old file back on every attempt. Its
        // size and date are checked here; retirement below reads it in full once the new file is
        // in place, and puts bytes nobody expected back as a visible copy.
        const verifiedLater =
          replaces &&
          !retainUnknown &&
          !op.expected.identity &&
          !intent.unverifiedVictim &&
          info?.type === 'file' &&
          info.size > LEASED_HASH_MAX_BYTES
        const captured =
          !retainUnknown && !verifiedLater && info?.type === 'file'
            ? op.expected.identity
              ? await operation.pairedVersion(victim, op.expected)
              : await observe(victim)
            : null
        if (
          op.expected.identity !== undefined &&
          (!h.fileIdentity || (await h.fileIdentity(victim)) !== op.expected.identity)
        ) {
          await operation.restore(victim, op.path)
          await operation.archive(folder, id, false)
          return false
        }
        if (!info || info.type !== 'file') {
          await operation.restore(victim, op.path)
          await operation.archive(folder, id, false)
          return false
        }
        if (replaces && !retainUnknown && !captured && !verifiedLater && !intent.unverifiedVictim) {
          // This capture owns the displaced bytes, but makes no equality claim.
          intent.unverifiedVictim = true
          await operation.record(folder + '/intent.json', intent)
          await operation.record(h.root + '/active/' + id + '.json', intent)
        }
        if (
          !retainUnknown &&
          !intent.unverifiedVictim &&
          (!info ||
            info.type !== 'file' ||
            info.size !== op.expected.size ||
            info.mtime !== first.mtime ||
            (!verifiedLater &&
              (!captured ||
                captured.sha !== op.expected.sha ||
                captured.size !== op.expected.size)))
        ) {
          await operation.restore(victim, op.path)
          await operation.archive(folder, id, false)
          return false
        }
      }
      if (payload || stagePath) {
        if (
          !publicationAllowed() ||
          (await h.stat(op.path)) ||
          !(await operation.install(intent.data, op.path))
        ) {
          await operation.repairIntent(folder, id)
          // Both versions now have acknowledged public destinations. Receipt retirement
          // may remove only this operation's metadata, never either recovered copy.
          await operation.record(folder + '/complete', true)
          await operation.archive(folder, id, false)
          if (!intent.receipt) await operation.discardOwned(id, intent)
          console.debug('[abele-sync] publication occupied; incoming bytes recovered', op.path)
          return false
        }
      } else if (op.effect.kind === 'move' && !(await operation.install(victim, destination))) {
        await operation.restore(victim, op.path)
        await operation.archive(folder, id, false)
        return false
      }
      release?.()
      release = undefined
      if (op.effect.kind === 'write' || op.effect.kind === 'install') h.changed([op.path], 'file')
      await operation.record(folder + '/complete', true)
      await operation.retireVictim(folder, intent)
      await operation.archive(folder, id, true)
      if (!intent.receipt) await operation.discardOwned(id, intent)
      if (op.effect.kind === 'move') {
        h.changed([op.path], null)
        h.changed([destination], 'file')
      } else if (op.effect.kind === 'remove') h.changed([op.path], null)
      return true
    } catch (cause) {
      let error = cause
      try {
        release?.check?.()
      } catch (expired) {
        error = expired
      }
      if (error instanceof EngineError && Reflect.get(error, 'leaseExpired') === true) {
        // A foreign wrapper can still submit the captured callable. Keep ownership
        // until it settles so concurrent recovery cannot archive an empty victim.
        if (recorded) {
          repairing = true
          this.repairAfterSettlement(folder, id, pending)
        }
        console.debug('[abele-sync] checked operation refused after lease expiry', op.path)
        return false
      }
      try {
        if (recorded && (await h.stat(folder + '/complete'))) throw error
        // Error recovery owns both the captured victim and incoming data. Never
        // archive the shared intent after restoring only the victim.
        if (recorded) await operation.repairIntent(folder, id)
        if (
          (error as { code?: string })?.code === 'EEXIST' ||
          /^(EEXIST\b|File already exists|Destination file already exists)/.test(
            (error as Error)?.message ?? ''
          )
        ) {
          if (recorded) await operation.archive(folder, id, false)
          return false
        }
      } catch (cleanupError) {
        if (
          cleanupError instanceof EngineError &&
          Reflect.get(cleanupError, 'leaseExpired') === true
        )
          return false
        throw cleanupError
      }
      throw error
    } finally {
      release?.()
      if (!repairing) h.active.delete(key)
    }
  }
  /** Turn refused first publication into journalled visible conflict evidence. */
  async recoverIncoming(from: string, path: string, lease?: CheckedLease): Promise<void> {
    const pending = new Map<Promise<unknown>, string>()
    const h = leasedHost(this.host, () => lease, pending),
      operation = new ConditionalFiles(h),
      id = crypto.randomUUID(),
      folder = h.root + '/objects/' + id
    const intent: Intent = {
      checked: true,
      path,
      expected: null,
      destination: path,
      data: folder + '/data',
      kind: 'write',
    }
    h.validate(path)
    if ((await h.stat(path)) && (await this.standsAt(path, await h.fingerprint(from)))) {
      await h.remove(from)
      console.debug('[abele-sync] publication occupied by the same bytes', path)
      return
    }
    const key = h.root + '/' + id
    h.active.add(key)
    let recorded = false,
      repairing = false
    try {
      await h.mkdir(folder)
      await operation.record(folder + '/intent.json', intent)
      await h.mkdir(h.root + '/active')
      await operation.record(h.root + '/active/' + id + '.json', intent)
      recorded = true
      await h.capture(from, intent.data)
      await operation.restore(intent.data, path, true)
      await operation.record(folder + '/complete', true)
      await operation.archive(folder, id, false)
      await operation.discardOwned(id, intent)
      console.debug('[abele-sync] publication occupied; incoming bytes recovered', path)
    } catch (error) {
      if (recorded && Reflect.get(Object(error), 'leaseExpired') === true) {
        repairing = true
        this.repairAfterSettlement(folder, id, pending)
      }
      throw error
    } finally {
      if (!repairing) h.active.delete(key)
    }
  }
  async recover(): Promise<void> {
    const revision = revisionOf(this.host.active)
    const h = this.host
    let failed: unknown
    const retiring = h.root + '/retiring'
    if (await h.stat(retiring)) {
      for (const marker of (await h.list(retiring)).files) {
        try {
          const receipt = idOf(marker.slice(retiring.length + 1).replace(/\.json$/, ''))
          if (h.active.has(h.root + '/' + receipt)) continue
          await this.discard(receipt)
        } catch (error) {
          if (error instanceof ConditionalEntryActive) continue
          failed ??= error
        }
      }
    }
    try {
      await this.index.summary()
    } catch (error) {
      failed ??= error
    }
    for (const root of [h.root + '/active', h.root + '/completed']) {
      if ((await h.stat(root)) === null) continue
      for (const pointer of (await h.list(root)).files) {
        const candidate = pointer.slice(root.length + 1).replace(/\.json$/, '')
        const activeKey = h.root + '/' + candidate
        if (h.active.has(activeKey)) continue
        h.active.add(activeKey)
        revision.value++
        try {
          const id = idOf(candidate)
          const folder = h.root + '/objects/' + id
          if ((await h.stat(pointer)) === null) continue
          if (
            (await h.stat(folder + '/complete')) !== null ||
            (await this.finishPublished(folder))
          ) {
            const intent = JSON.parse(
              new TextDecoder().decode(await h.read(folder + '/intent.json'))
            ) as Intent
            h.resumeNamespace?.([
              intent.destination ?? intent.path,
              folder + '/intent.json',
              pointer,
            ])
            await h.flush(intent.destination ?? intent.path, true)
            await this.retireVictim(folder, intent)
            await this.archive(folder, id, true)
            if (!intent.receipt) await this.discardOwned(id, intent)
            continue
          }
          if ((await h.stat(folder + '/intent.json')) === null) {
            // No capture was authorized before this file existed.
            await this.archive(folder, id, false)
            continue
          }
          await this.repairIntent(folder, id, true)
        } catch (error) {
          // Keep this pointer outstanding, but do not strand independent victims.
          failed ??= error
          console.debug('[abele-sync] conditional recovery remains pending', pointer, error)
        } finally {
          h.active.delete(activeKey)
          revision.value++
        }
      }
    }
    const reviews = h.root + '/review'
    // Only the native tier can settle these records. Once inspected, ordinary
    // scans need no private-area probe until this owner publishes another review.
    if (
      h.sameObject &&
      h.restoreDirectory &&
      this.reviewsInspected !== revision.review &&
      (await h.stat(reviews))
    ) {
      for (const pointer of (await h.list(reviews)).files) {
        const id = idOf(pointer.slice(reviews.length + 1).replace(/\.json$/, ''))
        const key = h.root + '/' + id
        if (h.active.has(key)) continue
        h.active.add(key)
        revision.value++
        try {
          await this.settleNativeWriteReview(id)
        } catch (error) {
          failed ??= error
          console.debug('[abele-sync] conditional review remains pending', pointer, error)
        } finally {
          h.active.delete(key)
          revision.value++
        }
      }
    }
    if (!failed && !h.active.size) this.reviewsInspected = revision.review
    if (failed) throw new EngineError('io', 'conditional recovery remains pending', failed)
  }
  /** What interrupted operations may have left. Their public files were settled by `recover`. */
  async leftovers(): Promise<Set<string>> {
    const ids = new Set<string>()
    // A cold connection has no private journal until its first conditional operation.
    if ((await this.host.stat(this.host.root)) === null) return ids
    for (const area of ['objects', 'completed', 'review']) {
      const root = this.host.root + '/' + area
      if ((await this.host.stat(root)) === null) continue
      const listed = await this.host.list(root)
      for (const path of area === 'objects' ? listed.folders : listed.files)
        ids.add(idOf(path.slice(root.length + 1).replace(/\.json$/, '')))
    }
    return ids
  }
  /** Retire interrupted operations that nothing will come back for, after `recover`. Only a
   * finished write can still have an owner: the ledger that has not acknowledged it yet. Bytes
   * that never got a public place move to the private recovery archive; none are deleted. */
  async settleAbandoned(owners: () => Promise<ReadonlySet<string>>): Promise<void> {
    const h = this.host
    h.check()
    const left = await this.leftovers()
    if (!left.size) return
    const owned = await owners()
    for (const id of left) {
      const key = h.root + '/' + id,
        folder = h.root + '/objects/' + id
      if (h.active.has(key)) continue
      h.active.add(key)
      try {
        // An unfinished repair stays where the next recovery looks for it.
        if (await h.stat(h.root + '/active/' + id + '.json')) continue
        const finished =
          (await h.stat(folder + '/complete')) !== null ||
          (await h.stat(h.root + '/completed/' + id + '.json')) !== null
        if (finished) {
          if (owned.has(id)) continue
          await this.discardOwned(id)
          if ((await h.stat(folder)) === null) continue
        }
        const kept =
          (await h.stat(folder + '/victim')) !== null || (await h.stat(folder + '/data')) !== null
        const marker = h.root + '/retiring/' + id + '.json'
        await h.mkdir(h.root + '/retiring')
        if (kept) {
          const archive = h.root + '/recovered/' + crypto.randomUUID()
          await this.record(marker, { reviewArchive: archive })
          await this.finishReviewArchive(id, archive)
        } else {
          // It never took anything: only its own notes are there.
          await this.record(marker, {})
          await this.discardOwned(id)
        }
        console.debug('[abele-sync] settled an abandoned conditional operation', id, kept)
      } catch (error) {
        console.debug('[abele-sync] abandoned conditional operation is kept', id, error)
      } finally {
        h.active.delete(key)
      }
    }
  }
  private async settleNativeWriteReview(id: string, partialMarker = false): Promise<boolean> {
    const h = this.host,
      folder = h.root + '/objects/' + id
    // Native buffered writes can be cut before their complete marker. Recovery
    // restores the victim, but the incoming bytes have no durable payload seal.
    // Preserve the entire object rather than treating those bytes as installed.
    if (!h.sameObject || !h.restoreDirectory) return false
    const intent = JSON.parse(
      new TextDecoder().decode(await h.read(folder + '/intent.json'))
    ) as Intent
    if (intent.kind !== 'write' || !intent.receipt || intent.checked) return false
    h.validate(intent.path)
    if (intent.destination !== intent.path || intent.data !== folder + '/data')
      throw new EngineError('io', 'conditional review ownership changed')
    h.check()
    // A review pointer alone is not proof that the current occupant still owns
    // the captured inode. Reuse its restoration plan, or preserve a sibling copy.
    await this.restore(folder + '/victim', intent.path, true)
    const archive = h.root + '/recovered/' + crypto.randomUUID()
    await h.mkdir(h.root + '/retiring')
    if (partialMarker) {
      // No archive move can precede the fully written, flushed marker. The
      // intact source and review still own every byte while it is rewritten.
      await h.remove(h.root + '/retiring/' + id + '.json')
      await h.flush(h.root + '/retiring/' + id + '.json', true)
    }
    await this.record(h.root + '/retiring/' + id + '.json', { reviewArchive: archive })
    await this.finishReviewArchive(id, archive)
    return true
  }
  private async finishReviewArchive(id: string, archive: string): Promise<void> {
    const h = this.host,
      folder = h.root + '/objects/' + id,
      parent = h.root + '/recovered'
    if (
      typeof archive !== 'string' ||
      !archive.startsWith(parent + '/') ||
      !/^[a-zA-Z0-9-]{1,128}$/.test(archive.slice(parent.length + 1))
    )
      throw new EngineError('io', 'invalid conditional recovery archive')
    h.check()
    h.resumeNamespace?.([folder, archive])
    const source = await h.stat(folder),
      destination = await h.stat(archive)
    if ((source && source.type !== 'folder') || (destination && destination.type !== 'folder'))
      throw new EngineError('io', 'conditional recovery archive is not a directory')
    if (source && destination) throw new EngineError('io', 'conditional recovery archive occupied')
    if (!source && !destination) throw new EngineError('io', 'conditional recovery archive missing')
    if (source) {
      if (!h.restoreDirectory)
        throw new EngineError('io', 'exclusive recovery archival unavailable')
      await h.mkdir(parent)
      await h.restoreDirectory(folder, archive)
    }
    await h.flush(archive, true)
    await h.flush(folder, true)
    // Both payloads, the intent and restoration plans now have a durable home.
    // No archived payload is quota-evicted or used as an installation receipt.
    for (const area of ['active', 'completed', 'review', 'retiring']) {
      const pointer = h.root + '/' + area + '/' + id + '.json'
      if (await h.stat(pointer)) await h.remove(pointer)
      await h.flush(pointer, true)
    }
    console.debug('[abele-sync] interrupted write preserved in recovery archive', id)
  }
  async installed(receipt: string, path: string, sha: string): Promise<boolean> {
    const h = this.host
    h.validate(path)
    if (!h.sameObject) return false // Equality cannot certify mobile publication after a restart.
    const folder = h.root + '/objects/' + idOf(receipt)
    if ((await h.stat(folder + '/intent.json')) === null) return false
    const intent = JSON.parse(
      new TextDecoder().decode(await h.read(folder + '/intent.json'))
    ) as Intent
    if (intent.destination !== path || !['write', 'install'].includes(intent.kind)) return false
    try {
      const installed =
        (await h.sameObject(intent.data, path)) &&
        (await h.fingerprint(path)).sha === sha &&
        (await h.sameObject(intent.data, path))
      if (installed) await h.flush(path)
      return installed
    } catch (error) {
      if (!missing(error)) throw error
    }
    return false
  }
  /** Whether an interrupted publication had been recorded as finished, on a host that cannot tell
   * one file from another with the same bytes. Exactly those bytes still have to be there. It only
   * tells recovery which version the bytes are, never that nobody has touched the file. */
  async finished(receipt: string, path: string, sha: string): Promise<boolean> {
    const h = this.host,
      id = idOf(receipt),
      folder = h.root + '/objects/' + id
    h.validate(path)
    if (h.sameObject || !(await h.stat(folder + '/intent.json'))) return false
    if (
      !(await h.stat(folder + '/complete')) &&
      !(await h.stat(h.root + '/completed/' + id + '.json'))
    )
      return false
    const intent = JSON.parse(
      new TextDecoder().decode(await h.read(folder + '/intent.json'))
    ) as Intent
    if (intent.destination !== path || !['write', 'install'].includes(intent.kind)) return false
    return intent.incoming?.sha === sha && (await this.standsAt(path, intent.incoming))
  }
  async discard(receipt: string): Promise<void> {
    const key = this.host.root + '/' + idOf(receipt)
    if (this.host.active.has(key)) throw new ConditionalEntryActive(receipt)
    this.host.active.add(key)
    try {
      await this.discardOwned(receipt)
    } finally {
      this.host.active.delete(key)
    }
  }
  private async discardOwned(receipt: string, settledIntent?: Intent): Promise<void> {
    const h = this.host,
      id = idOf(receipt),
      folder = h.root + '/objects/' + id
    const marker = h.root + '/retiring/' + id + '.json'
    let state: { intent?: Intent; reviewArchive?: string } | undefined
    if (await h.stat(marker)) {
      try {
        state = JSON.parse(new TextDecoder().decode(await h.read(marker)))
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        if (
          (await h.stat(h.root + '/review/' + id + '.json')) &&
          (await h.stat(folder + '/intent.json')) &&
          (await this.settleNativeWriteReview(id, true))
        )
          return
      }
    }
    if (state?.reviewArchive !== undefined) {
      await this.finishReviewArchive(id, state.reviewArchive)
      return
    }
    if (!state) {
      let intent: Intent | undefined
      if (settledIntent) {
        // The caller has just durably completed this active operation. Restart
        // cleanup still reads its journal; same-process cleanup need not read it back.
        intent = settledIntent
      } else if (await h.stat(folder + '/intent.json')) {
        // Public effects require an active pointer. An unindexed allocation,
        // or a rollback that already restored its victim, owns only scratch.
        if (await h.stat(folder + '/complete')) {
          intent = JSON.parse(new TextDecoder().decode(await h.read(folder + '/intent.json')))
        } else if (
          (await h.stat(h.root + '/active/' + id + '.json')) ||
          (await h.stat(h.root + '/completed/' + id + '.json')) ||
          (await h.stat(folder + '/victim')) ||
          (await h.stat(folder + '/late-effect.json'))
        ) {
          throw new EngineError('io', 'installation has not settled')
        } else if (await h.stat(h.root + '/review/' + id + '.json')) {
          const rolledBack = JSON.parse(
            new TextDecoder().decode(await h.read(folder + '/intent.json'))
          ) as Intent
          if (!rolledBack.receipt) throw new EngineError('io', 'installation has not settled')
        }
      } else if (await h.stat(h.root + '/completed/' + id + '.json')) {
        intent = JSON.parse(
          new TextDecoder().decode(await h.read(h.root + '/completed/' + id + '.json'))
        )
      } else if (await h.stat(folder + '/victim')) {
        throw new EngineError('io', 'unsettled victim has no retirement intent')
      } else if (
        !(await h.stat(marker)) &&
        !(await h.stat(folder)) &&
        !(await h.stat(h.root + '/review/' + id + '.json'))
      )
        return
      state = { intent }
      if (await h.stat(marker)) await h.remove(marker)
      await h.mkdir(h.root + '/retiring')
      await this.record(marker, state)
    }
    if (state.intent) {
      await h.flush(state.intent.destination ?? state.intent.path, true)
      await this.retireVictim(folder, state.intent)
    }
    if (await h.stat(folder + '/victim')) {
      // This is an unresolved review, not interrupted metadata deletion. Keep its
      // intact intent and victim rather than retrying destructive cleanup on startup.
      if (await h.stat(marker)) await h.remove(marker)
      await h.flush(marker, true)
      return
    }
    for (const path of [
      folder + '/data',
      folder + '/allocation',
      folder + '/complete',
      folder + '/late-effect.json',
      folder + '/restored',
      folder + '/intent.json',
      h.root + '/completed/' + id + '.json',
      h.root + '/active/' + id + '.json',
      h.root + '/review/' + id + '.json',
    ]) {
      if (await h.stat(path)) await h.remove(path)
    }
    if ((!state.intent || state.intent.checked) && (await h.stat(folder + '/data-restored')))
      await h.remove(folder + '/data-restored')
    await this.clearPlans(folder)
    if (h.rmdir && (await h.stat(folder))) await h.rmdir(folder)
    await h.flush(folder, true)
    if (await h.stat(marker)) await h.remove(marker)
    await h.flush(marker, true)
  }
}
