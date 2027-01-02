import type { App, FileStats, TAbstractFile, TFile } from 'obsidian'
import type { ChangeOrigin, Frontmatter, NoteChange } from './types'
import { contentHash } from '@/ai/readGuard'

/**
 * Which notes this device has just written, and which automations wrote them.
 *
 * Obsidian raises the same `modify` for a note saved here and for one that Obsidian Sync,
 * Syncthing or another app rewrote on disk. The difference is the road: everything written
 * here — the editor, the properties panel, the plugin, a script — goes through the vault's
 * own methods, and a file changed underneath Obsidian never does. So those methods are wrapped
 * to mark the path, and a change that arrives with no mark on it came from elsewhere.
 *
 * The same record carries the automations whose scripts did the writing, which is how a rule
 * recognises its own echo.
 */

/** Which argument of each method names the file, or the path it writes to. */
export const VAULT_METHODS: Record<string, number[]> = {
  modify: [0],
  modifyBinary: [0],
  process: [0],
  append: [0],
  create: [0],
  createBinary: [0],
  rename: [0, 1],
  copy: [1],
  delete: [0],
  trash: [0],
}
export const FILE_MANAGER_METHODS: Record<string, number[]> = {
  renameFile: [0, 1],
  trashFile: [0],
  processFrontMatter: [0],
}

type Method = (...args: unknown[]) => unknown

interface Mark {
  until: number
  chain: string[]
  /** The chain's own end. Only its automations move it: a person typing on does not. */
  chainUntil: number
  claimed?: boolean
}

interface WrittenVersion {
  until: number
  chain: string[]
  content?: string
  properties?: { before: string; after: string }
  stamp?: Pick<FileStats, 'mtime' | 'size'>
}

const RETAIN_MS = 60_000
const MAX_PATHS = 8192
const MAX_VERSIONS = 64
const propertyHash = (value: Frontmatter) =>
  contentHash(
    JSON.stringify(
      Object.entries(value)
        .filter(([key]) => key !== 'position')
        .sort(([a], [b]) => a.localeCompare(b))
    )
  )

export const pathOf = (arg: unknown): string | null => {
  if (typeof arg === 'string') return arg
  if (arg && typeof arg === 'object' && typeof (arg as TAbstractFile).path === 'string') {
    return (arg as TAbstractFile).path
  }
  return null
}

export class LocalWrites {
  private marks = new Map<string, Mark>()
  private versions = new Map<string, WrittenVersion[]>()
  private sweep?: number
  private active = false

  /** How long a write stays attributed: the metadata cache reports a save a moment after it. */
  constructor(private readonly windowMs = 5000) {}

  mark(path: string): void {
    const mark = this.marks.get(path)
    const until = Date.now() + this.windowMs
    if (mark && !mark.claimed && mark.until > Date.now()) mark.until = until
    else this.marks.set(path, { until, chain: [], chainUntil: 0 })
    this.scheduleSweep()
  }

  /** The automations — oldest first — whose script is writing this path. */
  markChain(path: string, chain: string[]): void {
    const mark = this.marks.get(path)
    const live = mark && !mark.claimed && mark.chainUntil > Date.now() ? mark.chain : []
    const merged = [...live]
    for (const id of chain) if (!merged.includes(id)) merged.push(id)
    const until = Date.now() + this.windowMs
    this.marks.set(path, { until, chain: merged, chainUntil: until })
    this.scheduleSweep()
  }

  originOf(
    path: string,
    version?: Pick<FileStats, 'mtime' | 'size'>,
    data?: string,
    change?: Pick<NoteChange, 'before' | 'after' | 'bodyChanged'>
  ): { origin: ChangeOrigin; chain: string[] } {
    const mark = this.marks.get(path)
    const versions = this.versions.get(path)
    if (!version && versions?.length && !mark) {
      const last = versions.at(-1)
      if (last.until > Date.now()) return { origin: 'local', chain: [...last.chain] }
    }
    if (version && versions?.length) {
      const content = data === undefined ? undefined : contentHash(data)
      const properties =
        change?.before && change.after && !change.bodyChanged
          ? { before: propertyHash(change.before), after: propertyHash(change.after) }
          : undefined
      const index = versions.findLastIndex(
        (write) =>
          write.until > Date.now() &&
          (content === undefined
            ? write.stamp?.mtime === version.mtime && write.stamp.size === version.size
            : write.content === content ||
              (!!properties &&
                write.properties?.before === properties.before &&
                write.properties.after === properties.after))
      )
      if (index >= 0) {
        const [write] = versions.splice(index, 1)
        if (!versions.length) this.versions.delete(path)
        return { origin: 'local', chain: [...write.chain] }
      }
      if (content === undefined) return { origin: 'external', chain: [] }
    }
    if (!mark || mark.until <= Date.now()) return { origin: 'external', chain: [] }
    if (mark.claimed && version) return { origin: 'local', chain: [] }
    return { origin: 'local', chain: mark.chainUntil > Date.now() ? [...mark.chain] : [] }
  }

