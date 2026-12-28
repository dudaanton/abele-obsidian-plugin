import type { TFile } from 'obsidian'

export interface SourceReferences {
  paths: Set<string>
  incomplete: boolean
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
