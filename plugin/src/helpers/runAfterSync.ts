import { App } from 'obsidian'
import { isFullySynced, onStatusChange } from '@/sync/tokenSettlement'

/**
 * Waits for the vault to have settled before executing a callback.
 *
 * Two syncs can be moving a vault at once, so both are waited for in turn: Obsidian Sync
 * first, as this helper always did, and then Abele Sync. A script that renames notes or reads
 * a folder wants the disk to have stopped moving under it, and it does not care which service
 * was moving it.
 *
 * Neither wait is a promise that everything is up to date — it is a promise that nothing is in
 * flight. A device that is offline, paused or in error is not going to settle by being waited
 * on, and a callback held for that would simply never run.
 */
export function runAfterSync(app: App, callback: () => void): void {
  afterObsidianSync(app, () => afterAbeleSync(callback))
}

interface ObsidianSync {
  syncStatus?: string
  syncing?: boolean
  getStatus?(): string
  on(name: 'status-change', callback: () => void): unknown
  off(name: 'status-change', callback: () => void): void
}

/**
 * Whether Obsidian Sync has nothing in flight. Its instance is there even in a vault that never
 * used it, and paused, not connected to a vault or failing it will not say "fully synced" at
 * all. Until it has read its own data it knows none of this, and is waited for.
 *
 * Its `synced` status is not taken for settled: it says so for a moment on every connection too,
 * before the server has sent what changed. Only the text tells the two apart.
 */
function obsidianSyncSettled(sync: ObsidianSync): boolean {
  if (sync.syncStatus?.toLowerCase() === 'fully synced') return true
  if (sync.syncing) return false
  const status = sync.getStatus?.()
  return status !== undefined && ['paused', 'disconnected', 'error'].includes(status)
}

/** Waits for Obsidian Sync to have nothing in flight; off or settled, it is not waited for. */
function afterObsidianSync(app: App, callback: () => void): void {
  const plugin = (
    app as unknown as {
      internalPlugins?: {
        plugins?: { sync?: { enabled?: boolean; instance?: ObsidianSync } }
      }
    }
  ).internalPlugins?.plugins?.sync
  const sync = plugin?.instance

  if (!sync || plugin.enabled === false || obsidianSyncSettled(sync)) {
    callback()
    return
  }

  console.debug('[Abele] waiting for Obsidian Sync:', sync.syncStatus)
  const onStatusChange = () => {
    if (!obsidianSyncSettled(sync)) return
    sync.off('status-change', onStatusChange)
    callback()
  }

  sync.on('status-change', onStatusChange)
}

/** Waits for the Abele Sync engine to have nothing in flight. */
function afterAbeleSync(callback: () => void): void {
  if (isFullySynced()) {
    callback()
    return
  }

  // `done` rather than the unsubscribe alone: a status change while the callback runs would
  // otherwise reach a listener that has been removed from one copy of the set and not the other.
  let done = false
  const unsubscribe = onStatusChange(() => {
    if (done || !isFullySynced()) return
    done = true
    unsubscribe()
    callback()
  })
}
