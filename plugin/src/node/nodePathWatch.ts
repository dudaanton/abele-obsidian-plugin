import { responseSchema } from '@abele/channel-protocol'
import type { NodeClient } from '@abele/node-client'
import {
  RepositoryChangeBatchSchema,
  WorkspaceChangeBatchSchema,
  type RepositoryChangeBatch,
  type RepositoryChangesCursor,
  type WorkspaceChangeBatch,
} from '@abele/node-protocol'
import type { PathTreeBatch } from './nodePathChanges'
import type { PathTarget } from './NodePathPort'
import { record, type ReadClient } from './nodePathWire'

/**
 * One target's watch: its lease, renewed while it is held, and its place in the node's change
 * stream. `changed` receives batches in order; `notify` asks for a full reread when one is
 * incomplete or missing, or the node lost track.
 */
export async function watchNodePath(
  client: ReadClient,
  capabilities: () => string[],
  target: PathTarget,
  notify: () => void,
  changed?: (batch: PathTreeBatch) => void
): Promise<() => void> {
  if (target.kind === 'workspace' && !capabilities().includes('node_path_v2')) return () => {}
  // A git copy and a plain folder each have their own stream on the node.
  const streaming =
    !!changed &&
    capabilities().includes(
      target.kind === 'worktree' ? 'repository_changes_v1' : 'workspace_changes_v1'
    )
  let cursor: RepositoryChangesCursor | undefined
  /** Batches that arrived before the lease said where the stream stands. */
  const early: (RepositoryChangeBatch | WorkspaceChangeBatch)[] = []
  let lease: Awaited<ReturnType<NodeClient['repository']['watch']>> | undefined
  const acquire = () =>
    target.kind === 'workspace'
      ? client.nodePath.watch(
          streaming
            ? { workspace_id: target.id, changes: cursor ?? null }
            : { workspace_id: target.id }
        )
      : client.repository.watch({
          worktree_id: target.id,
          ...(streaming ? { changes: cursor ?? null } : {}),
          ...(capabilities().includes('repository_watch_renewal_v1') && lease
            ? { subscription_id: lease.subscription_id }
            : {}),
        })
  const release = (subscription_id: string) =>
    target.kind === 'workspace'
      ? client.nodePath.unwatch({ workspace_id: target.id, subscription_id })
      : client.repository.unwatch({ worktree_id: target.id, subscription_id })
  const follow = (batch: RepositoryChangeBatch | WorkspaceChangeBatch) => {
    if (!cursor) {
      if (early.length < 64) early.push(batch)
      return
    }
    if (batch.stream_id === cursor.stream_id && batch.revision <= cursor.revision) return
    const next = { stream_id: batch.stream_id, revision: batch.revision }
    const inOrder =
      batch.complete &&
      batch.stream_id === cursor.stream_id &&
      batch.revision === cursor.revision + 1
    cursor = next
    if (!inOrder) {
      console.debug('[Abele] node path: rereading the files', {
        reason: 'reason' in batch ? batch.reason : 'revision gap',
        to: next,
      })
      notify()
    } else changed!({ entries: batch.entries, git: 'git' in batch && batch.git !== null })
  }
  /** False on a node without the stream: the caller rereads as it always did. */
  const adopt = (lease: Awaited<ReturnType<typeof acquire>>) => {
    if (!streaming || !lease.changes) return false
    const pending = early.splice(0)
    if (lease.refresh_required) {
      // The first lease only says where the stream starts: the caller reads the files after
      // the watch is up. A later one means batches were lost.
      if (cursor) notify()
      cursor = lease.changes
      // Behind the lease is fine: the node says every batch since is on its way here.
    } else cursor ??= lease.changes
    for (const batch of pending) follow(batch)
    return true
  }
  let stopped = false,
    timer: number | undefined
  const stop = client.onEvent((event) => {
    if (event.type === 'repository.changed') {
      const batch =
        streaming && target.kind === 'worktree'
          ? responseSchema(RepositoryChangeBatchSchema).safeParse(event.data)
          : null
      if (batch?.success && batch.data.worktree_id === target.id) follow(batch.data)
      else if (
        streaming &&
        target.kind === 'worktree' &&
        record(event.data).worktree_id === target.id
      ) {
        console.debug(
          '[Abele] node path: unreadable repository batch; rereading the files',
          batch && !batch.success ? batch.error : undefined
        )
        notify()
      }
      return
    }
    if (event.type === 'workspace.files_changed') {
      const batch =
        streaming && target.kind === 'workspace'
          ? responseSchema(WorkspaceChangeBatchSchema).safeParse(event.data)
          : null
      if (batch?.success && batch.data.workspace_id === target.id) follow(batch.data)
      else if (
        streaming &&
        target.kind === 'workspace' &&
        record(event.data).workspace_id === target.id
      ) {
        console.debug(
          '[Abele] node path: unreadable workspace batch; rereading the files',
          batch && !batch.success ? batch.error : undefined
        )
        notify()
      }
      return
    }
    if (
      (event.type === 'repository.invalidated' &&
        target.kind === 'worktree' &&
        record(event.data).worktree_id === target.id &&
        // On the change stream every filesystem edit arrives as a batch.
        !(streaming && cursor && record(event.data).reason === 'filesystem')) ||
      (event.type === 'workspace.invalidated' &&
        target.kind === 'workspace' &&
        record(event.data).workspace_id === target.id &&
        !(streaming && cursor && record(event.data).reason === 'filesystem')) ||
      event.type === 'stream.redacted'
    )
      notify()
  })
  try {
    lease = await acquire()
  } catch (error) {
    stop()
    throw error
  }
  adopt(lease)
  const renew = async () => {
    const previous = lease
    try {
      const next = await acquire()
      if (stopped) {
        await release(next.subscription_id)
        return
      }
      lease = next
      if (previous && previous.subscription_id !== next.subscription_id)
        await release(previous.subscription_id)
      if (!adopt(next)) notify()
    } catch (error) {
      // Reacquire after the node has forgotten an expired lease, keeping the stream cursor.
      if (
        target.kind === 'worktree' &&
        capabilities().includes('repository_watch_renewal_v1') &&
        lease === previous &&
        (error as { code?: unknown })?.code === 'unauthorized'
      )
        lease = undefined
      notify()
    }
    if (!stopped)
      timer = window.setTimeout(() => {
        void renew()
      }, 45000)
  }
  timer = window.setTimeout(() => {
    void renew()
  }, 45000)
  return () => {
    stopped = true
    window.clearTimeout(timer)
    stop()
    if (lease) void release(lease.subscription_id).catch(() => {})
  }
}
