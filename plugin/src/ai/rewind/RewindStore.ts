/**
 * Where a chat's rewind log is kept: in the plugin's folder, on this device only.
 *
 * `<configDir>/plugins/abele/rewind/<chat>/log.json` holds the entries, with the short texts files
 * had before; a longer one sits beside it as `text-<id>.json`, written once, so that a change
 * costs its own size and not that of every change before it. Binaries are there as
 * `<encoded-fingerprint>.bin`. None of it is in the chat file,
 * so a chat opened on another device has its conversation and nothing to rewind with — the
 * snapshots can be large, and the vault is what gets synced.
 */
import type { App, DataAdapter } from 'obsidian'
import { nanoid } from 'nanoid'
import type { Before, RewindEntry, RewindLogFile } from './types'

export interface ChatUsage {
  key: string
  bytes: number
  /** When its log was last written. */
  touched: number
}

export interface RewindStore {
  readLog(key: string): Promise<RewindLogFile | null>
  writeLog(key: string, log: RewindLogFile): Promise<void>
  readBlob(key: string, name: string): Promise<ArrayBuffer | null>
  writeBlob(key: string, name: string, data: ArrayBuffer): Promise<void>
  removeBlob(key: string, name: string): Promise<void>
  /** Every chat with a log, and what it takes: as counted so far, or measured again. */
  usage(fresh?: boolean): Promise<ChatUsage[]>
  /** Forgets a chat's log and copies. */
  drop(key: string): Promise<void>
}

type Adapter = DataAdapter & {
  readBinary(path: string): Promise<ArrayBuffer>
  writeBinary(path: string, data: ArrayBuffer): Promise<void>
}

export function rewindDir(app: App): string {
  return `${app.vault.configDir}/plugins/abele/rewind`
}

/** A text up to this long stays in the log itself. */
const INLINE_TEXT = 1024
/** Texts read at once when a log is opened. */
const READ_AT_ONCE = 16

type TextBefore = Extract<Before, { t: 'text' }>
/** On disk, a longer text is named rather than held. Version 2: an older reader must refuse it. */
type StoredBefore = Exclude<Before, TextBefore> | (Omit<TextBefore, 'text'> & { file: string })
interface StoredLog {
  version: 1 | 2
  entries: (Omit<RewindEntry, 'changes'> & {
    changes: (Omit<RewindEntry['changes'][number], 'before'> & { before: Before | StoredBefore })[]
  })[]
}

interface ChatFiles {
  /** Sizes by path. */
  files: Map<string, number>
  touched: number
}

/** What every store over one adapter shares: several chats write under the one cap. */
interface Shared {
  /** Measured once, then kept up with each write; null until asked for. */
  sizes: Promise<Map<string, ChatFiles>> | null
  /** One log written at a time per chat. */
  writing: Map<string, Promise<void>>
  /** The file a text went to. By identity: a change keeps it when its neighbours leave the log. */
  names: WeakMap<Before, string>
}
const sharedByAdapter = new WeakMap<object, Shared>()

