import { requireSmallChat } from '@/ai/chatReadPolicy'
import type { App, TFile } from 'obsidian'
import { parseYaml } from 'obsidian'
import { markdownLinkTargets } from './markdownLinkTargets'
import { SCAN_MEDIA_EXTENSIONS as MEDIA_EXTENSIONS } from '@/media/extensions'
import { decodeThread } from '@/comments/model'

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
  private readonly sources = new Map<string, { mtime: number; size: number; paths: string[] }>()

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
        [...this.sources.values()].some(({ paths }) => paths.some((path) => !now.has(path))))
    if (moved) this.sources.clear()
    this.files = now
  }

  get(file: TFile): string[] | null {
    const known = this.sources.get(file.path)
    return known?.mtime === file.stat.mtime && known.size === file.stat.size ? known.paths : null
  }

  /** `stat` is the one from before the reading, so a write during it is noticed. */
  set(path: string, stat: { mtime: number; size: number }, paths: Set<string>): void {
    const existing = [...paths].filter((target) => this.files.has(target))
    this.sources.set(path, { ...stat, paths: existing })
  }
}

/**
 * Conservative reference collection for destructive media operations. A read/parse error is
 * deliberately fatal: an unreadable chat is not evidence that its attachments are unused.
 * Keep historical log records too, since they can still be recovered from the chat.
 */
export async function collectMediaReferences(
  app: App,
  cache?: MediaReferenceCache
): Promise<Set<string>> {
  const referenced = new Set<string>()
  for (const links of Object.values(app.metadataCache.resolvedLinks)) {
    for (const path of Object.keys(links)) referenced.add(path)
  }
  const files = app.vault.getFiles()
  cache?.update(files)
  for (const file of files) {
    const ext = file.extension.toLowerCase()
    if (ext !== 'md' && ext !== 'svg' && !STRUCTURED.has(ext)) continue
    requireSmallChat(file)
    let paths: Iterable<string> | null = cache?.get(file) ?? null
    if (!paths) {
      const { mtime, size } = file.stat
      const text = await app.vault.read(file)
      const found = mediaReferencesInText(app, text, file.path, STRUCTURED.has(ext))
      cache?.set(file.path, { mtime, size }, found)
      paths = found
    }
    for (const path of paths) referenced.add(path)
    if (ext === 'md') {
      // Preserve support for properties represented by Obsidian's cache as nested values.
      collectStrings(app.metadataCache.getFileCache(file)?.frontmatter, (s) => {
        for (const path of referencesInString(app, s, file.path)) referenced.add(path)
      })
    }
  }
  return referenced
}

export function mediaReferencesInText(
  app: App,
  text: string,
  source: string,
  structured = false
): Set<string> {
  const paths = new Set<string>()
  if (structured && source.toLowerCase().endsWith('.abcomment')) {
    const id = source.split('/').pop()!.slice(0, -'.abcomment'.length)
    const thread = decodeThread(text, id)
    // The dialog renders bodies relative to the anchored note, not the system file.
    for (const entry of thread.entries) {
      for (const path of referencesInString(app, entry.body, thread.anchor.note)) paths.add(path)
    }
    return paths
  }
  const add = (s: string) => {
    for (const path of referencesInString(app, s, source)) paths.add(path)
  }
  if (structured) {
    const ext = source.split('.').pop().toLowerCase()
    if (['base', 'yaml', 'yml'].includes(ext)) collectStrings(parseYaml(text), add)
    else {
      let value: unknown
      try {
        value = JSON.parse(text)
      } catch {
        // Append-only chats and other JSON logs contain one complete object per line.
        value = text
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line))
      }
      collectStrings(value, add)
    }
  } else {
    add(text)
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
    if (frontmatter) collectStrings(parseYaml(frontmatter[1]), add)
  }
  return paths
}

function collectStrings(value: unknown, add: (s: string) => void): void {
  if (typeof value === 'string') add(value)
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, add))
  else if (value && typeof value === 'object')
    Object.values(value).forEach((v) => collectStrings(v, add))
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
