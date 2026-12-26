import { InspectionDirectories } from '../inspectionDirectories'
import { SyncTaskBudget } from '../syncTaskBudget'
import { readIdbSnapshot } from '../idbSnapshot'
import { nativeChunkPort } from '../vaultPathLinks'
import { vaultDisk } from '../vaultPathLinks'
import { guardedVaultAdapter, assertVaultPath, nativeOf } from '../vaultPathLinks'
import {
  connectionRoot,
  connectionPrivateArea,
  connectionJournalOwner,
  connectionPrivateRoot,
  withinRoot,
} from '../connectionPaths'
import {
  preservePrivateArtifacts,
  privateArtifactRecovered,
  privateRecoveryDirectory,
  privateRecoveryPath,
  showPrivateRecoveryNotice,
  finishRetainedWrites,
} from '../privateRecovery'
import { sha256 } from './hash'
import type { App } from 'obsidian'
import { BoundedVaultIo } from '../boundedVaultIo'
import { vaultInstallationEpoch } from '../installationEpoch'
import { stagingDirectory, stagingPathReserved } from '../stagingDirectory'
import { adapterWriteInFlight } from '../vaultWrites'
import { pathCoordinatorOf } from '../pathCoordinator'
import {
  cacheableInspectionIdentity,
  projectionInspectionIdentity,
  sameInspectionIdentity,
  trustedProjectionInspectionIdentity,
  type InspectionEntry,
} from './inspectionIdentity'

import { CommitOpSchema, ShaSchema, caseKey } from '@abele/sync-sdk/protocol'
import { z } from 'zod'
import { TokenConnectionRegistry } from '../tokenConnectionRegistry'
import type { DeviceConnection } from '../connection'
import { readLedgerId } from '../ledgerId'
import { LEDGER_BOOTSTRAP_KEY, LEDGER_PROOF_KEY } from '../ledgerRecovery'
import { ledgerCleanupIds } from '../ledgerCleanup'
import { IGNORE_FILE } from '../scope'
import { isDeviceLocalPluginState } from '../deviceLocalState'
import { wait, completion } from '../idbRequests'
import { IndexedDbStateStore, stateDatabaseName } from '../IndexedDbStateStore'
import { flushHostStorage, hostStorageOf } from '../hostSyncStorage'
import { WriteJournal } from '../writeJournal'
import { DISCONNECT_PROOF_KEY } from './attachmentStore'
import { installationBase, installationProofKey } from './installationProof'
import { deletedWhileAway, deletionSettled } from './settledDeletion'
import { WAITING_KEY, waitingFiles } from './waitingPlacements'
import { EXTERNAL_RETIRED_KEY } from './connectionSwitch'
import { SCOPED_CONNECTION_KEY, SCOPED_JOIN_KEY } from '../scoped/scopedJoin'
import {
  ConnectionBindingSchema,
  sameConnection,
  type ConnectionBinding,
  type ExternalOperation,
} from './records'
import { decodeExternalDocument, ExternalState } from './state'
import { MAX_PROJECTION_BYTES, recognizeProjection } from './projection'
import { inspectionCache } from './inspectionCache'
import {
  EXTERNAL_ACTIVATION_KEY,
  EXTERNAL_SWITCH_KEY,
  EXTERNAL_GENERATION_KEY,
  ExternalRecoveryRequired,
  externalInventory,
  RuntimeFence,
  type RecoveryStorage,
} from './recovery'

// Marker envelopes use the plugin's Zod version; binding semantics always use the
// canonical core parser, which may have a different Zod runtime.
const markerBinding = z.unknown().transform((input, ctx) => {
  const result = ConnectionBindingSchema.safeParse(input)
  if (!result.success) {
    ctx.addIssue({ code: 'custom', message: 'Invalid canonical connection binding' })
    return z.NEVER
  }
  return result.data
})
const activationSchema = z
  .object({
    schema: z.literal(1),
    ledgers: z
      .array(
        z
          .object({
            ledgerId: z.string().min(1),
            databaseName: z.string().min(1),
            databaseIdentity: z.string().min(1),
            binding: markerBinding,
            phase: z.enum(['preparing', 'active']),
          })
          .strict()
      )
      .min(1),
  })
  .strict()
type Activation = z.infer<typeof activationSchema>
function activation(storage: RecoveryStorage): Activation | null {
  const raw = hostStorageOf(storage).loadLocalStorage(EXTERNAL_ACTIVATION_KEY)
  if (raw == null) return null
  try {
    return activationSchema.parse(raw)
  } catch {
    throw new ExternalRecoveryRequired('activation marker is unreadable')
  }
}
function retiredLedgers(storage: RecoveryStorage): Activation['ledgers'] {
  const raw = storage.loadLocalStorage(EXTERNAL_RETIRED_KEY)
  if (raw == null) return []
  const parsed = z.array(activationSchema).safeParse(raw)
  if (!parsed.success) throw new ExternalRecoveryRequired('retired ledger inventory is unreadable')
  return parsed.data.flatMap((item) => item.ledgers)
}
/** The app was stopped while it prepared this ledger's first record. No file can be offloaded
 * before the ledger is active, and its own connection completes it at the next start. */
function preparedOnly(
  item: Activation['ledgers'][number],
  found: Awaited<ReturnType<typeof inspectExistingLedger>>
): boolean {
  if (item.phase !== 'preparing' || found?.identity !== item.databaseIdentity) return false
  const raw = found.metadata.get('plugin:external-files')
  if (raw === undefined) return true
  if (typeof raw !== 'string') return false
  const document = decodeExternalDocument(raw)
  return (
    document.ledgerId === item.ledgerId &&
    sameConnection(document.binding, item.binding) &&
    !document.files.length &&
    !document.operations.length
  )
}
/** Only explicitly activated, identity-checked journals contribute a vault-wide absence view. */
export async function activeExternalDocuments(storage: RecoveryStorage, factory: IDBFactory) {
  const documents = []
  for (const item of activation(storage)?.ledgers ?? []) {
    const found = await inspectExistingLedger(factory, item.databaseName, ['plugin:external-files'])
    const raw = found?.metadata.get('plugin:external-files')
    if (preparedOnly(item, found)) continue
    if (
      !found ||
      found.identity !== item.databaseIdentity ||
      typeof raw !== 'string' ||
      item.phase !== 'active'
    )
      throw new ExternalRecoveryRequired('activated evidence is unavailable')
    const document = decodeExternalDocument(raw)
    if (document.ledgerId !== item.ledgerId || !sameConnection(document.binding, item.binding))
      throw new ExternalRecoveryRequired('activated evidence binding changed')
    documents.push(document)
  }
  return documents
}
export async function retiredArtifactPaths(
  storage: RecoveryStorage,
  factory: IDBFactory | undefined,
  assertOwned: () => void
): Promise<Set<string>> {
  const paths = new Set<string>()
  for (const retired of retiredLedgers(storage)) {
    if (!factory) throw new ExternalRecoveryRequired('retired ledger storage is unavailable')
    assertOwned()
    const found = await inspectExistingLedger(factory, retired.databaseName, [
      'plugin:external-files',
    ])
    assertOwned()
    const saved = found?.metadata.get('plugin:external-files')
    if (!found || found.identity !== retired.databaseIdentity || typeof saved !== 'string')
      throw new ExternalRecoveryRequired('retired evidence is missing')
    const document = decodeExternalDocument(saved)
    if (!sameConnection(document.binding, retired.binding))
      throw new ExternalRecoveryRequired('retired evidence binding changed')
    for (const file of document.files)
      for (const artifact of file.retained) paths.add(artifact.path.normalize('NFC').toLowerCase())
    for (const op of document.operations)
      for (const artifact of op.ownedArtifacts)
        paths.add(artifact.path.normalize('NFC').toLowerCase())
  }
  return paths
}
/** Stub names an operation wrote or was about to write, journalled before their files exist. */
function stubPaths(op: ExternalOperation): string[] {
  const paths =
    op.kind === 'eviction'
      ? [op.targetPath]
      : ['projection-update', 'projection-move'].includes(op.kind)
        ? [op.sourcePath, op.targetPath]
        : []
  return paths.filter((path) => path !== null)
}
function persist(storage: RecoveryStorage, key: string, value: unknown): void {
  const target = key === EXTERNAL_ACTIVATION_KEY ? hostStorageOf(storage) : storage
  target.saveLocalStorage(key, value)
  if (JSON.stringify(target.loadLocalStorage(key)) !== JSON.stringify(value))
    throw new ExternalRecoveryRequired('migration bookkeeping was not persisted')
}

