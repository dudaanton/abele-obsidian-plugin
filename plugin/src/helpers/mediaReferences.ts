import { requireSmallChat } from '@/ai/chatReadPolicy'
import type { App, CachedMetadata, TFile } from 'obsidian'
import { parseYaml } from 'obsidian'
import { markdownLinkTargets } from './markdownLinkTargets'
import { SCAN_MEDIA_EXTENSIONS as MEDIA_EXTENSIONS } from '@/media/extensions'
import { decodeThread } from '@/comments/model'
import { t } from '@/i18n'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { BrokenMediaReferences } from './brokenMediaReferences'

/** Formats whose references are not included in Obsidian's Markdown link index. */
const STRUCTURED = new Set([
  'abchat',
  'abcomment',
  'json',
  'jsonl',
  'canvas',
  'base',
  'yaml',
  'yml',
])

export function isMediaReferenceSource(file: TFile): boolean {
  const ext = file.extension.toLowerCase()
  return ext === 'md' || ext === 'svg' || STRUCTURED.has(ext)
}

interface SourceReferences {
  paths: Set<string>
  incomplete: boolean
}

type MediaSourceRead =
  | { kind: 'text'; text: string }
  | { kind: 'missing' | 'cached'; metadata: CachedMetadata | null }
  | { kind: 'blocked' }

export class MediaScanBlocked extends Error {}

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const pause = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

