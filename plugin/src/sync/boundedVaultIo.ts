import { nativeChunkPort } from './vaultPathLinks'
import { guardedVaultAdapter, ensureVaultDirectory } from './vaultPathLinks'
import type { DataAdapter, Stat } from 'obsidian'
import {
  EngineError,
  MAX_CHUNK_BYTES,
  fingerprintSource,
  type ChunkSource,
  type SourceStamp,
  type ContentIdentity,
} from '@abele/sync-sdk/core'
import { bytesOf } from './vaultWrites'
import { sha256 } from '@noble/hashes/sha2'
import {
  MOBILE_WHOLE_READ_MAX,
  MobileWholeReadLimitError,
  PHONE_FALLBACK_BYTES,
} from './mobileWholeRead'
import { openBoundedFile, stampOf, type BoundedFileHost } from './boundedFileSource'
import { WriteReceipts, type WriteReceipt } from './writeReceipts'
import { MobileFileAccess } from './mobileFileAccess'
import { SyncTaskBudget } from './syncTaskBudget'
import { adapterInstallationEpoch } from './installationEpoch'

/** Native capabilities are discovered on the adapter, without loading Node on mobile. */
export class BoundedVaultIo {
  private readonly taskBudget = new SyncTaskBudget()
  private readonly mobile: MobileFileAccess
  private readonly proofs: WriteReceipts
  private readonly host: BoundedFileHost
  constructor(
    readonly disk: DataAdapter,
    private readonly assertOwned: () => void = () => {},
    private readonly effect: <T>(work: () => T) => T = (work) => work(),
    receiptScope: object = disk,
    configDir?: string,
    privateRoot?: string,
    private readonly metadataReceipts = false,
    installationEpochFor = adapterInstallationEpoch(receiptScope as DataAdapter),
    installationScope: object = receiptScope
  ) {
    this.disk = guardedVaultAdapter(disk)
    this.mobile = new MobileFileAccess(this.disk, assertOwned, configDir, privateRoot)
    this.proofs = new WriteReceipts(
      receiptScope,
      installationScope,
      metadataReceipts,
      installationEpochFor,
      this.taskBudget
    )
    this.host = {
      disk: this.disk,
      mobile: this.mobile,
      taskBudget: this.taskBudget,
      raw: () => this.raw,
      stat: (path) => this.stat(path),
      assertOwned: () => this.assertOwned(),
    }
  }
  retireReceipts(): void {
    this.proofs.retireReceipts()
  }
  invalidateInstallations(path = ''): void {
    this.proofs.invalidateInstallations(path)
  }
  reuseCapabilitiesFrom(source: BoundedVaultIo): void {
    this.mobile.reuseCapabilitiesFrom(source.mobile)
  }
  invalidateCapabilities(): void {
    this.mobile.invalidateCapabilities()
  }
  diagnoseMobile() {
    return this.mobile.diagnoseMobile()
  }
  async verifiedInstallation(
    path: string,
    expected: { sha: string; size: number }
  ): Promise<boolean> {
    const shared = this.proofs.installations.get(path)
    const receipt = shared ?? this.proofs.receipts.get(path)
    const proof = receipt?.installation
    if (
      !receipt ||
      !proof ||
      !this.proofs.receiptStillBinds(receipt, path, receipt.stamp) ||
      receipt.stamp.size !== expected.size
    )
      return false
    const sha = Array.from(receipt.hash.clone().digest(), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('')
    if (sha !== expected.sha) return false
    const current = await this.stat(path)
    return (
      this.proofs.receiptStillBinds(receipt, path, current) &&
      (shared ? this.proofs.installations.get(path) : this.proofs.receipts.get(path)) === receipt &&
      receipt.installation === proof
    )
  }
  /** Call only after an acknowledged owned write, with the hash of its written chunks. */
  async recordWrite(
    path: string,
    size: number,
    hash: ReturnType<typeof sha256.create>,
    existingOnly = false
  ): Promise<void> {
    this.assertOwned()
    if (existingOnly) {
      const current = this.proofs.installations.get(path) ?? this.proofs.receipts.get(path)
      const expectedHash = hash.clone().digest()
      if (
        !current?.installation ||
        !this.proofs.receiptStillBinds(current, path, current.stamp) ||
        current.stamp.size !== size ||
        !current.hash
          .clone()
          .digest()
          .every((byte, index) => byte === expectedHash[index])
      ) {
        this.proofs.receipts.delete(path)
        this.proofs.installations.delete(path)
      }
      return
    }
    const proof = this.proofs.installationEpoch(path)
    const stat = await this.disk.stat(path)
    this.assertOwned()
    if (!stat) return
    if (stat.type !== 'file' || stat.size !== size)
      throw new EngineError('conflict', 'Written file changed')
    const receipt = this.proofs.installationReceipt(hash.clone(), stampOf(stat), proof)
    this.proofs.receipts.set(path, receipt)
    this.proofs.installations.set(path, receipt)
  }
  /** A sequence of acknowledged writes of an already-owned complete payload. */
  async writeWithReceipt(
    path: string,
    bytes: Uint8Array,
    write: () => Promise<void>,
    steps: readonly string[],
    prepared?: { mtime: number }
  ): Promise<void> {
    const hash = sha256.create()
    for (let at = 0; at < bytes.length; at += MAX_CHUNK_BYTES) {
      const chunk = bytes.subarray(at, at + MAX_CHUNK_BYTES)
      hash.update(chunk)
      const pause = this.taskBudget.account(chunk.length)
      if (pause !== undefined) await pause
    }
    const witnesses = await this.proofs.witness(bytes)
    const mutation = this.proofs.observeReceiptMutation([path], false, steps, { hash, witnesses })
    this.proofs.receipts.delete(path)
    try {
      await write()
      const stat = prepared ? null : await this.disk.stat(path)
      // A private buffered stage already has its parents prepared. Its first caller
      // stat must bind the receipt to real metadata before it can identify any bytes.
      const stamp: SourceStamp | undefined = prepared
        ? { size: bytes.length, mtime: prepared.mtime, generation: '' }
        : stat?.type === 'file'
          ? stampOf(stat)
          : undefined
      const proof = mutation.proof()
      if (!stamp || stamp.size !== bytes.length || !proof || !mutation.owned()) return
      const written = mutation.written()
      if (mutation.compound() && written?.size !== stamp.size) return
      const compound =
        steps.some((step) => step === 'appendBinary') && written?.size === bytes.length
      const actual = compound ? written.hash : hash
      const digest = hash.clone().digest()
      const installed = actual
        .clone()
        .digest()
        .every((byte, index) => byte === digest[index])
      const receipt = this.proofs.installationReceipt(
        actual,
        stamp,
        proof,
        installed,
        installed ? witnesses : undefined
      )
      if (prepared) receipt.pendingStat = true
      this.proofs.receipts.set(path, receipt)
    } finally {
      mutation.stop()
    }
  }
  async requireWrite(size: number): Promise<void> {
    if (
      size <= PHONE_FALLBACK_BYTES ||
      typeof this.disk.appendBinary === 'function' ||
      (this.raw.open && this.raw.fullPath)
    )
      return
    throw new EngineError(
      'io',
      'Bounded staging writes are unavailable; the fallback limit is 50 MiB'
    )
  }
  async adoptReceipt(from: string, to: string, move?: () => Promise<void>): Promise<void> {
    const receipt = this.proofs.receipts.get(from)
    // A completed move without an observed transfer has no byte provenance at its destination.
    if (!move) {
      this.proofs.receipts.delete(from)
      this.proofs.installations.delete(from)
      const current = this.proofs.receipts.get(to)
      if (current && !this.proofs.receiptStillBinds(current, to, await this.stat(to))) {
        this.proofs.receipts.delete(to)
        this.proofs.installations.delete(to)
      }
      return
    }
    const bound = receipt && this.proofs.receiptStillBinds(receipt, from, receipt.stamp)
    const sourceProof = receipt?.binding
    const mutation = this.proofs.observeReceiptMutation([from, to], true)
    try {
      await move()
      const proof = mutation.proof()
      if (
        bound &&
        receipt &&
        proof &&
        this.proofs.receipts.get(from) === receipt &&
        receipt.binding === sourceProof
      ) {
        const candidate: WriteReceipt = {
          hash: receipt.hash.clone(),
          stamp: receipt.stamp,
          pendingStat: receipt.pendingStat,
          renamed: true,
          binding: proof,
          ...(receipt.installation ? { installation: proof } : {}),
        }
        if (this.proofs.receiptStillBinds(candidate, to, candidate.stamp)) {
          const installed = candidate
          this.proofs.receipts.set(to, installed)
          if (installed.installation) this.proofs.installations.set(to, installed)
          return
        }
      }
      this.proofs.receipts.delete(to)
      this.proofs.installations.delete(to)
    } finally {
      mutation.stop()
      this.proofs.receipts.delete(from)
      this.proofs.installations.delete(from)
    }
  }
  private get raw() {
    return nativeChunkPort(this.disk)
  }
  async requireTransfer(size: number): Promise<void> {
    if (size <= PHONE_FALLBACK_BYTES || (this.raw.open && this.raw.fullPath)) return
    if (!(await this.mobile.mobile()) && size > MOBILE_WHOLE_READ_MAX)
      throw new MobileWholeReadLimitError(size)
    if (typeof this.disk.appendBinary !== 'function')
      throw new EngineError(
        'io',
        'Bounded staging writes are unavailable; the fallback limit is 50 MiB'
      )
  }
  async canReplayStage(): Promise<boolean> {
    return !!(this.raw.open && this.raw.fullPath) || !!(await this.mobile.mobile())
  }
  async canResumeStage(path: string): Promise<boolean> {
    const receipt = this.proofs.receipts.get(path)
    if (
      receipt &&
      this.proofs.receiptStillBinds(receipt, path, await this.stat(path)) &&
      this.proofs.receipts.get(path) === receipt
    )
      return true
    return this.canReplayStage()
  }
  private async stat(path: string): Promise<Stat> {
    this.assertOwned()
    const stat = await this.disk.stat(path)
    this.assertOwned()
    if (!stat || stat.type !== 'file') throw new EngineError('io', `cannot read ${path}`)
    return stat
  }
  openUploadRead(path: string, expected?: SourceStamp, signal?: AbortSignal): Promise<ChunkSource> {
    return openBoundedFile(this.host, path, expected, true, signal)
  }
  openRead(path: string, expected?: SourceStamp, maxBytes?: number): Promise<ChunkSource> {
    return openBoundedFile(this.host, path, expected, false, undefined, false, maxBytes)
  }
  /** Legacy consumers still need complete bytes, but native results stay chunked. */
  async readAll(path: string): Promise<Uint8Array> {
    const source = await openBoundedFile(this.host, path, undefined, true, undefined, true)
    try {
      const bytes = new Uint8Array(source.size)
      for (let at = 0; at < bytes.length; at += MAX_CHUNK_BYTES) {
        bytes.set(await source.read(at, Math.min(MAX_CHUNK_BYTES, bytes.length - at)), at)
      }
      await source.assertUnchanged()
      return bytes
    } finally {
      await source.close()
    }
  }
  /** Hash and publish while the one mobile buffer is alive, rather than reread after scanning.
   * The caller only publishes content-addressed bytes; ordinary engine commits still own paths.
   * No buffer survives a completed scan callback, an upload failure, or a server hit. */
  async fingerprintForUpload(
    path: string,
    consume: (identity: ContentIdentity, source: ChunkSource) => Promise<void>,
    signal?: AbortSignal,
    acknowledged?: (identity: ContentIdentity) => boolean
  ) {
    const stat = await this.stat(path)
    if (
      stat.size <= PHONE_FALLBACK_BYTES ||
      (this.raw.open && this.raw.fullPath) ||
      (await this.mobile.mobile())
    )
      return undefined
    signal?.throwIfAborted()
    const receipt = this.proofs.receipts.get(path)
    if (this.proofs.receiptStillBinds(receipt, path, stat)) {
      const identity = {
        size: stat.size,
        sha: Array.from(receipt.hash.clone().digest(), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join(''),
      }
      if (
        acknowledged?.(identity) &&
        this.proofs.receiptStillBinds(receipt, path, stat) &&
        this.proofs.receipts.get(path) === receipt
      )
        return { ...stampOf(stat), ...identity }
    }
    const proof = this.proofs.installationEpoch(path)
    const source = await this.openUploadRead(path, undefined, signal)
    const hash = sha256.create()
    try {
      const identity = await fingerprintSource(
        {
          ...source,
          read: async (offset, length, readSignal) => {
            const bytes = await source.read(offset, length, readSignal)
            hash.update(bytes)
            return bytes
          },
          close: async () => {},
        },
        MAX_CHUNK_BYTES,
        signal
      )
      await consume(identity, { ...source, close: async () => {} })
      await source.assertUnchanged()
      this.proofs.assertFingerprintEpoch(path, proof)
      this.proofs.receipts.set(
        path,
        this.proofs.installationReceipt(hash, source.stamp, proof, false)
      )
      return { ...source.stamp, ...identity }
    } finally {
      await source.close()
    }
  }
  async fingerprint(path: string, signal?: AbortSignal, boundedOnly = false, fresh = false) {
    if (this.raw.open && this.raw.fullPath) {
      const proof = this.proofs.installationEpoch(path)
      const before = stampOf(await this.stat(path))
      const handle = await this.raw.open(this.raw.fullPath(path), 'r')
      try {
        const bytes = new Uint8Array(MAX_CHUNK_BYTES),
          hash = sha256.create()
        let size = 0
        for (;;) {
          signal?.throwIfAborted()
          this.assertOwned()
          const { bytesRead } = await handle.read(bytes, 0, bytes.length, size)
          if (!bytesRead) break
          hash.update(bytes.subarray(0, bytesRead))
          size += bytesRead
          await this.taskBudget.account(bytesRead, signal)
        }
        if (stampOf(await this.stat(path)).generation !== before.generation)
          throw new EngineError('conflict', `${path} changed while reading`)
        this.proofs.assertFingerprintEpoch(path, proof)
        return {
          ...before,
          size,
          sha: Array.from(hash.digest(), (byte) => byte.toString(16).padStart(2, '0')).join(''),
        }
      } finally {
        await handle.close()
      }
    }
    signal?.throwIfAborted()
    const receipt = fresh ? undefined : this.proofs.receipts.get(path)
    if (receipt) {
      const stat = await this.stat(path)
      if (
        this.proofs.receiptStillBinds(receipt, path, stat) &&
        this.proofs.receipts.get(path) === receipt
      )
        return {
          ...stampOf(stat),
          sha: Array.from(receipt.hash.clone().digest(), (byte) =>
            byte.toString(16).padStart(2, '0')
          ).join(''),
        }
      this.proofs.receipts.delete(path)
      if (this.metadataReceipts && stat.size > PHONE_FALLBACK_BYTES)
        throw new EngineError('conflict', 'Recorded file changed; file kept')
    }
    if (
      boundedOnly &&
      (await this.stat(path)).size > MAX_CHUNK_BYTES &&
      !(await this.canReplayStage())
    )
      throw new EngineError(
        'conflict',
        'Existing bytes require bounded local verification; file kept'
      )
    const proof = this.proofs.installationEpoch(path)
    const source = await this.openRead(path)
    if (!this.metadataReceipts) {
      const identity = await fingerprintSource(source, MAX_CHUNK_BYTES, signal)
      this.proofs.assertFingerprintEpoch(path, proof)
      return { ...source.stamp, ...identity }
    }
    const hash = sha256.create()
    const identity = await fingerprintSource(
      {
        ...source,
        read: async (offset, length, signal) => {
          const bytes = await source.read(offset, length, signal)
          hash.update(bytes)
          return bytes
        },
      },
      MAX_CHUNK_BYTES,
      signal
    )
    this.assertOwned()
    this.proofs.assertFingerprintEpoch(path, proof)
    this.proofs.receipts.set(
      path,
      this.proofs.installationReceipt(hash, source.stamp, proof, false)
    )
    return { ...source.stamp, ...identity }
  }
  async create(
    path: string,
    mtime: number,
    durability: 'acknowledged' | 'deferred' = 'acknowledged',
    initial = new Uint8Array(),
    prepared = false
  ): Promise<void> {
    this.assertOwned()
    if (initial.length > MOBILE_WHOLE_READ_MAX || initial.buffer.byteLength > MOBILE_WHOLE_READ_MAX)
      throw new EngineError('io', 'oversized buffered staging write')
    const hash = sha256.create()
    for (let at = 0; at < initial.length; at += MAX_CHUNK_BYTES) {
      const chunk = initial.subarray(at, at + MAX_CHUNK_BYTES)
      hash.update(chunk)
      const pause = this.taskBudget.account(chunk.length)
      if (pause !== undefined) await pause
    }
    const witnesses = await this.proofs.witness(initial)
    const cut = path.lastIndexOf('/')
    if (cut > 0 && !prepared)
      await this.effect(() => ensureVaultDirectory(this.disk, path.slice(0, cut)))
    if (this.raw.open && this.raw.fullPath) {
      const handle = await this.effect(() => this.raw.open(this.raw.fullPath(path), 'wx'))
      try {
        await this.date(path, mtime)
        if (durability === 'acknowledged') await this.effect(() => handle.sync())
      } finally {
        await handle.close()
      }
      for (let at = 0; at < initial.length; at += MAX_CHUNK_BYTES)
        await this.append(
          path,
          at,
          initial.slice(at, at + MAX_CHUNK_BYTES),
          mtime,
          undefined,
          durability
        )
    } else {
      this.proofs.receipts.delete(path)
      const mutation = this.proofs.observeReceiptMutation([path], false, 'writeBinary', {
        hash,
        witnesses,
      })
      try {
        await this.disk.writeBinary(path, bytesOf(initial), { mtime })
        // The buffered writer already prepared this private path. Its caller takes
        // the installed stat; keep byte provenance without a second bridge trip.
        const stamp: SourceStamp = prepared
          ? { size: initial.length, mtime, generation: '' }
          : stampOf(await this.stat(path))
        if (stamp.size !== initial.length)
          throw new EngineError('conflict', 'Created staging file changed')
        const proof = mutation.proof()
        const actual = mutation.written()?.hash ?? hash
        const digest = hash.clone().digest()
        const matches = actual
          .clone()
          .digest()
          .every((byte, index) => byte === digest[index])
        if (proof) {
          const receipt = this.proofs.installationReceipt(
            actual,
            stamp,
            proof,
            mutation.owned() && matches,
            matches ? witnesses : undefined
          )
          if (prepared) receipt.pendingStat = true
          this.proofs.receipts.set(path, receipt)
        }
      } finally {
        mutation.stop()
      }
    }
  }
  async append(
    path: string,
    offset: number,
    bytes: Uint8Array,
    mtime: number,
    signal?: AbortSignal,
    durability: 'acknowledged' | 'deferred' = 'acknowledged'
  ): Promise<void> {
    signal?.throwIfAborted()
    this.assertOwned()
    await this.requireWrite(offset + bytes.length)
    if (bytes.buffer.byteLength > MAX_CHUNK_BYTES || bytes.length > MAX_CHUNK_BYTES)
      throw new EngineError('io', 'oversized staging chunk')
    const stat = await this.stat(path)
    if (stat.size !== offset) throw new EngineError('io', 'staging offset changed')
    if (this.raw.open && this.raw.fullPath) {
      const handle = await this.raw.open(this.raw.fullPath(path), 'r+')
      try {
        let written = 0
        while (written < bytes.length) {
          signal?.throwIfAborted()
          this.assertOwned()
          const result = await this.effect(() =>
            handle.write(bytes, written, bytes.length - written, offset + written)
          )
          if (!result.bytesWritten) throw new EngineError('io', 'short staging write')
          written += result.bytesWritten
        }
        await this.date(path, mtime)
        if (durability === 'acknowledged') await this.effect(() => handle.sync())
      } finally {
        await handle.close()
      }
    } else {
      const before = stampOf(stat)
      let receipt = this.proofs.receipts.get(path)
      if (!this.proofs.receiptStillBinds(receipt, path, stat)) {
        this.proofs.receipts.delete(path)
        if (before.size > PHONE_FALLBACK_BYTES && !(await this.canReplayStage()))
          throw new EngineError(
            'io',
            'Bounded staging recovery is unavailable; the fallback limit is 50 MiB'
          )
        const hash = sha256.create()
        const binding = this.proofs.installationEpoch(path)
        const source = await this.openRead(path)
        try {
          for (let at = 0; at < source.size; at += MAX_CHUNK_BYTES)
            hash.update(await source.read(at, Math.min(MAX_CHUNK_BYTES, source.size - at), signal))
          await source.assertUnchanged()
        } finally {
          await source.close()
        }
        receipt = this.proofs.installationReceipt(hash, before, binding, false)
        if (!this.proofs.receiptStillBinds(receipt, path, await this.stat(path)))
          throw new EngineError('conflict', 'Staging prefix changed while reading')
      }
      // An uncertain append cannot contribute an acknowledged identity.
      this.proofs.receipts.delete(path)
      const intended: WriteReceipt['hash'] = receipt.hash.clone().update(bytes)
      const witnesses = receipt.witnesses
        ? [...receipt.witnesses, ...(await this.proofs.witness(bytes))]
        : undefined
      if (!this.proofs.receiptStillBinds(receipt, path, stat))
        throw new EngineError('conflict', 'Staging prefix changed before append')
      const mutation = this.proofs.observeReceiptMutation(
        [path],
        false,
        typeof this.disk.appendBinary === 'function' ? 'appendBinary' : 'writeBinary',
        witnesses ? { hash: intended, witnesses } : undefined
      )
      try {
        if (typeof this.disk.appendBinary === 'function')
          await this.disk.appendBinary(path, bytesOf(bytes), { mtime })
        else {
          if (offset + bytes.length > PHONE_FALLBACK_BYTES)
            throw new EngineError(
              'io',
              'Bounded staging writes are unavailable; the fallback limit is 50 MiB'
            )
          const existing = new Uint8Array(await this.disk.readBinary(path))
          const complete = new Uint8Array(offset + bytes.length)
          complete.set(existing)
          complete.set(bytes, offset)
          this.assertOwned()
          await this.disk.writeBinary(path, complete.buffer, { mtime })
        }
        const stamp = stampOf(await this.stat(path))
        if (stamp.size !== offset + bytes.length)
          throw new EngineError('io', 'Staging append size is invalid')
        const proof = mutation.proof()
        const written = mutation.written()
        if (proof && (!written || written.size === stamp.size)) {
          const actual = written?.hash ?? intended
          const digest = intended.clone().digest()
          const installed =
            !!receipt.installation &&
            mutation.owned() &&
            actual
              .clone()
              .digest()
              .every((byte, index) => byte === digest[index])
          this.proofs.receipts.set(
            path,
            this.proofs.installationReceipt(
              actual,
              stamp,
              proof,
              installed,
              installed ? witnesses : undefined
            )
          )
        }
      } finally {
        mutation.stop()
      }
    }
    signal?.throwIfAborted()
    this.assertOwned()
  }
  private async date(path: string, mtime: number): Promise<void> {
    this.assertOwned()
    if (this.raw.utimes && this.raw.fullPath)
      await this.effect(() => this.raw.utimes(this.raw.fullPath(path), mtime / 1000, mtime / 1000))
  }
}