/** Read-only inspection of an explicitly owned name. No global namespace enumeration,
 * schema upgrade, new identity, or empty database allocation is permitted. */
/** With `keys`, only those rows and the identity are read: a ledger's other metadata
 * (large indexes among them) is never deserialized for a startup check. */
export async function inspectExistingLedger(
  factory: IDBFactory,
  name: string,
  keys?: readonly string[]
): Promise<{
  version: number
  identity: string | null
  metadata: Map<string, unknown>
} | null> {
  const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = factory.open(name)
    let absent = false
    request.onupgradeneeded = () => {
      absent = true
      request.transaction.abort()
    }
    request.onerror = () => (absent ? resolve(null) : reject(request.error))
    request.onsuccess = () => resolve(request.result)
  })
  if (!db) return null
  try {
    const tx = db.transaction('meta', 'readonly')
    const done = completion(tx, 'cannot inspect external dependencies')
    const meta = tx.objectStore('meta')
    const rows = keys
      ? (
          await Promise.all(
            ['database-identity-v1', ...keys].map((key) =>
              wait<{ key: string; value: unknown } | undefined>(meta.get(key))
            )
          )
        ).filter((row) => row !== undefined)
      : await readIdbSnapshot<{ key: string; value: unknown }>(meta, (row) => row.key)
    await done
    const metadata = new Map<string, unknown>()
    const budget = new SyncTaskBudget()
    for (const row of rows) {
      metadata.set(row.key, row.value)
      await budget.account(4096)
    }
    const identity = metadata.get('database-identity-v1')
    return {
      version: db.version,
      identity: typeof identity === 'string' ? identity : null,
      metadata,
    }
  } finally {
    db.close()
  }
}

type LedgerHead = { path: string; sha: string; size: number }
/** What ordinary sync last recorded for these files, read without opening the ledger. */
async function ledgerHeads(
  factory: IDBFactory,
  name: string,
  ids: string[]
): Promise<Map<string, LedgerHead>> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name)
    request.onupgradeneeded = () => request.transaction.abort()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    const tx = db.transaction('entries', 'readonly')
    const done = completion(tx, 'cannot inspect offloaded file heads')
    const index = tx.objectStore('entries').index('byFileId')
    const rows = await Promise.all(ids.map((id) => wait<LedgerHead | undefined>(index.get(id))))
    await done
    return new Map(ids.flatMap((id, at) => (rows[at] ? [[id, rows[at]] as const] : [])))
  } finally {
    db.close()
  }
}
/** Missing activated databases are refused before even the ordinary open can allocate one. */
export async function checkExternalMigration(app: App, factory: IDBFactory): Promise<void> {
  if (app.loadLocalStorage(EXTERNAL_SWITCH_KEY) != null)
    throw new ExternalRecoveryRequired('connection replacement is unfinished')
  const marker = activation(app)
  for (const item of [...(marker?.ledgers ?? []), ...retiredLedgers(app)]) {
    const found = await inspectExistingLedger(factory, item.databaseName, [])
    if (!found || found.identity !== item.databaseIdentity || found.version < 2)
      throw new ExternalRecoveryRequired(
        'activated ledger is missing or changed; empty bootstrap is refused'
      )
  }
}

export { EXTERNAL_INSPECTION_KEY, inspectionSchema } from './inspectionSchema'

/** Stat-first, persisted inspection. Recognition follows bounded content, not the extension. */
export interface ProjectionInspection {
  /** Recovery journals name exact paths; ordinary candidates are checked on use. */
  pathsOnly?: boolean
  scope?: string
  roots?: readonly string[]
  paths?: readonly string[]
  inventory?(
    files: ReadonlyMap<string, { path: string; size: number; mtime: number; ctime?: number }>
  ): void
  cached?(entries: readonly InspectionEntry[]): void
  /** Ordinary classification loads this cache on first use after the read-only handshake. */
  deferCache?: boolean
  signal?: AbortSignal
  stage?(stage: string): void
  inventoryProgress?(completed: number, total: number): void
  progress?(completed: number, total: number): void
}
/** Only read-only work may outlive cancellation; callers assert before later effects. */
async function inspectionRead<T>(
  inspection: ProjectionInspection,
  assertCurrent: () => void,
  work: () => Promise<T>
): Promise<T> {
  assertCurrent()
  inspection.signal?.throwIfAborted()
  let cancel: () => void = () => {}
  try {
    const result = await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        cancel = () => reject(new Error('Vault inspection cancelled'))
        inspection.signal?.addEventListener('abort', cancel, { once: true })
        if (inspection.signal?.aborted) cancel()
      }),
    ])
    assertCurrent()
    inspection.signal?.throwIfAborted()
    return result
  } finally {
    inspection.signal?.removeEventListener('abort', cancel)
  }
}
/** Preserve private work with no reachable ledger or installation-journal owner.
 * Inventory precedes ownership reads so a newly created stage cannot enter a stale snapshot. */
