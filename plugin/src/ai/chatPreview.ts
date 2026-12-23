import type { TFile, Vault } from 'obsidian'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { parseChatAttention, parseChatMetadata } from './ChatLog'
import { deferChat } from './chatReadPolicy'
import type { ChatMetadata } from './types'

const windowBytes = 256 * 1024

const readers = new WeakMap<Vault, BoundedVaultIo>()
export function previewReader(vault: Vault) {
  const known = readers.get(vault)
  if (known) return known
  // openRead normally falls back to one binary read on older mobile hosts.
  // This consumer can live without the bytes and must never take that fallback.
  const guarded = vaultDisk(vault)
  const disk = new Proxy(guarded, {
    get(target, key) {
      if (key === 'readBinary') throw new Error('Chat preview requires range reads')
      return Reflect.get(target, key)
    },
  })
  // Register mutation observation through the known adapter identity. Installing
  // it through the read-only proxy can replace gated writers with engine methods.
  const reader = new BoundedVaultIo(disk, undefined, undefined, guarded, vault.configDir)

  readers.set(vault, reader)
  return reader
}

/** The omitted middle may contain a newer snapshot than the head. Only
 * fields actually present at the end can update an existing index entry. */
export async function chatPreview(vault: Vault, file: TFile) {
  const { path } = file
  const { size, mtime } = file.stat
  if (!deferChat(file)) return null
  try {
    const source = await previewReader(vault).openRead(path)
    try {
      if (source.size !== size) return null
      const decoder = new TextDecoder()
      const first = decoder.decode(await source.read(0, windowBytes))
      const last = decoder.decode(await source.read(size - windowBytes, windowBytes))
      const head = first.slice(0, first.lastIndexOf('\n') + 1)
      // The log commits newline-terminated records. Discard both partial edges.
      const tail = last.slice(last.indexOf('\n') + 1, last.lastIndexOf('\n') + 1)
      const initial = head ? parseChatMetadata(head) : null
      // Compaction puts pending work in the header. Seed only that evidence so
      // stale header fields cannot replace newer history entries.
      const snapshot = await parseChatAttention(
        JSON.stringify({
          v: 2,
          k: 'meta',
          type: 'abele-chat',
          attention: initial?.attention,
          pendingToolCalls: initial?.pendingToolCalls,
        }) +
          '\n' +
          tail,
        () => new Promise((resolve) => window.setTimeout(resolve, 0))
      )
      await source.assertUnchanged()
      if (
        file.path !== path ||
        file.stat.size !== size ||
        file.stat.mtime !== mtime ||
        snapshot.damaged
      )
        return null
      const recent = snapshot.metadata
      if (!recent || recent.type !== 'abele-chat') return null
      if (
        initial?.type !== 'abele-chat' &&
        parseChatMetadata(tail)?.type !== 'abele-chat' &&
        !recent.attention?.question &&
        !recent.pendingToolCalls?.length
      )
        return null
      const metadata: ChatMetadata = { ...initial, ...recent }
      return { metadata, recent }
    } finally {
      await source.close()
    }
  } catch {
    return null
  }
}
