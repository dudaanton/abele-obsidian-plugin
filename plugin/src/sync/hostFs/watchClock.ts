import { withinRoot } from '../connectionPaths'

/** How long watcher coverage alone may stand in for a fresh look, as for a skipped scan. */
const WATCH_PROOF_MS = 300_000
let watchEpochs = 0

/**
 * The watcher's per-path change clock. Unlike an inventory pass it spans engine cycles, so
 * an advisory decision verified once stands until an event names the file or a folder above
 * it. Every epoch starts with watching and ends after WATCH_PROOF_MS.
 */
export class WatchClock {
  /** Running watches. Without one, silence proves nothing. */
  scanWatchers = 0
  /** Moves with every change that can alter what a scan of this connection finds. */
  scanWatchRevision = 0
  private watchEpoch: number | undefined
  private watchEpochAt = 0
  private watchClock = 0
  private watchFloor = 0
  private readonly watchChanges = new Map<string, number>()
  private readonly watchExactChanges = new Map<string, number>()

  constructor(
    private readonly pathKey: (path: string) => string,
    private readonly configDir: () => string
  ) {}

  /** True for the first watch, which starts a new epoch. */
  start(): boolean {
    if (this.scanWatchers++ !== 0) return false
    this.invalidate(true)
    return true
  }
  /** True for the last watch, whose silence ends every proof. */
  stop(): boolean {
    if (--this.scanWatchers) return false
    this.invalidate(true)
    return true
  }
  invalidate(watchGap: boolean): void {
    this.scanWatchRevision++
    if (watchGap) this.watchEpoch = undefined
  }
  /** Whether an event since the epoch began named `key` or a folder above it. */
  named(key: string): boolean {
    if (this.watchExactChanges.has(key)) return true
    for (let parent = key; parent; parent = parent.slice(0, parent.lastIndexOf('/'))) {
      if (this.watchChanges.has(parent)) return true
      if (!parent.includes('/')) break
    }
    return false
  }
  note(path: string, descendants = true): void {
    const key = this.pathKey(path)
    const changes = descendants ? this.watchChanges : this.watchExactChanges
    if (!changes.has(key) && changes.size >= 65536) {
      this.watchChanges.clear()
      this.watchExactChanges.clear()
      this.watchFloor = this.watchClock + 1
    }
    changes.set(key, ++this.watchClock)
  }

  epoch(): number | undefined {
    if (!this.scanWatchers) return undefined
    const now = Date.now()
    if (
      this.watchEpoch === undefined ||
      now < this.watchEpochAt ||
      now - this.watchEpochAt >= WATCH_PROOF_MS
    ) {
      this.watchEpoch = ++watchEpochs
      this.watchEpochAt = now
      this.watchChanges.clear()
      this.watchExactChanges.clear()
      this.watchFloor = ++this.watchClock
    }
    return this.watchEpoch
  }
  /** The change clock of `path` and its folders in the current epoch. The config folder is
   * polled rather than watched, so it has none. */
  revision(path: string): number | undefined {
    if (!this.scanWatchers || this.watchEpoch === undefined) return undefined
    const key = this.pathKey(path)
    if (withinRoot(key, this.pathKey(this.configDir()))) return undefined
    return this.pathRevision(key)
  }
  pathRevision(key: string): number {
    let revision = Math.max(this.watchFloor, this.watchExactChanges.get(key) ?? 0)
    for (let current = key; current; current = current.slice(0, current.lastIndexOf('/'))) {
      revision = Math.max(revision, this.watchChanges.get(current) ?? 0)
      if (!current.includes('/')) break
    }
    return revision
  }
}
