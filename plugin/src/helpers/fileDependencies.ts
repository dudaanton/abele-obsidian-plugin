import type { App } from 'obsidian'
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

/**
 * Adds everything a note's text embeds to `files`, through the notes it embeds and theirs, each
 * read once. Answers with the state of it all, which differs when any of it has changed.
 */
export async function followEmbeds(
  app: App,
  text: string,
  sourcePath: string,
  files: FileDependencies
): Promise<string> {
  const state: string[] = []
  const visited = new Set<string>()
  const follow = async (body: string, source: string): Promise<void> => {
    const notes = embeddedLinks(body).flatMap((link) => {
      files.addLink(link)
      const file = app.metadataCache.getFirstLinkpathDest(link, source)
      state.push(`${file?.path ?? ''}:${file?.stat?.mtime ?? 0}`)
      if (!file) return []
      files.addPath(file.path)
      return file.extension === 'md' ? [file] : []
    })
    for (const note of notes) {
      if (visited.has(note.path)) continue
      visited.add(note.path)
      // A note that cannot be read embeds nothing; its own change still counts.
      const inner = await vaultDisk(app.vault)
        .read(note.path)
        .catch(() => '')
      await follow(inner, note.path)
    }
  }
  await follow(text, sourcePath)
  return state.join('|')
}
