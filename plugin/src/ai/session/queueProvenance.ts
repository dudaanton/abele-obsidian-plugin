import type { App } from 'obsidian'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import type { QueuedMessage } from '../types'

const key = 'abele-queue-provenance-v2'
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

function entryKey(scope: string, id: string): string {
  return JSON.stringify([scope, id])
}

export function remembersQueueEntry(
  app: App | undefined,
  scope: string,
  message: QueuedMessage
): boolean {
  try {
    return read(app).get(entryKey(scope, message.id)) === queueDigest(message)
  } catch {
    return false
  }
}

export function rememberQueueEntry(
  app: App | undefined,
  scope: string,
  message: QueuedMessage
): void {
  try {
    const entries = read(app)
    entries.set(entryKey(scope, message.id), queueDigest(message))
    app?.saveLocalStorage?.(key, [...entries].slice(-limit))
  } catch {
    // The file still holds the message and offers an explicit send.
  }
}

export function forgetQueueEntries(
  app: App | undefined,
  scope: string,
  ids: Iterable<string>
): void {
  try {
    const entries = read(app)
    let changed = false
    for (const id of ids) changed = entries.delete(entryKey(scope, id)) || changed
    if (changed) app?.saveLocalStorage?.(key, [...entries])
  } catch {
    // Durable chat delivery and withdrawal evidence still suppress stale entries.
  }
}

/** Only a vault rename or the initial publication carries a record to another path. */
export function moveQueueEntries(app: App, from: string, to?: string): void {
  if (from === to) return
  try {
    const entries = read(app)
    let changed = false
    for (const [key, digest] of [...entries]) {
      const [scope, id] = JSON.parse(key) as [string, string]
      if (scope !== from) continue
      entries.delete(key)
      if (to !== undefined) entries.set(entryKey(to, id), digest)
      changed = true
    }
    if (changed) app.saveLocalStorage(key, [...entries])
  } catch {
    // Without local evidence the entry remains available for an explicit send.
  }
}
