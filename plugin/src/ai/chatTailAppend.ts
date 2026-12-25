import { Platform, type DataAdapter, type TFile, type Vault } from 'obsidian'
import { toRaw } from 'vue'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { nativeChunkPort } from '@/sync/vaultPathLinks'
import { finishChatWorkCooperatively } from './ChatLog'
import type { ChatPrefix } from './chatRewriteIdentity'

/** The file is no longer the revision a checkpoint describes; the save revalidates instead. */
export class ChatAppendRevisionChanged extends Error {}

/** Enough of the end of a file to recognise it by; a shorter file is rewritten instead. */
const TAIL_BYTES = 8192

function tailDigest(prefix: ChatPrefix) {
  let tail = ''
  for (let i = prefix.parts.length - 1; i >= 0 && tail.length < TAIL_BYTES; i--)
    tail = prefix.parts[i].slice(-TAIL_BYTES) + tail
  return bytesToHex(sha256(new TextEncoder().encode(tail).subarray(-TAIL_BYTES)))
}

type ChatHandle = Awaited<ReturnType<NonNullable<ReturnType<typeof nativeChunkPort>['open']>>>

async function identity(handle: ChatHandle) {
  if (!handle.stat) return
  const stat = await handle.stat({ bigint: true })
  if (!stat.ino || !stat.ctimeNs || !stat.mtimeNs) return
  return {
    key: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'),
    size: Number(stat.size),
  }
}

/** What the disk says a chat file is right now, where the host can say it (desktop only). */
export async function chatStamp(adapter: DataAdapter, path: string) {
  if (Platform.isMobile) return
  try {
    const { open, fullPath } = nativeChunkPort(adapter)
    if (!open || !fullPath) return
    const handle = await open(fullPath(path), 'r')
    try {
      return await identity(handle)
    } finally {
      await handle.close()
    }
  } catch {
    return
  }
}

// O_APPEND without O_CREAT pins the destination across renames. A concurrent
// append preserves both records. On any uncertain outcome reconcile the plan
// against the current path instead of replaying it on a replacement inode.
export async function appendOrdinary(
  vault: Vault,
  disk: DataAdapter,
  file: TFile,
  path: string,
  stamp: string | undefined,
  prior: ChatPrefix,
  next: ChatPrefix,
  backup: string,
  onWrite: () => void,
  /** The vault knows of the write now, and the bytes are not compared for the last time yet. */
  onReconciled: () => void
) {
  const adapter = disk as DataAdapter & {
    queue?<T>(action: () => Promise<T>): Promise<T>
    reconcileInternalFile?(path: string): Promise<void>
  }
  if (
    !stamp ||
    Platform.isMobile ||
    !adapter.queue ||
    !adapter.reconcileInternalFile ||
    prior.bytes < TAIL_BYTES
  )
    return
  const current = () => file.path === path && toRaw(vault.getAbstractFileByPath(path)) === file
  let attempted = false
  try {
    if (await adapter.exists(backup)) return
    const { open, fullPath } = nativeChunkPort(adapter)
    if (!open || !fullPath) return
    const digest = tailDigest(prior)
    // Keep a single append syscall even for a multi-record plan.
    const bytes = new Uint8Array(next.bytes - prior.bytes)
    const encoder = new TextEncoder()
    await finishChatWorkCooperatively(
      (function* (): Generator<void, void> {
        let offset = 0
        for (let i = prior.parts.length; i < next.parts.length; i++) {
          const part = next.parts[i]
          for (let start = 0; start < part.length; ) {
            let end = Math.min(start + 131072, part.length)
            if (end < part.length && /[\uD800-\uDBFF]/.test(part[end - 1])) end++
            offset += encoder.encodeInto(part.slice(start, end), bytes.subarray(offset)).written
            start = end
            yield
          }
        }
        if (offset !== bytes.length) throw Error('Chat byte count changed')
      })()
    )
    let readBytes = 0
    const result = await adapter.queue(async () => {
      const handle = await open(fullPath(path), 'append-existing')
      try {
        const read = async (offset: number, length: number) => {
          const block = new Uint8Array(length)
          const result = await handle.read(block, 0, length, offset)
          if (result.bytesRead !== length) throw Error('Short chat tail read')
          readBytes += length
          return block
        }
        const tailMatches = async () =>
          bytesToHex(sha256(await read(prior.bytes - TAIL_BYTES, TAIL_BYTES))) === digest
        const before = await identity(handle)
        if (
          before?.key !== stamp ||
          before.size !== prior.bytes ||
          !(await tailMatches()) ||
          (await identity(handle))?.key !== stamp ||
          !current()
        )
          return
        onWrite()
        attempted = true
        const { bytesWritten } = await handle.write(bytes, 0, bytes.length, null)
        const after = await identity(handle)
        if (
          bytesWritten !== bytes.length ||
          (after && after.size > prior.bytes && after.size < next.bytes)
        )
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        if (after?.size !== next.bytes || !(await tailMatches()))
          throw new ChatAppendRevisionChanged()
        const hash = prior.state.clone()
        for (let offset = prior.bytes; offset < next.bytes; offset += 131072)
          hash.update(await read(offset, Math.min(next.bytes - offset, 131072)))
        if (
          bytesToHex(hash.digest()) !== bytesToHex(next.state.clone().digest()) ||
          (await identity(handle))?.key !== after.key ||
          (await chatStamp(adapter, path))?.key !== after.key ||
          !current()
        )
          throw new ChatAppendRevisionChanged()
        return after.key
      } finally {
        await handle.close()
      }
    })
    if (!result) return
    await adapter.reconcileInternalFile(path)
    onReconciled()
    if (!current() || (await chatStamp(adapter, path))?.key !== result)
      throw new ChatAppendRevisionChanged()
    console.debug('[Abele] Chat tail verified', { readBytes, writtenBytes: bytes.length })
    return result
  } catch (error) {
    if (attempted) throw error
    return
  }
}