export async function recoverOrphanPrivateArtifacts(
  app: App,
  factory: IDBFactory,
  assertCurrent: () => void = () => {}
): Promise<void> {
  const disk = vaultDisk(app.vault)
  const owned = connectionPrivateArea(app)
  if (connectionRoot(app) && !owned) return
  const directory = owned ? owned + '/external' : stagingDirectory(app.vault.configDir)
  await pathCoordinatorOf(app.vault).run(
    [directory],
    async () => {
      assertCurrent()
      if (!(await disk.exists(directory))) {
        await showPrivateRecoveryNotice(app)
        return
      }
      // Snapshot candidates first, then read fresh ownership. Newly created work is
      // either absent from this list or already journaled/reserved before creation.
      const files: string[] = []
      const seen = new Set<string>()
      const validPath = (path: string) =>
        path.startsWith(directory + '/') &&
        !path.split('/').some((part) => part === '..' || part === '.')
      const walk = async (folder: string) => {
        if (seen.has(folder)) throw new ExternalRecoveryRequired('private artifact directory loop')
        seen.add(folder)
        const listed = await disk.list(folder)
        if ([...listed.files, ...listed.folders].some((path) => !validPath(path)))
          throw new ExternalRecoveryRequired('private artifact path is outside its directory')
        files.push(...listed.files)
        for (const child of listed.folders) await walk(child)
      }
      await walk(directory)
      const names = new Set(
        TokenConnectionRegistry.open(app)
          .records()
          .flatMap((record) => [
            record.ledgerId,
            ...(record.pending ? [record.pending.ledgerId] : []),
          ])
      )
      for (const item of [...(activation(app)?.ledgers ?? []), ...retiredLedgers(app)])
        names.add(item.databaseName)
      for (const key of [undefined, LEDGER_PROOF_KEY, LEDGER_BOOTSTRAP_KEY]) {
        const id = readLedgerId(app, key).stateId
        if (id) names.add(stateDatabaseName(id))
      }
      for (const id of ledgerCleanupIds(app)) names.add(stateDatabaseName(id))
      const scoped = app.loadLocalStorage(SCOPED_CONNECTION_KEY) as { ledgerId?: string } | null
      const pending = app.loadLocalStorage(SCOPED_JOIN_KEY) as {
        connection?: { ledgerId?: string }
      } | null
      for (const id of [scoped?.ledgerId, pending?.connection?.ledgerId])
        if (id) {
          names.add('abele-scoped-' + id)
          names.add('abele-scoped-native-' + id)
        }
      const owned = new Set<string>()
      const protect = (path: string | undefined) => {
        if (path) owned.add(path.normalize('NFC').toLowerCase())
      }
      const journal = new WriteJournal(app)
      for (const entry of await journal.currentEntries()) {
        protect(entry.temp)
        protect(entry.backup)
      }
      for (const entry of await journal.currentRecovered()) protect(entry.backup)
      for (const name of names) {
        assertCurrent()
        const found = await inspectExistingLedger(factory, name, ['plugin:external-files'])
        const raw = found?.metadata.get('plugin:external-files')
        if (raw == null) continue
        if (typeof raw !== 'string')
          throw new ExternalRecoveryRequired('external journal is unreadable')
        const doc = decodeExternalDocument(raw)
        for (const file of doc.files) for (const artifact of file.retained) protect(artifact.path)
        for (const op of doc.operations)
          for (const artifact of op.ownedArtifacts) protect(artifact.path)
      }
      const orphans: string[] = []
      for (const path of files) {
        assertCurrent()
        if (
          !path.startsWith(directory + '/') ||
          path.split('/').some((part) => part === '..' || part === '.')
        )
          throw new ExternalRecoveryRequired('private artifact path is outside its directory')
        if (
          owned.has(path.normalize('NFC').toLowerCase()) ||
          stagingPathReserved(path) ||
          adapterWriteInFlight(path) ||
          (await journal.currentRetainsTemp(path)) ||
          (await journal.currentProtects(path))
        )
          continue
        await assertVaultPath(vaultDisk(app.vault), path)
        console.debug('[abele-sync] preserving orphan private work', path)
        orphans.push(path)
      }
      // Preserve the pass as one event. The batch also reports copies already moved
      // if a later move fails, without creating a persistent notice for every file.
      await preservePrivateArtifacts(app, orphans, assertCurrent)
      await showPrivateRecoveryNotice(app)
    },
    assertCurrent
  )
}

