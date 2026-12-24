import { DeviceIntentStore } from '@/services/DeviceIntentStore'
import type { App } from 'obsidian'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { storageOf } from '@/sync/vaultWrites'
import { newStateId } from '@/sync/ids'
import { CONNECTION_KEY, inspectConnection } from '@/sync/connection'
import { LEDGER_KEY, type LocalStorage } from '@/sync/ledgerId'
import { ScriptProvenance, type ScriptBinding } from './ScriptProvenance'
import { selectedConnectionStorage } from '@/sync/connectionRegistry'
import { assertCurrentScriptConnection, scriptOutsideEverySyncScope } from './scriptConnection'
import { ScriptRevision } from './ScriptRevision'
import { assertNoScriptContextHold, SCRIPT_CONTEXT_HOLD_FILE } from './scriptContextHold'
import { localScriptVersions } from './localScriptUpgrade'

export const SCRIPT_SENTINEL = '.abele-script-managed'
export const SCRIPT_TRUST_KEY = 'abele-script-provenance'
interface Descriptor {
  id: string
  binding: ScriptBinding
}
const database = (id: string) => `abele-script-provenance-${id}`
const revisions = new Map<string, ScriptRevision>()
interface ProvenanceRuntimeGuard {
  assertOwned(): void
  effect<T>(work: () => T): T
}

export class ScriptTrustRecoveryRequired extends Error {
  constructor(message: string) {
    super(
      `${message}. Review this script under Settings → Scripts → Library; if sync is connected, disconnect it first, then review and reconnect.`
    )
    this.name = 'ScriptTrustRecoveryRequired'
  }
}

/**
 * A shared or agent connection never runs the vault's scripts, reviewed or not. Read from both
 * the connection and the descriptor its engine wrote; anything but plainly personal refuses.
 */
export function assertScriptsNotShared(storage: LocalStorage | null, path: string): void {
  if (!storage || scriptOutsideEverySyncScope(storage, path)) return
  const descriptor = storage.loadLocalStorage(SCRIPT_TRUST_KEY) as {
    binding?: { facet?: unknown; grantId?: unknown }
  } | null
  const connection = selectedConnectionStorage(storage).loadLocalStorage(CONNECTION_KEY) as {
    facet?: unknown
    grantId?: unknown
  } | null
  for (const one of [descriptor?.binding, connection])
    if (one && ((one.facet ?? 'personal') !== 'personal' || one.grantId != null))
      throw new Error('Shared and agent connections refuse script execution')
}

/** Explicit recovery only, with sync stopped. A marker is never itself an approval. */
export async function recoverScriptProvenance(
  app: App,
  review: (binding: ScriptBinding) => Promise<boolean>,
  factory: IDBFactory = window.indexedDB
) {
  const storage = storageOf(app)
  assertNoScriptContextHold(storage)
  if (!storage || (await app.vault.adapter.exists(SCRIPT_CONTEXT_HOLD_FILE)))
    throw new Error('Script execution blocked while a protected context is isolated')
  const inspected = inspectConnection(storage)
  const c = inspected.connection
  if (inspected.damaged.length || c.serverUrl || c.enrolledUrl || c.vaultId || c.deviceId)
    throw new Error('Disconnect sync before reviewing script trust recovery, then reconnect')
  const id = newStateId()
  const value: Descriptor = {
    id,
    binding: {
      localVault: id,
      endpoint: 'local:',
      vaultId: 'local',
      principal: 'local',
      facet: 'personal',
      grantId: null,
    },
  }
  const previous = storage.loadLocalStorage(SCRIPT_TRUST_KEY)
  const context = JSON.stringify([previous, storage.loadLocalStorage(CONNECTION_KEY)])
  if (!(await review(value.binding))) throw new Error('Script recovery approval was declined')
  assertNoScriptContextHold(storage)
  if (
    (await app.vault.adapter.exists(SCRIPT_CONTEXT_HOLD_FILE)) ||
    context !==
      JSON.stringify([
        storage.loadLocalStorage(SCRIPT_TRUST_KEY),
        storage.loadLocalStorage(CONNECTION_KEY),
      ])
  )
    throw new Error('Script connection changed while its recovery approval was open')
  // Retain the old descriptor and database for diagnosis; never delete another path's evidence.
  await new DeviceIntentStore(app, factory).write(
    `abele-script-provenance-retired:${id}`,
    previous ?? null
  )
  assertNoScriptContextHold(storage)
  if (
    (await app.vault.adapter.exists(SCRIPT_CONTEXT_HOLD_FILE)) ||
    context !==
      JSON.stringify([
        storage.loadLocalStorage(SCRIPT_TRUST_KEY),
        storage.loadLocalStorage(CONNECTION_KEY),
      ])
  )
    throw new Error('Script connection changed while preserving recovery evidence')
  storage.saveLocalStorage(SCRIPT_TRUST_KEY, value)
  if (JSON.stringify(storage.loadLocalStorage(SCRIPT_TRUST_KEY)) !== JSON.stringify(value))
    throw new Error('Script provenance descriptor was not persisted')
  await app.vault.adapter.writeBinary(
    SCRIPT_SENTINEL,
    new TextEncoder().encode('Managed script provenance required\n').buffer as ArrayBuffer
  )
  return open(value, factory, true)
}

