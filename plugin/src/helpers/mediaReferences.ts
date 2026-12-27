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
  | {
      kind: 'missing' | 'cached'
      metadata: CachedMetadata | null
      resolved?: Record<string, number>
    }
  | { kind: 'blocked' }

type FolderListing = { files: Set<string>; folders: Set<string> }
type FolderEvidence = FolderListing | 'gone' | null
const MEDIA_READ_BATCH_SIZE = 4
const MEDIA_READ_DEADLINE_MS = 120_000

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
  private readonly missingWithoutCache = new Set<string>()
  private readonly blocked = new Set<string>()
  private readonly folders = new Map<string, Promise<FolderEvidence>>()
  private rootEntries = new Set<string>()

  constructor(
    private readonly app: App,
    private readonly files: readonly TFile[]
  ) {
    this.disk = vaultDisk(app.vault)
  }

  private async list(path: string): Promise<FolderListing | null> {
    try {
      const { files, folders } = await boundedNativeRead(this.disk.list(path), 'list media storage')
      return {
        files: new Set(files.map((name) => name.normalize('NFC'))),
        folders: new Set(folders.map((name) => name.normalize('NFC'))),
      }
    } catch (error) {
      console.debug('[abele] Could not verify media storage', path, error)
      return null
    }
  }

  async checkRoot(): Promise<void> {
    // Health probes are fresh. Missing-file evidence is first listed after a failed read.
    const root = await this.list('')
    if (
      !root ||
      (!root.files.size && !root.folders.size) ||
      (this.files.length &&
        !this.files.some((file) => {
          const [top, nested] = file.path.normalize('NFC').split('/', 2)
          return nested === undefined ? root.files.has(top) : root.folders.has(top)
        }))
    ) {
      throw new MediaScanBlocked(t('screens.unusedMedia.rootUnavailable'))
    }
    this.rootEntries = root.files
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

  private folderEvidence(path: string): Promise<FolderEvidence> {
    const key = path.normalize('NFC')
    let evidence = this.folders.get(key)
    if (!evidence) {
      evidence = this.inspectFolder(path)
      this.folders.set(key, evidence)
    }
    return evidence
  }

  private async inspectFolder(path: string): Promise<FolderEvidence> {
    const listing = await this.list(path)
    if (listing && (listing.files.size || listing.folders.size)) return listing
    if (!path) return null

    // A blank listing can be a mount failure. Verify that a live ancestor
    // still sees the folder, or prove that the entire subtree disappeared.
    const parent = await this.folderEvidence(parentOf(path))
    if (!parent || parent === 'gone') return parent
    const name = path.normalize('NFC')
    if (parent.folders.has(name)) return listing
    return !parent.files.has(name) && (await this.absent(path)) ? 'gone' : null
  }

  async readBatch(files: readonly TFile[]): Promise<Map<TFile, MediaSourceRead>> {
    let retryPause: Promise<void> | undefined
    const batch = await Promise.allSettled(
      files.map(
        async (file) => [file, await this.read(file, () => (retryPause ??= pause(40)))] as const
      )
    )
    return new Map(
      batch.map((result) => {
        if (result.status === 'rejected') throw result.reason
        return result.value
      })
    )
  }

  async *readSources(files: readonly TFile[]) {
    for (let start = 0; start < files.length; start += MEDIA_READ_BATCH_SIZE) {
      yield* await this.readBatch(files.slice(start, start + MEDIA_READ_BATCH_SIZE))
    }
  }

  private async read(file: TFile, waitToRetry: () => Promise<void>): Promise<MediaSourceRead> {
    try {
      // The display pager can omit or summarize records, so it cannot prove media is unused.
      requireSmallChat(file)
    } catch (error) {
      console.debug('[abele] Media source exceeds read policy', file.path, error)
      this.blocked.add(file.path)
      return { kind: 'blocked' }
    }
    const markdown = file.extension.toLowerCase() === 'md'
    const path = file.path
    const metadata = markdown ? this.app.metadataCache.getFileCache(file) : null
    const resolved = markdown ? this.app.metadataCache.resolvedLinks[path] : undefined
    // A long chat on a network folder takes far longer than the sync deadline allows.
    const read = () =>
      boundedNativeRead(
        this.app.vault.read(file),
        'read media source',
        undefined,
        undefined,
        false,
        MEDIA_READ_DEADLINE_MS
      )
    try {
      return { kind: 'text', text: await read() }
    } catch (error) {
      console.debug('[abele] Retrying media source', file.path, error)
    }
    await waitToRetry()
    try {
      return { kind: 'text', text: await read() }
    } catch (error) {
      console.debug('[abele] Could not read media source', file.path, error)
      if (isMissingFile(error)) {
        const path = file.path
        const parent = await this.folderEvidence(parentOf(path))
        const name = path.normalize('NFC')
        if (
          parent === 'gone' ||
          (parent &&
            !parent.files.has(name) &&
            !parent.folders.has(name) &&
            (await this.absent(path)))
        ) {
          if (!metadata && !resolved) this.missingWithoutCache.add(path)
          return { kind: 'missing', metadata, resolved }
        }
        if (resolved) return { kind: 'cached', metadata, resolved }
      }
      if (metadata) {
        return { kind: 'cached', metadata, resolved }
      }
      this.blocked.add(file.path)
      return { kind: 'blocked' }
    }
  }

  finish(): void {
    if (this.missingWithoutCache.size > 20) {
      const structured = this.files.filter(
        (file) => isMediaReferenceSource(file) && file.extension.toLowerCase() !== 'md'
      ).length
      if (this.missingWithoutCache.size * 5 > structured) {
        throw new MediaScanBlocked(t('screens.unusedMedia.manyMissing'))
      }
    }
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
  cache = app.metadataCache.getFileCache(file),
  resolved = app.metadataCache.resolvedLinks[file.path]
): Set<string> {
  const paths = new Set<string>()
  if (links) {
    for (const path of Object.keys(resolved ?? {})) paths.add(path)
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
  // Deletion passes validate each folder before reusing its cached reads.
  // Read in small batches and keep parse work serial.
  const batchSize = MEDIA_READ_BATCH_SIZE
  for (let start = 0; start < sources.length; start += batchSize) {
    const batch = sources.slice(start, start + batchSize).map((file) => {
      const parent = parentOf(file.path)
      const canReuse = parent ? checkedFolders.get(parent) : reader.hasRootFile(file)
      const known = canReuse ? cache?.get(file) : undefined
      const { mtime, size } = file.stat
      return { file, parent, known, mtime, size }
    })
    const reads = await reader.readBatch(
      batch.filter(({ known }) => !known).map(({ file }) => file)
    )
    for (const { file, parent, known, mtime, size } of batch) {
      const read = reads.get(file)
      if (cache && parent && read) {
        checkedFolders.set(parent, read.kind === 'text' && checkedFolders.get(parent) !== false)
      }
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
        const resolved = degraded ? read.resolved : undefined
        for (const path of cachedMediaReferences(app, file, degraded, metadata, resolved))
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