export async function projectionEvidence(
  app: App,
  assertOwned: () => void = () => {},
  includeControl = true,
  ownedPaths: ReadonlySet<string> = new Set(),
  inspection: ProjectionInspection = {}
): Promise<string | null> {
  const disk = vaultDisk(app.vault)
  const scope = inspection.scope ?? connectionRoot(app)
  const included = (path: string) =>
    (!inspection.pathsOnly || !!inspection.paths?.includes(path)) &&
    // Private archives are recovery evidence, never live vault projections. Exact
    // journal-named recovery paths are still inspected below and by their owners.
    (!(caseKey(path) === '.abele-sync' || caseKey(path).startsWith('.abele-sync/')) ||
      !!inspection.paths?.includes(path)) &&
    !isDeviceLocalPluginState(path, app.vault.configDir) &&
    (!scope || withinRoot(path, scope)) &&
    (inspection.roots === undefined ||
      inspection.roots.some((root) => withinRoot(path, root)) ||
      !!inspection.paths?.includes(path))
  const started = Date.now()
  let stopped = false
  const assertCurrent = () => {
    if (stopped) throw new Error('Vault inspection stopped')
    inspection.signal?.throwIfAborted()
    assertOwned()
  }
  const readOnly = <T>(work: () => Promise<T>) => inspectionRead(inspection, assertCurrent, work)
  const recoveryPrefix = privateRecoveryDirectory(app.vault.configDir) + '/'
  const indexed = new Map(
    (inspection.pathsOnly || inspection.roots !== undefined ? [] : app.vault.getFiles())
      .filter((file) => included(file.path) && !file.path.startsWith(recoveryPrefix))
      .map((file) => [file.path, file])
  )
  const inventory = new Map<string, { path: string; size: number; mtime: number; ctime?: number }>()
  const paths = new Set(indexed.keys())
  for (const path of inspection.paths ?? [])
    if (!isDeviceLocalPluginState(path, app.vault.configDir)) paths.add(path)
  inspection.stage?.('Listing the vault')
  inspection.progress?.(0, paths.size)
  const seen = new Set<string>()
  const privateArea = connectionPrivateArea(app)
  const directories = new InspectionDirectories([
    app.vault.configDir + '/plugins/abele/sync-conditional',
    ...(privateArea ? [privateArea + '/conditional'] : []),
  ])
  let folders = 1
  const walk = async (folder: string): Promise<void> => {
    assertCurrent()
    if (isDeviceLocalPluginState(folder, app.vault.configDir)) return
    // Bound alias loops by the protocol path budget, not an unrelated note-count or
    // configuration-directory depth limit that would restrict legitimate ordinary vaults.
    if (new TextEncoder().encode(folder.normalize('NFC')).byteLength > 1024 || seen.has(folder))
      throw new ExternalRecoveryRequired('projection inventory is incomplete')
    seen.add(folder)
    if (folder === privateRecoveryDirectory(app.vault.configDir)) return
    const observed = directories.observe(disk, folder)
    const listed = await readOnly(() => disk.list(folder))
    observed([...listed.folders, ...listed.files])
    assertCurrent()
    for (const file of listed.files) if (included(file)) paths.add(file)
    folders += listed.folders.length
    inspection.inventoryProgress?.(seen.size, folders)
    inspection.progress?.(0, paths.size)
    for (const child of listed.folders) if (included(child)) await walk(child)
  }
  if (inspection.pathsOnly) {
    // No directory enumeration for exact journal evidence.
  } else if (scope) {
    const root = await readOnly(() => vaultDisk(app.vault).stat(scope))
    if (root?.type === 'folder') await walk(scope)
    else if (root) throw new ExternalRecoveryRequired('connection folder path is occupied')
  } else if (inspection.roots !== undefined) {
    for (const root of inspection.roots) {
      if ((await readOnly(() => disk.stat(root)))?.type === 'folder') await walk(root)
    }
  } else await walk('')
  inspection.stage?.('Checking the vault')
  const cache = inspectionCache(app)
  // The index is an optimization, never authority: damaged/missing cache triggers inspection.
  const previous = new Map((await cache.load()).map((entry) => [entry.path, entry]))
  assertCurrent()
  const inspected: InspectionEntry[] = []
  let pending: InspectionEntry[] = []
  const checkpoint = async () => {
    if (!pending.length) return
    const entries = pending
    pending = []
    await cache.save(entries)
  }
  let evidence: string | null = null
  const stat = async (path: string, forceDisk = false) => {
    const file = forceDisk ? null : app.vault.getFileByPath(path)
    if (file) return { type: 'file', ...file.stat }
    try {
      return await readOnly(() => disk.stat(path))
    } catch (cause) {
      const code =
        typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : null
      if (code === 'ENOENT' || code === 'ENOTDIR') return null
      throw cause
    }
  }
  const adapter = disk as typeof disk & {
    readBinaryPrefix?(path: string, maximumBytes: number): Promise<ArrayBuffer | Uint8Array>
  }
  const native = nativeChunkPort(adapter)
  const readCandidate = async (path: string): Promise<ArrayBuffer | Uint8Array> => {
    if (adapter.readBinaryPrefix) return adapter.readBinaryPrefix(path, MAX_PROJECTION_BYTES)
    if (native.fullPath && native.open) {
      const handle = await native.open(native.fullPath(path), 'r')
      try {
        const buffer = new Uint8Array(MAX_PROJECTION_BYTES)
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
        return buffer.subarray(0, bytesRead)
      } finally {
        await handle.close()
      }
    }
    return adapter.readBinary(path) // Stat-bounded portable/mobile candidate only.
  }
  const task = new SyncTaskBudget()
  const inspect = async (path: string) => {
    const pause = task.metadataRow(inspection.signal)
    if (pause !== undefined) await pause
    if (!includeControl && path === IGNORE_FILE) return
    assertCurrent()
    const saved = previous.get(path)
    if (saved && trustedProjectionInspectionIdentity(app, path, saved)) {
      inventory.set(path, saved)
      inspected.push(saved)
      if (saved.marker && !ownedPaths.has(path.normalize('NFC').toLowerCase())) evidence ??= path
      return
    }
    await readOnly(() => assertVaultPath(vaultDisk(app.vault), path))
    const before = await stat(path)
    assertCurrent()
    if (!before || before.type !== 'file') return
    const identity = await readOnly(() => projectionInspectionIdentity(app, path))
    assertCurrent()
    if (!identity) return
    inventory.set(path, {
      path,
      size: identity.size,
      mtime: identity.mtime,
      ...(identity.ctime === undefined ? {} : { ctime: identity.ctime }),
    })
    if (identity.size > MAX_PROJECTION_BYTES) return
    const old = previous.get(path)
    const stable =
      old && cacheableInspectionIdentity(identity) && sameInspectionIdentity(old, identity)
        ? await readOnly(() => projectionInspectionIdentity(app, path))
        : null
    if (stable && sameInspectionIdentity(identity, stable)) {
      assertCurrent()
      inspected.push(old)
      if (old.marker && !ownedPaths.has(path.normalize('NFC').toLowerCase())) evidence ??= path
      return
    }
    let bytes: Uint8Array
    try {
      const read = await readOnly(() => readCandidate(path))
      bytes =
        read instanceof Uint8Array
          ? read.subarray(0, MAX_PROJECTION_BYTES)
          : new Uint8Array(read, 0, Math.min(read.byteLength, MAX_PROJECTION_BYTES))
    } catch (cause) {
      assertCurrent()
      if ((await stat(path, true)) === null) {
        inventory.delete(path)
        return
      }
      // A journalled stub is never foreign evidence, whatever it holds. Its own connection
      // settles that one file; the others must not wait for it.
      if (ownedPaths.has(path.normalize('NFC').toLowerCase())) {
        console.debug('[abele-sync] an owned stub cannot be read', path, cause)
        return
      }
      throw cause
    }
    assertCurrent()
    const marker = recognizeProjection(bytes)
    if (marker && !ownedPaths.has(path.normalize('NFC').toLowerCase())) evidence ??= path
    const after = await readOnly(() => projectionInspectionIdentity(app, path))
    assertCurrent()
    if (after && cacheableInspectionIdentity(identity) && sameInspectionIdentity(after, identity)) {
      const entry = { path, ...identity, marker }
      inspected.push(entry)
      pending.push(entry)
    }
  }
  // Preserve hidden-file coverage, but cap concurrent adapter work instead of serial iOS stats.
  const remaining = [...paths]
  let next = 0
  let completed = 0
  let nextCheckpoint = 128
  inspection.progress?.(0, remaining.length)
  const workers = Array.from({ length: Math.min(8, remaining.length) }, async () => {
    while (next < remaining.length) {
      assertCurrent()
      await inspect(remaining[next++])
      assertCurrent()
      completed++
      if (completed >= nextCheckpoint) {
        // Each checkpoint serializes the accumulated cache. Fixed-size intervals
        // repeatedly copy a growing vault and make a cold inspection quadratic.
        await checkpoint()
        nextCheckpoint *= 2
      }
      if (completed <= 8 || completed % 128 === 0 || completed === remaining.length)
        inspection.progress?.(completed, remaining.length)
    }
  })
  try {
    await Promise.all(workers)
  } catch (error) {
    stopped = true
    // Completed entries remain a cache, never permission to skip the next full inventory.
    await checkpoint().catch(() => {})
    console.debug(
      '[Abele Sync]',
      'checking vault stopped',
      completed,
      remaining.length,
      Date.now() - started,
      'ms'
    )
    throw error
  }
  assertCurrent()
  // Paths of this inventory that were not inspected again have disappeared.
  const kept = new Set(inspected.map((entry) => entry.path))
  const retired = [...previous.keys()].filter((path) => included(path) && !kept.has(path))
  if (pending.length || retired.length) {
    const entries = pending
    pending = []
    await cache.save(entries, retired)
  }
  directories.attach(inventory)
  inspection.inventory?.(inventory)
  console.debug(
    '[Abele Sync]',
    'checking vault complete',
    completed,
    remaining.length,
    Date.now() - started,
    'ms'
  )
  return evidence
}

