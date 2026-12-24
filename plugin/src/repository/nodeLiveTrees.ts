import type { RepositoryChangeBatch, RepositoryChangesCursor } from '@abele/node-protocol'
import type { TreeNode } from './model'
import { applyTreeChanges } from './nodeTreeChanges'
import type { RepositoryChange } from './source'

/** The source whose trees are kept current. */
export interface NodeLiveOwner {
  readonly identity: { workspace: string }
  /** Named in the log beside every batch. */
  readonly subscription?: string
  refresh(): void
  /** The next read of the current files observes them afresh. */
  observeAgain(): void
  emit(event: RepositoryChange): void
}

/**
 * Where the node's change stream stands, and the trees that follow it. A tree handed out is
 * patched by every batch until a gap in the stream means everything has to be read again.
 */
export class NodeLiveTrees {
  /** Set once a lease came with the change stream. */
  streaming = false
  private cursor?: RepositoryChangesCursor
  /** Batches that arrived before the lease said where the stream stands. */
  private early: RepositoryChangeBatch[] = []
  /** Bumped by every reread: what was read before it no longer follows the stream. */
  private epoch = 0
  /** The latest complete batches of this epoch, so a read that overlapped them catches up. */
  private recent: RepositoryChangeBatch[] = []
  /** Where the stream stood when each observation of the current files was taken. */
  private observedAt = new Map<string, { epoch: number; revision: number }>()
  /** Roots of the trees of the current files handed out, patched by every batch. */
  private liveRoots = new WeakSet<TreeNode>()
  private liveTrees = new Set<WeakRef<TreeNode>>()
  constructor(private readonly owner: NodeLiveOwner) {}
  /** Where the stream stands; undefined until the first lease says it. */
  get at() {
    return this.cursor
  }
  isLive(root: TreeNode) {
    return this.liveRoots.has(root)
  }
  /** Patches this tree from now on. */
  follow(root: TreeNode) {
    this.liveRoots.add(root)
    this.liveTrees.add(new WeakRef(root))
  }
  /** For the log: where the stream stood for an observation, and where it stands now. */
  standing(key: string) {
    return {
      streaming: this.streaming,
      at: this.observedAt.get(key) ?? null,
      cursor: this.cursor ?? null,
      epoch: this.epoch,
    }
  }
  mark() {
    return this.streaming && this.cursor
      ? { epoch: this.epoch, revision: this.cursor.revision }
      : null
  }
  /** Remembers where the stream stood when the current files were observed as `key`. */
  observed(key: string, mark: NonNullable<ReturnType<NodeLiveTrees['mark']>>) {
    this.observedAt.set(key, mark)
    if (this.observedAt.size > 64) this.observedAt.delete(this.observedAt.keys().next().value!)
  }
  /**
   * Applies to a tree read at `revision` the batches that came after its observation. False when
   * that cannot be known — taken before the stream, before a reread, or too long ago — and the
   * tree has to be read again instead.
   */
  catchUp(root: TreeNode, key: string) {
    const mark = this.observedAt.get(key)
    if (!mark || !this.cursor || mark.epoch !== this.epoch) return false
    const missed = this.recent.filter((batch) => batch.revision > mark.revision)
    if (missed.length !== this.cursor.revision - mark.revision) return false
    for (const batch of missed) if (batch.complete) applyTreeChanges(root, batch.entries)
    return true
  }
  /** Nothing handed out so far follows the stream any more; it is all read again. */
  forget(reason: string) {
    console.debug('[Abele] node repository: the trees handed out stop following the stream', {
      reason,
      epoch: this.epoch,
    })
    this.epoch++
    this.recent = []
    this.observedAt.clear()
    this.liveRoots = new WeakSet()
    this.liveTrees.clear()
  }
  /** Rereads everything once; batches after `cursor` describe what changes from there. */
  reread(cursor?: RepositoryChangesCursor) {
    this.forget('reread')
    this.cursor = cursor
    this.owner.refresh()
    this.owner.emit({ kind: 'workspace' })
  }
  /** The lease says where the stream stands; batches that came before it are applied now. */
  leased(changes: RepositoryChangesCursor, refreshRequired: boolean) {
    this.streaming = true
    const early = this.early.splice(0)
    if (refreshRequired) this.reread(changes)
    // Behind the lease is fine: the node says every batch since is on its way here.
    else if (!this.cursor) this.cursor = changes
    for (const batch of early) this.changed(batch)
  }
  changed(batch: RepositoryChangeBatch) {
    console.debug('[Abele] node repository: batch received', {
      workspace: this.owner.identity.workspace,
      subscription: this.owner.subscription,
      cursor: this.cursor,
      stream: batch.stream_id,
      revision: batch.revision,
      complete: batch.complete,
    })
    if (!this.cursor) {
      // The lease has not said yet where the stream stands; keep it until it does.
      if (this.early.length < 64) this.early.push(batch)
      return
    }
    if (batch.stream_id === this.cursor.stream_id && batch.revision <= this.cursor.revision) return
    const next = { stream_id: batch.stream_id, revision: batch.revision }
    if (
      !batch.complete ||
      batch.stream_id !== this.cursor.stream_id ||
      batch.revision !== this.cursor.revision + 1
    ) {
      console.debug('[Abele] node repository: rereading the files', {
        reason: 'reason' in batch ? batch.reason : 'revision gap',
        from: this.cursor,
        to: next,
      })
      this.reread(next)
      return
    }
    this.cursor = next
    this.recent.push(batch)
    if (this.recent.length > 32) this.recent.shift()
    // Reads after this one observe the files again; rows on screen are patched, not reread.
    this.owner.observeAgain()
    if (batch.entries.length) {
      let paths: string[] | null = null
      for (const ref of this.liveTrees) {
        const root = ref.deref()
        if (root) paths = applyTreeChanges(root, batch.entries)
        else this.liveTrees.delete(ref)
      }
      if (!paths)
        paths = batch.entries.flatMap((e) =>
          e.change === 'deleted'
            ? [e.path]
            : e.change === 'renamed'
              ? [e.from, e.entry.path]
              : [e.entry.path]
        )
      this.owner.emit({ kind: 'tree', paths: [...new Set(paths)] })
    }
    if (batch.git)
      this.owner.emit({ kind: 'status', paths: batch.git.status.map((row) => row.path) })
  }
}