function descriptor(raw: unknown): Descriptor {
  if (!raw || typeof raw !== 'object') throw new Error('Script provenance descriptor is missing')
  const value = raw as Descriptor
  const b = value.binding
  if (
    typeof value.id !== 'string' ||
    !value.id ||
    !b ||
    b.localVault !== value.id ||
    typeof b.endpoint !== 'string' ||
    !b.endpoint ||
    typeof b.vaultId !== 'string' ||
    !b.vaultId ||
    typeof b.principal !== 'string' ||
    !b.principal ||
    !['personal', 'scoped'].includes(b.facet) ||
    (b.grantId !== null && typeof b.grantId !== 'string')
  )
    throw new Error('Script provenance descriptor is unreadable')
  return { id: value.id, binding: { ...b } }
}

async function open(
  value: Descriptor,
  factory: IDBFactory,
  fresh: boolean,
  guard?: ProvenanceRuntimeGuard
) {
  guard?.assertOwned()
  const store = await IndexedDbStateStore.open(factory, database(value.id), {
    effectGuard: guard ? () => guard.assertOwned() : undefined,
    identity: { key: 'script-local-vault', value: value.id },
  })
  try {
    guard?.assertOwned()
    let revision = revisions.get(value.id)
    if (!revision) {
      revision = new ScriptRevision()
      revisions.set(value.id, revision)
    }
    return { store, provenance: await ScriptProvenance.open(store, value.binding, fresh, revision) }
  } catch (error) {
    store.close()
    throw error
  }
}

/** The recovery marker is never a portable approval or a database ID to adopt on another vault. */
export async function activateScriptProvenance(
  app: App,
  binding: Omit<ScriptBinding, 'localVault'>,
  factory: IDBFactory,
  guard?: ProvenanceRuntimeGuard
) {
  guard?.assertOwned()
  const storage = storageOf(app)
  if (!storage) throw new Error('Durable local script provenance storage is unavailable')
  const raw = storage.loadLocalStorage(SCRIPT_TRUST_KEY) ?? null
  const marker = await app.vault.adapter.exists(SCRIPT_SENTINEL)
  guard?.assertOwned()
  if (raw === null && marker && !storage.loadLocalStorage(CONNECTION_KEY))
    throw new Error('Script provenance is missing; recovery is required')
  // A copied vault can carry the marker without this device's descriptor. The current
  // connection below must prove its binding before allocating an independent empty store.
  // Never read authority from the marker or reuse another device's identities/approvals.
  const fresh = raw === null
  const id = fresh ? newStateId() : descriptor(raw).id
  const value: Descriptor = { id, binding: { ...binding, localVault: id } }
  assertCurrentScriptConnection(storage, value.binding)
  guard?.assertOwned()
  storage.saveLocalStorage(SCRIPT_TRUST_KEY, value)
  if (JSON.stringify(storage.loadLocalStorage(SCRIPT_TRUST_KEY)) !== JSON.stringify(value))
    throw new Error('Script provenance descriptor was not persisted')
  guard?.assertOwned()
  const writeSentinel = () =>
    app.vault.adapter.writeBinary(
      SCRIPT_SENTINEL,
      new TextEncoder().encode('Managed script provenance required\n').buffer as ArrayBuffer
    )
  await (guard ? guard.effect(writeSentinel) : writeSentinel())
  guard?.assertOwned()
  const trust = await open(value, factory, fresh, guard)
  try {
    if (binding.facet === 'personal') {
      for (const version of localScriptVersions(app)) {
        guard?.assertOwned()
        await trust.provenance.preserveLocalVersion(version.path, version.sha)
        if (!(await trust.provenance.lookup(version.path)))
          await trust.provenance.record(version.path, `local:${newStateId()}`)
      }
    }
    return trust
  } catch (error) {
    trust.store.close()
    throw error
  }
}

/** Absence is local trust ONLY when there is no descriptor, connection, ledger or recovery marker. */
export async function scriptTrustFor(app: App, factory: IDBFactory = window.indexedDB) {
  const storage = storageOf(app)
  assertNoScriptContextHold(storage)
  if (await app.vault.adapter.exists(SCRIPT_CONTEXT_HOLD_FILE))
    throw new Error('Script execution blocked while a protected context is isolated')
  const raw = storage?.loadLocalStorage(SCRIPT_TRUST_KEY) ?? null
  if (raw === null) {
    const connection = storage?.loadLocalStorage(CONNECTION_KEY) as { vaultId?: string } | null
    const ledger = storage?.loadLocalStorage(LEDGER_KEY) as { stateId?: string } | null
    if (
      connection?.vaultId ||
      ledger?.stateId ||
      (await app.vault.adapter.exists(SCRIPT_SENTINEL))
    ) {
      throw new ScriptTrustRecoveryRequired(
        'Script provenance is missing; execution blocked until recovery'
      )
    }
    return null
  }
  try {
    const value = descriptor(raw)
    assertCurrentScriptConnection(storage, value.binding)
    return await open(value, factory, false)
  } catch (error) {
    throw new ScriptTrustRecoveryRequired(error instanceof Error ? error.message : String(error))
  }
}