/** A connection generation is device-local; same-vault endpoint/credential replacements are different. */
export function connectionGeneration(
  storage: RecoveryStorage,
  binding: Omit<ConnectionBinding, 'generation'>
): number {
  const key = JSON.stringify(binding)
  const raw = storage.loadLocalStorage(EXTERNAL_GENERATION_KEY) as {
    schema?: unknown
    key?: unknown
    generation?: number
  } | null
  if (
    raw != null &&
    (raw.schema !== 1 ||
      typeof raw.key !== 'string' ||
      !Number.isSafeInteger(raw.generation) ||
      raw.generation < 1)
  )
    throw new ExternalRecoveryRequired('connection generation is unreadable')
  if (raw?.key === key) return raw.generation
  if (storage.loadLocalStorage(EXTERNAL_ACTIVATION_KEY) != null)
    throw new ExternalRecoveryRequired('connection identity changed')
  const generation = (raw?.generation ?? 0) + 1
  persist(storage, EXTERNAL_GENERATION_KEY, { schema: 1, key, generation })
  return generation
}
export async function personalExternalBinding(
  storage: RecoveryStorage,
  c: DeviceConnection,
  token: string,
  assertOwned: () => void = () => {}
): Promise<ConnectionBinding> {
  const partial: Omit<ConnectionBinding, 'generation'> = {
    endpoint: c.serverUrl,
    vaultId: c.vaultId,
    mode: 'personal' as const,
    principalId: c.deviceId,
    principalType: 'device' as const,
    grantId: null,
    credentialAssociation: c.deviceTokenId + ':' + (await sha256(new TextEncoder().encode(token))),
  }
  const { generation: _initial, ...canonical } = ConnectionBindingSchema.parse({
    ...partial,
    generation: 0,
  })
  assertOwned()
  return { ...canonical, generation: connectionGeneration(storage, canonical) }
}
export function generationHeld(storage: RecoveryStorage, binding: ConnectionBinding): boolean {
  const { generation, ...partial } = binding
  const raw = storage.loadLocalStorage(EXTERNAL_GENERATION_KEY) as {
    key?: string
    generation?: number
  } | null
  return raw?.generation === generation && raw.key === JSON.stringify(partial)
}

/** Recovery inspection does not replay destructive external phases. Until later integration,
 * any nonempty external inventory establishes a connection-wide hold. */
export async function recoverExternalState(
  app: App,
  store: IndexedDbStateStore,
  ledgerId: string,
  databaseName: string,
  binding: ConnectionBinding,
  fence: RuntimeFence,
  factory?: IDBFactory,
  inspection: ProjectionInspection = {},
  mark?: (phase: `connection:Recovery ${string}:${'begin' | 'end'}`) => void,
  startReadOnlyConnection?: () => void
): Promise<void> {
  const stage = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    mark?.(`connection:Recovery ${name}:begin`)
    try {
      return await work()
    } catch (error) {
      if (error instanceof Error && typeof Reflect.get(error, 'recoverySubstep') !== 'string')
        Object.assign(error, { recoverySubstep: name })
      throw error
    } finally {
      mark?.(`connection:Recovery ${name}:end`)
    }
  }
  fence.assertOwned()
  await stage('saved-inventory', async () => {
    if (!inspection.inventory || inspection.deferCache) return
    const cached = await inspectionCache(app).load()
    fence.assertOwned()
    inspection.cached?.(cached)
    if (cached.length) {
      const inventory = new Map<
        string,
        { path: string; size: number; mtime: number; ctime?: number }
      >()
      const budget = new SyncTaskBudget()
      for (const row of cached) {
        inventory.set(row.path, row)
        const pause = budget.metadataRow(inspection.signal)
        if (pause !== undefined) await pause
        fence.assertOwned()
      }
      // Metadata hints carry no directory-absence proof and never recognize bytes.
      inspection.inventory(inventory)
    }
  })
  if (factory)
    await stage('private-artifacts', () =>
      recoverOrphanPrivateArtifacts(app, factory, () => fence.assertOwned())
    )
  const marker = await stage('activation-marker', async () => activation(app))
  const item = marker?.ledgers.find((value) => value.databaseName === databaseName)
  await stage('activation-binding', async () => {
    if (
      item &&
      (item.ledgerId !== ledgerId ||
        item.databaseIdentity !== store.databaseIdentity ||
        !sameConnection(item.binding, binding))
    )
      throw new ExternalRecoveryRequired('activation binding changed')
  })
  let raw = await stage('external-state', () => store.getExternalState())
  fence.assertOwned()
  if (raw === null && item?.phase === 'preparing') {
    // This exact database instance never received active deletion permission. Complete only
    // its initial empty state; a missing active journal cannot use this migration grant.
    await stage('external-state-open', () => ExternalState.open(store, ledgerId, binding))
    raw = await stage('external-state-reread', () => store.getExternalState())
  }
  await stage('external-state-presence', async () => {
    if (raw === null && item) throw new ExternalRecoveryRequired('activated journal is missing')
  })
  const recoveryPaths = new Set<string>()
  const ownedProjectionPaths = await stage('retired-artifacts', () =>
    retiredArtifactPaths(app, factory, () => fence.assertOwned())
  )
  if (factory && item?.phase !== 'preparing')
    for (const document of await stage('active-documents', () =>
      activeExternalDocuments(app, factory)
    )) {
      for (const file of document.files)
        if (file.projectionPath)
          ownedProjectionPaths.add(file.projectionPath.normalize('NFC').toLowerCase())
      for (const op of document.operations)
        for (const artifact of op.ownedArtifacts)
          ownedProjectionPaths.add(artifact.path.normalize('NFC').toLowerCase())
    }
  await stage('external-document', async () => {
    if (raw === null) return
    const document = decodeExternalDocument(raw)
    if (document.ledgerId !== ledgerId || !sameConnection(document.binding, binding))
      throw new ExternalRecoveryRequired('external connection binding changed')
    if (inspection.roots !== undefined) {
      // Exact durable ownership permits inspecting this connection's moved
      // projections/artifacts without searching neighbouring user directories.
      inspection = {
        ...inspection,
        paths: [
          ...(inspection.paths ?? []),
          ...document.files.flatMap((file) => [
            ...(file.projectionPath ? [file.projectionPath] : []),
            ...file.retained.map((artifact) => artifact.path),
          ]),
          ...document.operations.flatMap((operation) =>
            operation.ownedArtifacts.map((artifact) => artifact.path)
          ),
        ],
      }
    }
    if ((document.files.length || document.operations.length) && item?.phase !== 'active')
      throw new ExternalRecoveryRequired('external representation has no activated instance proof')
    // Unfinished work of one file never stops the connection. Its file stays out of ordinary
    // sync until the attachment store settles or holds it, before the first exchange.
    for (const operation of document.operations) {
      if (!['complete', 'remote-only', 'hydrated'].includes(operation.phase)) {
        for (const artifact of operation.ownedArtifacts) recoveryPaths.add(artifact.path)
        for (const path of [operation.sourcePath, operation.targetPath])
          if (path) recoveryPaths.add(path)
      }
      if (
        operation.expected &&
        !document.files.some((file) => file.fileId === operation.expected.fileId)
      )
        throw new ExternalRecoveryRequired('external job has no owned file')
      for (const artifact of operation.ownedArtifacts)
        if (artifact.role === 'projection')
          ownedProjectionPaths.add(artifact.path.normalize('NFC').toLowerCase())
      for (const path of stubPaths(operation))
        ownedProjectionPaths.add(path.normalize('NFC').toLowerCase())
    }
    const waiting = waitingFiles(await store.getMeta(WAITING_KEY))
    for (const file of document.files) {
      if (
        !file.lastProvenLocalBase ||
        // A file that came back and was then deleted everywhere has no head any more, nor has one
        // deleted while it was away, or one whose new place another file has not left yet.
        ((file.representation !== 'hydrated' || file.pendingOperationId) &&
          !(deletedWhileAway(file) && !file.pendingOperationId) &&
          !waiting.has(file.fileId) &&
          !(await stage('external-proven-base', () => store.byFileId(file.fileId))))
      )
        throw new ExternalRecoveryRequired('external proven base/head is missing')
      if (file.projectionPath)
        ownedProjectionPaths.add(file.projectionPath.normalize('NFC').toLowerCase())
    }
  })
  if (
    recoveryPaths.size &&
    (await stage('pending-projection', () =>
      projectionEvidence(app, () => fence.assertOwned(), true, ownedProjectionPaths, {
        ...inspection,
        pathsOnly: true,
        paths: [...recoveryPaths],
        // A partial recovery inventory cannot seed ordinary enumeration.
        inventory: undefined,
      })
    ))
  )
    throw new ExternalRecoveryRequired('projection evidence requires recovery before ordinary sync')
  // Inspect installation journals before their existing safe recovery, and publication
  // metadata before any constructor scope work or ordinary replay is permitted.
  const publication = await stage('journals', async () => {
    await stage('publication-writes', () =>
      new WriteJournal(app, undefined, connectionJournalOwner(app)).currentEntries()
    )
    await stage('publication-recovered', () =>
      new WriteJournal(app, undefined, connectionJournalOwner(app)).currentRecovered()
    )
    return stage('publication-ledger', () => store.getJournal())
  })
  await stage('publication-validation', async () => {
    if (
      publication !== null &&
      (!publication.batchId ||
        !publication.idempotencyKey ||
        !publication.startedAt ||
        !Array.isArray(publication.ops) ||
        publication.ops.some((op) => !CommitOpSchema.safeParse(op).success))
    )
      throw new ExternalRecoveryRequired('publication journal is unreadable')
  })
  await stage('plugin-metadata', () => {
    // The request is read-only; its response is consumed only after this fence.
    startReadOnlyConnection?.()
    return store.validatePluginMeta()
  })
  fence.assertOwned()
  await stage('activation-finalize', async () => {
    if (item?.phase === 'preparing') {
      item.phase = 'active'
      persist(app, EXTERNAL_ACTIVATION_KEY, marker)
      await flushHostStorage(app)
    }
  })
}

