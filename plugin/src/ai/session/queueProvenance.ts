import type { App } from 'obsidian'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import type { QueuedMessage } from '../types'

const key = 'abele-queue-provenance-v1'
const limit = 1024

export function queueDigest(message: QueuedMessage): string {
  return bytesToHex(
    sha256(
      new TextEncoder().encode(
        JSON.stringify([
          message.content,
          message.attachments ?? [],
          message.replyTo ?? [],
          message.ownerDeviceId,
          message.replacesQueueId,
          message.originalQueueId,
        ])
      )
    )
  )
}

function read(app: App | undefined): Map<string, string> {
  const stored: unknown = app?.loadLocalStorage?.(key)
  return new Map(Array.isArray(stored) ? stored.slice(-limit) : [])
}

export function remembersQueueEntry(app: App | undefined, message: QueuedMessage): boolean {
  try {
    return read(app).get(message.id) === queueDigest(message)
  } catch {
    return false
  }
}

export function rememberQueueEntry(app: App | undefined, message: QueuedMessage): void {
  try {
    const entries = read(app)
    entries.set(message.id, queueDigest(message))
    app?.saveLocalStorage?.(key, [...entries].slice(-limit))
  } catch {
    // The file still holds the message and offers an explicit send.
  }
}

export function forgetQueueEntries(app: App | undefined, ids: Iterable<string>): void {
  try {
    const entries = read(app)
    let changed = false
    for (const id of ids) changed = entries.delete(id) || changed
    if (changed) app?.saveLocalStorage?.(key, [...entries])
  } catch {
    // Durable chat delivery and withdrawal evidence still suppress stale entries.
  }
}
