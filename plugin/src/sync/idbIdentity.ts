import { EngineError } from '@abele/sync-sdk/core'
import { completion, lostTransaction, wait } from './idbRequests'

const META = 'meta'
const DATABASE_IDENTITY = 'database-identity-v1'
export interface DatabaseIdentity {
  key: string
  value: string
}
export interface StateOpenOptions {
  /** Plugin meta key checked exactly on every reopen; never initialized by the retry path. */
  identity?: DatabaseIdentity
  /** Checked before database creation/initialization and all later durable mutations. */
  effectGuard?: () => void
  retryInterruptedIdentityReads?: boolean
  existingOnly?: boolean
}
export class StateRecoveryRequired extends EngineError {
  constructor(cause?: unknown) {
    super(
      'io',
      'Sync recovery required: reopened storage lost or changed its identity; this engine is stopped before any retry',
      cause
    )
  }
}

/** Only initial open may add the generic store identity. Reopen always performs strict reads. */
export async function initializeDatabaseIdentity(
  db: IDBDatabase,
  assertEffect: () => void = () => {},
  existingOnly = false
): Promise<DatabaseIdentity> {
  assertEffect()
  // One serialized transaction: simultaneous initial connections cannot mint different IDs.
  const tx = db.transaction([META], existingOnly ? 'readonly' : 'readwrite')
  const done = completion(tx, 'cannot establish the database identity')
  try {
    const row = await wait<{ value: unknown } | undefined>(
      tx.objectStore(META).get(DATABASE_IDENTITY)
    )
    let value: unknown = row?.value
    if (row === undefined) {
      if (existingOnly) throw new StateRecoveryRequired()
      assertEffect()
      value = crypto.randomUUID()
      await wait(tx.objectStore(META).put({ key: DATABASE_IDENTITY, value }))
    }
    if (typeof value !== 'string' || !value) throw new StateRecoveryRequired()
    await done
    assertEffect()
    return { key: DATABASE_IDENTITY, value }
  } catch (error) {
    void done.catch(() => {})
    try {
      tx.abort()
    } catch {
      /* already completed */
    }
    throw error
  }
}

/** Bypass overlays and once()/reopen(): only the actual fresh database can prove identity. */
export async function verifyReopenedIdentity(
  db: IDBDatabase,
  checks: DatabaseIdentity[],
  retryInterruptedIdentityReads = false
): Promise<void> {
  const tx = db.transaction([META], 'readonly')
  // Submit the entire readonly batch while the transaction is active. A host
  // suspension between request callbacks must not turn the next get into a
  // request on an expired transaction.
  try {
    const rows = await Promise.all(
      checks.map((check) =>
        wait<{ value: unknown } | undefined>(tx.objectStore(META).get(check.key))
      )
    )
    if (checks.some((check, index) => rows[index]?.value !== check.value))
      throw new StateRecoveryRequired()
  } catch (cause) {
    // Reviews can retry interrupted requests without acting on unverified storage.
    // Engine ledgers keep their strict stop after an in-flight identity read fails.
    if (retryInterruptedIdentityReads && lostTransaction(cause)) throw cause
    throw cause instanceof StateRecoveryRequired ? cause : new StateRecoveryRequired(cause)
  }
}