/** Trusted activation port for the later explicit eviction API; never called automatically.
 * The schema fence is already durable. Preparing intent precedes initialization and activation. */
export async function activateExternalFiles(
  app: App,
  store: IndexedDbStateStore,
  ledgerId: string,
  databaseName: string,
  binding: ConnectionBinding,
  assertOwned: () => void
): Promise<ExternalState> {
  assertOwned()
  if (store.databaseVersion < 2 || !store.databaseIdentity)
    throw new ExternalRecoveryRequired('durable downgrade fence missing')
  if (app.loadLocalStorage(EXTERNAL_SWITCH_KEY) != null) throw new ExternalRecoveryRequired()
  const previous = activation(app)
  const existing = previous?.ledgers.find((item) => item.databaseName === databaseName)
  if (
    existing &&
    (existing.databaseIdentity !== store.databaseIdentity ||
      !sameConnection(existing.binding, binding))
  )
    throw new ExternalRecoveryRequired('activation binding changed')
  if (!existing) {
    const marker: Activation = {
      schema: 1,
      ledgers: [
        ...(previous?.ledgers ?? []),
        {
          ledgerId,
          databaseName,
          databaseIdentity: store.databaseIdentity,
          binding,
          phase: 'preparing',
        },
      ],
    }
    persist(app, EXTERNAL_ACTIVATION_KEY, marker)
    await flushHostStorage(app)
  }
  const marker = activation(app)
  const item = marker?.ledgers.find((value) => value.databaseName === databaseName)
  if (!marker || !item) throw new ExternalRecoveryRequired('activation marker lost')
  if (item.phase === 'active' && (await store.getExternalState()) === null)
    throw new ExternalRecoveryRequired('active journal lost')
  assertOwned()
  const state = await ExternalState.open(store, ledgerId, binding)
  assertOwned()
  // Another token may have activated while the durable journal was opening.
  const latest = activation(app),
    current = latest?.ledgers.find((value) => value.databaseName === databaseName)
  if (
    !current ||
    current.databaseIdentity !== store.databaseIdentity ||
    !sameConnection(current.binding, binding)
  )
    throw new ExternalRecoveryRequired('activation binding changed')
  current.phase = 'active'
  persist(app, EXTERNAL_ACTIVATION_KEY, latest)
  await flushHostStorage(app)
  return state
}

/** One read-only safety inventory for replacement, enrollment, departure and delayed cleanup.
 * Activation is conservatively retained until the explicit preparation API exists. */
export async function requireExternalEnrollmentSafety(app: App): Promise<void> {
  if (app.loadLocalStorage(EXTERNAL_SWITCH_KEY) != null) throw new ExternalRecoveryRequired()
  activation(app)
  retiredLedgers(app)
  const installation = new WriteJournal(app, undefined, connectionJournalOwner(app))
  const unfinished = (await installation.currentEntries()).find(
    (entry) => !entry.streaming || entry.backup
  )
  const recovered = unfinished ? undefined : (await installation.currentUnfinishedRecovered())[0]
  if (unfinished || recovered) {
    const entry = unfinished ?? recovered
    const locator = unfinished?.temp ?? recovered?.backup ?? entry.target
    throw new ExternalRecoveryRequired('installation or retained-byte recovery is unfinished', {
      kind: unfinished ? 'installation' : 'retained-byte',
      id: locator.slice(locator.lastIndexOf('/') + 1),
      path: entry.target,
    })
  }
}
/** Explicit departure resolves stopped first-publication receipts by retaining their bytes.
 * It retires evidence, never acknowledges a version or replays it onto a public path. */