function isMissingFile(error: unknown): boolean {
  return (
    (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') ||
    (error instanceof Error && /^ENOENT\b/.test(error.message))
  )
}

/** One storage check and one set of read outcomes per scan or pre-trash pass. */
export class MediaSourceReader {
  private readonly disk: ReturnType<typeof vaultDisk>
  private readonly missing = new Set<string>()
  private readonly blocked = new Set<string>()
  private rootEntries = new Set<string>()

  constructor(
    private readonly app: App,
    private readonly files: readonly TFile[]
  ) {
    this.disk = vaultDisk(app.vault)
  }

  private async list(path: string): Promise<{ files: Set<string>; folders: Set<string> }> {
    try {
      const { files, folders } = await boundedNativeRead(this.disk.list(path), 'list media storage')
      if (!files.length && !folders.length && (path || this.files.length)) {
        throw new Error('Empty listing for indexed media storage')
      }
      return {
        files: new Set(files.map((name) => name.normalize('NFC'))),
        folders: new Set(folders.map((name) => name.normalize('NFC'))),
      }
    } catch (error) {
      console.debug('[abele] Could not verify media storage', path, error)
      throw new MediaScanBlocked(
        path
          ? t('screens.unusedMedia.folderUnavailable', { path })
          : t('screens.unusedMedia.rootUnavailable')
      )
    }
  }

  async checkRoot(): Promise<void> {
    const { files, folders } = await this.list('')
    if (
      this.files.length &&
      !this.files.some((file) => {
        const [top, nested] = file.path.normalize('NFC').split('/', 2)
        return nested === undefined ? files.has(top) : folders.has(top)
      })
    ) {
      throw new MediaScanBlocked(t('screens.unusedMedia.rootUnavailable'))
    }
    this.rootEntries = files
  }

  hasRootFile(file: TFile): boolean {
    return this.rootEntries.has(file.path.normalize('NFC'))
  }

  private async absent(path: string): Promise<boolean> {
    try {
      // Some adapters omit special entries from listings. A replacement can also
      // arrive between the failed read and the listing.
      return (await boundedNativeRead(this.disk.stat(path), 'stat media source')) === null
    } catch (error) {
      console.debug('[abele] Could not confirm missing media source', path, error)
      return false
    }
  }

  async read(file: TFile): Promise<MediaSourceRead> {
    try {
      // The display pager can omit or summarize records, so it cannot prove media is unused.
      requireSmallChat(file)
    } catch (error) {
      console.debug('[abele] Media source exceeds read policy', file.path, error)
      this.blocked.add(file.path)
      return { kind: 'blocked' }
    }
    const read = () => boundedNativeRead(this.app.vault.read(file), 'read media source')
    try {
      return { kind: 'text', text: await read() }
    } catch (error) {
      console.debug('[abele] Retrying media source', file.path, error)
    }
    const metadata =
      file.extension.toLowerCase() === 'md' ? this.app.metadataCache.getFileCache(file) : null
    await pause(40)
    try {
      return { kind: 'text', text: await read() }
    } catch (error) {
      console.debug('[abele] Could not read media source', file.path, error)
      const { files, folders } = await this.list(parentOf(file.path))
      const path = file.path.normalize('NFC')
      if (
        isMissingFile(error) &&
        !files.has(path) &&
        !folders.has(path) &&
        (await this.absent(file.path))
      ) {
        this.missing.add(file.path)
        // A handful of stale index entries is plausible. A fifth in the same pass
        // is enough to distrust the mount, even when its root still lists something.
        if (this.missing.size > 4) {
          throw new MediaScanBlocked(t('screens.unusedMedia.manyMissing'))
        }
        return { kind: 'missing', metadata }
      }
      if (metadata) {
        return { kind: 'cached', metadata }
      }
      this.blocked.add(file.path)
      return { kind: 'blocked' }
    }
  }

  finish(): void {
    if (this.blocked.size) {
      throw new MediaScanBlocked(
        t('screens.unusedMedia.unreadable', { count: this.blocked.size }) +
          '\n' +
          [...this.blocked].sort().join('\n')
      )
    }
  }
}

/** Remains usable when the indexed note has disappeared or cannot be opened. */
export function cachedMediaReferences(
  app: App,
  file: TFile,
  links: boolean,
  cache = app.metadataCache.getFileCache(file)
): Set<string> {
  const paths = new Set<string>()
  if (links) {
    for (const path of Object.keys(app.metadataCache.resolvedLinks[file.path] ?? {}))
      paths.add(path)
    for (const reference of [...(cache?.links ?? []), ...(cache?.embeds ?? [])]) {
      for (const path of resolveMediaTargets(app, reference.link, file.path)) paths.add(path)
    }
  }
  collectStrings(cache?.frontmatter, (value) => {
    for (const path of referencesInString(app, value, file.path)) paths.add(path)
  })
  return paths
}

export function resolveMediaTarget(app: App, target: string, source: string): string | null {
  const paths = resolveMediaTargets(app, target, source)
  return paths.length === 1 ? paths[0] : null
}

function resolveMediaTargets(app: App, target: string, source: string): string[] {
  target = target.trim().replace(/^<|>$/g, '').split('#')[0]
  if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return []
  try {
    target = decodeURIComponent(target)
  } catch {
    /* A literal percent in a vault name. */
  }
  target = target.replace(/\\([ ()])/g, '$1')
  const resolved = app.metadataCache.getFirstLinkpathDest(target, source)
  if (resolved) return [resolved.path]
  // Obsidian resolves extensionless notes, but not extensionless attachments. Preserve the
  // cleanup tool's support for those links without overriding a real note of the same name.
  // Multiple possible extensions count as used, but cannot be safely rewritten.
  if (target.length < 500 && !/[\r\n[\]<>]/.test(target)) {
    const candidates = MEDIA_EXTENSIONS.flatMap((ext) => {
      const file = app.metadataCache.getFirstLinkpathDest(`${target}.${ext}`, source)
      return file ? [file.path] : []
    })
    if (candidates.length) return [...new Set(candidates)]
  }
  return [target]
}

/** What each unchanged source refers to, for checking again and again during one deletion. */
export class MediaReferenceCache {
  private files = new Set<string>()
  private readonly sources = new Map<string, SourceReferences & { mtime: number; size: number }>()

  /**
   * Trashing a file nothing refers to changes no link. Any other change in the list of files,
   * a new path or a lost target, can lead the same links elsewhere: then all is read again.
   */
  update(files: TFile[]): void {
    const now = new Set(files.map((file) => file.path))
    const lost = [...this.files].filter((path) => !now.has(path))
    const moved =
      [...now].some((path) => !this.files.has(path)) ||
      (lost.length > 0 &&
        [...this.sources.values()].some(({ paths }) => {
          for (const path of paths) if (!now.has(path)) return true
          return false
        }))
    if (moved) this.sources.clear()
    this.files = now
  }

  get(file: TFile): SourceReferences | null {
    const known = this.sources.get(file.path)
    return known?.mtime === file.stat.mtime && known.size === file.stat.size ? known : null
  }

  /** `stat` is the one from before the reading, so a write during it is noticed. */
  set(path: string, stat: { mtime: number; size: number }, found: SourceReferences): void {
    const existing = new Set([...found.paths].filter((target) => this.files.has(target)))
    this.sources.set(path, { ...stat, paths: existing, incomplete: found.incomplete })
  }
}

export interface MediaScanReport {
  incomplete: Set<string>
  missing: Set<string>
  progress?: (done: number, total: number) => void
}

export async function collectMediaReferences(
  app: App,
  cache?: MediaReferenceCache,
  report?: MediaScanReport
): Promise<Set<string>> {
  const referenced = new Set<string>()
  const resolvedLinks = Object.entries(app.metadataCache.resolvedLinks)
  const files = app.vault.getFiles()
  const sources = files.filter(isMediaReferenceSource)
  const reader = new MediaSourceReader(app, files)
  await reader.checkRoot()
  const brokenMedia = new BrokenMediaReferences(files)
  cache?.update(files)
  const checkedFolders = new Map<string, boolean>()
  const missingStructured = new Set<string>()
  let started = performance.now()
  let scanned = 0
  report?.progress?.(0, sources.length)
  // Read ahead only on the initial scan. Deletion passes validate each folder before
  // reusing its cached reads, and parse work is always serial.
  const batchSize = cache ? 1 : 4
  for (let start = 0; start < sources.length; start += batchSize) {
    const batch = await Promise.allSettled(
      sources.slice(start, start + batchSize).map(async (file) => {
        const parent = parentOf(file.path)
        const canReuse = parent ? checkedFolders.get(parent) : reader.hasRootFile(file)
        const known = canReuse ? cache?.get(file) : undefined
        const { mtime, size } = file.stat
        const read = known ? undefined : await reader.read(file)
        if (cache && parent && !checkedFolders.has(parent)) {
          checkedFolders.set(parent, read?.kind === 'text')
        }
        return { file, known, read, mtime, size }
      })
    )
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason
      const { file, known, read, mtime, size } = result.value
      const markdown = file.extension.toLowerCase() === 'md'
      let found = known
      if (read?.kind === 'text') {
        found = await mediaReferencesInText(app, read.text, file, brokenMedia)
        cache?.set(file.path, { mtime, size }, found)
      }
      if (read?.kind === 'missing') {
        report?.missing.add(file.path)
        if (!markdown) missingStructured.add(file.path)
      }
      if (found?.incomplete || read?.kind === 'cached') report?.incomplete.add(file.path)
      for (const path of found?.paths ?? []) referenced.add(path)
      if (markdown) {
        const degraded = read?.kind === 'cached' || read?.kind === 'missing'
        const metadata = degraded ? read.metadata : undefined
        for (const path of cachedMediaReferences(app, file, degraded, metadata))
          referenced.add(path)
      }
      scanned++
      if (scanned % 32 === 0 || scanned === sources.length) {
        report?.progress?.(scanned, sources.length)
      }
      if (scanned % 32 === 0 && performance.now() - started > 8) {
        await pause(0)
        started = performance.now()
      }
    }
  }
  reader.finish()
  await reader.checkRoot()
  for (const [source, links] of resolvedLinks) {
    if (!missingStructured.has(source)) {
      for (const path of Object.keys(links)) referenced.add(path)
    }
  }
  return referenced
}

