import type { V2EngineClient } from '@abele/sync-sdk/core'
import type { SyncState } from './status'

/**
 * The pull after a restore, and the state to announce it with (`restoredNotice`).
 *
 * The server has already restored the file, so a pull that fails takes nothing back: it is not a
 * failed restore, and pressing Restore again would only send a second one. The file arrives with
 * the next sync that gets through, which is what `offline` says.
 */
export async function pullRestored(
  sync: {
    syncNow(clients?: readonly V2EngineClient[]): Promise<void>
    status: { value: { state: SyncState } }
  },
  clients?: readonly V2EngineClient[]
): Promise<SyncState> {
  try {
    await sync.syncNow(clients)
  } catch (error) {
    console.debug('[abele-sync] restored on the server; the pull after it failed', error)
    return sync.status.value.state === 'paused' ? 'paused' : 'offline'
  }
  return sync.status.value.state
}