export async function settleStoppedInstallationsForDeletion(
  app: App,
  assertCurrent: () => void
): Promise<void> {
  const owner = connectionJournalOwner(app)
  if (!owner) throw new ExternalRecoveryRequired()
  await pathCoordinatorOf(app.vault).run(
    [''],
    async () => {
      assertCurrent()
      const journal = new WriteJournal(app, assertCurrent, owner)
      const disk = vaultDisk(app.vault)
      let retired = false
      for (const entry of await journal.currentEntries()) {
        if (
          entry.retiredGeneration ||
          !entry.conditionalReceipt ||
          !entry.temp ||
          entry.streaming ||
          entry.backup
        )
          continue
        if (adapterWriteInFlight(entry.temp)) throw new ExternalRecoveryRequired()
        const retained = privateRecoveryPath(app, entry.temp)
        if (!retained) throw new ExternalRecoveryRequired()
        if (!(await privateArtifactRecovered(app, entry.temp)))
          await preservePrivateArtifacts(app, [entry.temp], assertCurrent)
        assertCurrent()
        if (await disk.exists(entry.temp)) throw new ExternalRecoveryRequired()
        const hasRetained = await disk.exists(retained)
        const native = nativeOf(disk, () => assertCurrent())
        if (native && hasRetained) {
          await native.syncPath(retained)
          await native.syncPath(entry.temp, true)
        }
        await journal.persist(async () => {
          assertCurrent()
          if (!(await journal.isCurrent(entry))) throw new ExternalRecoveryRequired()
          journal.replace(entry, {
            ...entry,
            temp: hasRetained ? retained : entry.temp,
            retiredGeneration: 'server-deletion',
          })
        })
        retired = true
      }
      if (retired) await showPrivateRecoveryNotice(app)
    },
    assertCurrent
  )
  // Keep the active intent until its retained-copy owner is durable. Startup
  // repeats this finalization if departure is interrupted between the commits.
  await finishRetainedWrites(app, owner, assertCurrent)
}