export async function mediaReferencesInText(
  app: App,
  text: string,
  file: TFile,
  brokenMedia: BrokenMediaReferences
): Promise<SourceReferences> {
  const paths = new Set<string>()
  const ext = file.extension.toLowerCase()
  let incomplete = false
  const parse = <T>(read: () => T): T | undefined => {
    try {
      return read()
    } catch {
      incomplete = true
    }
  }
  const add = (s: string, source = file.path) => {
    for (const path of referencesInString(app, s, source)) paths.add(path)
  }
  if (ext === 'abcomment') {
    const thread = parse(() => decodeThread(text, file.basename))
    // Comment bodies are rendered relative to the anchored note.
    if (thread) for (const entry of thread.entries) add(entry.body, thread.anchor.note)
  } else if (['base', 'yaml', 'yml'].includes(ext)) {
    collectStrings(
      parse(() => parseYaml(text)),
      add
    )
  } else if (STRUCTURED.has(ext)) {
    const value = parse(() => JSON.parse(text) as unknown)
    if (!incomplete) {
      collectStrings(value, add)
    } else {
      // Parse complete log records even if a different line was damaged.
      incomplete = false
      for (const line of text.split(/\r?\n/)) {
        if (line.trim())
          collectStrings(
            parse(() => JSON.parse(line)),
            add
          )
      }
    }
  } else {
    add(text)
    if (ext === 'md') {
      const opening = /^\uFEFF?---[ \t]*\r?\n/.exec(text)
      if (opening) {
        const rest = text.slice(opening[0].length)
        const closing = /^---[ \t]*\r?$/m.exec(rest)
        if (closing)
          collectStrings(
            parse(() => parseYaml(rest.slice(0, closing.index))),
            add
          )
      }
    }
  }
  if (incomplete) {
    if (STRUCTURED.has(ext)) add(text)
    await brokenMedia.addMatches(text, paths)
  }
  return { paths, incomplete }
}

function collectStrings(value: unknown, add: (s: string) => void): void {
  if (typeof value === 'string') {
    add(value)
    return
  }
  if (!value || typeof value !== 'object') return
  const pending = [value]
  const visited = new WeakSet<object>()
  while (pending.length) {
    const next = pending.pop()
    if (typeof next === 'string') add(next)
    else if (next && typeof next === 'object' && !visited.has(next)) {
      visited.add(next)
      for (const child of Object.values(next)) pending.push(child)
    }
  }
}

function referencesInString(app: App, value: string, source: string): Set<string> {
  const paths = new Set<string>()
  const add = (target: string) => {
    for (const path of resolveMediaTargets(app, target, source)) paths.add(path)
  }
  add(value)
  for (const m of value.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) add(m[1])
  for (const { start, end } of markdownLinkTargets(value)) add(value.slice(start, end))
  for (const m of value.matchAll(/(?:src|poster|href)\s*=\s*["']([^"']+)["']/gi)) add(m[1])
  return paths
}