/** The store over Obsidian's adapter. */
export function adapterStore(app: App): RewindStore {
  const adapter = app.vault.adapter as Adapter
  const root = rewindDir(app)
  const dir = (key: string) => `${root}/${key}`
  // Encode the fingerprint separator only on disk; log references and hashes stay stable.
  // Escaping '%' keeps the mapping unambiguous for other store callers too.
  const blobPath = (key: string, name: string) =>
    `${dir(key)}/${name.replace(/[%\\:*?"<>|]/g, (char) => '%' + char.charCodeAt(0).toString(16))}.bin`
  const ensure = async (key: string) => {
    for (const path of [`${app.vault.configDir}/plugins/abele`, root, dir(key)]) {
      if (!(await adapter.exists(path))) await adapter.mkdir(path)
    }
  }

  let shared = sharedByAdapter.get(adapter)
  if (!shared) {
    shared = { sizes: null, writing: new Map(), names: new WeakMap() }
    sharedByAdapter.set(adapter, shared)
  }
  const { writing, names } = shared
  const own = shared

  const measure = async () => {
    const out = new Map<string, ChatFiles>()
    if (!(await adapter.exists(root))) return out
    const { folders } = await adapter.list(root)
    for (const folder of folders) {
      const { files } = await adapter.list(folder)
      const chat: ChatFiles = { files: new Map(), touched: 0 }
      for (const file of files) {
        const stat = await adapter.stat(file)
        chat.files.set(file, stat?.size ?? 0)
        if (file.endsWith('/log.json')) chat.touched = stat?.mtime ?? 0
      }
      out.set(folder.slice(folder.lastIndexOf('/') + 1), chat)
    }
    return out
  }
  const sizes = (): Promise<Map<string, ChatFiles>> => {
    if (own.sizes !== null) return own.sizes
    const measuring: Promise<Map<string, ChatFiles>> = measure().catch((err: unknown) => {
      if (own.sizes === measuring) own.sizes = null
      throw err
    })
    own.sizes = measuring
    return measuring
  }
  const noted = async (key: string, path: string) => {
    const stat = await adapter.stat(path)
    const all = await sizes()
    let chat = all.get(key)
    if (!chat) all.set(key, (chat = { files: new Map(), touched: 0 }))
    if (stat) chat.files.set(path, stat.size)
    else chat.files.delete(path)
    if (path.endsWith('/log.json')) chat.touched = stat?.mtime ?? 0
  }

  const hydrate = async (key: string, log: StoredLog): Promise<RewindLogFile> => {
    const waiting: (() => Promise<void>)[] = []
    for (const entry of log.entries)
      for (const change of entry.changes) {
        const before = change.before
        if (!('file' in before)) continue
        waiting.push(async () => {
          const { file, ...rest } = before
          try {
            const text = JSON.parse(await adapter.read(`${dir(key)}/${file}`)) as string
            change.before = { ...rest, text }
            names.set(change.before, file)
          } catch (err) {
            // Known to have been there, but not what it was: listed, and never put back. The log
            // goes on naming the file, which may be readable the next time.
            console.warn('[Abele] Rewind text unreadable', key, file, err)
            change.before = { ...rest, t: 'binary', size: 0 }
            names.set(change.before, file)
          }
        })
      }
    for (let i = 0; i < waiting.length; i += READ_AT_ONCE)
      await Promise.all(waiting.slice(i, i + READ_AT_ONCE).map((read) => read()))
    return { version: 1, entries: log.entries as RewindEntry[] }
  }

  const writeLogNow = async (key: string, log: RewindLogFile) => {
    await ensure(key)
    const kept = (await sizes()).get(key)?.files
    const used = new Set<string>()
    const stored: StoredLog = { version: 1, entries: [] }
    for (const entry of log.entries) {
      const changes: StoredLog['entries'][number]['changes'] = []
      for (const change of entry.changes) {
        const before = change.before
        const unread = before.t === 'binary' ? names.get(before) : undefined
        if (before.t === 'binary' && unread) {
          used.add(`${dir(key)}/${unread}`)
          stored.version = 2
          const { size: _size, ...rest } = before
          changes.push({ ...change, before: { ...rest, t: 'text', file: unread } })
          continue
        }
        if (before.t !== 'text' || before.text.length <= INLINE_TEXT) {
          changes.push(change)
          continue
        }
        let file = names.get(before)
        if (!file) names.set(before, (file = `text-${nanoid()}.json`))
        const path = `${dir(key)}/${file}`
        if (!kept?.has(path)) {
          await adapter.write(path, JSON.stringify(before.text))
          await noted(key, path)
        }
        used.add(path)
        stored.version = 2
        const { text: _text, ...rest } = before
        changes.push({ ...change, before: { ...rest, file } })
      }
      stored.entries.push({ ...entry, changes })
    }
    const path = `${dir(key)}/log.json`
    await adapter.write(path, JSON.stringify(stored))
    await noted(key, path)
    // Only once the log no longer names them.
    const files = (await sizes()).get(key)?.files
    for (const old of [...(files?.keys() ?? [])]) {
      if (used.has(old) || !/\/text-[^/]+\.json$/.test(old)) continue
      if (await adapter.exists(old)) await adapter.remove(old)
      files?.delete(old)
    }
  }

  return {
    async readLog(key) {
      const path = `${dir(key)}/log.json`
      await writing.get(key)
      if (!(await adapter.exists(path))) return null
      try {
        const parsed = JSON.parse(await adapter.read(path)) as StoredLog
        if (![1, 2].includes(parsed?.version) || !Array.isArray(parsed.entries)) return null
        return await hydrate(key, parsed)
      } catch (err) {
        console.warn('[Abele] Rewind log unreadable, starting a new one', key, err)
        return null
      }
    },
    writeLog(key, log) {
      const written = (writing.get(key) ?? Promise.resolve()).then(() => writeLogNow(key, log))
      const settled = written.catch((): void => {})
      writing.set(key, settled)
      void settled.then(() => writing.get(key) === settled && writing.delete(key))
      return written
    },
    async readBlob(key, name) {
      const path = blobPath(key, name)
      if (await adapter.exists(path)) return adapter.readBinary(path)
      const legacy = `${dir(key)}/${name}.bin`
      if (legacy === path || !(await adapter.exists(legacy))) return null
      return adapter.readBinary(legacy)
    },
    async writeBlob(key, name, data) {
      await ensure(key)
      const path = blobPath(key, name)
      if (!(await adapter.exists(path))) await adapter.writeBinary(path, data)
      await noted(key, path)
    },
    async removeBlob(key, name) {
      for (const path of new Set([blobPath(key, name), `${dir(key)}/${name}.bin`])) {
        if (await adapter.exists(path)) await adapter.remove(path)
        ;(await sizes()).get(key)?.files.delete(path)
      }
    },
    async usage(fresh) {
      if (fresh) own.sizes = null
      return [...(await sizes())].map(([key, chat]) => ({
        key,
        bytes: [...chat.files.values()].reduce((sum, size) => sum + size, 0),
        touched: chat.touched,
      }))
    },
    async drop(key) {
      if (await adapter.exists(dir(key))) await adapter.rmdir(dir(key), true)
      ;(await sizes()).delete(key)
    },
  }
}

