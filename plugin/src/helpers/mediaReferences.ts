import { requireSmallChat } from '@/ai/chatReadPolicy'
import type { App, TFile } from 'obsidian'
import { parseYaml } from 'obsidian'
import { markdownLinkTargets } from './markdownLinkTargets'
import { SCAN_MEDIA_EXTENSIONS as MEDIA_EXTENSIONS } from '@/media/extensions'
import { decodeThread } from '@/comments/model'
import { errorWords } from '@/i18n/saidWords'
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

export async function readMediaReferenceSource(app: App, file: TFile): Promise<string> {
  try {
    requireSmallChat(file)
    return await app.vault.read(file)
  } catch (error) {
    throw new Error(`${file.path}: ${errorWords(error)}`, { cause: error })
  }
}

interface SourceReferences {
  paths: Set<string>
  incomplete: boolean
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

/**
 * A failed read blocks destructive operations. A failed parse keeps every media mention.
 * Keep historical log records too, since they can still be recovered from the chat.
 */
export async function collectMediaReferences(
  app: App,
  cache?: MediaReferenceCache,
  incompleteSources?: Set<string>
): Promise<Set<string>> {
  const referenced = new Set<string>()
  for (const links of Object.values(app.metadataCache.resolvedLinks)) {
    for (const path of Object.keys(links)) referenced.add(path)
  }
  const files = app.vault.getFiles()
  const brokenMedia = new BrokenMediaReferences(files)
  cache?.update(files)
  let started = performance.now()
  let scanned = 0
  for (const file of files) {
    if (!isMediaReferenceSource(file)) continue
    let found = cache?.get(file)
    if (!found) {
      const { mtime, size } = file.stat
      const text = await readMediaReferenceSource(app, file)
      found = await mediaReferencesInText(app, text, file, brokenMedia)
      cache?.set(file.path, { mtime, size }, found)
    }
    if (found.incomplete) incompleteSources?.add(file.path)
    for (const path of found.paths) referenced.add(path)
    if (file.extension.toLowerCase() === 'md') {
      // Preserve support for properties represented by Obsidian's cache as nested values.
      collectStrings(app.metadataCache.getFileCache(file)?.frontmatter, (s) => {
        for (const path of referencesInString(app, s, file.path)) referenced.add(path)
      })
    }
    if (++scanned % 128 === 0 && performance.now() - started > 8) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
      started = performance.now()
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
      incomplete = ext !== 'jsonl' && ext !== 'abchat'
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