export async function requireExternalLifecycleSafety(
  app: App,
  factory: IDBFactory,
  database?: string,
  preserveActiveOffloads = false,
  departingLedger?: string,
  assertCurrent: () => void = () => {},
  inspection: ProjectionInspection = {},
  inspectProjections = true,
  metadataOnly = false,
  recoverInstallation = false,
  allowRetiredInstallations = false,
  /** A connection that starts, after its local recovery: what is left of finished downloads is
   * settled by its first exchange, so it must not keep that exchange from happening. */
  starting = false
): Promise<void> {
  if (app.loadLocalStorage(EXTERNAL_SWITCH_KEY) != null) throw new ExternalRecoveryRequired()
  const marker = activation(app)
  const installation = new WriteJournal(app, undefined, connectionJournalOwner(app))
  // Startup validates intents here, then recovers them before inspecting vault bytes.
  // Enrollment and departure still require an empty installation journal.
  const owner = connectionJournalOwner(app)
  // Enrollment uses a fresh, not-yet-persisted owner and a metadata-only scoped adapter.
  // It cannot have file artifacts; do not grant that adapter access to private namespaces.
  const enrolling =
    metadataOnly &&
    owner !== undefined &&
    !TokenConnectionRegistry.open(app)
      .records()
      .some((record) => record.id === owner)
  if (!recoverInstallation && !enrolling && !starting) {
    const owned = connectionPrivateArea(app) ?? (owner ? connectionPrivateRoot(owner) : undefined)
    const roots = owned
      ? [owned + '/conditional']
      : [
          app.vault.configDir + '/plugins/abele/sync-conditional',
          ...(owner
            ? [connectionPrivateRoot(owner) + '/conditional']
            : TokenConnectionRegistry.open(app)
                .records()
                .map((record) => connectionPrivateRoot(record.id) + '/conditional')),
        ]
    const disk = guardedVaultAdapter(vaultDisk(app.vault))
    for (const root of roots) {
      assertCurrent()
      if ((await disk.stat(root)) === null) continue
      for (const area of ['active', 'completed', 'review', 'objects', 'retiring']) {
        const path = root + '/' + area
        if ((await disk.stat(path)) === null) continue
        const entries = await disk.list(path)
        if (entries.files.length || entries.folders.length)
          throw new ExternalRecoveryRequired('conditional file recovery is unfinished')
      }
    }
  }
  const unfinished = !recoverInstallation
    ? (await installation.currentEntries()).find(
        (entry) =>
          (!allowRetiredInstallations || !entry.retiredGeneration) &&
          !(starting && entry.conditionalReceipt && !entry.backup) &&
          (!entry.streaming || entry.backup)
      )
    : undefined
  const recovered = recoverInstallation
    ? undefined
    : (await installation.currentUnfinishedRecovered())[0]
  if (unfinished || recovered) {
    const entry = unfinished ?? recovered
    const locator = unfinished?.temp ?? recovered?.backup ?? entry.target
    throw new ExternalRecoveryRequired('installation or retained-byte recovery is unfinished', {
      kind: unfinished ? 'installation' : 'retained-byte',
      id: locator.slice(locator.lastIndexOf('/') + 1),
      path: entry.target,
    })
  }
  const names = new Set<string>(database ? [database] : [])
  for (const record of TokenConnectionRegistry.open(app).records()) names.add(record.ledgerId)
  const retired = retiredLedgers(app)
  const activatedLedgers = [...(marker?.ledgers ?? []), ...retired]
  for (const item of activatedLedgers) names.add(item.databaseName)
  for (const key of [undefined, LEDGER_PROOF_KEY, LEDGER_BOOTSTRAP_KEY]) {
    const held = readLedgerId(app, key)
    if (held.stateId) names.add(stateDatabaseName(held.stateId))
  }
  for (const id of ledgerCleanupIds(app)) names.add(stateDatabaseName(id))
  const scoped = app.loadLocalStorage(SCOPED_CONNECTION_KEY) as { ledgerId?: string } | null
  const pending = app.loadLocalStorage(SCOPED_JOIN_KEY) as {
    connection?: { ledgerId?: string }
  } | null
  for (const id of [scoped?.ledgerId, pending?.connection?.ledgerId])
    if (id) {
      names.add('abele-scoped-' + id)
      names.add('abele-scoped-native-' + id)
    }
  const ownedPaths = new Set<string>()
  for (const name of names) {
    // Read only the journal and departure proof first. Materialized files request
    // their own installation proofs after the journal names them.
    const found = await inspectionRead(inspection, assertCurrent, () =>
      inspectExistingLedger(factory, name, [
        'plugin:external-files',
        'plugin:' + DISCONNECT_PROOF_KEY,
      ])
    )
    const activated = activatedLedgers.find((item) => item.databaseName === name)
    // One that leaves has to be complete, or its marker would outlive its database.
    if (
      activated &&
      name !== departingLedger &&
      name !== database &&
      preparedOnly(activated, found)
    )
      continue
    // An active marker always keeps original-byte protection, even if also retired.
    const retiredOnly =
      retired.some((item) => item.databaseName === name) &&
      !marker?.ledgers.some((item) => item.databaseName === name)
    if (
      activated &&
      (!found || found.identity !== activated.databaseIdentity || activated.phase !== 'active')
    )
      throw new ExternalRecoveryRequired('activated ledger is missing or changed', {
        kind: marker?.ledgers.some((item) => item.databaseName === name)
          ? 'activation'
          : 'retired-activation',
        id: activated.ledgerId,
        path: activated.databaseName,
      })
    const raw = found?.metadata.get('plugin:external-files')
    if (activated && raw == null) throw new ExternalRecoveryRequired('activated journal is missing')
    if (raw != null) {
      if (typeof raw !== 'string') throw new ExternalRecoveryRequired()
      const doc = decodeExternalDocument(raw)
      if (
        activated &&
        (activated.ledgerId !== doc.ledgerId || !sameConnection(activated.binding, doc.binding))
      )
        throw new ExternalRecoveryRequired('activation binding changed')
      if (!externalInventory(doc).blocked && !activated) continue
      if (
        preserveActiveOffloads &&
        name !== departingLedger &&
        activated &&
        !retiredOnly &&
        !database
      ) {
        // Nobody is leaving this ledger, so nothing has to be proven about its files here.
        // Unfinished work and changed bytes concern one file and are settled by its connection.
        for (const file of doc.files)
          if (file.projectionPath)
            ownedPaths.add(file.projectionPath.normalize('NFC').toLowerCase())
        for (const op of doc.operations)
          for (const path of [
            ...op.ownedArtifacts.map((artifact) => artifact.path),
            ...stubPaths(op),
          ])
            ownedPaths.add(path.normalize('NFC').toLowerCase())
        continue
      }
      // Deleting a database still owning retained evidence is never authorized by a
      // departure receipt. Readiness permits leaving, not purging recovery material.
      if (database === name && externalInventory(doc).blocked) throw new ExternalRecoveryRequired()
      let proof: { revision?: number; operationId?: string; peerHeads?: unknown }
      try {
        const savedProof = found?.metadata.get('plugin:' + DISCONNECT_PROOF_KEY)
        if (typeof savedProof !== 'string') throw new ExternalRecoveryRequired()
        proof = JSON.parse(savedProof)
      } catch {
        throw new ExternalRecoveryRequired()
      }
      if (
        proof?.revision !== doc.revision ||
        !doc.operations.some(
          (op) =>
            op.kind === 'disconnect-preparation' &&
            op.phase === 'disconnect-ready' &&
            op.operationId === proof.operationId
        )
      )
        throw new ExternalRecoveryRequired('disconnect preparation is incomplete')
      for (const op of doc.operations)
        if (
          op.kind !== 'disconnect-preparation' &&
          !['hydrated', 'remote-only', 'complete'].includes(op.phase)
        )
          throw new ExternalRecoveryRequired('operation is unresolved')
      // Enrollment checks durable recovery metadata only. Byte verification belongs to startup.
      if (metadataOnly) continue
      const peerHeadEntries = z
        .array(
          z.tuple([
            z.string(),
            z.object({
              path: z.string().min(1),
              sha: ShaSchema,
              size: z.number().int().nonnegative(),
            }),
          ])
        )
        .parse(proof.peerHeads ?? [])
      const peerHeads = new Map(
        peerHeadEntries.map(([fileId, head]): [string, typeof head] => [fileId, head])
      )
      const proofKeys = retiredOnly
        ? []
        : doc.files
            .filter((file) => file.representation === 'hydrated')
            .map((file) => 'plugin:' + installationProofKey(file.fileId))
      const proofs = proofKeys.length
        ? await inspectionRead(inspection, assertCurrent, () =>
            inspectExistingLedger(factory, name, proofKeys)
          )
        : undefined
      if (proofKeys.length && (!proofs || proofs.identity !== found?.identity))
        throw new ExternalRecoveryRequired('ledger identity changed during inspection')
      const heads = proofKeys.length
        ? await inspectionRead(inspection, assertCurrent, () =>
            ledgerHeads(
              factory,
              name,
              doc.files.map((file) => file.fileId)
            )
          )
        : new Map<string, LedgerHead>()
      const verifyLocal = async (path: string, sha: string, size: number) => {
        const scope = inspection.scope ?? connectionRoot(app)
        if (scope && !withinRoot(path, scope)) return
        if (await privateArtifactRecovered(app, path)) return
        const identity = await inspectionRead(inspection, assertCurrent, () =>
          new BoundedVaultIo(
            vaultDisk(app.vault),
            assertCurrent,
            undefined,
            undefined,
            app.vault.configDir,
            undefined,
            false,
            vaultInstallationEpoch(app.vault),
            app.vault
          ).fingerprint(path)
        )
        if (identity.size !== size || identity.sha !== sha)
          throw new ExternalRecoveryRequired('materialized or retained bytes changed')
      }
      for (const op of doc.operations)
        for (const artifact of op.ownedArtifacts) {
          const scope = inspection.scope ?? connectionRoot(app)
          if (scope && !withinRoot(artifact.path, scope)) continue
          if (
            !(await inspectionRead(inspection, assertCurrent, () =>
              guardedVaultAdapter(vaultDisk(app.vault)).exists(artifact.path)
            ))
          )
            continue
          await verifyLocal(artifact.path, artifact.sha, artifact.size)
          ownedPaths.add(artifact.path.normalize('NFC').toLowerCase())
        }
      for (const file of doc.files) {
        if (deletionSettled(file)) continue
        if (
          file.representation !== 'hydrated' ||
          file.pendingOperationId ||
          file.blockingReason ||
          file.projectionPath
        )
          throw new ExternalRecoveryRequired('materialization is incomplete')
        if (!retiredOnly) {
          const rawProof =
            proofs?.metadata.get('plugin:' + installationProofKey(file.fileId)) ?? null
          if (rawProof !== null && typeof rawProof !== 'string')
            throw new ExternalRecoveryRequired('installation proof is unreadable')
          const base = installationBase(typeof rawProof === 'string' ? rawProof : null, doc, file)
          if (!base) throw new ExternalRecoveryRequired('materialization is incomplete')
          // Back on this device it is an ordinary file: sync may have exchanged an edit, a
          // move or its deletion since, and then its own record is the proof.
          const head = heads.get(file.fileId)
          const peerHead = peerHeads.get(file.fileId)
          if (peerHead) {
            const scope = inspection.scope ?? connectionRoot(app)
            if (scope && !withinRoot(peerHead.path, scope))
              throw new ExternalRecoveryRequired('peer departure evidence is outside the file scope')
            await verifyLocal(peerHead.path, peerHead.sha, peerHead.size)
          } else if (head)
            await verifyLocal(head.path, head.sha, head.size).catch(async () => {
              assertCurrent()
              await verifyLocal(base.path, base.sha, base.size)
            })
        }
        for (const artifact of file.retained) {
          await verifyLocal(artifact.path, artifact.sha, artifact.size)
          ownedPaths.add(artifact.path.normalize('NFC').toLowerCase())
        }
      }
    }
  }
  assertCurrent()
  if (
    inspectProjections &&
    (await (async () => {
      await recoverOrphanPrivateArtifacts(app, factory, assertCurrent)
      return projectionEvidence(app, assertCurrent, false, ownedPaths, inspection)
    })())
  )
    throw new ExternalRecoveryRequired('unresolved projection evidence')
}
