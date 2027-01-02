import type { ReopeningDatabase } from '@/node/reopeningDatabase'
import {
  mergeHostChange,
  OPENING_HISTORY,
  OPENING_PREFIX,
  type HostChange,
  type HostRecord,
} from './hostSyncRecords'
import { RECORDS, recordKey, STORE } from './hostSyncSchema'
import { completion, wait } from './idbRequests'

export const SNAPSHOT_RETRY_PREFIX = '!snapshot-retry:'
export function snapshotChanges(batch: readonly HostChange[]): HostChange[] {
  const retries = new Map<string, HostChange>()
  for (const change of batch) {
    if (
      change.key !== 'abele-sync-settings-sections-v1' &&
      change.key !== 'abele-external-last-opened-v1'
    )
      continue
    const id = JSON.stringify([change.key, change.id])
    const prior = retries.get(id)
    retries.set(id, { ...change, before: prior ? prior.before : change.before })
  }
  return [...retries.values()]
}

export function stageSnapshotRetry(
  db: ReopeningDatabase,
  namespace: string,
  key: string,
  value: HostChange[]
): Promise<void> {
  return db.transaction(STORE, 'readwrite', undefined, async (tx) => {
    const done = completion(tx, 'cannot retain pending settings snapshots')
    void done.catch(() => {})
    try {
      await wait(tx.objectStore(STORE).put({ namespace, key, value }))
      await done
    } catch (error) {
      try {
        tx.abort()
      } catch {
        /* Already settled. */
      }
      await done.catch(() => {})
      throw error
    }
  })
}

export async function readSnapshotRetries(
  db: IDBDatabase,
  namespace: string
): Promise<{ key: string; value: HostChange[] }[]> {
  const tx = db.transaction(STORE, 'readonly')
  return new Promise((resolve, reject) => {
    const rows: { key: string; value: HostChange[] }[] = []
    const request = tx.objectStore(STORE).openCursor()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) {
        resolve(rows)
        return
      }
      const [scope, key] = cursor.primaryKey as [string, string]
      if (scope < namespace || (scope === namespace && key < SNAPSHOT_RETRY_PREFIX)) {
        cursor.continue([namespace, SNAPSHOT_RETRY_PREFIX])
        return
      }
      if (scope !== namespace || !key.startsWith(SNAPSHOT_RETRY_PREFIX)) {
        resolve(rows)
        return
      }
      const value: unknown = cursor.value.value
      if (
        !Array.isArray(value) ||
        value.some(
          (row) =>
            !row ||
            typeof row !== 'object' ||
            typeof row.key !== 'string' ||
            (!(row.id === '!header' && row.after && typeof row.after === 'object') &&
              !(
                row.key === OPENING_HISTORY &&
                typeof row.id === 'string' &&
                row.id.startsWith(OPENING_PREFIX) &&
                (row.after === undefined || Number.isFinite(row.after))
              ))
        ) ||
        snapshotChanges(value).length !== value.length
      ) {
        reject(new Error('Pending settings snapshots require recovery'))
        return
      }
      rows.push({ key, value })
      cursor.continue()
    }
  })
}

/** Discovery is only a hint. Read, merge and retire the live receipt under one write lock.
 * Never stage a new receipt for replay: a concurrent writer may already have retired it. */
export async function replaySnapshotRetry(
  db: IDBDatabase,
  namespace: string,
  key: string
): Promise<void> {
  const tx = db.transaction([STORE, RECORDS], 'readwrite')
  const done = completion(tx, 'cannot replay pending settings snapshots')
  void done.catch(() => {})
  try {
    const receipts = tx.objectStore(STORE)
    const receipt = await wait<{ value: HostChange[] } | undefined>(receipts.get([namespace, key]))
    if (receipt) {
      const records = tx.objectStore(RECORDS)
      const current: HostRecord[] = []
      const merged: HostRecord[] = []
      let obsolete = false
      // Prepare the complete snapshot before writing any of it. A conflict retains
      // the whole receipt as evidence rather than applying a partial settings change.
      for (const change of receipt.value) {
        const row = await wait<HostRecord>(records.get(recordKey(namespace, change.key, change.id)))
        current.push(row)
        try {
          merged.push({
            namespace,
            key: change.key,
            id: change.id,
            keyId: recordKey(namespace, change.key, change.id),
            order: 0,
            ...row,
            value: mergeHostChange(change, row?.value),
          })
        } catch {
          obsolete = true
        }
      }
      if (obsolete) {
        await wait(
          receipts.put({
            namespace,
            key: '!snapshot-obsolete:' + key + ':' + crypto.randomUUID(),
            value: { changes: receipt.value, current, reason: 'concurrent snapshot changed' },
          })
        )
        console.debug('Settings snapshot retry retained as obsolete evidence')
      } else {
        for (const row of merged) {
          if (row.value === undefined) await wait(records.delete(row.keyId))
          else await wait(records.put(row))
        }
      }
      await wait(receipts.delete([namespace, key]))
    }
    await done
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* Already settled. */
    }
    await done.catch(() => {})
    throw error
  }
}
