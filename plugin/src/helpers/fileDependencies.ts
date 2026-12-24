import type { App, TFile } from 'obsidian'
import { vaultDisk } from '@/sync/vaultPathLinks'

/**
 * The files something drawn was made from, so that a change elsewhere in the vault leaves it be.
 *
 * Links are kept by name as well as by the file they reached: one that found nothing yet, or
 * that a nearer file of the same name would now win, is answered when that file appears.
 */
export class FileDependencies {
  private readonly paths = new Set<string>()
  private readonly names = new Set<string>()

  addPath(path: string): void {
    this.paths.add(path)
  }

  addLink(link: string): void {
    const name = nameOf(link.split('#')[0])
    if (name) this.names.add(name)
  }

  /** Whether an event about the file at `path`, once at `oldPath`, concerns the drawn thing. */
  concerns(path: string, oldPath?: string): boolean {
    return (
      this.paths.has(path) ||
      (oldPath !== undefined && this.paths.has(oldPath)) ||
      [path, oldPath ?? ''].some((p) => {
        const name = nameOf(p)
        return this.names.has(name) || this.names.has(name.replace(/\.[^.]+$/, ''))
      })
    )
  }
}

const nameOf = (path: string) => (path.split('/').at(-1) ?? '').trim().normalize().toLowerCase()

/** `![](…)` up to its closing bracket: a name or a title may hold a pair of its own. */
const MARKDOWN_EMBED = /!\[[^\]]*\]\(\s*(<[^<>\n]*>|(?:[^()\n]|\([^()\n]*\))+)/g

/** What a note's text embeds from the vault, as written: `![[…]]` and `![](…)`. */
export function embeddedLinks(text: string): string[] {
  // Inside a table the pipe before a size is escaped, and the backslash is not part of the name.
  const links = [...text.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) =>
    m[1].replace(/\\$/, '')
  )
  for (const match of text.matchAll(MARKDOWN_EMBED)) {
    const path = match[1].startsWith('<')
      ? match[1].replace(/^<|>$/g, '')
      : match[1].replace(/\s+["'(].*$/, '')
    if (/^[a-z]+:/i.test(path)) continue
    try {
      links.push(decodeURIComponent(path))
    } catch {
      links.push(path)
    }
  }
  return links.map((link) => link.split('#')[0].trim()).filter(Boolean)
}

/** What notes embed, by path, with the version of the note it was read from. */
export type EmbedCache = Map<string, { mtime: number; size: number; links: Promise<string[]> }>

/** What a note embeds, read again only when the note has changed; a failed read is not kept. */
function linksOf(app: App, note: TFile, cache: EmbedCache): Promise<string[]> {
  const { mtime, size } = note.stat
  const known = cache.get(note.path)
  if (known && known.mtime === mtime && known.size === size) return known.links
  // Kept while it is being read too, so that readings that overlap share it.
  const entry = {
    mtime,
    size,
    links: vaultDisk(app.vault)
      .read(note.path)
      .then(embeddedLinks)
      .catch((): string[] => {
        // A note that cannot be read embeds nothing; its own change still counts.
        if (cache.get(note.path) === entry) cache.delete(note.path)
        return []
      }),
  }
  cache.set(note.path, entry)
  return entry.links
}

/**
 * Adds everything a note's text embeds to `files`, through the notes it embeds and theirs, each
 * read once, those of one level side by side. Answers with the state of it all, which differs
 * when any of it has changed.
 */
export async function followEmbeds(
  app: App,
  text: string,
  sourcePath: string,
  files: FileDependencies,
  cache: EmbedCache
): Promise<string> {
  const state: string[] = []
  const visited = new Set<string>()
  let level = [{ links: embeddedLinks(text), source: sourcePath }]
  while (level.length) {
    const notes: TFile[] = []
    for (const { links, source } of level)
      for (const link of links) {
        files.addLink(link)
        const file = app.metadataCache.getFirstLinkpathDest(link, source)
        state.push(`${file?.path ?? ''}:${file?.stat?.mtime ?? 0}`)
        if (!file) continue
        files.addPath(file.path)
        if (file.extension !== 'md' || visited.has(file.path)) continue
        visited.add(file.path)
        notes.push(file)
      }
    level = await Promise.all(
      notes.map(async (note) => ({ links: await linksOf(app, note, cache), source: note.path }))
    )
  }
  return state.join('|')
}
