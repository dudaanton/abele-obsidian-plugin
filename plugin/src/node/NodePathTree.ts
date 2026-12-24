import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { shallowRef, type Ref } from 'vue'
import { ChannelError } from '@abele/channel-protocol'
import type { RepositoryRevision } from '@abele/node-protocol'
import type { TreeEntry } from '@/components/nodeWork/types'
import { applyPathChanges, type PathTreeBatch } from './nodePathChanges'
import {
  pathTargetKey,
  type KnownPathRead,
  type NodePathPort,
  type PathInspection,
  type PathTarget,
  type PathTreePage,
  type TreeProgress,
} from './NodePathPort'

/** What the readings need of the model that shows them. */
export interface PathTreeOwner {
  port: NodePathPort
  online: Readonly<Ref<boolean>>
  disposed(): boolean
  /** Says which of an inspection's changes the person has not opened yet. */
  mark(target: PathTarget, inspection: PathInspection): PathInspection
  /** The node answered with a target's current state. */
  observed(): void
  /** Reads the target and its open files again, recovering a stale one. */
  reload(target: PathTarget): Promise<void>
  /** Runs a read; a stale target is dropped and read anew with `retryRead`. */
  recover(
    target: PathTarget,
    read: () => Promise<void>,
    renewWatch: boolean,
    retryRead: () => Promise<void>
  ): Promise<void>
  report(error: unknown): void
}

/**
 * What the node last said of each target: its tree and changes, how far each folder was read, and
 * the revision they were read at. Owns the order of reads: one at a time for a target, a burst of
 * listings sharing one, and answers from before a target was discarded dropped.
 */
export class NodePathTree {
  readonly inspections = shallowRef<Record<string, PathInspection>>({})
  readonly fileRefresh = shallowRef<Record<string, number>>({})
  readonly progress = shallowRef<Record<string, TreeProgress | undefined>>({})
  readonly cursors = shallowRef<Record<string, Record<string, string | null>>>({})
  private targetGenerations = new Map<string, number>()
  private treeGenerations = new Map<string, number>()
  private treeLoads = new Map<string, { dirty: boolean; promise: Promise<void> }>()
  private targetQueues = new Map<string, Promise<unknown>>()
  private folderLoads = new Map<string, Promise<void>>()
  private revisions = new Map<string, { at: number; read: KnownPathRead }>()
  private revisionEpochs = new Map<string, number>()
  private resourceEpochs = new Map<string, number>()
  private pageRevisions = new Map<string, Map<string, RepositoryRevision | undefined>>()
  /** Per target, the change batches applied so far and the latest of them. */
  private batches = new Map<string, { count: number; recent: PathTreeBatch[] }>()

