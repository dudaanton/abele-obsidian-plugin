import type { StateStore } from '@abele/sync-sdk/core'
import type { ChunkSource } from '@abele/sync-sdk/core'
import { sha256 } from './hash'
import { ExternalVerifyResponseSchema, kindOf } from '@abele/sync-sdk/protocol'
import { ExternalFileHost } from './ObsidianExternalFileHost'
import { ExternalFilePortError } from './filesystem'
import { ExternalState } from './state'
import { projectionPath, projectionMime, serializeProjection } from './projection'
import type {
  ConnectionBinding,
  ExternalDocument,
  ExternalOperation,
  ExternalRecord,
} from './records'
import type { ExternalSerialization } from './coordination'
import { installationBase, installationProofKey } from './installationProof'
import { FolderScopeError } from '../scopedFileSystem'
import { unexpectedKey } from './representation'
import { deletedWhileAway, deletionSettled } from './settledDeletion'
import { caseKey } from '@abele/sync-sdk/protocol'
import type {
  ExternalByteExpectation,
  ExternalFileEffects,
  ExternalEffectPhase,
} from './filesystem'

export type AttachmentReason =
  | 'offline'
  | 'unsupported-server'
  | 'version-changed'
  | 'local-changed'
  | 'collision'
  | 'busy'
  | 'pinned'
  | 'warning-required'
  | 'approval-required'
  | 'ineligible'
  | 'unavailable'
  | 'recovery-required'
  | 'unsupported-storage'
  | 'no-space'
  | 'disconnect-incomplete'
export type OperationResult = {
  status: 'complete' | 'cleanup-pending' | AttachmentReason
  reclaimedBytes: number
}
export type EvictOptions = {
  preview?: string
  operationId: string
  expectedRevision: number
  expectedVersionId: string
  acknowledgeScopedWarning?: boolean
  signal?: AbortSignal
}
export type HydrateOptions = {
  /** An identical file already at its place counts as the download. */
  acceptPresent?: boolean
  adoptPresent?: boolean
  supplier?: {
    authorize(signal?: AbortSignal): Promise<void>
    open(signal?: AbortSignal): Promise<ChunkSource>
  }
  operationId: string
  expectedVersionId: string
  signal?: AbortSignal
}
export type AttachmentSnapshot = ExternalRecord & {
  knownVersion: string | null
  operation: ExternalOperation | null
}

export type AttachmentPublication = {
  file_id: string
  version_id: string
  path: string
  sha: string | null
  size: number
}
const requestKey = (id: string) => 'external-eviction-request-v1:' + id
export const DISCONNECT_PROOF_KEY = 'external-disconnect-ready-v1'
/** Phases with nothing left to do. Everything else is unfinished work of some run. */
const SETTLED = ['complete', 'remote-only', 'hydrated']
const PROJECTION = ['projection-update', 'projection-move']
/** A departure being prepared. One that was withdrawn is only history. */
const leaving = (document: ExternalDocument) =>
  document.operations.some((op) => op.kind === 'disconnect-preparation' && op.phase !== 'complete')
type Settlement = 'settled' | 'again' | 'effects' | 'held'
type SettlementEffects = {
  effects: ExternalFileEffects
  allow(phase: 'install' | 'retire-projection' | null): void
}
export type DisconnectCheck = {
  safe: boolean
  revision: number
  requiredBytes: number
  blockers: string[]
  verifiedHeads?: [string, ExternalByteExpectation][]
}
type DisconnectHead = ExternalByteExpectation & { physicalPath: string }

/** Explicit, non-UI operations. The journal, not an adapter receipt, is the authority after
 * restart; no uncertain install/delete is ever issued a second time on retry. */
