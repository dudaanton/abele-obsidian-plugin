/** One file moved, from the first path to the second. */
export type PathRename = readonly [from: string, to: string]

/** Where a path has got to after these renames, in the order they happened. */
export function movedPath(path: string, renames: readonly PathRename[]): string {
  for (const [from, to] of renames) if (path === from) path = to
  return path
}

/** The paths that were left. What names none of them has nothing to follow. */
export function leftPaths(renames: readonly PathRename[]): Set<string> {
  return new Set(renames.map(([from]) => from))
}

const isNote = (path: string) => /\.md$/i.test(path)

/** A card is always a note: a chat given its title, or any other file, moves none. */
const movesCard = ([from, to]: PathRename) => isNote(from) && isNote(to)

interface RenameSteps {
  /** The comments and links of the chats: a few files, or none. */
  records(renames: readonly PathRename[]): Promise<void>
  /** The cards bound to words in a chat. Any chat may hold one, so every chat is read. */
  bindings(renames: readonly PathRename[], stopped: () => boolean): Promise<void>
}

interface RenameStore {
  load(): unknown
  save(renames: PathRename[] | null): void
}

const SAVE_DELAY_MS = 500

/**
 * Brings the chats after renamed files, a whole folder's in one pass.
 *
 * Renames that arrive while a pass is running wait together for the next one. The unfinished ones
 * are kept on the device, so what a quit cut short is caught up at the next start.
 */
export class NoteRenames {
  private waiting: PathRename[] = []
  private recording: PathRename[] = []
  private unbound: PathRename[] = []
  private binding: PathRename[] = []
  private recordsRunning = false
  private bindingsRunning = false
  private stopped = false
  private stored = false
  private timer?: number

  constructor(
    private readonly steps: RenameSteps,
    private readonly store: RenameStore,
    private readonly failed: (error: unknown) => void
  ) {}

  follow(from: string, to: string): void {
    if (this.stopped) return
    this.waiting.push([from, to])
    this.saveSoon()
    if (this.recordsRunning) return
    this.recordsRunning = true
    // The other files of a moved folder are told of in the same breath.
    queueMicrotask(() => void this.runRecords())
  }

  /** What the last session did not finish. A path taken by another file since is left alone. */
  resume(exists: (path: string) => boolean): void {
    const saved = this.store.load()
    if (!Array.isArray(saved)) return
    this.stored = true
    const renames = saved.filter(
      (entry): entry is PathRename =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        entry.every((path) => typeof path === 'string' && !!path)
    )
    const left = renames.filter(
      ([from, to], index) => !exists(from) && exists(movedPath(to, renames.slice(index + 1)))
    )
    console.debug('[Abele] Catching up with renames', left.length, 'of', saved.length)
    for (const [from, to] of left) this.follow(from, to)
    this.saveSoon()
  }

  /** Writes down what is left at once: the app may be closing. */
  flush(): void {
    window.clearTimeout(this.timer)
    this.timer = undefined
    if (this.stopped) return
    const left = [...this.binding, ...this.unbound, ...this.recording, ...this.waiting]
    if (!left.length && !this.stored) return
    try {
      this.store.save(left.length ? left : null)
      this.stored = left.length > 0
    } catch (error) {
      console.debug('[Abele] Could not keep the unfinished renames', left.length, error)
    }
  }

  stop(): void {
    this.flush()
    this.stopped = true
  }

  private saveSoon(): void {
    if (this.stopped) return
    this.timer ??= window.setTimeout(() => this.flush(), SAVE_DELAY_MS)
  }

  private async runRecords(): Promise<void> {
    while (this.waiting.length && !this.stopped) {
      this.recording = this.waiting
      this.waiting = []
      await this.steps.records(this.recording).catch(this.failed)
      // One chat that could not follow leaves the cards of the others to be brought over.
      this.unbound = this.unbound.concat(this.recording.filter(movesCard))
      this.recording = []
      if (!this.unbound.length) this.saveSoon()
      else if (!this.bindingsRunning) void this.runBindings()
    }
    this.recordsRunning = false
  }

  private async runBindings(): Promise<void> {
    this.bindingsRunning = true
    while (this.unbound.length && !this.stopped) {
      this.binding = this.unbound
      this.unbound = []
      await this.steps.bindings(this.binding, () => this.stopped).catch(this.failed)
      this.binding = []
      this.saveSoon()
    }
    this.bindingsRunning = false
  }
}
