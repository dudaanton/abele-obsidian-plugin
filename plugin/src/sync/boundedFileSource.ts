import type { DataAdapter, Stat } from 'obsidian'
import {
  EngineError,
  MAX_CHUNK_BYTES,
  EAGER_READ_CAP,
  type ChunkSource,
  type SourceStamp,
} from '@abele/sync-sdk/core'
import { readMobileChunk, type MobileFileAccess } from './mobileFileAccess'
import { mobileLargeFileGate } from './mobileLargeFileGate'
import { mobileReadMeter } from './mobileReadDiagnostics'
import {
  MOBILE_WHOLE_READ_MAX,
  MobileWholeReadLimitError,
  PHONE_FALLBACK_BYTES,
} from './mobileWholeRead'
import { waitForSyncRead, type SyncTaskBudget } from './syncTaskBudget'
import type { nativeChunkPort } from './vaultPathLinks'

export const stampOf = (stat: Stat): SourceStamp => ({
  size: stat.size,
  mtime: stat.mtime,
  generation: `${stat.size}:${stat.mtime}:${stat.ctime}`,
})

/** What an open source needs from its owner. The source owns its handle, its one whole-file
 * buffer, that buffer's gate and its cancellation, and gives them all back in close(). */
export interface BoundedFileHost {
  readonly disk: DataAdapter
  readonly mobile: MobileFileAccess
  readonly taskBudget: SyncTaskBudget
  raw(): ReturnType<typeof nativeChunkPort>
  stat(path: string): Promise<Stat>
  assertOwned(): void
}

