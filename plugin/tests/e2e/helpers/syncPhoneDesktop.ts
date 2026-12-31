import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AccessClient } from '@abele/sync-sdk/core'
import { openReplica } from '../../../node_modules/@abele/sync-sdk/dist/node-replica.js'
import { V2Client } from '../../../src/sync/v2/client'

type Database = { close(): void }
type DatabaseConstructor = new (path: string) => Database

/** Keep durable replica I/O on the checkout volume, independent of system temp
 * storage. Both its files and its ledger live under this isolated root. */
export function createDesktopGateRoot(): string {
  const parent = fileURLToPath(new URL('../../../../.scratch/', import.meta.url))
  mkdirSync(parent, { recursive: true })
  return mkdtempSync(join(parent, 'sync-phone-gate-'))
}

/** Fail before the long phone scenario if the SDK's disk ledger cannot open. */
export function assertDesktopReplicaReady(
  load: () => DatabaseConstructor = () => createRequire(import.meta.url)('better-sqlite3')
): void {
  try {
    const db = new (load())(':memory:')
    db.close()
  } catch (cause) {
    throw new Error(
      'Desktop SDK replica requires the better-sqlite3 native binding; install dependencies with scripts enabled before the phone gate',
      { cause }
    )
  }
}

/** The plugin's raw manifest includes folders; the engine-facing SDK list omits them. */
export async function findServerFolderId(
  key: string,
  path: string,
  transport: typeof fetch
): Promise<string> {
  const client = new V2Client(AccessClient.fromToken(key, { fetch: transport }).token, transport)
  let next: string | null = null
  do {
    const page = await client.manifest(next)
    const folder = page.items.find((row) => row.kind === 'directory' && row.path === path)
    if (folder) return folder.file_id
    next = page.next
  } while (next !== null)
  throw new Error('Gate folder is missing from the raw server manifest')
}

/** The large gate needs a lock lease long enough for the SDK's synchronous manifest work. */
export async function syncDesktopGateReplica(options: {
  key: string
  dir: string
  stateDir: string
  fetch: typeof fetch
  signal?: AbortSignal
}): Promise<void> {
  // The public open() API does not expose the Node replica's lock timing, and it
  // replaces a failed engine sync with a generic SyncError. Use the same SDK disk
  // replica directly so this gate retains the original cause on failure.
  options.signal?.throwIfAborted()
  const started = Date.now()
  let networkMs = 0
  let requests = 0
  const replica = await openReplica({
    ...options,
    fetch: async (input, init) => {
      const at = Date.now()
      requests++
      try {
        return await options.fetch(input, {
          ...init,
          signal: options.signal
            ? AbortSignal.any([options.signal, ...(init?.signal ? [init.signal] : [])])
            : init?.signal,
        })
      } finally {
        networkMs += Date.now() - at
      }
    },
    lockTiming: { heartbeatMs: 1000, watchMs: 600_000 },
  })
  const openMs = Date.now() - started
  console.info('[phone gate desktop]', { state: 'opened', openMs })
  const engine = replica.buildEngine({ fallbackMs: 30_000, log: (line) => console.debug(line) })
  const abort = () => engine.pause()
  options.signal?.addEventListener('abort', abort, { once: true })
  try {
    options.signal?.throwIfAborted()
    await engine.sync()
    options.signal?.throwIfAborted()
  } catch (cause) {
    throw new Error('Desktop SDK replica pull failed', { cause })
  } finally {
    options.signal?.removeEventListener('abort', abort)
    try {
      await engine.stop()
    } finally {
      replica.close()
      // The fixture transport buffers responses, so this includes response bytes.
      // Other transports may resolve at headers; this is not a disk/CPU estimate.
      console.info('[phone gate desktop]', {
        elapsedMs: Date.now() - started,
        openMs,
        requests,
        networkMs,
      })
    }
  }
}
