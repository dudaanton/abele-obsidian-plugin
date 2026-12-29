import { PHONE_FALLBACK_BYTES } from './mobileWholeRead'
import { nativeChunkPort, vaultDisk } from './vaultPathLinks'
import { preservePrivateArtifacts, privateArtifactRecovered } from './privateRecovery'
import type { App } from 'obsidian'
import {
  fingerprintFile,
  GENERATION_KEY,
  type FileSystem,
  type PeerPublications,
  type StateEntry,
  type V2EngineClient,
} from '@abele/sync-sdk/core'
import { caseKey } from '@abele/sync-sdk/protocol'
import { sha256 } from './external/hash'
import { devicePinned } from './external/devicePins'
import { ExternalFilePortError, type ExternalByteExpectation } from './external/filesystem'
import { AttachmentStore } from './external/attachmentStore'
import { ExternalFileHost } from './external/ObsidianExternalFileHost'
import { activateExternalFiles, recoverOrphanPrivateArtifacts } from './external/pluginSafety'
import { ExternalState } from './external/state'
import { pluginRepresentation } from './external/pluginRepresentation'
import { HYDRATION_PUBLICATION_PREFIX } from './external/representation'
import {
  ConnectionBindingSchema,
  type ConnectionBinding,
  type ExternalRecord,
} from './external/records'
import type { RuntimeFence } from './external/recovery'
import type { IndexedDbStateStore } from './IndexedDbStateStore'
import type { ExternalDescription, TokenOffloadCoordinator } from './tokenOffloadCoordinator'
import { retryTransientOperation } from './transientOperation'
import { parseProjection } from './external/projection'
import { saveExternalPreview } from './external/preview'
import type { LocalFolderPlacement } from './localFolderPlacement'
import type { InspectionEntry } from './external/inspectionIdentity'
import { placedExternalHost } from './placedExternalHost'
import { absentOriginals, deletedOriginals } from './external/absentOriginals'
import { deletedWhileAway, deletionSettled } from './external/settledDeletion'
import { OffloadedHeadUnavailable } from './external/waitingPlacements'
import { OnlyOnServer, type OffloadedFile } from './external/onlyOnServer'
import { EXTERNAL_HELD } from './notSyncedState'
import { takeOverOperation, type LeftBehind, type ListedFile } from './external/takeOver'

/** Taken over, but not back on this device yet. */
const RETURNING = 'token-offload-returning'