/** A store in memory, for tests and for a chat whose log could not be written. */
export function memoryStore(): RewindStore & { blobs: Map<string, ArrayBuffer> } {
  const logs = new Map<string, { log: string; touched: number }>()
  const blobs = new Map<string, ArrayBuffer>()
  let clock = 0
  return {
    blobs,
    async readLog(key) {
      const kept = logs.get(key)
      return kept ? (JSON.parse(kept.log) as RewindLogFile) : null
    },
    async writeLog(key, log) {
      logs.set(key, { log: JSON.stringify(log), touched: ++clock })
    },
    async readBlob(key, name) {
      return blobs.get(`${key}/${name}`) ?? null
    },
    async writeBlob(key, name, data) {
      blobs.set(`${key}/${name}`, data)
    },
    async removeBlob(key, name) {
      blobs.delete(`${key}/${name}`)
    },
    async usage() {
      return [...logs].map(([key, kept]) => {
        let bytes = kept.log.length
        for (const [name, data] of blobs) if (name.startsWith(`${key}/`)) bytes += data.byteLength
        return { key, bytes, touched: kept.touched }
      })
    },
    async drop(key) {
      logs.delete(key)
      for (const name of [...blobs.keys()]) if (name.startsWith(`${key}/`)) blobs.delete(name)
    },
  }
}