  constructor(private readonly owner: PathTreeOwner) {}
  private get port(): NodePathPort {
    return this.owner.port
  }
  private get online(): Readonly<Ref<boolean>> {
    return this.owner.online
  }
  private get disposed(): boolean {
    return this.owner.disposed()
  }
  /** Moves each time the target is discarded: reads and watches from before it are void. */
  epoch(target: PathTarget): number {
    return this.resourceEpochs.get(pathTargetKey(target)) ?? 0
  }
  /** Moves whenever the target's known revision does. */
  revisionEpoch(target: PathTarget): number {
    return this.revisionEpochs.get(pathTargetKey(target)) ?? 0
  }
  /** The listing under way for the target, if any. */
  pending(target: PathTarget): Promise<void> | undefined {
    return this.treeLoads.get(pathTargetKey(target))?.promise
  }
  discard(target: PathTarget): void {
    const key = pathTargetKey(target)
    this.invalidateRevision(target)
    this.resourceEpochs.set(key, (this.resourceEpochs.get(key) ?? 0) + 1)
    this.pageRevisions.delete(key)
    this.batches.delete(key)
    this.treeLoads.delete(key)
    for (const request of this.folderLoads.keys())
      if ((JSON.parse(request) as [string])[0] === key) this.folderLoads.delete(request)
    this.inspections.value = Object.fromEntries(
      Object.entries(this.inspections.value).filter(([id]) => id !== key)
    )
    this.cursors.value = Object.fromEntries(
      Object.entries(this.cursors.value).filter(([id]) => id !== key)
    )
  }
  refreshFiles(key: string, paths?: readonly string[]): void {
    const versions = { ...this.fileRefresh.value }
    for (const path of paths ?? [undefined]) {
      const entry = path === undefined ? key : JSON.stringify([key, path])
      versions[entry] = (versions[entry] ?? 0) + 1
    }
    this.fileRefresh.value = versions
  }
  async reloadTargetOnce(target: PathTarget, files = true): Promise<void> {
    if (this.disposed) return
    if (!files) return this.serialTarget(target, () => this.readTarget(target, false))
    this.invalidateRevision(target)
    const key = pathTargetKey(target),
      pending = this.treeLoads.get(key)
    if (pending) {
      pending.dirty = true
      return pending.promise
    }
    // Never continually supersede a large listing before it can publish. Burst invalidations
    // share this read and request one fresh observation afterwards, without losing freshness.
    const epoch = this.resourceEpochs.get(key) ?? 0
    const load = { dirty: false, promise: Promise.resolve() }
    this.treeLoads.set(key, load)
    load.promise = (async () => {
      do {
        load.dirty = false
        try {
          await this.serialTarget(target, () => this.readTarget(target, true))
        } catch (error) {
          if (!load.dirty) throw error
        }
      } while (load.dirty && !this.disposed && epoch === (this.resourceEpochs.get(key) ?? 0))
    })().finally(() => {
      if (this.treeLoads.get(key) === load) this.treeLoads.delete(key)
    })
    return load.promise
  }
  /**
   * Patches the rows a batch names in place; opened folders stay filled and nothing is read
   * again. The change list is read again — not the tree — when git state moved or a file in it
   * was touched, since its details come from the node's status.
   */
  applyBatch(target: PathTarget, batch: PathTreeBatch): void {
    if (this.disposed) return
    const key = pathTargetKey(target)
    const seen = this.batches.get(key) ?? { count: 0, recent: [] }
    seen.count++
    seen.recent.push(batch)
    if (seen.recent.length > 32) seen.recent.shift()
    this.batches.set(key, seen)
    // Reads after this observe the files again.
    const previous = this.inspections.value[key]?.revision
    this.invalidateRevision(target)
    this.patch(target, batch.entries)
    if (batch.entries.length)
      this.refreshFiles(key, [
        ...new Set(
          batch.entries.flatMap((entry) =>
            entry.change === 'deleted'
              ? [entry.path]
              : entry.change === 'renamed'
                ? [entry.from, entry.entry.path]
                : [entry.entry.path]
          )
        ),
      ])
    const listed = new Set((this.inspections.value[key]?.changes ?? []).map((c) => c.path))
    const touched = batch.entries.some((c) =>
      c.change === 'deleted'
        ? listed.has(c.path)
        : listed.has(c.entry.path) || (c.change === 'renamed' && listed.has(c.from))
    )
    if (batch.git || touched)
      void this.serialTarget(target, () => this.readTarget(target, false))
        .then(() => {
          const next = this.inspections.value[key]?.revision
          if (
            !this.disposed &&
            !batch.entries.length &&
            previous?.kind === 'working' &&
            next?.kind === 'working' &&
            previous.head !== next.head
          )
            this.refreshFiles(key)
        })
        .catch((e) => this.owner.report(e))
  }
  private patch(target: PathTarget, changes: PathTreeBatch['entries']): void {
    const key = pathTargetKey(target),
      current = this.inspections.value[key]
    if (!current || !changes.length) return
    const entries = applyPathChanges(
      current.entries,
      changes,
      target.kind === 'workspace' ? 'plain' : 'git'
    )
    if (entries === current.entries) return
    this.inspections.value = {
      ...this.inspections.value,
      [key]: this.owner.mark(target, { ...current, entries }),
    }
  }
  /** Where a read starts in the stream, to give it afterwards the batches that overtook it. */
  private batchMark(target: PathTarget) {
    return this.batches.get(pathTargetKey(target))?.count ?? 0
  }
  private catchUp(target: PathTarget, mark: number) {
    const seen = this.batches.get(pathTargetKey(target))
    if (!seen || seen.count === mark) return
    // More overtook the read than are kept: only reading it all again is right.
    if (seen.count - mark > seen.recent.length) {
      void this.owner.reload(target).catch((e) => this.owner.report(e))
      return
    }
    const missed = seen.recent.slice(Math.max(0, seen.recent.length - (seen.count - mark)))
    this.patch(
      target,
      missed.flatMap((batch) => batch.entries)
    )
  }
  private serialTarget<T>(target: PathTarget, read: () => Promise<T>): Promise<T> {
    const key = pathTargetKey(target),
      previous = this.targetQueues.get(key) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(read)
    this.targetQueues.set(key, next)
    void next
      .finally(() => {
        if (this.targetQueues.get(key) === next) this.targetQueues.delete(key)
      })
      .catch(() => {})
    return next
  }
  invalidateRevision(target: PathTarget): void {
    const key = pathTargetKey(target)
    this.revisions.delete(key)
    this.revisionEpochs.set(key, (this.revisionEpochs.get(key) ?? 0) + 1)
  }
  rememberRevision(target: PathTarget, read: KnownPathRead): void {
    const key = pathTargetKey(target),
      previous = this.revisions.get(key)
    const same =
      previous && JSON.stringify(previous.read.revision) === JSON.stringify(read.revision)
    if (
      previous?.read.revision.kind === 'working' &&
      read.revision.kind === 'working' &&
      Date.parse(read.revision.observed_at) < Date.parse(previous.read.revision.observed_at)
    )
      return
    // Reading bytes, another page, or metadata for A does not make A a new observation.
    const changes = read.changes ?? (same ? previous.read.changes : undefined)
    if (same && changes === previous.read.changes) return
    this.revisions.set(key, {
      at: same ? previous.at : Date.now(),
      read: { revision: read.revision, ...(changes ? { changes } : {}) },
    })
    this.revisionEpochs.set(key, (this.revisionEpochs.get(key) ?? 0) + 1)
  }
  knownRead(target: PathTarget): KnownPathRead | undefined {
    const known = this.revisions.get(pathTargetKey(target))
    return known && Date.now() - known.at < 30000 ? known.read : undefined
  }
  private setProgress(target: PathTarget, state?: TreeProgress['state'], error = ''): void {
    const count = (entries: TreeEntry[]): number =>
      entries.reduce((total, entry) => total + 1 + count(entry.children ?? []), 0)
    const key = pathTargetKey(target)
    this.progress.value = {
      ...this.progress.value,
      [key]: state
        ? { state, count: count(this.inspections.value[key]?.entries ?? []), error }
        : undefined,
    }
  }
  private publishPage(
    target: PathTarget,
    path: string,
    page: PathTreePage,
    append: boolean,
    /** Keep the entries already read inside folders that are still there. */
    retain = false
  ): void {
    const key = pathTargetKey(target),
      current = this.inspections.value[key] ?? { entries: [], changes: [] }
    const kept = (previous: TreeEntry[]) => {
      const known = new Map(previous.map((entry) => [entry.path, entry]))
      return page.entries.map((entry) => {
        const before = known.get(entry.path)
        return entry.children === undefined &&
          before?.kind === entry.kind &&
          before.children !== undefined
          ? { ...entry, children: before.children }
          : entry
      })
    }
    const merge = (previous: TreeEntry[]) =>
      append
        ? [...new Map([...previous, ...page.entries].map((entry) => [entry.path, entry])).values()]
        : retain
          ? kept(previous)
          : page.entries
    const walk = (entries: TreeEntry[]): TreeEntry[] =>
      entries.map((entry) =>
        entry.path === path
          ? { ...entry, children: merge(entry.children ?? []) }
          : entry.children
            ? { ...entry, children: walk(entry.children) }
            : entry
      )
    const entries = path ? walk(current.entries) : merge(current.entries)
    this.inspections.value = {
      ...this.inspections.value,
      [key]: this.owner.mark(target, { ...current, entries }),
    }
    this.cursors.value = {
      ...this.cursors.value,
      [key]: { ...(path || append ? this.cursors.value[key] : {}), [path]: page.cursor },
    }
    const revisions =
      path || append
        ? (this.pageRevisions.get(key) ?? new Map())
        : new Map<string, RepositoryRevision | undefined>()
    revisions.set(path, page.revision)
    this.pageRevisions.set(key, revisions)
    if (page.revision) {
      const known = this.revisions.get(key)?.read
      const changes =
        known && JSON.stringify(known.revision) === JSON.stringify(page.revision)
          ? known.changes
          : undefined
      this.rememberRevision(target, { revision: page.revision, ...(changes ? { changes } : {}) })
    }
    this.setProgress(target, 'reading')
  }
  /** An unread folder, or `more` of one whose cursor says there is more. */
  loadDirectory(target: PathTarget, path: string, more: boolean): Promise<void> {
    const tree = this.port.tree
    if (!tree) return Promise.resolve()
    const key = pathTargetKey(target),
      requestKey = JSON.stringify([key, path])
    const pending = this.folderLoads.get(requestKey)
    if (pending !== undefined) return pending
    const cursor = this.cursors.value[key]?.[path]
    if (more ? !cursor : cursor !== undefined) return Promise.resolve()
    const retainedFolder = (entries: TreeEntry[]): TreeEntry | undefined => {
      for (const entry of entries) {
        if (entry.path === path) return entry
        const nested = retainedFolder(entry.children ?? [])
        if (nested) return nested
      }
    }
    if (!more && retainedFolder(this.inspections.value[key]?.entries ?? [])?.children !== undefined)
      return Promise.resolve()
    const read = this.serialTarget(target, async () => {
      if (this.disposed) return
      const epoch = this.resourceEpochs.get(key) ?? 0
      if (!this.online.value) throw new UiError(uiMessage('streamBError.b4836687ce'))
      this.setProgress(target, 'reading')
      const activeCursor = more ? this.cursors.value[key]?.[path] : undefined
      if (more && !activeCursor) return
      const revision = more
        ? this.pageRevisions.get(key)?.get(path)
        : this.knownRead(target)?.revision
      if (more && target.kind === 'worktree' && !revision)
        throw new UiError(uiMessage('streamBError.29f751894a'))
      const mark = this.batchMark(target)
      const page = await tree.call(this.port, target, path, activeCursor ?? undefined, revision)
      if (this.disposed || epoch !== (this.resourceEpochs.get(key) ?? 0)) return
      if (more && page.cursor === activeCursor)
        throw new UiError(uiMessage('streamBError.fd3e95b2aa'))
      this.publishPage(target, path, page, more)
      this.catchUp(target, mark)
      this.setProgress(target)
    }).catch((error: unknown) => {
      if (!this.disposed)
        this.setProgress(
          target,
          'failed',
          error instanceof Error ? error.message : 'Could not read folder'
        )
      throw error
    })
    const recovering = this.owner.recover(
      target,
      () => read,
      true,
      () => this.reloadTargetOnce(target)
    )
    this.folderLoads.set(requestKey, recovering)
    return recovering.finally(() => {
      if (this.folderLoads.get(requestKey) === recovering) this.folderLoads.delete(requestKey)
    })
  }
  private async readTarget(target: PathTarget, files: boolean): Promise<void> {
    if (this.disposed) return
    const epoch = this.resourceEpochs.get(pathTargetKey(target)) ?? 0
    const outdated = () =>
      this.disposed || epoch !== (this.resourceEpochs.get(pathTargetKey(target)) ?? 0)
    if (files && this.port.tree) {
      this.setProgress(target, 'reading')
      try {
        const mark = this.batchMark(target)
        const read = this.port.tree
        const tree = (
          at: PathTarget,
          path: string,
          cursor?: string,
          revision?: RepositoryRevision
        ) => read.call(this.port, at, path, cursor, revision)
        const first = await tree(target, '')
        if (outdated()) return
        // A refresh keeps the folders the person opened filled, and as many of each one's pages
        // as were loaded, while it reads each again at the new observation: a folder is swapped
        // in only once all of them are read, so the tree neither collapses, shortens nor jumps.
        const previous = this.inspections.value[pathTargetKey(target)]?.entries ?? []
        const opened: { path: string; loaded: number }[] = []
        const walk = (entries: TreeEntry[]) =>
          entries.forEach((entry) => {
            if (entry.children === undefined) return
            opened.push({ path: entry.path, loaded: entry.children.length })
            walk(entry.children)
          })
        walk(previous)
        const pages = async (path: string, page: PathTreePage, loaded: number) => {
          const entries = new Map(page.entries.map((entry) => [entry.path, entry]))
          let cursor = page.cursor
          while (cursor && entries.size < loaded && !this.disposed) {
            const next: PathTreePage = await tree(target, path, cursor, page.revision)
            if (next.cursor === cursor) break
            next.entries.forEach((entry) => entries.set(entry.path, entry))
            cursor = next.cursor
          }
          return { ...page, entries: [...entries.values()], cursor }
        }
        const page = await pages('', first, previous.length)
        if (outdated()) return
        this.publishPage(target, '', page, false, true)
        for (const { path, loaded } of opened) {
          try {
            const folder = await pages(
              path,
              await tree(target, path, undefined, page.revision),
              loaded
            )
            if (outdated()) return
            this.publishPage(target, path, folder, false, true)
          } catch (error) {
            console.debug('[Abele] node path: an opened folder was not read again', path, error)
            if (
              error instanceof ChannelError &&
              ['stale_resource', 'stale_revision', 'stale_cursor'].includes(error.code)
            )
              throw error
          }
        }
        this.catchUp(target, mark)
        await this.readTarget(target, false)
        if (!this.disposed) this.setProgress(target)
      } catch (error) {
        if (!this.disposed)
          this.setProgress(
            target,
            'failed',
            error instanceof Error ? error.message : 'Could not read folder'
          )
        throw error
      }
      return
    }
    const key = pathTargetKey(target),
      generation = (this.targetGenerations.get(key) ?? 0) + 1
    this.targetGenerations.set(key, generation)
    const treeGeneration = files ? (this.treeGenerations.get(key) ?? 0) + 1 : undefined
    if (treeGeneration !== undefined) this.treeGenerations.set(key, treeGeneration)
    let inspection: PathInspection
    const revision = this.knownRead(target)?.revision
    try {
      inspection = await this.port.inspect(target, files, revision)
    } catch (error) {
      if (!revision || !(error instanceof ChannelError) || error.code !== 'stale_revision')
        throw error
      // Recording writes can expire metadata after the tree was read. Keep that tree and
      // observe current metadata rather than restarting the entire listing and watch.
      inspection = await this.port.inspect(target, files, undefined)
    }
    if (outdated()) return
    const current = this.inspections.value[key]
    if (generation !== this.targetGenerations.get(key)) {
      // A metadata-only read must not cancel the only in-flight file listing. Keep the
      // newer metadata, but admit this tree unless another full listing superseded it.
      if (!files || treeGeneration !== this.treeGenerations.get(key)) return
      if (current) inspection = { ...current, entries: inspection.entries }
    } else if (!files && current) inspection.entries = current.entries
    this.inspections.value = {
      ...this.inspections.value,
      [key]: this.owner.mark(target, inspection),
    }
    if (inspection.revision)
      this.rememberRevision(target, { revision: inspection.revision, changes: inspection.changes })
    this.owner.observed()
  }
}