export class AttachmentStore {
  private stopped = false
  private readonly listeners = new Set<(snapshot: AttachmentSnapshot) => void>()
  constructor(
    private readonly options: {
      state: ExternalState
      ledger: StateStore
      host: ExternalFileHost
      artifactPath?(name: string): string
      cleanupPrivateArtifacts?(): Promise<void>
      preservePrivateArtifacts?(
        paths: string[],
        ordinary?: readonly { path: string; sha: string; size: number }[]
      ): Promise<void>
      privateArtifactRecovered?(path: string): Promise<boolean>
      binding: ConnectionBinding
      serial: ExternalSerialization
      assertOwned(): void
      sync(): Promise<unknown>
      verify(
        fileId: string,
        input: { version_id: string; path: string; sha: string; size: number }
      ): Promise<unknown>
      download(
        fileId: string,
        versionId: string,
        sha: string,
        signal?: AbortSignal
      ): Promise<Uint8Array>
      openVersion?(
        fileId: string,
        versionId: string,
        expected: { size: number; sha: string },
        signal?: AbortSignal
      ): Promise<ChunkSource>
      /** A different live token may authorize exactly the retained local base. This is
       * hydration-only; it never supplies eviction or publication authority. */
      authorizeHydration?(
        head: { fileId: string; versionId: string; path: string; sha: string; size: number },
        signal?: AbortSignal
      ): Promise<void>
      scriptsFolder(): string
      excluded?(path: string, size: number): boolean
      scopedHead?(id: string): Promise<{
        file_id: string
        version_id: string
        path: string
        sha: string
        size: number
        mtime: number
      } | null>
      /** Which files a commit concerned, so that offloading many never re-reads them all. */
      refreshed?(fileIds: string[]): Promise<void>
      consent?: { read(): Promise<string | null>; write(value: string): Promise<void> }
    }
  ) {}
  private owned(): void {
    this.options.assertOwned()
    if (this.stopped) throw new ExternalFilePortError('recovery-required')
  }
  private stagingPath(path: string, operationId: string): string {
    const name = `.abele-external-${operationId}.incoming`
    return this.options.artifactPath?.(name) ?? path.slice(0, path.lastIndexOf('/') + 1) + name
  }
  private async document(): Promise<ExternalDocument> {
    this.owned()
    return this.options.state.snapshot()
  }
  private async head(id: string) {
    if (this.options.binding.mode === 'scoped') {
      if (!this.options.scopedHead) throw new ExternalFilePortError('recovery-required')
      const known = await this.options.scopedHead(id)
      return (
        known && {
          fileId: known.file_id,
          versionId: known.version_id,
          path: known.path,
          wirePath: known.path,
          sha: known.sha,
          size: known.size,
          mtime: known.mtime,
        }
      )
    }
    return this.options.ledger.byFileId(id)
  }
  private async snapshot(id: string): Promise<AttachmentSnapshot | null> {
    const doc = await this.document(),
      file = doc.files.find((f) => f.fileId === id)
    if (!file) return null
    return {
      ...file,
      knownVersion: (await this.head(id))?.versionId ?? null,
      operation: doc.operations.find((op) => op.operationId === file.pendingOperationId) ?? null,
    }
  }
  get(id: string): Promise<AttachmentSnapshot | null> {
    return this.snapshot(id)
  }
  async *list(_query: { fileId?: string } = {}): AsyncIterable<AttachmentSnapshot> {
    const doc = await this.document()
    for (const file of doc.files)
      if (!_query.fileId || file.fileId === _query.fileId) {
        const item = await this.snapshot(file.fileId)
        if (item) yield item
      }
  }
  onChange(listener: (snapshot: AttachmentSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private async changed(id: string): Promise<void> {
    await this.options.refreshed?.([id])
    const item = await this.snapshot(id)
    if (item) for (const listener of this.listeners) listener(item)
  }
  private async commit(
    file: ExternalRecord,
    op?: ExternalOperation,
    request?: string,
    installation?: string,
    metadata: { key: string; value: string | null }[] = [],
    deletePaths?: string[]
  ): Promise<void> {
    this.owned()
    const doc = await this.document()
    const prior = doc.files.find((entry) => entry.fileId === file.fileId)
    const previous = op && doc.operations.find((entry) => entry.operationId === op.operationId)
    try {
      await this.options.state.commit({
        expectedRevision: doc.revision,
        files: [{ expectedRevision: prior?.localRevision ?? null, next: file }],
        ...(op ? { operations: [{ expectedRevision: previous?.revision ?? null, next: op }] } : {}),
        ...((request && op) || installation || metadata.length || deletePaths
          ? {
              ledger: {
                ...(deletePaths ? { deletePaths } : {}),
                metadata: [
                  ...metadata,
                  ...(request && op ? [{ key: requestKey(op.operationId), value: request }] : []),
                  ...(installation
                    ? [{ key: installationProofKey(file.fileId), value: installation }]
                    : []),
                ],
              },
            }
          : {}),
      })
    } catch (error) {
      this.stopped = true
      throw error
    }
    await this.changed(file.fileId)
  }
  private result(status: OperationResult['status'], reclaimedBytes = 0): OperationResult {
    return { status, reclaimedBytes }
  }
  private async reclaimed(
    file: ExternalRecord | undefined,
    head: { sha: string; size: number }
  ): Promise<number> {
    // A retained hard link can change through the original name. Its historical digest
    // is not evidence that these bytes have gone away; inspect the actual retained content.
    for (const artifact of file?.retained ?? []) {
      try {
        if (!(await this.options.host.exists(artifact.path))) continue
        if (
          await this.options.host.matches({ path: artifact.path, size: head.size, sha: head.sha })
        )
          return 0
      } catch {
        return 0 // Unreadable retained evidence cannot prove reclamation.
      }
    }
    return head.size
  }
  private reason(error: unknown): OperationResult {
    if (error instanceof ExternalFilePortError) return this.result(error.reason)
    const code = (error as { code?: string }).code
    if (code === 'ENOSPC') return this.result('no-space')
    if (code === 'unsupported_server') return this.result('unsupported-server')
    if (['forbidden', 'unauthorized', 'not_found'].includes(code ?? ''))
      return this.result('unavailable')
    return this.result('offline')
  }
  private eligible(path: string, size: number): AttachmentReason | null {
    const scripts = this.options.scriptsFolder() || 'Scripts'
    if (kindOf(path, scripts) !== 'attachment') return 'ineligible'
    if (
      /\.(js|mjs|cjs|ts|tsx|jsx|py|sh|wasm|exe)$/i.test(path) ||
      path === scripts ||
      path.startsWith(scripts + '/')
    )
      return 'approval-required'
    return this.options.excluded?.(path, size) ? 'ineligible' : null
  }
  private async verified(
    fileId: string,
    head: { versionId: string; path: string; sha: string; size: number }
  ): Promise<boolean> {
    const proof = ExternalVerifyResponseSchema.parse(
      await this.options.verify(fileId, {
        version_id: head.versionId,
        path: head.path,
        sha: head.sha,
        size: head.size,
      })
    )
    return (
      proof.file_id === fileId &&
      proof.version_id === head.versionId &&
      proof.path === head.path &&
      proof.sha === head.sha &&
      proof.size === head.size
    )
  }
  async inspectEviction(id: string): Promise<{
    status: OperationResult['status']
    revision: number | null
    versionId: string | null
  }> {
    const file = await this.snapshot(id),
      head = await this.head(id)
    if (!head || (!file && !head)) return { status: 'ineligible', revision: null, versionId: null }
    const reason = this.eligible(head.path, head.size)
    return {
      status: reason ?? (file?.pinned ? 'pinned' : 'complete'),
      revision: file?.localRevision ?? 0,
      versionId: head.versionId,
    }
  }
  private consentKey(): string {
    return JSON.stringify([
      this.options.binding.endpoint,
      this.options.binding.vaultId,
      this.options.binding.principalId,
      this.options.binding.grantId,
      this.options.binding.generation,
      1,
    ])
  }
  async evict(id: string, opts: EvictOptions): Promise<OperationResult> {
    if (leaving(await this.document())) return this.result('busy')
    if (!opts.operationId || !opts.expectedVersionId || !Number.isInteger(opts.expectedRevision))
      return this.result('ineligible')
    // Ordinary publication must finish OUTSIDE the exclusive queue. A sync that fails
    // cannot authorize a later filesystem effect; revalidate all metadata after the run.
    const request = JSON.stringify([id, opts.expectedVersionId, opts.expectedRevision])
    const retry = (await this.document()).operations.some(
      (op) => op.operationId === opts.operationId
    )
    let published: AttachmentPublication[] = []
    let selected: { path: string; sha: string; size: number } | null = null
    if (!retry) {
      const checked = await this.options.serial.run(async () => {
        const head = await this.head(id),
          file = await this.snapshot(id)
        if (
          !head ||
          head.versionId !== opts.expectedVersionId ||
          (file?.localRevision ?? 0) !== opts.expectedRevision
        )
          return false
        try {
          selected = { path: head.wirePath, ...(await this.options.host.fingerprint(head.path)) }
        } catch {
          // An unverified local copy cannot authorize publication or removal.
          return 'local-changed' as const
        }
        return true
      })
      if (checked === 'local-changed') return this.result(checked)
      if (!checked) return this.result('version-changed')
      try {
        const report = (await this.options.sync()) as
          | { published?: AttachmentPublication[] }
          | undefined
        published = report?.published ?? []
      } catch {
        return this.result('offline')
      }
    } else if ((await this.options.ledger.getMeta(requestKey(opts.operationId))) !== request) {
      return this.result('recovery-required')
    }
    const before = await this.head(id)
    if (!before) return this.result('ineligible')
    let target: string
    try {
      target = projectionPath(before.path)
    } catch {
      return this.result('collision')
    }
    const staging = this.stagingPath(before.path, opts.operationId)
    try {
      await this.options.host.prepareRemoval(before.path)
    } catch (error) {
      // Nothing is committed yet: a copy that cannot be kept for another connection now
      // leaves the file where it is, not a half-finished offload.
      return this.result(error instanceof ExternalFilePortError ? error.reason : 'busy')
    }
    let phase: 'none' | 'prepared' | 'delete-ready' = 'none'
    return this.options.host.run(
      this.options.serial,
      {
        operationId: opts.operationId,
        fileId: id,
        paths: [before.path, target, staging],
        assertIntent: (effect) => {
          this.owned()
          if ((effect === 'stage' || effect === 'install') && phase === 'prepared') return
          if (effect === 'delete-original' && phase === 'delete-ready') return
          throw new ExternalFilePortError('recovery-required')
        },
      },
      async (effects) => {
        const doc = await this.document(),
          existing = doc.operations.find((op) => op.operationId === opts.operationId)
        if (leaving(doc)) return this.result('busy')
        const head = await this.head(id)
        if (!head) return this.result('ineligible')
        if (existing) {
          if (
            existing.kind !== 'eviction' ||
            existing.expected?.fileId !== id ||
            existing.expected.versionId !== head.versionId ||
            existing.expected.path !== head.wirePath ||
            existing.expected.sha !== head.sha ||
            existing.expected.size !== head.size
          )
            return this.result('recovery-required')
          return existing.phase === 'remote-only'
            ? this.result(
                'complete',
                existing.unresolvedOutcome
                  ? 0
                  : await this.reclaimed(
                      doc.files.find((file) => file.fileId === id),
                      head
                    )
              )
            : this.result('recovery-required')
        }
        const file = doc.files.find((item) => item.fileId === id)
        if (
          (file?.localRevision ?? 0) !== opts.expectedRevision ||
          (head.versionId !== opts.expectedVersionId &&
            !published.some(
              (receipt) =>
                receipt.file_id === id &&
                receipt.version_id === head.versionId &&
                receipt.path === head.wirePath &&
                receipt.sha === head.sha &&
                receipt.size === head.size &&
                selected?.path === head.wirePath &&
                selected.sha === head.sha &&
                selected.size === head.size
            ))
        )
          return this.result('version-changed')
        if (file?.pinned) return this.result('pinned')
        if (
          file &&
          (file.pendingOperationId || file.representation !== 'hydrated' || file.blockingReason)
        )
          return this.result('recovery-required')
        const eligibility = this.eligible(head.path, head.size)
        if (eligibility) return this.result(eligibility)
        if (
          this.options.binding.mode === 'scoped' &&
          (await this.options.consent?.read()) !== this.consentKey()
        ) {
          if (!opts.acknowledgeScopedWarning) return this.result('warning-required')
          if (!this.options.consent) return this.result('unsupported-storage')
          await this.options.consent.write(this.consentKey())
          if ((await this.options.consent.read()) !== this.consentKey())
            return this.result('recovery-required')
        }
        if (opts.signal?.aborted) return this.result('busy')
        if (!(await this.options.host.matches({ path: head.path, size: head.size, sha: head.sha })))
          return this.result('local-changed')
        try {
          if (!(await this.verified(id, { ...head, path: head.wirePath })))
            return this.result('version-changed')
        } catch (error) {
          return this.reason(error)
        }
        if (opts.signal?.aborted) return this.result('busy')
        try {
          this.options.host.assertRemovalAllowed(head.path)
        } catch (error) {
          return this.reason(error)
        }
        const sidecar = projectionPath(head.path)
        if (await this.options.host.exists(sidecar)) return this.result('collision')
        const bytes = serializeProjection({
          format: 'abele.external',
          schema: 1,
          vaultId: this.options.binding.vaultId,
          fileId: id,
          path: head.wirePath,
          observedVersionId: head.versionId,
          sha256: head.sha,
          size: head.size,
          mime: projectionMime(head.wirePath),
          mtime: head.mtime,
          preview: opts.preview,
          offloadedAt: Date.now(),
        })
        const digest = await sha256(bytes),
          stagedPath = this.stagingPath(head.path, opts.operationId)
        const artifact = {
          operationId: opts.operationId,
          path: stagedPath,
          sha: digest,
          size: bytes.length,
          role: 'projection' as const,
        }
        const record: ExternalRecord = file
          ? { ...file, localRevision: file.localRevision + 1, pendingOperationId: opts.operationId }
          : {
              schema: 1,
              ledgerId: doc.ledgerId,
              binding: doc.binding,
              fileId: id,
              representation: 'hydrated',
              preference: 'on-demand',
              pinned: false,
              projectionPath: null,
              projectionSha: null,
              localRevision: 0,
              pendingOperationId: opts.operationId,
              availability: 'active',
              blockingReason: null,
              lastProvenLocalBase: {
                fileId: id,
                versionId: head.versionId,
                path: head.wirePath,
                sha: head.sha,
                size: head.size,
                mtime: head.mtime,
              },
              retained: [],
            }
        const op: ExternalOperation = {
          schema: 1,
          operationId: opts.operationId,
          kind: 'eviction',
          phase: 'prepared',
          revision: 0,
          connectionGeneration: doc.binding.generation,
          expected: {
            fileId: id,
            versionId: head.versionId,
            path: head.wirePath,
            sha: head.sha,
            size: head.size,
          },
          sourcePath: head.path,
          targetPath: sidecar,
          previousRepresentation: 'hydrated',
          localBase: record.lastProvenLocalBase,
          desiredRepresentation: 'remote-only',
          desiredAvailability: 'active',
          projectionDigest: digest,
          ownedArtifacts: [artifact],
          unresolvedOutcome: null,
          cleanupReason: null,
        }
        await this.commit(record, op, request)
        phase = 'prepared'
        if (opts.signal?.aborted) return this.result('recovery-required')
        const staged = await effects.stage(artifact, bytes)
        if (staged.status !== 'staged') return this.result('recovery-required')
        const installed = await effects.install(artifact, sidecar)
        if (installed.status !== 'installed') return this.result('recovery-required')
        const ready: ExternalOperation = { ...op, revision: 1, phase: 'delete-ready' }
        const next = {
          ...record,
          localRevision: record.localRevision + 1,
          projectionPath: sidecar,
          projectionSha: digest,
        }
        await this.commit(next, ready)
        phase = 'delete-ready'
        if (opts.signal?.aborted) return this.result('recovery-required')
        // Restart cannot inherit permission to delete; a fresh operation must verify again.
        const removed = await effects.deleteOriginal({
          path: head.path,
          sha: head.sha,
          size: head.size,
        })
        if (removed.status !== 'deleted') return this.result('recovery-required')
        await this.commit(
          {
            ...next,
            localRevision: next.localRevision + 1,
            representation: 'remote-only',
            pendingOperationId: null,
          },
          { ...ready, revision: 2, phase: 'remote-only' }
        )
        return this.result('complete', await this.reclaimed(record, head))
      }
    )
  }
  async hydrate(id: string, opts: HydrateOptions): Promise<OperationResult> {
    if (!opts.operationId || !opts.expectedVersionId) return this.result('ineligible')
    const head = await this.head(id)
    if (!head || head.versionId !== opts.expectedVersionId) return this.result('version-changed')
    if (
      !opts.adoptPresent &&
      this.options.openVersion &&
      (await this.snapshot(id))?.representation !== 'hydrated'
    ) {
      try {
        await this.options.host.requireTransfer(head.size)
      } catch (error) {
        return this.reason(error)
      }
    }
    const staging = this.stagingPath(head.path, opts.operationId)
    const quarantine = staging.replace(/\.incoming$/, '.projection')
    const stub = (await this.snapshot(id))?.projectionPath
    let phase: 'none' | 'download-intent' | 'ready-to-install' | 'cleanup-pending' = 'none'
    // Another connection may have delivered this very version already. Then nothing is fetched:
    // only the stub goes, the way it does after a download that was cut short.
    let present = false
    const result = await this.options.host.run(
      this.options.serial,
      {
        operationId: opts.operationId,
        fileId: id,
        paths: [
          ...new Set([
            head.path,
            staging,
            projectionPath(head.path),
            quarantine,
            // After a rename elsewhere the stub may still be under the old name.
            ...(stub ? [stub] : []),
          ]),
        ],
        assertIntent: (effect) => {
          this.owned()
          if (opts.signal?.aborted) throw new ExternalFilePortError('recovery-required')
          if (effect === 'stage' && phase === 'download-intent') return
          if (effect === 'install' && phase === 'ready-to-install') return
          if (effect === 'retire-projection' && phase === 'cleanup-pending') return
          throw new ExternalFilePortError('recovery-required')
        },
      },
      async (effects) => {
        let doc = await this.document(),
          file = doc.files.find((item) => item.fileId === id)
        const completed = doc.operations.find((op) => op.operationId === file?.pendingOperationId)
        if (opts.adoptPresent && file?.pendingOperationId) {
          const current = await this.head(id)
          const expected = completed?.expected
          const host = this.options.host
          if (
            file.availability !== 'active' ||
            !completed ||
            !current ||
            !PROJECTION.includes(completed.kind) ||
            completed.connectionGeneration !== doc.binding.generation ||
            expected?.fileId !== id ||
            expected.versionId !== current.versionId ||
            expected.versionId !== head.versionId ||
            expected.path !== current.wirePath ||
            expected.sha !== current.sha ||
            expected.size !== current.size ||
            current.path !== head.path ||
            !file.projectionPath ||
            file.projectionPath !== stub ||
            !file.projectionSha ||
            !(await host.exists(current.path)) ||
            !(await host.matches(current)) ||
            !(await host.exists(file.projectionPath)) ||
            (await sha256(await host.read(file.projectionPath))) !== file.projectionSha ||
            (completed.targetPath &&
              caseKey(completed.targetPath) !== caseKey(file.projectionPath) &&
              (await host.exists(completed.targetPath))) ||
            (await host.exists(quarantine))
          )
            return this.result('collision')
          // Finish the obsolete projection work without replacing the visible stub.
          // Its private artifacts still go through normal recovery before adoption.
          if ((await this.settleProjection(file, completed, true)) !== 'settled')
            return this.result('recovery-required')
          doc = await this.document()
          file = doc.files.find((item) => item.fileId === id)
        }
        // Explicit hydration can supersede a same-path metadata refresh that never
        // installed anything. Preserve the old sidecar for hydration's journalled
        // retirement; staging/unknown outcomes and moves must still require recovery.
        if (
          !opts.adoptPresent &&
          file?.representation === 'remote-only' &&
          file.blockingReason === 'cleanup-pending' &&
          completed?.kind === 'projection-update' &&
          completed.phase === 'cleanup-pending' &&
          completed.cleanupReason === 'cleanup-pending' &&
          !completed.unresolvedOutcome &&
          completed.connectionGeneration === doc.binding.generation &&
          completed.expected?.fileId === id &&
          completed.expected.versionId === head.versionId &&
          completed.expected.path === head.wirePath &&
          completed.expected.sha === head.sha &&
          completed.expected.size === head.size &&
          file.projectionPath === completed.sourcePath &&
          file.projectionPath === completed.targetPath &&
          file.projectionSha &&
          (await this.options.host.exists(file.projectionPath)) &&
          (await sha256(await this.options.host.read(file.projectionPath))) === file.projectionSha
        ) {
          let absent = true
          for (const artifact of completed.ownedArtifacts)
            if (await this.options.host.exists(artifact.path)) absent = false
          if (absent) {
            await this.commit(
              {
                ...file,
                localRevision: file.localRevision + 1,
                pendingOperationId: null,
                blockingReason: null,
              },
              {
                ...completed,
                revision: completed.revision + 1,
                phase: 'complete',
                cleanupReason: null,
              }
            )
            doc = await this.document()
            file = doc.files.find((item) => item.fileId === id)
          }
        }
        // Settle acknowledged projection work from this or an earlier runtime before
        // applying the pending-operation guard. Unknown/held outcomes remain fenced.
        if (
          !opts.adoptPresent &&
          file &&
          file.representation === 'remote-only' &&
          !file.blockingReason &&
          completed &&
          ['projection-update', 'projection-move'].includes(completed.kind) &&
          completed.phase === 'projection-written' &&
          !completed.unresolvedOutcome &&
          !completed.cleanupReason &&
          completed.connectionGeneration === doc.binding.generation &&
          completed.expected?.fileId === id &&
          completed.expected.versionId === head.versionId &&
          completed.expected.path === head.wirePath &&
          completed.expected.sha === head.sha &&
          completed.expected.size === head.size &&
          file.projectionPath === completed.targetPath &&
          file.projectionSha === completed.projectionDigest
        ) {
          await this.commit(
            {
              ...file,
              localRevision: file.localRevision + 1,
              pendingOperationId: null,
            },
            { ...completed, revision: completed.revision + 1, phase: 'complete' }
          )
          doc = await this.document()
          file = doc.files.find((item) => item.fileId === id)
        }
        const prior = doc.operations.find((op) => op.operationId === opts.operationId)
        if (prior) {
          if (
            prior.kind !== 'hydration' ||
            prior.expected?.fileId !== id ||
            prior.expected.versionId !== opts.expectedVersionId
          )
            return this.result('recovery-required')
          return prior.phase === 'hydrated'
            ? this.result('complete')
            : this.result('recovery-required')
        }
        if (
          !file ||
          file.representation !== 'remote-only' ||
          file.pendingOperationId ||
          file.availability !== 'active'
        )
          return this.result('ineligible')
        if (this.eligible(head.path, head.size))
          return this.result(this.eligible(head.path, head.size))
        present = await this.options.host.exists(head.path)
        if (
          present &&
          !(
            (opts.acceptPresent || opts.adoptPresent) &&
            (await this.options.host.matches({ path: head.path, sha: head.sha, size: head.size }))
          )
        ) {
          present = false
          return this.result('collision')
        }
        if (opts.adoptPresent && !present) return this.result('local-changed')
        if (opts.signal?.aborted) return this.result('busy')
        try {
          if (opts.adoptPresent) {
            const current = await this.head(id)
            if (
              !current ||
              current.versionId !== head.versionId ||
              current.path !== head.path ||
              current.wirePath !== head.wirePath ||
              current.sha !== head.sha ||
              current.size !== head.size
            )
              return this.result('version-changed')
          } else if (opts.supplier) await opts.supplier.authorize(opts.signal)
          else if (this.options.authorizeHydration)
            await this.options.authorizeHydration({ ...head, path: head.wirePath }, opts.signal)
          else if (!(await this.verified(id, { ...head, path: head.wirePath })))
            return this.result('version-changed')
        } catch (error) {
          return this.reason(error)
        }
        const sidecar =
          file.projectionPath &&
          file.projectionSha &&
          (await this.options.host.exists(file.projectionPath))
            ? {
                operationId: opts.operationId,
                path: file.projectionPath,
                sha: file.projectionSha,
                size: (await this.options.host.read(file.projectionPath)).length,
                role: 'projection' as const,
              }
            : null
        const retained = sidecar
          ? { ...sidecar, path: quarantine, role: 'retained' as const }
          : null
        if (
          opts.adoptPresent &&
          (!sidecar ||
            !(await this.options.host.matches(sidecar)) ||
            (await this.options.host.exists(quarantine)))
        )
          return this.result('collision')
        const artifact = {
          operationId: opts.operationId,
          path: staging,
          sha: head.sha,
          size: head.size,
          role: 'incoming' as const,
        }
        const op: ExternalOperation = {
          schema: 1,
          operationId: opts.operationId,
          kind: 'hydration',
          phase: 'download-intent',
          revision: 0,
          connectionGeneration: doc.binding.generation,
          expected: {
            fileId: id,
            versionId: head.versionId,
            path: head.wirePath,
            sha: head.sha,
            size: head.size,
          },
          sourcePath: staging,
          targetPath: head.path,
          previousRepresentation: 'remote-only',
          localBase: file.lastProvenLocalBase,
          desiredRepresentation: 'hydrated',
          desiredAvailability: 'active',
          projectionDigest: file.projectionSha,
          ownedArtifacts: opts.adoptPresent && retained ? [retained] : [artifact],
          unresolvedOutcome: null,
          cleanupReason: null,
        }
        const pending = {
          ...file,
          localRevision: file.localRevision + 1,
          pendingOperationId: opts.operationId,
          representation: 'pending-download' as const,
        }
        await this.commit(pending, op)
        if (present) return this.result('complete')
        phase = 'download-intent'
        let bytes: Uint8Array | undefined
        let source: ChunkSource | undefined
        // No staging effect has run yet. A failed network open can safely return to
        // remote-only so Retry starts a new operation, retaining the completed intent.
        const noDownload = async () => {
          const latest = await this.document()
          const current = latest.files.find((one) => one.fileId === id)
          const intent = latest.operations.find((one) => one.operationId === opts.operationId)
          if (!current || !intent || current.pendingOperationId !== opts.operationId)
            throw new ExternalFilePortError('recovery-required')
          await this.commit(
            {
              ...current,
              representation: 'remote-only',
              localRevision: current.localRevision + 1,
              pendingOperationId: null,
              blockingReason: null,
            },
            { ...intent, revision: intent.revision + 1, phase: 'complete', cleanupReason: null }
          )
        }
        const abandonStaging = async () => {
          if (!this.options.preservePrivateArtifacts) return
          await this.options.preservePrivateArtifacts([artifact.path])
          await noDownload()
        }
        if (opts.signal?.aborted) {
          await noDownload()
          return this.result('busy')
        }
        try {
          if (opts.supplier) source = await opts.supplier.open(opts.signal)
          else if (this.options.openVersion)
            source = await this.options.openVersion(id, head.versionId, head, opts.signal)
          else bytes = await this.options.download(id, head.versionId, head.sha, opts.signal)
        } catch (error) {
          await noDownload()
          if (opts.signal?.aborted) return this.result('recovery-required')
          return this.reason(error)
        }
        try {
          this.owned()
        } catch (error) {
          await source?.close()
          throw error
        }
        if (opts.signal?.aborted) {
          await source?.close()
          await noDownload()
          return this.result('recovery-required')
        }
        if (bytes && (bytes.length !== head.size || (await sha256(bytes)) !== head.sha)) {
          await noDownload()
          return this.result('version-changed')
        }
        const stagingWork = source
          ? effects.stageSource(artifact, source, opts.signal)
          : effects.stage(artifact, bytes)
        bytes = undefined
        const staged = await stagingWork
        if (staged.status !== 'staged') {
          // Installation has not been attempted. Keep the entire staging copy, including
          // any uncertain writer, before allowing a retry in a fresh artifact namespace.
          await abandonStaging()
          return this.result('recovery-required')
        }
        // A second disk read ensures the installer consumes the bytes recorded in the intent.
        if (!(await this.options.host.matches({ path: staging, size: head.size, sha: head.sha }))) {
          await abandonStaging()
          return this.result('local-changed')
        }
        const ready = { ...op, phase: 'ready-to-install' as const, revision: 1 }
        await this.commit({ ...pending, localRevision: pending.localRevision + 1 }, ready)
        phase = 'ready-to-install'
        if (opts.signal?.aborted) {
          await abandonStaging()
          return this.result('recovery-required')
        }
        if (opts.supplier) {
          const current = await this.head(id)
          if (
            !current ||
            current.versionId !== head.versionId ||
            current.path !== head.path ||
            current.wirePath !== head.wirePath ||
            current.sha !== head.sha ||
            current.size !== head.size
          ) {
            await abandonStaging()
            return this.result('version-changed')
          }
        }
        let installed
        try {
          installed = await effects.install(artifact, head.path)
        } catch (error) {
          return this.reason(error)
        }
        if (installed.status !== 'installed') return this.result('recovery-required')
        const hydrated = {
          ...pending,
          localRevision: pending.localRevision + 2,
          representation: 'hydrated' as const,
          pendingOperationId: opts.operationId,
          blockingReason: 'cleanup-pending',
        }
        // Persist installation evidence and retirement ownership BEFORE moving the sidecar.
        // Keep quarantine bytes: no hash-then-unlink permission for user-editable artifacts.
        const cleanup = {
          ...ready,
          revision: 2,
          phase: 'cleanup-pending' as const,
          cleanupReason: 'projection-retirement',
          ownedArtifacts: retained ? [artifact, retained] : [artifact],
        }
        await this.commit(
          hydrated,
          cleanup,
          undefined,
          JSON.stringify({
            schema: 1,
            ledgerId: doc.ledgerId,
            generation: doc.binding.generation,
            operationId: opts.operationId,
            base: {
              fileId: id,
              versionId: head.versionId,
              path: head.path,
              sha: head.sha,
              size: head.size,
              mtime: head.mtime,
            },
          })
        )
        phase = 'cleanup-pending'
        if (opts.signal?.aborted || !sidecar || !retained) return this.result('cleanup-pending')
        const retired = await effects.retire(sidecar, retained)
        if (retired.status !== 'retired') return this.result('cleanup-pending')
        await this.commit(
          {
            ...hydrated,
            localRevision: hydrated.localRevision + 1,
            pendingOperationId: null,
            blockingReason: null,
            projectionPath: null,
            projectionSha: null,
            // Retained recovery artifacts keep their historical proven base immutable.
            lastProvenLocalBase: file.lastProvenLocalBase,
            retained: [...file.retained, retained, ...(installed.sourceRetained ? [artifact] : [])],
          },
          { ...cleanup, revision: 3, phase: 'hydrated', cleanupReason: null }
        )
        return this.result('complete')
      }
    )
    if (!present || result.status !== 'complete') return result
    const { held } = await this.settleInterrupted(id)
    return this.result(held.length ? 'recovery-required' : 'complete')
  }
  async read(
    id: string,
    opts: { expectedVersionId: string }
  ): Promise<{ bytes: Uint8Array; versionId: string } | OperationResult> {
    const lease = this.acquireUse(id)
    try {
      const file = await this.snapshot(id),
        head = await this.head(id)
      if (!head || head.versionId !== opts.expectedVersionId) return this.result('version-changed')
      const reason = this.eligible(head.path, head.size)
      if (reason) return this.result(reason)
      if (file?.availability !== 'active') return this.result('unavailable')
      let bytes: Uint8Array
      if (file?.representation !== 'hydrated') {
        try {
          if (!(await this.verified(id, { ...head, path: head.wirePath })))
            return this.result('version-changed')
        } catch (error) {
          return this.reason(error)
        }
      }
      try {
        bytes =
          file?.representation === 'hydrated'
            ? await this.options.host.read(head.path)
            : await this.options.download(id, head.versionId, head.sha)
      } catch (error) {
        return this.reason(error)
      }
      this.owned()
      if (bytes.length !== head.size || (await sha256(bytes)) !== head.sha)
        return this.result('version-changed')
      return { bytes, versionId: head.versionId }
    } finally {
      lease.release()
    }
  }
  async setPinned(id: string, pinned: boolean): Promise<OperationResult> {
    return this.options.serial.run(async () => {
      const doc = await this.document(),
        file = doc.files.find((f) => f.fileId === id)
      const head = await this.head(id)
      if (!head || this.eligible(head.path, head.size)) return this.result('ineligible')
      if (file?.pendingOperationId) return this.result('busy')
      const next: ExternalRecord = file
        ? {
            ...file,
            pinned,
            preference: pinned ? 'keep-local' : 'on-demand',
            localRevision: file.localRevision + 1,
          }
        : {
            schema: 1,
            ledgerId: doc.ledgerId,
            binding: doc.binding,
            fileId: id,
            representation: 'hydrated',
            preference: pinned ? 'keep-local' : 'on-demand',
            pinned,
            projectionPath: null,
            projectionSha: null,
            localRevision: 0,
            pendingOperationId: null,
            availability: 'active',
            blockingReason: null,
            lastProvenLocalBase: {
              fileId: id,
              versionId: head.versionId,
              path: head.wirePath,
              sha: head.sha,
              size: head.size,
              mtime: head.mtime,
            },
            retained: [],
          }
      await this.commit(next)
      return this.result(
        pinned && next.representation !== 'hydrated' ? 'cleanup-pending' : 'complete'
      )
    })
  }
  acquireUse(id: string): { release(): void } {
    this.owned()
    return this.options.host.acquireUse(id)
  }
  async recover(only?: string): Promise<{ pending: number }> {
    return this.options.serial.run(async () => {
      const document = await this.document()
      for (const op of document.operations) {
        if (only && op.expected?.fileId !== only) continue
        if (op.kind === 'hydration' && op.phase === 'cleanup-pending' && op.expected) {
          const file = document.files.find((f) => f.fileId === op.expected.fileId)
          const retired = op.ownedArtifacts.find((artifact) => artifact.role === 'retained')
          const head = await this.head(op.expected.fileId)
          // Installation was acknowledged and committed before retirement. Never infer
          // installation from equal bytes in ready-to-install, nor issue another rename.
          if (
            !file ||
            file.representation !== 'hydrated' ||
            file.pendingOperationId !== op.operationId ||
            !retired ||
            !head ||
            head.versionId !== op.expected.versionId ||
            head.sha !== op.expected.sha ||
            head.wirePath !== op.expected.path ||
            head.size !== op.expected.size ||
            !file.projectionPath ||
            (await this.options.host.exists(file.projectionPath)) ||
            !(await this.options.host.exists(retired.path)) ||
            !(await this.options.host.exists(head.path))
          )
            continue
          if (
            !(await this.options.host.matches(retired)) ||
            !(await this.options.host.matches({ ...head, path: head.path }))
          )
            continue
          const retained = [...file.retained, retired]
          for (const artifact of op.ownedArtifacts)
            if (artifact.role === 'incoming' && (await this.options.host.exists(artifact.path)))
              retained.push(artifact)
          await this.commit(
            {
              ...file,
              localRevision: file.localRevision + 1,
              pendingOperationId: null,
              blockingReason: null,
              projectionPath: null,
              projectionSha: null,
              retained,
              lastProvenLocalBase: file.lastProvenLocalBase,
            },
            { ...op, revision: op.revision + 1, phase: 'hydrated', cleanupReason: null }
          )
          continue
        }
        if (op.kind !== 'eviction' || op.phase !== 'delete-ready' || !op.expected) continue
        const file = document.files.find((f) => f.fileId === op.expected?.fileId)
        if (!file || file.pendingOperationId !== op.operationId || !file.projectionSha) continue
        if (await this.options.host.exists(op.expected.path)) continue // Never repeat deletion on restart.
        const sidecar = op.targetPath
        if (!sidecar || !(await this.options.host.exists(sidecar))) continue
        const bytes = await this.options.host.read(sidecar)
        if ((await sha256(bytes)) !== op.projectionDigest) continue
        await this.commit(
          {
            ...file,
            localRevision: file.localRevision + 1,
            representation: 'remote-only',
            pendingOperationId: null,
          },
          {
            ...op,
            revision: op.revision + 1,
            phase: 'remote-only',
            unresolvedOutcome: 'delete-acknowledgement-not-recorded',
          }
        )
      }
      return { pending: (await this.document()).files.filter((f) => f.pendingOperationId).length }
    })
  }
  /** Finish or undo what an interrupted run left behind, one file at a time.
   *
   * Every caller enters the exclusive queue, which a live operation holds from its first commit
   * to its last. Unfinished work seen from inside it therefore belongs to a run that is over.
   * An original is never deleted here, a file missing locally always stays on the server, and
   * whatever cannot be proven is reported as held without touching any other file. */
  async settleInterrupted(only?: string): Promise<{ held: string[]; hydrated: string[] }> {
    const held: string[] = []
    const document = await this.document()
    const unfinished = new Set(
      document.operations
        .filter((op) => op.kind !== 'disconnect-preparation' && !SETTLED.includes(op.phase))
        .map((op) => op.expected?.fileId)
    )
    for (const { fileId } of document.files) {
      if (!unfinished.has(fileId) || (only && fileId !== only)) continue
      let outcome: Settlement = 'again'
      try {
        if (!only)
          await this.recover(fileId).catch((error: unknown) => {
            this.owned()
            // Its bytes could not be compared. What follows decides without them, or holds it.
            console.debug('[abele-sync] interrupted offload cannot be compared', fileId, error)
          })
        // A transfer overtaken by a remote change leaves that change's stub work to settle next.
        for (let pass = 0; pass < 3 && outcome === 'again'; pass++) {
          outcome = await this.options.serial.run(() => this.settleFile(fileId))
          if (outcome === 'effects') outcome = await this.settleWithEffects(fileId)
        }
      } catch (error) {
        // An unknown durable outcome or lost ownership ends the whole pass.
        this.owned()
        console.debug('[abele-sync] interrupted offload stays held', fileId, error)
        outcome = 'held'
      }
      if (outcome !== 'settled') held.push(fileId)
    }
    if (!only) await this.options.serial.run(() => this.retireSuperseded())
    const downloading = new Set(
      document.operations
        .filter((op) => op.kind === 'hydration' && !SETTLED.includes(op.phase))
        .map((op) => op.expected?.fileId)
    )
    const hydrated = (await this.document()).files
      .filter(
        (file) =>
          downloading.has(file.fileId) &&
          file.representation === 'hydrated' &&
          !file.pendingOperationId
      )
      .map((file) => file.fileId)
    return { held, hydrated }
  }
  /** Stub work that a later remote change replaced has no file waiting for it any more. */
  private async retireSuperseded(): Promise<void> {
    const document = await this.document()
    const waiting = new Set(document.files.map((file) => file.pendingOperationId))
    const superseded = document.operations.filter(
      (op) =>
        [...PROJECTION, 'tombstone', 'detach'].includes(op.kind) &&
        !SETTLED.includes(op.phase) &&
        !!op.expected &&
        !waiting.has(op.operationId)
    )
    if (!superseded.length) return
    try {
      await this.options.state.commit({
        expectedRevision: document.revision,
        operations: superseded.map((op) => ({
          expectedRevision: op.revision,
          next: {
            ...op,
            revision: op.revision + 1,
            phase: 'complete' as const,
            cleanupReason: null as string | null,
          },
        })),
      })
    } catch (error) {
      this.stopped = true
      throw error
    }
    await this.options.refreshed?.(superseded.map((op) => op.expected.fileId))
  }
  private async settleWithEffects(id: string): Promise<Settlement> {
    const document = await this.document()
    const op = document.operations.find(
      (one) =>
        one.expected?.fileId === id &&
        ['eviction', 'hydration'].includes(one.kind) &&
        !SETTLED.includes(one.phase)
    )
    const file = document.files.find((one) => one.fileId === id)
    if (!op || !file || !op.sourcePath || !op.targetPath) return 'held'
    const staging = this.stagingPath(op.expected.path, op.operationId)
    const quarantine = staging.replace(/\.incoming$/, '.projection')
    let allowed: 'install' | 'retire-projection' | null = null
    return this.options.host.run(
      this.options.serial,
      {
        operationId: op.operationId,
        fileId: id,
        // The original of an interrupted offload is only released, never written. It may be the
        // very file the owner has open, which must not keep it held.
        paths: [
          ...new Set([
            staging,
            quarantine,
            op.targetPath,
            ...(op.kind === 'hydration' && file.projectionPath ? [file.projectionPath] : []),
          ]),
        ],
        assertIntent: (phase) => {
          this.owned()
          if (phase !== allowed) throw new ExternalFilePortError('recovery-required')
        },
      },
      (effects) =>
        this.settleFile(id, {
          effects,
          allow: (phase) => {
            allowed = phase
          },
        })
    )
  }
  private async settleFile(id: string, work?: SettlementEffects): Promise<Settlement> {
    const document = await this.document()
    const file = document.files.find((one) => one.fileId === id)
    if (!file) return 'settled'
    const op = document.operations.find(
      (one) =>
        one.expected?.fileId === id &&
        ['eviction', 'hydration'].includes(one.kind) &&
        !SETTLED.includes(one.phase)
    )
    if (!op) {
      const pending = document.operations.find((one) => one.operationId === file.pendingOperationId)
      return pending ? this.settleProjection(file, pending) : 'settled'
    }
    const host = this.options.host
    const head = await this.head(id)
    const evicting = op.kind === 'eviction'
    const original = evicting ? op.sourcePath : op.targetPath
    if (!original) return 'held'
    const current = file.pendingOperationId === op.operationId
    const unchanged =
      head?.versionId === op.expected.versionId &&
      head.wirePath === op.expected.path &&
      head.sha === op.expected.sha &&
      head.size === op.expected.size
    const incoming = op.ownedArtifacts.find((artifact) => artifact.role === 'incoming')
    const adopting = !evicting && !incoming
    const stub = evicting ? op.targetPath : file.projectionPath
    const stubSha = evicting ? op.projectionDigest : file.projectionSha
    let installed = await host.exists(original)
    if (adopting && (!unchanged || !installed || !(await host.matches(head)))) return 'held'
    if (
      !installed &&
      incoming &&
      current &&
      unchanged &&
      ['download-intent', 'ready-to-install'].includes(op.phase) &&
      (await host.size(incoming.path)) === incoming.size &&
      (await host.matches(incoming))
    ) {
      // The whole version is already on this device. Install it rather than fetch it again.
      if (!work) return 'effects'
      if (op.phase === 'download-intent') {
        await this.commit(
          { ...file, localRevision: file.localRevision + 1 },
          { ...op, revision: op.revision + 1, phase: 'ready-to-install' }
        )
        return this.settleFile(id, work)
      }
      work.allow('install')
      const result = await work.effects.install(incoming, original)
      work.allow(null)
      if (result.status !== 'installed') return 'held'
      installed = true
    }
    if (!installed) {
      // The server holds this version: it was verified before the operation was journalled.
      // Whoever removed the local copy, "only on the server" is true and deletes nothing.
      if (incoming && (await host.exists(incoming.path))) {
        if (!this.options.preservePrivateArtifacts) return 'held'
        await this.options.preservePrivateArtifacts([incoming.path])
      }
      const kept = !!stub && (await host.exists(stub))
      await this.commit(
        {
          ...file,
          localRevision: file.localRevision + 1,
          representation: 'remote-only',
          pendingOperationId: current ? null : file.pendingOperationId,
          blockingReason: current ? null : file.blockingReason,
          projectionPath: kept ? stub : null,
          projectionSha: kept ? stubSha : null,
        },
        { ...op, revision: op.revision + 1, phase: 'complete', cleanupReason: null }
      )
      return current ? 'settled' : 'again'
    }
    // Local bytes exist. A newer server version arrived since, so they are neither that
    // version nor an ordinary edit of it: publishing them could undo the remote change.
    if (!current || !unchanged) return 'held'
    if (!evicting && op.phase !== 'cleanup-pending') {
      // Bytes equal to the server version are that version, whoever put them there.
      if (!(await host.matches({ path: original, sha: head.sha, size: head.size }))) return 'held'
      await this.commit(
        {
          ...file,
          localRevision: file.localRevision + 1,
          representation: 'hydrated',
          blockingReason: 'cleanup-pending',
        },
        {
          ...op,
          revision: op.revision + 1,
          phase: 'cleanup-pending',
          cleanupReason: 'projection-retirement',
        },
        undefined,
        JSON.stringify({
          schema: 1,
          ledgerId: document.ledgerId,
          generation: document.binding.generation,
          operationId: op.operationId,
          base: {
            fileId: id,
            versionId: head.versionId,
            path: head.path,
            sha: head.sha,
            size: head.size,
            mtime: head.mtime,
          },
        })
      )
      return this.settleFile(id, work)
    }
    const quarantine = {
      operationId: op.operationId,
      path: this.stagingPath(op.expected.path, op.operationId).replace(
        /\.incoming$/,
        '.projection'
      ),
      sha: stubSha ?? '',
      size: 0,
      role: 'retained' as const,
    }
    let retired = op.ownedArtifacts.find((artifact) => artifact.role === 'retained')
    if (stub && stubSha && (await host.exists(stub))) {
      const bytes = await host.read(stub)
      // A stub somebody edited is their content. Moving it away silently is not ours to do.
      if ((await sha256(bytes)) !== stubSha) return 'held'
      if (!work) return 'effects'
      const artifact = {
        ...quarantine,
        path: stub,
        size: bytes.length,
        role: 'projection' as const,
      }
      retired = { ...quarantine, size: bytes.length }
      work.allow('retire-projection')
      const result = await work.effects.retire(artifact, retired)
      work.allow(null)
      if (result.status !== 'retired') return 'held'
    }
    if (
      adopting &&
      (!retired || !(await host.exists(retired.path)) || !(await host.matches(retired)))
    )
      return 'held'
    const kept: ExternalOperation['ownedArtifacts'] = []
    for (const artifact of [retired, evicting ? undefined : incoming])
      if (artifact && (await host.exists(artifact.path))) kept.push(artifact)
    await this.commit(
      {
        ...file,
        localRevision: file.localRevision + 1,
        representation: 'hydrated',
        pendingOperationId: null,
        blockingReason: null,
        projectionPath: null,
        projectionSha: null,
        retained: [...file.retained, ...kept],
      },
      {
        ...op,
        revision: op.revision + 1,
        phase: evicting ? 'complete' : 'hydrated',
        cleanupReason: null,
        ownedArtifacts: [
          ...op.ownedArtifacts,
          ...kept.filter((one) => !op.ownedArtifacts.some((other) => other.path === one.path)),
        ],
      },
      undefined,
      undefined,
      [{ key: unexpectedKey(id), value: null }]
    )
    return 'settled'
  }
  /** Refreshing a stub is cosmetic. The file stays on the server with its accepted head, and
   * every later download verifies that head again. */
  private async settleProjection(
    file: ExternalRecord,
    op: ExternalOperation,
    adoptingOriginal = false
  ): Promise<Settlement> {
    // A server deletion or lost access is an answer, not interrupted work.
    if (!PROJECTION.includes(op.kind)) return 'settled'
    if (
      file.representation !== 'remote-only' ||
      !(file.availability === 'active' || op.unresolvedOutcome === 'verification-unavailable') ||
      ![
        null,
        'cleanup-pending',
        'recovery-required',
        'unavailable',
        'unexpected-original',
      ].includes(file.blockingReason)
    )
      return 'held'
    const host = this.options.host
    // An original that appeared beside the stub holds the file for as long as it is there. The
    // place the file was moved away from is not its own any more, whatever is there now.
    if (!adoptingOriginal && op.expected && (await host.exists(op.expected.path))) return 'held'
    // Earlier versions named this copy where the connection may not write, so it never existed.
    const staged = (path: string) =>
      host.exists(path).catch((error: unknown) => {
        if (error instanceof FolderScopeError) return false
        throw error
      })
    for (const artifact of op.ownedArtifacts)
      if (await staged(artifact.path)) {
        if (!this.options.preservePrivateArtifacts) return 'held'
        // Bytes that match are a stub nobody has to look at.
        await this.options.preservePrivateArtifacts([artifact.path], [artifact])
      }
    const written =
      !!op.targetPath &&
      op.targetPath !== file.projectionPath &&
      !!op.projectionDigest &&
      (await host.exists(op.targetPath)) &&
      (await sha256(await host.read(op.targetPath))) === op.projectionDigest
    await this.commit(
      {
        ...file,
        localRevision: file.localRevision + 1,
        pendingOperationId: null,
        blockingReason: null,
        availability: 'active',
        ...(written ? { projectionPath: op.targetPath, projectionSha: op.projectionDigest } : {}),
      },
      { ...op, revision: op.revision + 1, phase: 'complete', cleanupReason: null },
      undefined,
      undefined,
      [{ key: unexpectedKey(file.fileId), value: null }]
    )
    return 'settled'
  }
  /** Finish what the server's news about a file asks for here. Its stub follows it to its new
   * place and leaves the old one; for a deleted file the stub goes away and its path is free.
   * Runs inside the exclusive queue and may be repeated: every step starts from what is there.
   * False when something could not be done now, for example while the stub is open. */
  async settleChange(id: string): Promise<boolean> {
    const find = async () => {
      const document = await this.document()
      return { document, file: document.files.find((one) => one.fileId === id) }
    }
    const first = await find()
    if (
      !first.file ||
      first.document.operations.some(
        (op) =>
          op.expected?.fileId === id &&
          ['eviction', 'hydration'].includes(op.kind) &&
          !SETTLED.includes(op.phase)
      )
    )
      return true
    let done = true
    if (deletedWhileAway(first.file)) done = await this.finishDeletion(first.file)
    else if (first.file.representation === 'remote-only') {
      const op = first.document.operations.find(
        (one) => one.operationId === first.file.pendingOperationId
      )
      if (op) done = (await this.settleProjection(first.file, op)) === 'settled'
      const { file } = await find()
      if (!file.pendingOperationId && file.availability === 'active')
        done = (await this.placeStub(file)) && done
    }
    return (await this.retireOldStubs(id)) && done
  }
  async adoptOriginal(id: string): Promise<boolean> {
    const file = await this.snapshot(id)
    if (
      file?.representation !== 'remote-only' ||
      file.availability !== 'active' ||
      !file.projectionPath ||
      !file.projectionSha
    )
      return false
    const head = await this.head(id)
    if (!head || !(await this.options.host.exists(head.path))) return false
    const result = await this.hydrate(id, {
      operationId: crypto.randomUUID(),
      expectedVersionId: head.versionId,
      adoptPresent: true,
    })
    return result.status === 'complete'
  }
  private async finishDeletion(file: ExternalRecord): Promise<boolean> {
    const entry = await this.head(file.fileId)
    // A changed projection belongs to the local user and stays in place.
    const clear = await this.retireStub(file, file.projectionPath, file.projectionSha, true)
    if (deletionSettled(file) && !entry) return true
    const document = await this.document()
    const op = document.operations.find((one) => one.operationId === file.pendingOperationId)
    if (!file.pendingOperationId && !entry && !clear) return false
    await this.commit(
      {
        ...file,
        localRevision: file.localRevision + 1,
        pendingOperationId: null,
        blockingReason: null,
        ...(clear ? { projectionPath: null, projectionSha: null } : {}),
      },
      op && { ...op, revision: op.revision + 1, phase: 'complete', cleanupReason: null },
      undefined,
      undefined,
      [{ key: unexpectedKey(file.fileId), value: null }],
      entry ? [entry.path] : undefined
    )
    return clear
  }
  /** Every stub was written by an operation that still knows its place and its bytes. */
  private async retireOldStubs(id: string): Promise<boolean> {
    const document = await this.document()
    const file = document.files.find((one) => one.fileId === id)
    const current = file?.projectionPath && caseKey(file.projectionPath)
    let done = true
    for (const op of document.operations)
      if (
        file &&
        op.expected?.fileId === id &&
        ['eviction', 'detach', ...PROJECTION].includes(op.kind) &&
        op.targetPath &&
        op.projectionDigest &&
        caseKey(op.targetPath) !== current &&
        // One that somebody edited is their content by now, and one of another file is not ours.
        !(await this.retireStub(file, op.targetPath, op.projectionDigest, true))
      )
        done = false
    return done
  }
  /** Take a stub off its place, keeping its bytes. True when it is not there any more. */
  private async retireStub(
    file: ExternalRecord,
    path: string | null,
    sha: string | null,
    passOver = false
  ): Promise<boolean> {
    if (!path) return true
    try {
      if (!(await this.options.host.exists(path))) return true
      const bytes = await this.options.host.read(path)
      if (!sha || (await sha256(bytes)) !== sha) return passOver
      const document = await this.document()
      const own = document.operations.filter((op) => op.expected?.fileId === file.fileId)
      const op =
        own.find((one) => one.targetPath === path && one.projectionDigest === sha) ?? own.at(-1)
      if (!op) return false
      const { operationId } = op
      const artifact = { operationId, path, sha, size: bytes.length, role: 'projection' as const }
      const kept = {
        ...artifact,
        path: this.stagingPath(path, operationId).replace(/\.incoming$/, '.projection'),
        role: 'retained' as const,
      }
      // Whose bytes these are is recorded before they move.
      if (!op.ownedArtifacts.some((one) => one.path === kept.path)) {
        try {
          await this.options.state.commit({
            expectedRevision: document.revision,
            operations: [
              {
                expectedRevision: op.revision,
                next: {
                  ...op,
                  revision: op.revision + 1,
                  ownedArtifacts: [...op.ownedArtifacts, kept],
                },
              },
            ],
          })
        } catch (error) {
          this.stopped = true
          throw error
        }
        await this.options.refreshed?.([file.fileId])
      }
      const result = await this.inside(
        { operationId, fileId: file.fileId, paths: [path, kept.path] },
        'retire-projection',
        (effects) => effects.retire(artifact, kept)
      )
      return result.status === 'retired'
    } catch (error) {
      this.owned()
      console.debug('[abele-sync] an old stub stays for now', file.fileId, error)
      return false
    }
  }
  /** Give a file that is only on the server a stub where the server has it now. */
  private async placeStub(file: ExternalRecord): Promise<boolean> {
    const { host } = this.options
    const head = await this.head(file.fileId)
    if (!head || this.eligible(head.path, head.size)) return true
    try {
      const target = projectionPath(head.path)
      if (file.projectionPath && caseKey(file.projectionPath) === caseKey(target)) return true
      if (await host.exists(target)) return false
      const document = await this.document()
      const bytes = serializeProjection({
        format: 'abele.external',
        schema: 1,
        vaultId: this.options.binding.vaultId,
        fileId: file.fileId,
        path: head.wirePath,
        observedVersionId: head.versionId,
        sha256: head.sha,
        size: head.size,
        mime: projectionMime(head.wirePath),
        mtime: head.mtime,
      })
      const operationId = crypto.randomUUID()
      const digest = await sha256(bytes)
      const artifact = {
        operationId,
        path: this.stagingPath(head.path, operationId),
        sha: digest,
        size: bytes.length,
        role: 'projection' as const,
      }
      const { fileId, versionId, sha, size } = head
      const op: ExternalOperation = {
        schema: 1,
        operationId,
        kind: 'projection-move',
        phase: 'projection-intent',
        revision: 0,
        connectionGeneration: document.binding.generation,
        expected: { fileId, versionId, path: head.wirePath, sha, size },
        sourcePath: file.projectionPath,
        targetPath: target,
        previousRepresentation: file.representation,
        localBase: file.lastProvenLocalBase,
        desiredRepresentation: file.representation,
        desiredAvailability: 'active',
        projectionDigest: digest,
        ownedArtifacts: [artifact],
        unresolvedOutcome: null,
        cleanupReason: null,
      }
      const pending = {
        ...file,
        localRevision: file.localRevision + 1,
        pendingOperationId: operationId,
      }
      await this.commit(pending, op)
      const request = { operationId, fileId, paths: [target, artifact.path] }
      const installed = await this.inside(request, ['stage', 'install'], async (effects) => {
        const staged = await effects.stage(artifact, bytes)
        return staged.status === 'staged' ? effects.install(artifact, target) : staged
      }).catch((error: unknown): null => {
        this.owned()
        console.debug('[abele-sync] a stub is not placed yet', fileId, error)
        return null
      })
      // What is on disk decides, whether or not the writer could say so.
      await this.settleProjection(pending, op)
      return installed?.status === 'installed'
    } catch (error) {
      this.owned()
      console.debug('[abele-sync] a stub is not placed yet', file.fileId, error)
      return false
    }
  }
  /** Effects of work that already owns the exclusive queue. */
  private inside<T>(
    request: { operationId: string; fileId: string; paths: string[] },
    allowed: ExternalEffectPhase | ExternalEffectPhase[],
    work: (effects: ExternalFileEffects) => Promise<T>
  ): Promise<T> {
    return this.options.host.run(
      { run: (inner) => inner() },
      {
        ...request,
        assertIntent: (phase) => {
          this.owned()
          if (![allowed].flat().includes(phase))
            throw new ExternalFilePortError('recovery-required')
        },
      },
      work
    )
  }
  /** After a start, the files whose stubs may not be where they belong. */
  async unsettledChanges(): Promise<string[]> {
    const { files, operations } = await this.document()
    const moved = new Set(
      operations.filter((op) => op.kind === 'projection-move').map((op) => op.expected?.fileId)
    )
    return files
      .filter(
        (file) =>
          moved.has(file.fileId) ||
          (file.representation === 'remote-only' &&
            !deletionSettled(file) &&
            (deletedWhileAway(file) || !!file.pendingOperationId || !file.projectionPath))
      )
      .map((file) => file.fileId)
  }
  /** The connection stays: a departure prepared earlier no longer describes its files. */
  async withdrawDisconnect(): Promise<void> {
    await this.options.serial.run(async () => {
      const document = await this.document()
      if (!leaving(document)) return
      try {
        await this.options.state.commit({
          expectedRevision: document.revision,
          operations: document.operations
            .filter((op) => op.kind === 'disconnect-preparation' && op.phase !== 'complete')
            .map((op) => ({
              expectedRevision: op.revision,
              next: { ...op, revision: op.revision + 1, phase: 'complete' },
            })),
          ledger: { metadata: [{ key: DISCONNECT_PROOF_KEY, value: null }] },
        })
      } catch (error) {
        this.stopped = true
        throw error
      }
    })
  }
  async inspectDisconnect(): Promise<DisconnectCheck> {
    return this.options.serial.run(() => this.disconnectInventory())
  }
  private async anyExists(paths: string[]): Promise<boolean> {
    for (const path of paths) if (await this.options.host.exists(path)) return true
    return false
  }
  private async disconnectInventory(
    currentHeads?: ReadonlyMap<string, DisconnectHead>
  ): Promise<DisconnectCheck> {
    const doc = await this.document()
    const blockers: string[] = []
    const verifiedHeads: [string, ExternalByteExpectation][] = []
    let requiredBytes = 0
    for (const file of doc.files) {
      if (deletionSettled(file)) continue
      if (file.representation !== 'hydrated') {
        requiredBytes += file.lastProvenLocalBase?.size ?? 0
        blockers.push(file.fileId + ':materialization-required')
        continue
      }
      if (file.pendingOperationId || file.blockingReason || file.projectionPath) {
        blockers.push(file.fileId + ':recovery-required')
        continue
      }
      const base = installationBase(
        await this.options.ledger.getMeta(installationProofKey(file.fileId)),
        doc,
        file
      )
      // Once back on this device the file is an ordinary one again. What sync recorded for it
      // since, an exchanged edit, move or deletion, proves it as well as the download did.
      const entry = await this.options.ledger.byFileId(file.fileId)
      if (!base || (entry && !(await this.anyExists([entry.path, base.path])))) {
        blockers.push(file.fileId + ':local-original-missing')
        continue
      }
      if (
        entry &&
        !(await this.options.host.matches(entry)) &&
        !(await this.options.host.matches(base))
      ) {
        const head = currentHeads?.get(file.fileId)
        if (
          !head ||
          !(await this.options.host.exists(head.path)) ||
          !(await this.options.host.matches(head))
        )
          blockers.push(file.fileId + ':local-changed')
        else
          verifiedHeads.push([
            file.fileId,
            { path: head.physicalPath, sha: head.sha, size: head.size },
          ])
      }
      for (const artifact of file.retained) {
        if (await this.options.privateArtifactRecovered?.(artifact.path)) continue
        if (!(await this.options.host.exists(artifact.path))) {
          blockers.push(file.fileId + ':retained-evidence-missing')
          continue
        }
        if (!(await this.options.host.matches(artifact)))
          blockers.push(file.fileId + ':retained-evidence-changed')
      }
    }
    for (const op of doc.operations) {
      if (
        op.kind !== 'disconnect-preparation' &&
        !['hydrated', 'remote-only', 'complete'].includes(op.phase)
      )
        blockers.push(op.operationId + ':recovery-required')
      for (const artifact of op.ownedArtifacts) {
        if (await this.options.privateArtifactRecovered?.(artifact.path)) continue
        if (!(await this.options.host.exists(artifact.path))) continue
        if (!(await this.options.host.matches(artifact)))
          blockers.push(op.operationId + ':retained-evidence-changed')
      }
    }
    this.owned()
    return {
      safe: !blockers.length,
      revision: doc.revision,
      requiredBytes,
      blockers,
      ...(verifiedHeads.length ? { verifiedHeads } : {}),
    }
  }
  async materializeForDisconnect(opts: {
    operationId: string
    signal?: AbortSignal
    currentHeads?: ReadonlyMap<string, DisconnectHead>
  }): Promise<OperationResult> {
    if (!opts?.operationId) return this.result('ineligible')
    await this.options.serial.run(async () => {
      const doc = await this.document()
      const prior = doc.operations.find((op) => op.operationId === opts.operationId)
      if (prior && prior.kind !== 'disconnect-preparation')
        throw new ExternalFilePortError('recovery-required')
      if (prior) return
      if (leaving(doc)) throw new ExternalFilePortError('busy')
      await this.options.state.commit({
        expectedRevision: doc.revision,
        operations: [
          {
            expectedRevision: null,
            next: {
              schema: 1,
              operationId: opts.operationId,
              kind: 'disconnect-preparation',
              phase: 'disconnect-preparing',
              revision: 0,
              connectionGeneration: doc.binding.generation,
              expected: null,
              sourcePath: null,
              targetPath: null,
              previousRepresentation: null,
              localBase: null,
              desiredRepresentation: 'hydrated',
              projectionDigest: null,
              ownedArtifacts: [],
              unresolvedOutcome: null,
              cleanupReason: null,
            },
          },
        ],
      })
    })
    // Hydration enters the same engine queue independently. Never await it while owning
    // that queue; every installation revalidates the version and connection on entry.
    for (const file of (await this.document()).files) {
      if (opts.signal?.aborted) return this.result('disconnect-incomplete')
      if (file.representation === 'hydrated' || deletionSettled(file)) continue
      if (file.availability !== 'active') return this.result('unavailable')
      const head = await this.head(file.fileId)
      if (!head) return this.result('unavailable')
      const result = await this.hydrate(file.fileId, {
        operationId: `${opts.operationId}-${file.fileId}`,
        expectedVersionId: head.versionId,
        signal: opts.signal,
      })
      if (result.status !== 'complete') return result
    }
    return this.options.serial.run(async () => {
      const doc = await this.document(),
        op = doc.operations.find((item) => item.operationId === opts.operationId)
      if (!op) return this.result('recovery-required')
      if (
        doc.operations.some(
          (other) =>
            other.kind !== 'disconnect-preparation' &&
            !['hydrated', 'remote-only', 'complete'].includes(other.phase)
        ) ||
        doc.files.some(
          (file) => file.pendingOperationId || file.blockingReason || file.projectionPath
        )
      )
        return this.result('disconnect-incomplete')
      this.owned()
      // Preserve private copies before readiness checks. Changed quarantine bytes
      // are recoverable edits, never deletion authority or a reason to hold departure.
      const privatePrefix = this.options.artifactPath?.('')
      const keep = (artifact: ExternalOperation['ownedArtifacts'][number]) =>
        !this.options.preservePrivateArtifacts ||
        !privatePrefix ||
        !artifact.path.startsWith(privatePrefix)
      await this.options.preservePrivateArtifacts?.(
        [
          ...doc.files.flatMap((file) => file.retained),
          ...doc.operations.flatMap((other) => other.ownedArtifacts),
        ]
          .filter((artifact) => !keep(artifact))
          .map((artifact) => artifact.path),
        [
          ...doc.files
            .filter(
              (file) =>
                !file.pendingOperationId &&
                !file.blockingReason &&
                file.representation === 'hydrated'
            )
            .flatMap((file) => file.retained),
          ...doc.operations
            .filter(
              (other) =>
                ['hydrated', 'remote-only', 'complete'].includes(other.phase) &&
                !other.unresolvedOutcome &&
                !other.cleanupReason
            )
            .flatMap((other) => other.ownedArtifacts),
        ]
      )
      this.owned()
      const check = await this.disconnectInventory(opts.currentHeads)
      if (!check.safe) return this.result('disconnect-incomplete')
      if (doc.revision !== check.revision) return this.result('recovery-required')
      await this.options.state.commit({
        expectedRevision: doc.revision,
        files: doc.files
          .filter((file) => file.retained.some((artifact) => !keep(artifact)))
          .map((file) => ({
            expectedRevision: file.localRevision,
            next: {
              ...file,
              localRevision: file.localRevision + 1,
              retained: file.retained.filter(keep),
            },
          })),
        operations: [
          ...doc.operations
            .filter(
              (other) =>
                other.operationId !== op.operationId &&
                other.ownedArtifacts.some((artifact) => !keep(artifact))
            )
            .map((other) => ({
              expectedRevision: other.revision,
              next: {
                ...other,
                revision: other.revision + 1,
                ownedArtifacts: other.ownedArtifacts.filter(keep),
              },
            })),
          {
            expectedRevision: op.revision,
            next: { ...op, revision: op.revision + 1, phase: 'disconnect-ready' },
          },
        ],
        ledger: {
          metadata: [
            {
              key: DISCONNECT_PROOF_KEY,
              value: JSON.stringify({
                revision: doc.revision + 1,
                operationId: opts.operationId,
                peerHeads: check.verifiedHeads,
              }),
            },
          ],
        },
      })
      await this.options.cleanupPrivateArtifacts?.()
      return this.result('complete')
    })
  }
}
