import type { Stat } from 'obsidian'
import { EngineError, MAX_CHUNK_BYTES, type SourceStamp } from '@abele/sync-sdk/core'
import { sha256 } from '@noble/hashes/sha2'
import { stampOf } from './boundedFileSource'
import type { InstallationEpochPort } from './installationEpoch'
import { MOBILE_WHOLE_READ_MAX } from './mobileWholeRead'
import type { SyncTaskBudget } from './syncTaskBudget'

interface ByteWitness {
  size: number
  digest: Uint8Array
}
export interface WriteReceipt {
  /** Complete owned bytes acknowledged before the first metadata observation. */
  pendingStat?: boolean
  /** An observed owned rename preserves bytes; bind its new ctime on the next caller stat. */
  renamed?: boolean
  hash: ReturnType<typeof sha256.create>
  stamp: SourceStamp
  witnesses?: readonly ByteWitness[]
  binding?: { revision: () => number; epoch: number }
  installation?: { revision: () => number; epoch: number }
}
/** Both hashes stay open for more bytes. */
export function sameDigest(a: WriteReceipt['hash'], b: WriteReceipt['hash']): boolean {
  const expected = b.clone().digest()
  return a
    .clone()
    .digest()
    .every((byte, index) => byte === expected[index])
}
/** The hash stays open for more bytes. */
export function hexDigest(hash: WriteReceipt['hash']): string {
  return Array.from(hash.clone().digest(), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
// Process-local acknowledgements only; changed content stamps require ordinary reads.
const writeReceipts = new WeakMap<object, Map<string, WriteReceipt>>()
const installedReceipts = new WeakMap<object, Map<string, WriteReceipt>>()

/** Proofs that the bytes on disk are the ones this device wrote or hashed. Owns the receipts
 * of one scope and what retires them; it never reads or writes a file itself. */
export class WriteReceipts {
  constructor(
    private readonly receiptScope: object,
    private readonly installationScope: object,
    private readonly metadataReceipts: boolean,
    private readonly installationEpochFor: InstallationEpochPort,
    private readonly taskBudget: SyncTaskBudget
  ) {}
  get receipts(): Map<string, WriteReceipt> {
    let receipts = writeReceipts.get(this.receiptScope)
    if (!receipts) writeReceipts.set(this.receiptScope, (receipts = new Map()))
    return receipts
  }
  get installations(): Map<string, WriteReceipt> {
    let receipts = installedReceipts.get(this.installationScope)
    if (!receipts) installedReceipts.set(this.installationScope, (receipts = new Map()))
    return receipts
  }
  retireReceipts(): void {
    this.receipts.clear()
    this.installations.clear()
  }
  invalidateInstallations(path = ''): void {
    for (const receipts of [this.receipts, this.installations])
      for (const [key, receipt] of receipts)
        if (!path || key === path || key.startsWith(path + '/')) {
          receipt.installation = undefined
          receipt.binding = undefined
        }
  }
  installationReceipt(
    hash: WriteReceipt['hash'],
    stamp: SourceStamp,
    proof: NonNullable<WriteReceipt['installation']>,
    installed = true,
    witnesses?: readonly ByteWitness[]
  ): WriteReceipt {
    return {
      hash,
      stamp,
      witnesses,
      ...(proof.revision() === proof.epoch
        ? { binding: proof, ...(installed ? { installation: proof } : {}) }
        : {}),
    }
  }
  installationEpoch(path: string): NonNullable<WriteReceipt['installation']> {
    const clock = this.installationEpochFor
    const revision = () => clock(path)
    return { revision, epoch: revision() }
  }
  /** Only hashes of our own observed bytes with a live host binding may be reused. */
  receiptStillBinds(
    receipt: WriteReceipt | undefined,
    path: string,
    stat: Stat | SourceStamp
  ): receipt is WriteReceipt {
    const proof = receipt?.binding
    const binds = !!(
      receipt &&
      proof &&
      proof.revision() === proof.epoch &&
      this.installationEpochFor(path) === proof.epoch &&
      stat.size === receipt.stamp.size &&
      (receipt.pendingStat || stat.mtime === receipt.stamp.mtime) &&
      (receipt.pendingStat ||
        receipt.renamed ||
        this.metadataReceipts ||
        ('generation' in stat ? stat.generation : stampOf(stat).generation) ===
          receipt.stamp.generation)
    )
    if (binds && (receipt?.renamed || receipt?.pendingStat) && 'ctime' in stat) {
      receipt.stamp = stampOf(stat)
      receipt.renamed = false
      receipt.pendingStat = false
    }
    return binds
  }
  async witness(bytes: Uint8Array, native = false): Promise<ByteWitness[]> {
    const result: ByteWitness[] = []
    for (let at = 0; at < bytes.length; at += MAX_CHUNK_BYTES) {
      const chunk = bytes.subarray(at, at + MAX_CHUNK_BYTES)
      const hostCrypto = typeof window === 'undefined' ? undefined : window.crypto
      const digest =
        native && hostCrypto?.subtle
          ? new Uint8Array(
              await hostCrypto.subtle.digest('SHA-256', chunk as Uint8Array<ArrayBuffer>)
            )
          : sha256(chunk)
      result.push({ size: chunk.length, digest })
      const pause = this.taskBudget.account(chunk.length)
      if (pause !== undefined) await pause
    }
    return result
  }
  /** Observe the complete owned host mutation before assigning a replacement epoch. */
  observeReceiptMutation(
    paths: readonly string[],
    directory: boolean,
    kind: string | readonly string[] = directory ? 'rename' : 'writeBinary',
    expectedBytes?: { hash: WriteReceipt['hash']; witnesses: readonly ByteWitness[] }
  ) {
    const key = this.installationEpochFor.key ?? ((path: string) => path)
    const expected = paths.map(key)
    const history: string[] = []
    let uncertain = false
    let proof: WriteReceipt['binding']
    let written: { hash: WriteReceipt['hash']; size: number; ready: boolean } | undefined
    const owned = () => {
      const steps = typeof kind === 'string' ? [kind] : kind
      let at = 0
      for (const step of steps) {
        if (history[at++] !== step + ':before') return false
        if (step === 'appendBinary' && history[at] === 'writeBinary:before') {
          if (history[at + 1] !== 'writeBinary:after') return false
          at += 2
        }
        if (history[at++] !== step + ':after') return false
      }
      return at === history.length
    }
    const stop = this.installationEpochFor.observe?.((changed, changedDirectory, mutation) => {
      if (
        !changed.some(
          (path) => !path || expected.some((name) => name === path || name.startsWith(path + '/'))
        )
      )
        return
      if (
        changedDirectory !== directory ||
        changed.length !== expected.length ||
        changed.some((path, index) => path !== expected[index]) ||
        !mutation ||
        mutation.authoritative === false
      )
        uncertain = true
      if (history.length < (typeof kind === 'string' ? 8 : kind.length * 4) + 1)
        history.push((mutation?.kind ?? 'event') + ':' + (mutation?.phase ?? 'event'))
      proof = this.installationEpoch(paths[paths.length - 1])
      if (directory || mutation?.phase !== 'after' || mutation.kind !== 'writeBinary') return
      if (!mutation.bytes || mutation.bytes.byteLength > MOBILE_WHOLE_READ_MAX) {
        uncertain = true
        return
      }
      const value = { hash: sha256.create(), size: mutation.bytes.byteLength, ready: false }
      written = value
      const bytes = new Uint8Array(mutation.bytes)
      // The adapter keeps its write promise pending until this observer finishes, so
      // the caller still owns an immutable write buffer. No disk read or copy occurs.
      return (async () => {
        if (
          expectedBytes &&
          expectedBytes.witnesses.reduce((size, block) => size + block.size, 0) === bytes.length
        ) {
          let at = 0,
            matches = true
          const hostCrypto = typeof window === 'undefined' ? undefined : window.crypto
          const width = bytes.length > MAX_CHUNK_BYTES && hostCrypto?.subtle ? 4 : 1
          for (let index = 0; index < expectedBytes.witnesses.length; index += width) {
            const batch = expectedBytes.witnesses.slice(index, index + width)
            // At most four bounded native snapshots are live, never a whole-file copy.
            const actual = await Promise.all(
              batch.map((block) => {
                const from = at
                at += block.size
                return this.witness(bytes.subarray(from, at), bytes.length > MAX_CHUNK_BYTES)
              })
            )
            if (
              batch.some(
                (block, item) =>
                  !actual[item]?.[0]?.digest.every((byte, offset) => byte === block.digest[offset])
              )
            ) {
              matches = false
              break
            }
          }
          if (matches) {
            value.hash = expectedBytes.hash.clone()
            value.ready = true
            return
          }
        }
        for (let at = 0; at < bytes.length; at += MAX_CHUNK_BYTES) {
          const chunk = bytes.subarray(at, at + MAX_CHUNK_BYTES)
          value.hash.update(chunk)
          const pause = this.taskBudget.account(chunk.length)
          if (pause !== undefined) await pause
        }
        value.ready = true
      })()
    })
    return {
      proof: () => (!uncertain && owned() ? proof : undefined),
      owned,
      compound: () =>
        history.some(
          (step, index) =>
            step === 'appendBinary:before' && history[index + 1] === 'writeBinary:before'
        ),
      written: () => (written?.ready ? written : undefined),
      stop: () => stop?.(),
    }
  }
  assertFingerprintEpoch(path: string, proof: NonNullable<WriteReceipt['binding']>) {
    if (proof.revision() !== proof.epoch || this.installationEpochFor(path) !== proof.epoch)
      throw new EngineError('conflict', `${path} changed while fingerprinting`)
  }
}