/** Composition of the existing durable external-file state machine with token authority. */
export async function tokenOffloadConnection(input: {
  app: App
  factory: IDBFactory
  state: IndexedDbStateStore
  ledgerId: string
  binding: ConnectionBinding
  fence: RuntimeFence
  fs: FileSystem
  inspectionRows?: readonly InspectionEntry[] | (() => Promise<readonly InspectionEntry[]>)
  placement?: LocalFolderPlacement
  manager: TokenOffloadCoordinator
  hasPeers?(): boolean
  peers?(): PeerPublications | undefined
  scriptsFolder(): string
  client(): V2EngineClient
  sync(): Promise<void>
  retryNotSynced(paths: readonly string[]): Promise<void>
  /** Share effect phases with the engine's ordinary ledger transaction queue. */
  exclusive?<T>(work: () => Promise<T>): Promise<T>
  includes(path: string): boolean
  available?(): boolean
  capture(
    paths: string[],
    fingerprint?: (path: string) => Promise<{ size: number; sha: string }>
  ): Promise<void>
  rememberIdentity(path: string): void | Promise<void>
  hydratedIdentity(path: string): void | Promise<void>
  leftBehind?: LeftBehind
}) {
  const { state, ledgerId, fence, manager } = input
  const toLocal = (path: string) => input.placement?.toLocal(path) ?? path
  const localArtifact = (path: string) => (localHost.ownsArtifact(path) ? path : toLocal(path))
  const toServer = (path: string) =>
    input.placement?.toServer(path, 'tokenOffloadConnection') ?? path
  const representation = await pluginRepresentation({
    ...input,
    inspectionIncludes: (path) => input.includes(path),
    fs: input.placement?.fileSystem(input.fs) ?? input.fs,
    inspectionRows: input.inspectionRows,
    store: state,
    verify: (id, request) => input.client().verifyExternalFile(id, request),
    settle: (id) => settleChange(id),
  })
  let external: ExternalState | null =
    (await state.getExternalState()) === null
      ? null
      : await ExternalState.open(state, ledgerId, input.binding)
  let attachments: AttachmentStore | null = null
  const stagingMtimes = new Map<string, number>()
  let serial = Promise.resolve()
  const run = <T>(work: () => Promise<T>): Promise<T> => {
    const next = serial.then(() => (input.exclusive ? input.exclusive(work) : work()))
    serial = next.then(
      () => {},
      () => {}
    )
    return next
  }
  const localHost: ExternalFileHost = new ExternalFileHost(input.app, {
    platform: nativeChunkPort(vaultDisk(input.app.vault)).available ? 'desktop' : 'mobile',
    assertOwned: () => fence.assertReady(),
    effect: (work) => fence.effect(work),
    placement: manager.locks,
    beforeRemoval: (path) => input.capture([path], (one) => localHost.fingerprint(one)),
    assertRemovalAllowed: (path) => {
      if (devicePinned(input.app, path)) throw new ExternalFilePortError('pinned')
    },
    stagingMtime: (path) => stagingMtimes.get(path) ?? Date.now(),
  })
  const stopUnblocked = localHost.coordination.onUnblocked((paths) => {
    const relevant = paths.filter((path) => input.includes(path))
    if (!relevant.length) return
    void input
      .retryNotSynced(relevant)
      .catch((error) => console.debug('[abele-sync] cannot retry released external paths', error))
  })
  const host = placedExternalHost(localHost, input.placement)
  /** A file the server renamed is found by its new name as well as by the one it left. */
  const offloaded = async (canonical: string): Promise<ExternalRecord | undefined> => {
    const files = (await external?.snapshot())?.files.filter(
      (one) => one.representation !== 'hydrated' && !deletedWhileAway(one)
    )
    if (!files?.length) return undefined
    const known = files.find((one) => one.lastProvenLocalBase?.path === canonical)
    if (known) return known
    const entry = await state.get(canonical)
    return entry ? files.find((one) => one.fileId === entry.fileId) : undefined
  }
  const describe = async (
    path: string,
    record?: ExternalRecord
  ): Promise<ExternalDescription | null> => {
    const canonical = record ? path : toServer(path)
    const file = record ?? (await offloaded(canonical))
    if (!file?.projectionPath || !file.projectionSha) return null
    const bytes = await host.read(file.projectionPath)
    if ((await sha256(bytes)) !== file.projectionSha) throw new Error('The local stub changed')
    const projection = parseProjection(bytes)
    const current = await state.get(canonical)
    fence.assertReady()
    return {
      ...projection,
      path: toLocal(projection.path),
      changed: !!current && current.versionId !== file.lastProvenLocalBase?.versionId,
      available: input.available?.() ?? true,
    }
  }
  /** Everything is read once when the connection opens; afterwards only what an operation touched. */
  const refresh = async (only?: string[]) => {
    await representation.refresh(only)
    const document = external ? await external.snapshot() : null
    for (const file of document?.files ?? []) {
      if (only && !only.includes(file.fileId)) continue
      if (file.representation === 'hydrated' || deletedWhileAway(file)) continue
      if (!file.lastProvenLocalBase) continue
      try {
        const detail = await describe(file.lastProvenLocalBase.path, file)
        if (detail) manager.rememberDescription(detail)
      } catch (error) {
        console.debug('[abele-sync] external description is unavailable', error)
      }
    }
    manager.remember(
      ledgerId,
      (document ? absentOriginals(document, (id) => representation.head(id)) : []).map((one) => ({
        ...one,
        path: toLocal(one.path),
      })),
      [
        ...(document?.files ?? []).flatMap((one) =>
          one.projectionPath ? [localArtifact(one.projectionPath)] : []
        ),
        ...(document?.operations ?? []).flatMap((one) =>
          one.ownedArtifacts.map((artifact) => localArtifact(artifact.path))
        ),
      ],
      (document ? deletedOriginals(document) : []).map((one) => ({
        ...one,
        path: toLocal(one.path),
      }))
    )
  }
  const unbind = manager.register(ledgerId, {
    space:
      input.binding.endpoint === undefined
        ? undefined
        : { endpoint: input.binding.endpoint, vaultId: input.binding.vaultId },
    published: async (id, path) => {
      const entry = await state.byFileId(id)
      if (entry && caseKey(toLocal(entry.path)) === caseKey(path)) await adoptPublishedOriginal(id)
    },
    describe,
    ledger: input.placement?.localState(state) ?? state,
    available: () => input.available?.() ?? true,
    includes: (path) => input.includes(path),
    assertOwned: () => fence.assertReady(),
    verify: async (head) => {
      await retryTransientOperation(
        () =>
          input.client().verifyExternalFile(head.fileId, {
            version_id: head.versionId,
            path: head.wirePath,
            sha: head.sha,
            size: head.size,
          }),
        () => fence.assertReady()
      )
    },
    download: (head) =>
      retryTransientOperation(
        () => input.client().versionBytes(head.fileId, head.versionId),
        () => fence.assertReady()
      ),
    openVersion: (head, signal) =>
      retryTransientOperation(
        async () => {
          const client = input.client()
          if (typeof client.openVersion === 'function')
            return client.openVersion(head.fileId, head.versionId, head, signal)
          // Legacy/custom providers retain their small-file byte API only within the phone limit.
          if (head.size > PHONE_FALLBACK_BYTES)
            throw new Error('Bounded file reads are unavailable; the fallback limit is 50 MiB')
          signal?.throwIfAborted()
          let bytes: Uint8Array | null = await client.versionBytes(head.fileId, head.versionId)
          return {
            size: head.size,
            signal,
            read: async (offset: number, length: number, cancellation?: AbortSignal) => {
              cancellation?.throwIfAborted()
              signal?.throwIfAborted()
              if (!bytes || length > 1024 * 1024) throw new Error('Invalid bounded source read')
              return bytes.slice(offset, offset + length)
            },
            assertUnchanged: async () => {
              signal?.throwIfAborted()
            },
            close: async () => {
              bytes = null
            },
          }
        },
        () => {
          fence.assertReady()
          signal?.throwIfAborted()
        }
      ),
  })
  const openStore = async () => {
    fence.assertReady()
    if (!external) {
      external = await activateExternalFiles(
        input.app,
        state,
        ledgerId,
        ledgerId,
        input.binding,
        () => fence.assertReady()
      )
      await representation.activate(external)
    }
    if (!attachments)
      attachments = new AttachmentStore({
        state: external,
        ledger: state,
        host,
        artifactPath: (name) => host.artifactPath(name),
        preservePrivateArtifacts: (paths, ordinary) =>
          preservePrivateArtifacts(input.app, paths, () => fence.assertReady(), ordinary),
        privateArtifactRecovered: (path) => privateArtifactRecovered(input.app, path),
        cleanupPrivateArtifacts: () =>
          recoverOrphanPrivateArtifacts(input.app, input.factory, () => fence.assertReady()),
        binding: input.binding,
        serial: { run },
        assertOwned: () => fence.assertReady(),
        sync: () => input.sync(),
        scriptsFolder: () => input.scriptsFolder(),
        verify: (id, request) =>
          retryTransientOperation(
            () => input.client().verifyExternalFile(id, request),
            () => fence.assertReady()
          ),
        authorizeHydration: (head, signal) =>
          manager.authorize({ ...head, path: toLocal(head.path) }, { signal }),
        openVersion: async (id, version, expected, signal) => {
          const head = await state.byFileId(id)
          if (
            !head ||
            head.versionId !== version ||
            head.sha !== expected.sha ||
            head.size !== expected.size
          )
            throw new Error('Offloaded source identity changed')
          return manager.openVersion(ledgerId, { ...head, path: toLocal(head.path) }, signal)
        },
        download: async (id, version, sha) => {
          const head = await state.byFileId(id)
          if (!head || head.versionId !== version || head.sha !== sha)
            throw new Error('Offloaded source identity changed')
          return manager.download(ledgerId, { ...head, path: toLocal(head.path) })
        },
        refreshed: (fileIds) => refresh(fileIds),
      })
    return attachments
  }
  /** Files whose stubs could not be put right yet, for example because one is open. */
  const untidy = new Set<string>()
  /** Runs inside the engine's queue, for one file: whatever goes wrong with it stays with it. */
  const settleChange = async (id: string): Promise<void> => {
    untidy.add(id)
    try {
      if (await (await openStore()).settleChange(id)) untidy.delete(id)
      // The peer may have published before this update was processed, leaving pending
      // projection work. Adoption takes its own lease after this queue releases.
      void adoptPublishedOriginal(id).catch((error: unknown) =>
        console.debug('[abele-sync] a published original is held for recovery', error)
      )
    } catch (error) {
      fence.assertReady()
      console.debug('[abele-sync] an offloaded file is settled later', id, error)
    }
  }
  /** What had to wait for another file, or for its stub to be closed. */
  const settleLater = async (): Promise<void> => {
    if (!external) return
    await run(async () => {
      await representation.retryWaiting()
      for (const id of [...untidy]) await settleChange(id)
    })
  }
  // Reentrant inspections during hydration already have a store; only activation
  // and effect phases need the shared scheduler, never the surrounding network work.
  const store = () => {
    fence.assertReady()
    return attachments ? Promise.resolve(attachments) : run(openStore)
  }
  const head = async (path: string): Promise<StateEntry> => {
    fence.assertReady()
    const entry = await state.get(toServer(path))
    if (!entry) throw new OffloadedHeadUnavailable()
    return entry
  }
  const operation = async <T>(entry: StateEntry, work: (operationId: string) => Promise<T>) => {
    const id = crypto.randomUUID()
    const staging = host.artifactPath(`.abele-external-${id}.incoming`)
    stagingMtimes.set(staging, entry.mtime)
    try {
      return await work(id)
    } finally {
      stagingMtimes.delete(staging)
    }
  }
  // Explicit departure recovery can read the server while exchanges are paused.
  const currentOffloadedHead = async (fileId: string, path: string): Promise<StateEntry> => {
    const before = await state.byFileId(fileId)
    const current = await input.client().head(fileId)
    return run(async () => {
      const previous = await state.byFileId(fileId)
      if (previous?.versionId !== current.version_id || previous.wirePath !== current.path) {
        // An exchange can settle while the head request is in flight.
        if (previous?.versionId !== before?.versionId || previous?.wirePath !== before?.wirePath)
          throw new OnlyOnServer(path)
        const accepted = await representation.accept({
          ...current,
          op: previous && previous.wirePath !== current.path ? 'move' : 'modify',
          prev_path: previous?.wirePath ?? null,
          actor: { kind: 'system', id: 'recovery', name: 'Sync recovery' },
          at: new Date().toISOString(),
        })
        if (!accepted) throw new OnlyOnServer(path)
      }
      const updated = await state.byFileId(fileId)
      if (updated?.versionId !== current.version_id) throw new OnlyOnServer(path)
      return updated
    })
  }
  /** Returns where the file is now, which after a rename elsewhere is not where it was asked for. */
  const hydrate = async (
    path: string,
    signal?: AbortSignal,
    requester?: string
  ): Promise<string> => {
    fence.assertReady()
    const record = await offloaded(toServer(path))
    const moved = record && (await state.byFileId(record.fileId))
    const entry = moved ?? (await head(path))
    await download(path, entry, signal, !!requester, requester)
    return toLocal(entry.path)
  }
  const download = async (
    path: string,
    entry: StateEntry,
    signal?: AbortSignal,
    acceptPresent = false,
    requester?: string
  ) => {
    const api = await store()
    if ((await api.get(entry.fileId))?.pendingOperationId) {
      // Retrying after an interruption starts from what that attempt already achieved.
      await api.settleInterrupted(entry.fileId)
      await publishHeld()
      if ((await api.get(entry.fileId))?.representation === 'hydrated') {
        await input.hydratedIdentity(toLocal(entry.path))
        return
      }
    }
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    const current = toLocal(entry.path)
    // Names that differ only in case are one name to whoever follows the transfer.
    const names = caseKey(path) === caseKey(current) ? [current] : [path, current]
    const stops = names.map((name) => manager.cancellable(name, cancel))
    if (names.length > 1)
      // Whoever still shows the old name follows the same transfer.
      stops.push(
        manager.subscribe((change) => {
          const transfer = change === 'progress' && manager.transfer(current)
          if (transfer) manager.progress(path, transfer)
        }, current)
      )
    for (const name of names) manager.progress(name, { done: 0, total: entry.size })
    try {
      const result = await operation(entry, (operationId) =>
        api.hydrate(entry.fileId, {
          operationId,
          expectedVersionId: entry.versionId,
          signal: controller.signal,
          acceptPresent,
          ...(requester && {
            supplier: {
              authorize: (signal?: AbortSignal) =>
                manager.authorize({ ...entry, path: current }, { owner: ledgerId, signal }),
              open: (signal?: AbortSignal) =>
                manager.openVersion(ledgerId, { ...entry, path: current }, signal, requester),
            },
          }),
        })
      )
      // Another download, or another connection's sync, may have been faster: it is back all the same.
      const back =
        result.status === 'complete' ||
        (acceptPresent && (await api.get(entry.fileId))?.representation === 'hydrated')
      if (!back) throw new Error('File hydration stopped: ' + result.status)
      await refresh([entry.fileId])
      await input.hydratedIdentity(current)
    } finally {
      for (const stop of stops) stop()
      signal?.removeEventListener('abort', cancel)
      for (const name of names) manager.progress(name)
    }
  }
  /** The files this connection cannot finish by itself, for the list of what is not synced. */
  const publishHeld = async () => {
    const document = external ? await external.snapshot() : null
    const rows = []
    for (const op of document?.operations ?? []) {
      if (
        !['eviction', 'hydration'].includes(op.kind) ||
        ['complete', 'remote-only', 'hydrated'].includes(op.phase) ||
        !op.expected
      )
        continue
      const entry = await state.byFileId(op.expected.fileId)
      rows.push({
        path: entry?.path ?? op.expected.path,
        reason:
          op.kind === 'eviction'
            ? 'Moving this file to the server was interrupted; the copy on this device is kept'
            : 'Downloading this file was interrupted; both copies are kept',
      })
    }
    const saved = rows.length ? JSON.stringify(rows) : null
    if ((await state.getMeta(EXTERNAL_HELD)) !== saved)
      await run(() => state.setMeta(EXTERNAL_HELD, saved))
  }
  /** Files may be offloaded again once this connection turns out to stay. */
  const withdraw = async () => {
    const document = await external.snapshot()
    if (document.operations.some((op) => op.kind === 'disconnect-preparation'))
      await (await store()).withdrawDisconnect()
    if ((await state.getMeta('token-offload-disconnect')) !== null)
      await run(() => state.setMeta('token-offload-disconnect', null))
  }
  const returning = new Set(JSON.parse((await state.getMeta(RETURNING)) ?? '[]') as string[])
  /** What this connection could not confirm. News about the file brings another version. */
  const unconfirmed = new Set<string>()
  const stubOf = async (file: ExternalRecord) => {
    if (!file.projectionPath || !file.projectionSha) return null
    try {
      const path = toServer(file.projectionPath)
      if (!(await host.exists(path))) return null
      return (await sha256(await host.read(path))) === file.projectionSha ? path : null
    } catch (error) {
      // It lies outside this connection's folder.
      console.debug('[abele-sync] the stub of an abandoned file stays', error)
      return null
    }
  }
  /** The server confirms that this connection still reaches the file as it knows it. */
  const confirmed = async (head: StateEntry): Promise<boolean> => {
    const version = JSON.stringify([head.fileId, head.versionId])
    if (unconfirmed.has(version)) return false
    try {
      await input.client().verifyExternalFile(head.fileId, {
        version_id: head.versionId,
        path: head.wirePath,
        sha: head.sha,
        size: head.size,
      })
      return true
    } catch (error) {
      fence.assertReady()
      if ((error as { code?: string }).code !== 'offline') unconfirmed.add(version)
      console.debug('[abele-sync] an abandoned file is not confirmed', head.fileId, error)
      return false
    }
  }
  /** Take over files whose own connection has left this device, where this one reaches the same
   * content under the same identity. `listed` is what the server just said about files, null for
   * one that is gone. Runs inside the engine's queue, before anything of that page is applied. */
  const takeOver = async (
    listed: ReadonlyMap<string, ListedFile | null>,
    excluded: (path: string, size: number) => boolean
  ): Promise<void> => {
    const left = input.leftBehind
    if (!left?.any()) return
    await manager.takeOver(async () => {
      const binding = ConnectionBindingSchema.parse(input.binding)
      for (const document of await left.documents()) {
        if (
          document.binding.endpoint !== binding.endpoint ||
          document.binding.vaultId !== binding.vaultId
        )
          continue
        let remaining = document.files
        for (const file of document.files) {
          const base = file.lastProvenLocalBase
          if (!base || (file.representation === 'hydrated' && !file.pendingOperationId)) continue
          const row = listed.get(file.fileId)
          const known = await state.byFileId(file.fileId)
          const same = (one?: { sha: string; size: number } | null) =>
            one?.sha === base.sha && one.size === base.size
          // Its base, or a later version of the same file where this connection has no other idea.
          const reached = row && (!known || same(known) || same(row))
          const head: StateEntry | null = !row
            ? same(known)
              ? known
              : null
            : !reached || (known?.versionId === row.versionId && known.wirePath === row.path)
              ? reached
                ? known
                : null
              : { ...row, wirePath: row.path, fileId: file.fileId }
          if (!head || excluded(head.path, head.size)) continue
          // Deleted there, and another file is in its place: nothing is left to own.
          const replaced =
            row === null &&
            [...listed].some(
              ([id, one]) =>
                id !== file.fileId &&
                one &&
                toLocal(one.path).toLowerCase() === head.path.toLowerCase()
            )
          const occupant = await state.get(head.path)
          if (occupant && occupant.fileId !== file.fileId) continue
          // With an original here it is an ordinary file, and nothing has to come back.
          if ((await host.exists(head.path)) || (known && (await host.exists(known.path)))) continue
          if (row === undefined && !(await confirmed(head))) continue
          await adopt(document.ledgerId, file, head, head !== known, replaced)
          // It is this ledger's in memory as well by now, so nobody saw it unprotected.
          remaining = remaining.filter((one) => one !== file)
          manager.release(document.ledgerId, absentOriginals({ ...document, files: remaining }))
        }
      }
    })
  }
  /** One commit in this ledger makes the file its own and ends every earlier claim. */
  const adopt = async (
    from: string,
    file: ExternalRecord,
    head: StateEntry,
    news: boolean,
    gone: boolean
  ) => {
    const stub = await stubOf(file)
    await openStore()
    const document = await external.snapshot()
    const own = document.files.find((one) => one.fileId === file.fileId)
    const claimed = !!own && (own.representation !== 'hydrated' || !!own.pendingOperationId)
    const { fileId, versionId, sha, size, mtime } = head
    const expected = { fileId, versionId, path: head.wirePath, sha, size }
    const next: ExternalRecord = {
      schema: 1,
      ledgerId,
      binding: document.binding,
      fileId,
      representation: 'remote-only',
      preference: own?.preference ?? file.preference,
      pinned: own?.pinned ?? file.pinned,
      projectionPath: stub,
      projectionSha: stub && file.projectionSha,
      localRevision: own ? own.localRevision + 1 : 0,
      pendingOperationId: null,
      availability: 'active',
      blockingReason: null,
      // Recovery copies keep the base they were proven with.
      lastProvenLocalBase: own?.retained.length
        ? own.lastProvenLocalBase
        : { ...expected, mtime: Math.trunc(mtime) },
      retained: own?.retained ?? [],
    }
    const back = [...new Set([...returning, fileId])]
    await external.commit({
      expectedRevision: document.revision,
      files: claimed || gone ? [] : [{ expectedRevision: own?.localRevision ?? null, next }],
      operations: [
        {
          expectedRevision: null,
          next: takeOverOperation(from, claimed ? own : next, expected),
        },
      ],
      ledger: gone
        ? {}
        : {
            ...(news ? { putEntries: [head] } : {}),
            metadata: [{ key: RETURNING, value: JSON.stringify(back) }],
          },
    })
    if (gone) return
    returning.add(fileId)
    await refresh([fileId])
    console.debug('[abele-sync] took over an offloaded file', fileId)
  }
  const returnCancellation = new AbortController()
  const stopReturning = () => returnCancellation.abort()
  /** Download what was taken over. One that cannot come now is tried after the next exchange. */
  const bring = async (): Promise<void> => {
    const { signal } = returnCancellation
    let changed = false
    for (const id of [...returning]) {
      if (signal.aborted) break
      const api = await store()
      let file = await api.get(id)
      try {
        const entry = await state.byFileId(id)
        if (entry && file?.availability === 'active' && file.representation !== 'hydrated')
          await download(toLocal(entry.path), entry, signal, true)
        await api.settleInterrupted(id)
      } catch (error) {
        fence.assertReady()
        console.debug('[abele-sync] a file taken over comes back later', id, error)
      }
      file = await api.get(id)
      const over = !file || ['deleted', 'detached'].includes(file.availability)
      if (!over && (file.representation !== 'hydrated' || file.pendingOperationId)) continue
      returning.delete(id)
      changed = true
    }
    if (changed)
      await run(() =>
        state.setMeta(RETURNING, returning.size ? JSON.stringify([...returning]) : null)
      )
  }
  let bringing: Promise<void> | undefined
  // The representation consumes these feed rows before the SDK can publish them.
  // A stub cannot prove a peer move. Wait until hydration has installed the original.
  const publishHydrations = async () => {
    const peers = input.peers?.()
    const withEffectTurn = peers?.withEffectTurn
    const record = peers?.record?.bind(peers)
    const externalState = external
    if (!withEffectTurn || !record || !externalState) return
    const keys = representation
      .hydratedPublicationCandidates()
      .map((id) => HYDRATION_PUBLICATION_PREFIX + id)
    if (!keys.length) return
    const pending = await state.getMetaMany(keys)
    for (const [key, proof] of pending) {
      if (proof === null) continue
      const id = key.slice(HYDRATION_PUBLICATION_PREFIX.length)
      await run(() =>
        withEffectTurn(async () => {
          const current = (await externalState.snapshot()).files.find((item) => item.fileId === id)
          if (
            current?.representation !== 'hydrated' ||
            current.pendingOperationId ||
            current.availability !== 'active' ||
            current.blockingReason
          )
            return
          const row = await state.byFileId(id)
          const raw = await state.getMeta(key)
          if (!row || raw === null) return
          const proof = JSON.parse(raw) as Pick<
            StateEntry,
            'versionId' | 'wirePath' | 'sha' | 'size'
          > & {
            seq: number
            generation: string | null
          }
          if (
            row.versionId !== proof.versionId ||
            row.wirePath !== proof.wirePath ||
            row.sha !== proof.sha ||
            row.size !== proof.size ||
            !Number.isSafeInteger(proof.seq) ||
            proof.generation !== (await state.getMeta(GENERATION_KEY))
          )
            return
          const path = toLocal(row.path)
          const before = await input.fs.stat(path)
          if (!before || !(await host.matches(row))) return
          const after = await input.fs.stat(path)
          if (
            !after ||
            after.size !== before.size ||
            after.mtime !== before.mtime ||
            after.ctime !== before.ctime
          )
            return
          await state.transaction(async (tx) => {
            if ((await tx.getMeta?.(key)) !== raw) return
            await record(tx, {
              status: 'published',
              entry: row,
              seq: proof.seq,
              generation: proof.generation,
            })
            await tx.setMeta?.(key, null)
          })
        })
      )
    }
  }
  const bringTaken = async (): Promise<void> => {
    if (returnCancellation.signal.aborted) return
    await settleLater().catch((error: unknown) => {
      console.debug('[abele-sync] offloaded files are settled later', error)
    })
    await publishHydrations().catch((error: unknown) => {
      fence.assertReady()
      console.debug('[abele-sync] hydrated peer publication is settled later', error)
    })
    if (returnCancellation.signal.aborted || !returning.size) return
    bringing ??= bring()
      .catch((error: unknown) =>
        console.debug('[abele-sync] files taken over come back later', error)
      )
      .finally(() => {
        bringing = undefined
      })
    await bringing
  }
  manager.hydrator(ledgerId, hydrate)
  async function adoptPublishedOriginal(id: string) {
    if (!(await (await store()).adoptOriginal(id))) return
    const entry = await state.byFileId(id)
    if (entry) await input.hydratedIdentity(toLocal(entry.path))
  }
  await refresh()
  return {
    takeOver,
    bringTaken,
    stopReturning,
    /** Diagnostics: how file classification used its cache since the connection started. */
    classification: () => representation.classificationStats(),
    includes: (path: string) => input.includes(path),
    pinned: async (path: string) => {
      const entry = await head(path)
      if (!external) return false
      return (
        (await external.snapshot()).files.find((file) => file.fileId === entry.fileId)?.pinned ??
        false
      )
    },
    inspect: async (path: string) => {
      if (!input.includes(path)) throw new Error('File is outside this connection')
      const entry = await head(path),
        api = await store()
      const snapshot = await api.get(entry.fileId)
      const check = await api.inspectEviction(entry.fileId)
      let blocked: string | null = check.status === 'complete' ? null : check.status
      if (snapshot && snapshot.representation !== 'hydrated') blocked = 'already-offloaded'
      if (snapshot?.pendingOperationId) blocked = 'busy'
      if (input.available?.() === false) blocked = 'offline'
      if (!blocked) {
        const local = await fingerprintFile(input.fs, path, sha256)
        if (local.sha !== entry.sha || local.size !== entry.size) blocked = 'local-changed'
      }
      return {
        path,
        size: entry.size,
        version: entry.versionId,
        pinned: snapshot?.pinned ?? false,
        blocked,
      }
    },
    setPinned: async (path: string, pinned: boolean) => {
      if (!input.includes(path)) throw new Error('File is outside this connection')
      const entry = await head(path),
        api = await store()
      const result = await api.setPinned(entry.fileId, pinned)
      await refresh([entry.fileId])
      if (pinned && result.status === 'cleanup-pending') await hydrate(path)
      return result.status === 'cleanup-pending'
        ? { ...result, status: 'complete' as const }
        : result
    },
    fs: manager.fileSystem(
      input.placement?.localFileSystem(representation.fileSystem()) ?? representation.fileSystem(),
      (path) => input.includes(path),
      ledgerId,
      async (id, file) => {
        const path = toServer(file.path)
        if (file.deleted) {
          // Only a file that another server holds under the same name is worth keeping there.
          const held = await state.get(path)
          return !held || held.fileId === file.fileId
        }
        const own = file.fileId ? await state.byFileId(file.fileId) : null
        if (own) return own.path !== path
        return !!input.leftBehind?.has(id) && (await state.get(file.path))?.size !== file.size
      }
    ),
    state: representation.stateStore(),
    /** Settle what an earlier run left behind. Called before the first exchange, offline safe. */
    recover: async () => {
      if (!external) return
      await withdraw()
      const document = await external.snapshot()
      if (
        document.operations.some(
          (op) =>
            op.kind !== 'disconnect-preparation' &&
            !['complete', 'remote-only', 'hydrated'].includes(op.phase)
        )
      ) {
        const settled = await (await store()).settleInterrupted()
        for (const id of settled.hydrated) {
          const entry = await state.byFileId(id)
          if (entry) await input.hydratedIdentity(toLocal(entry.path))
        }
        if (settled.held.length)
          console.debug('[abele-sync] offloaded files held for safety', settled.held.length)
      }
      for (const id of await (await store()).unsettledChanges()) untidy.add(id)
      await settleLater().catch((error: unknown) => {
        fence.assertReady()
        // Without the server, for example. The next exchange does it.
        console.debug('[abele-sync] offloaded files are settled later', error)
      })
      for (const file of (await external.snapshot()).files) {
        if (
          file.representation !== 'remote-only' ||
          file.availability !== 'active' ||
          !file.projectionPath ||
          !file.projectionSha
        )
          continue
        try {
          const head = await state.byFileId(file.fileId)
          if (head && (await host.exists(head.path))) await adoptPublishedOriginal(file.fileId)
        } catch (error) {
          fence.assertReady()
          console.debug('[abele-sync] a published original is held for recovery', error)
        }
      }
      await publishHeld()
    },
    client: representation.engineClient.bind(representation),
    hydrate,
    evict: async (path: string, version?: string) => {
      if (!input.includes(path)) throw new Error('File is outside this connection')
      await input.rememberIdentity(path)
      const entry = await head(path),
        api = await store(),
        snapshot = await api.get(entry.fileId)
      if (version && entry.versionId !== version)
        return { status: 'version-changed' as const, reclaimedBytes: 0 }
      const preview = await saveExternalPreview(input.app, path, entry.sha)
      const result = await operation(entry, (operationId) =>
        api.evict(entry.fileId, {
          operationId,
          expectedRevision: snapshot?.localRevision ?? 0,
          expectedVersionId: entry.versionId,
          preview,
        })
      ).catch(async (error: unknown) => {
        // A refusal before the deletion is certain: the original is still here, so give the
        // file back to ordinary sync now rather than after the next start.
        if (error instanceof ExternalFilePortError) {
          await api
            .settleInterrupted(entry.fileId)
            .catch((failure) => console.debug('[abele-sync] offload is not settled', failure))
          await publishHeld()
          await refresh([entry.fileId])
        }
        if (error instanceof ExternalFilePortError && error.reason === 'pinned')
          return { status: 'pinned' as const, reclaimedBytes: 0 }
        throw error
      })
      await refresh([entry.fileId])
      return result
    },
    /** The server is about to lose these files. Each must have its original here first. */
    bringBack: async (files: readonly OffloadedFile[]) => {
      const api = await store()
      for (const { fileId, path } of files) {
        const entry = await state.byFileId(fileId)
        const shown = toLocal(entry?.path ?? path)
        try {
          await api.settleInterrupted(fileId)
          if (entry && (await api.get(fileId))?.representation !== 'hydrated')
            await download(shown, entry, undefined, true)
        } catch (error) {
          console.debug('[abele-sync] cannot bring an offloaded file back', error)
          throw new OnlyOnServer(shown, error)
        }
        const now = await api.get(fileId)
        if (
          !entry ||
          now?.representation !== 'hydrated' ||
          now.pendingOperationId ||
          !(await host.exists(entry.path))
        )
          throw new OnlyOnServer(shown)
      }
    },
    prepareDisconnect: async (refreshOffloadedHead = false) => {
      if (!external) return
      await (await store()).settleInterrupted()
      for (const file of (await external.snapshot()).files)
        if (
          file.representation !== 'hydrated' &&
          file.lastProvenLocalBase &&
          !deletionSettled(file)
        ) {
          const path = toLocal(file.lastProvenLocalBase.path)
          if (!refreshOffloadedHead && !input.hasPeers?.()) {
            const entry = (await state.byFileId(file.fileId)) ?? (await head(path))
            await download(path, entry, undefined, true)
            continue
          }
          const entry = await currentOffloadedHead(file.fileId, path)
          await download(path, entry, undefined, true)
        }
      const api = await store(),
        saved = await state.getMeta('token-offload-disconnect'),
        operationId = saved ?? crypto.randomUUID()
      if (!saved) await state.setMeta('token-offload-disconnect', operationId)
      try {
        let result = await api.materializeForDisconnect({ operationId })
        if (input.hasPeers?.() && result.status === 'disconnect-incomplete') {
          const { blockers } = await api.inspectDisconnect()
          const suffix = ':local-changed'
          if (blockers.length && blockers.every((blocker) => blocker.endsWith(suffix))) {
            // A peer may have placed the same file at its newer server path.
            // Get that evidence before entering the local departure transaction.
            const currentHeads = new Map<
              string,
              ExternalByteExpectation & { physicalPath: string }
            >()
            for (const blocker of blockers) {
              const id = blocker.slice(0, -suffix.length)
              const current = await input.client().head(id)
              currentHeads.set(id, {
                path: current.path,
                physicalPath: toLocal(current.path),
                sha: current.sha,
                size: current.size,
              })
            }
            result = await api.materializeForDisconnect({ operationId, currentHeads })
          }
        }
        if (result.status !== 'complete')
          throw new Error('Disconnect requires recovery: ' + result.status)
      } catch (error) {
        // The connection stays for now, and so does everything it can do.
        await withdraw().catch((failure) =>
          console.debug('[abele-sync] cannot withdraw a disconnect preparation', failure)
        )
        throw error
      }
      await refresh()
    },
    close: () => {
      stopReturning()
      stopUnblocked()
      unbind()
      host.close()
    },
  }
}