  private scheduleSweep(): void {
    if (this.marks.size > MAX_PATHS) this.marks.delete(this.marks.keys().next().value)
    if (this.versions.size > MAX_PATHS) this.versions.delete(this.versions.keys().next().value)
    this.sweep ??= window.setTimeout(() => {
      this.sweep = undefined
      const now = Date.now()
      for (const [path, mark] of this.marks) if (mark.until <= now) this.marks.delete(path)
      for (const [path, writes] of this.versions) {
        const live = writes.filter((write) => write.until > now)
        if (live.length) this.versions.set(path, live)
        else this.versions.delete(path)
      }
      if (this.marks.size || this.versions.size) this.scheduleSweep()
    }, RETAIN_MS)
  }

  /**
   * Wraps the write methods, and returns how to undo it.
   *
   * Undone only where the method is still ours: another plugin that wrapped it after us holds
   * a reference to our wrapper, and putting the original back under it would cut its chain.
   * Left in place, our wrapper simply stops marking.
   */
  install(app: App): () => void {
    this.active = true
    const undo: (() => void)[] = []
    const invoking = new Set<string>()

    const wrap = (target: Record<string, unknown>, methods: Record<string, number[]>) => {
      for (const [name, positions] of Object.entries(methods)) {
        const original = target[name]
        if (typeof original !== 'function') continue
        const hadOwn = Object.prototype.hasOwnProperty.call(target, name)
        const markArgs = (args: unknown[]) => {
          const claimed: [string, Mark][] = []
          if (!this.active) return claimed
          for (const position of positions) {
            const path = pathOf(args[position])
            if (!path || invoking.has(path)) continue
            this.mark(path)
            const mark = this.marks.get(path)
            if (!mark.chain.length && !this.versions.has(path)) continue
            mark.claimed = true
            invoking.add(path)
            claimed.push([path, mark])
          }
          return claimed
        }
        const finish = (
          claimed: [string, Mark][],
          content?: string,
          properties?: WrittenVersion['properties']
        ) => {
          for (const [path, mark] of claimed) {
            if (this.marks.get(path) === mark) this.marks.delete(path)
            if ((content === undefined && !properties) || !this.active) continue
            const stat = (app.vault.getAbstractFileByPath(path) as TFile | null)?.stat
            const writes = this.versions.get(path) ?? []
            writes.push({
              content: content === undefined ? undefined : contentHash(content),
              properties,
              until: Date.now() + RETAIN_MS,
              chain: mark.chain,
              stamp: stat && { mtime: stat.mtime, size: stat.size },
            })
            if (writes.length > MAX_VERSIONS) writes.shift()
            this.versions.set(path, writes)
            this.scheduleSweep()
          }
        }
        // Preserve the receiver and return value of the original method.
        const wrapper: Method = function (this: unknown, ...args: unknown[]) {
          const claimed = markArgs(args)
          let properties: WrittenVersion['properties']
          let content =
            (name === 'modify' || name === 'create') && typeof args[1] === 'string'
              ? args[1]
              : undefined
          if (claimed.length && name === 'process' && typeof args[1] === 'function') {
            const transform = args[1] as (source: string) => string
            args[1] = (source: string) => {
              const next = transform(source)
              if (next !== source) content = next
              return next
            }
          }
          if (claimed.length && name === 'processFrontMatter' && typeof args[1] === 'function') {
            const transform = args[1] as (source: Frontmatter) => void
            args[1] = (source: Frontmatter) => {
              const before = propertyHash(source)
              transform(source)
              const after = propertyHash(source)
              if (before !== after) properties = { before, after }
            }
          }
          try {
            const result = (original as Method).apply(this, args)
            if (claimed.length) {
              void Promise.resolve(result).then(
                () => finish(claimed, content, properties),
                () => finish(claimed, undefined)
              )
            }
            return result
          } catch (error) {
            finish(claimed, undefined)
            throw error
          } finally {
            for (const [path] of claimed) invoking.delete(path)
          }
        }
        target[name] = wrapper
        undo.push(() => {
          if (target[name] !== wrapper) return
          if (hadOwn) target[name] = original
          else delete target[name]
        })
      }
    }

    wrap(app.vault as unknown as Record<string, unknown>, VAULT_METHODS)
    if (app.fileManager) {
      wrap(app.fileManager as unknown as Record<string, unknown>, FILE_MANAGER_METHODS)
    }

    return () => {
      this.active = false
      for (const step of undo) step()
      this.marks.clear()
      this.versions.clear()
      window.clearTimeout(this.sweep)
      this.sweep = undefined
    }
  }
}