export async function openBoundedFile(
  io: BoundedFileHost,
  path: string,
  expected: SourceStamp | undefined,
  wholeFileUpload: boolean,
  signal?: AbortSignal,
  requireChunks = false,
  maxBytes?: number
): Promise<ChunkSource> {
  const original = stampOf(await io.stat(path))
  // Enforce sweep admission before a mobile source can eagerly load bytes.
  if (maxBytes !== undefined && original.size > maxBytes)
    throw new EngineError('conflict', `${path} exceeds its admitted read size`)
  if (expected && original.generation !== expected.generation)
    throw new EngineError('conflict', `${path} changed before opening`)
  const raw = io.raw()
  const handle = raw.open && raw.fullPath ? await raw.open(raw.fullPath(path), 'r') : null
  // Keep inline allocations small; the larger legacy ceiling is not an inline-read budget.
  const small = original.size <= 4 * 1024 * 1024
  const access = handle || small ? null : await waitForSyncRead(io.mobile.mobile(), signal)
  const files = access?.files
  const resource = access && io.mobile.resourceMobile
  const sequential =
    access && io.mobile.streamMobile
      ? io.mobile.streamMobile.open(path, original.size)
      : !resource && files
        ? io.mobile.sequentialMobile?.open(path, original.size)
        : undefined
  let fallback: Uint8Array | null = null
  const meter = mobileReadMeter()
  if (!handle && !access) {
    if (requireChunks && !small)
      throw new EngineError(
        'io',
        'Bounded file reads are unavailable; local bytes retained for retry'
      )
    const eagerLimit = maxBytes === undefined ? PHONE_FALLBACK_BYTES : EAGER_READ_CAP
    if (!wholeFileUpload && original.size > eagerLimit)
      throw new EngineError(
        'io',
        `Bounded file reads are unavailable; the fallback limit is ${eagerLimit / 1024 / 1024} MiB`
      )
    if (original.size > MOBILE_WHOLE_READ_MAX) throw new MobileWholeReadLimitError(original.size)
  }
  let releaseLarge: (() => void) | undefined
  let closed = false
  let loading: Promise<void> | undefined
  const cancellation = !handle && !access && !small ? new AbortController() : undefined
  const abort = () => cancellation?.abort(signal?.reason)
  if (signal?.aborted) abort()
  else if (cancellation) signal?.addEventListener('abort', abort, { once: true })
  const loadFallback = async () => {
    if (closed) throw new EngineError('io', 'bounded file source is closed')
    const currentSignal = cancellation?.signal ?? signal
    currentSignal?.throwIfAborted()
    if (!small) releaseLarge = await mobileLargeFileGate.acquire(currentSignal, 'local upload')
    try {
      io.assertOwned()
      currentSignal?.throwIfAborted()
      if (!small) meter.wholeRead()
      fallback = new Uint8Array(await io.disk.readBinary(path))
      io.assertOwned()
      currentSignal?.throwIfAborted()
      if (fallback.length !== original.size)
        throw new EngineError('conflict', `${path} changed while reading`)
      if (!small) {
        console.debug('[abele-sync] mobile whole-file read', { bytes: fallback.byteLength })
        meter.opened()
        meter.chunk(fallback.length, fallback.byteLength, MOBILE_WHOLE_READ_MAX)
        meter.hold(fallback.byteLength)
      }
    } catch (error) {
      fallback = null
      meter.hold(0)
      meter.closed()
      releaseLarge?.()
      releaseLarge = undefined
      throw error
    }
  }
  if (!handle && !access) {
    // Legacy hosts without a streaming port retain their bounded-size upload fallback.
    // Slice only the outgoing part: the bridge must never receive the whole backing buffer.
    // Opening a queued source precedes its transfer-budget slot. Taking the
    // buffer lease here can deadlock a scanner that already owns that slot.
    // Large reads acquire only inside read(), like remote hydration sources.
    if (small) loading = loadFallback()
    if (loading !== undefined) await loading
  }
  const unchanged = async () => {
    if (stampOf(await io.stat(path)).generation !== original.generation)
      throw new EngineError('conflict', `${path} changed while reading`)
  }
  return {
    size: original.size,
    stamp: original,
    read: async (offset, length, signal) => {
      signal?.throwIfAborted()
      io.assertOwned()
      if (
        closed ||
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(length) ||
        offset < 0 ||
        length < 0 ||
        length > MAX_CHUNK_BYTES ||
        offset + length > original.size
      )
        throw new EngineError('io', 'invalid bounded file read')
      if (length === 0) return new Uint8Array()
      let bytes: Uint8Array
      if (handle) {
        bytes = new Uint8Array(length)
        let received = 0
        while (received < length) {
          signal?.throwIfAborted()
          const { bytesRead } = await handle.read(
            bytes,
            received,
            length - received,
            offset + received
          )
          if (!bytesRead) throw new EngineError('io', 'truncated bounded file read')
          received += bytesRead
        }
      } else if (resource) {
        bytes = await resource.read(path, original.size, offset, length, signal)
      } else if (sequential) {
        bytes = await sequential.read(offset, length, signal)
      } else if (files) {
        bytes = await readMobileChunk(files, io.mobile.mobilePath(path), offset, length, signal)
      } else {
        const abortRead = () => cancellation?.abort(signal?.reason)
        signal?.addEventListener('abort', abortRead, { once: true })
        try {
          await (loading ??= loadFallback())
        } finally {
          signal?.removeEventListener('abort', abortRead)
        }
        if (closed || !fallback) throw new EngineError('io', 'bounded file source is closed')
        bytes = fallback.slice(offset, offset + length)
        if (!small) {
          meter.output(bytes.length)
          meter.hold(fallback.byteLength + bytes.byteLength)
          meter.hold(fallback.byteLength)
        }
      }
      signal?.throwIfAborted()
      io.assertOwned()
      if (bytes.length !== length) throw new EngineError('io', 'truncated bounded file read')
      await io.taskBudget.account(bytes.length, signal)
      io.assertOwned()
      return bytes
    },
    assertUnchanged: unchanged,
    close: async () => {
      if (closed) return
      closed = true
      cancellation?.abort(new Error('Bounded source closed'))
      await loading?.catch(() => {})
      fallback = null
      meter.hold(0)
      meter.closed()
      await sequential?.close()
      try {
        await handle?.close()
      } finally {
        signal?.removeEventListener('abort', abort)
        releaseLarge?.()
      }
    },
  }
}
