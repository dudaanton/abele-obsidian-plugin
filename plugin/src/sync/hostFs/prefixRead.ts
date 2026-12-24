import type { DataAdapter, Stat } from 'obsidian'
import { MAX_CHUNK_BYTES } from '@abele/sync-sdk/core'
import type { BoundedVaultIo } from '../boundedVaultIo'
import { nativeChunkPort } from '../vaultPathLinks'

/**
 * The first bytes of a file by the cheapest reader the host has. `step` names what is being
 * waited for, so a stuck read can say where it stands.
 */
export async function readVaultPrefix(
  files: { disk: DataAdapter; io: BoundedVaultIo; rawStat(path: string): Promise<Stat | null> },
  path: string,
  maximum: number,
  signal: AbortSignal | undefined,
  step: (name: string) => void
): Promise<Uint8Array> {
  const adapter = files.disk as DataAdapter & {
    readBinaryPrefix?(path: string, maximum: number): Promise<ArrayBuffer | Uint8Array>
  }
  const native = nativeChunkPort(adapter)
  if (adapter.readBinaryPrefix) {
    step('adapter prefix')
    const bytes = await adapter.readBinaryPrefix(path, maximum)
    signal?.throwIfAborted()
    return (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).subarray(0, maximum)
  }
  if (native.fullPath && native.open) {
    step('native open')
    const handle = await native.open(native.fullPath(path), 'r')
    try {
      signal?.throwIfAborted()
      const bytes = new Uint8Array(maximum)
      step('native read')
      const result = await handle.read(bytes, 0, maximum, 0)
      signal?.throwIfAborted()
      return bytes.subarray(0, result.bytesRead)
    } finally {
      step('native close')
      await handle.close()
    }
  }
  step('portable stat')
  const info = await files.rawStat(path)
  signal?.throwIfAborted()
  if (info === null || info.type !== 'file' || info.size > 200 * 1024 * 1024)
    return new Uint8Array()
  step('portable open')
  const source = await files.io.openRead(path)
  try {
    signal?.throwIfAborted()
    step('portable read')
    const bytes = await source.read(0, Math.min(maximum, source.size, MAX_CHUNK_BYTES), signal)
    signal?.throwIfAborted()
    step('portable identity')
    await source.assertUnchanged()
    signal?.throwIfAborted()
    return bytes
  } finally {
    step('portable close')
    await source.close()
  }
}
