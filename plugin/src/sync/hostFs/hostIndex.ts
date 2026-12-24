import type { App } from 'obsidian'

const STARTUP_INDEX_POLL_MS = 50

export interface HostIndexHost {
  /** Only a connection that trusts index identities waits; others read the disk meanwhile. */
  readonly waits: boolean
  /** The current engine run's cancellation. */
  runSignal(): AbortSignal | undefined
  /** The connection's own cancellation, for work no run owns. */
  waitSignal(): AbortSignal | undefined
  onWait(waiting: boolean): void
  assertReady(): void
}

/** Whether Obsidian's own file index can be believed yet, and waiting until it can. */
export class HostIndex {
  /** Set once the index was seen unready; it stays distrusted until a new pass clears this. */
  fallback = false
  /** The first wait finished: startup indexing is over for good. */
  settled = false
  private layoutReady = false
  private waiters = 0

  constructor(
    private readonly app: App,
    private readonly host: HostIndexHost
  ) {
    this.app.workspace?.onLayoutReady?.(() => {
      this.layoutReady = true
    })
    this.ready()
  }

  /** A dirty host index cannot authorize a startup scan. Let the host finish indexing. */
  async wait(signal?: AbortSignal): Promise<void> {
    if (!this.host.waits) return
    const runSignal = this.host.runSignal()
    const cancellation =
      signal ??
      (runSignal?.aborted
        ? (this.host.waitSignal() ?? runSignal)
        : (runSignal ?? this.host.waitSignal()))
    const cache = this.app.metadataCache as typeof this.app.metadataCache & {
      initialized?: boolean
      isCacheClean?: () => boolean
    }
    const ready = () => {
      try {
        return (
          (this.app.workspace?.layoutReady ?? this.layoutReady) === true &&
          cache.initialized !== false &&
          cache.isCacheClean?.() === true
        )
      } catch {
        return false
      }
    }
    cancellation?.throwIfAborted()
    if (ready()) {
      this.settled = true
      return
    }
    if (this.waiters++ === 0) this.host.onWait(true)
    try {
      while (!ready()) {
        if (cancellation) cancellation.throwIfAborted()
        else this.host.assertReady()
        await new Promise<void>((resolve) => window.setTimeout(resolve, STARTUP_INDEX_POLL_MS))
      }
      cancellation?.throwIfAborted()
      this.settled = true
    } finally {
      if (--this.waiters === 0) this.host.onWait(false)
    }
  }

  ready(): boolean {
    const cache = this.app.metadataCache as typeof this.app.metadataCache & {
      initialized?: boolean
      isCacheClean?: () => boolean
    }
    if (
      (this.app.workspace?.layoutReady ?? this.layoutReady) !== true ||
      cache?.initialized === false
    )
      this.fallback = true
    try {
      const clean = cache?.isCacheClean?.()
      if (clean !== true) this.fallback = true
      return !this.fallback
    } catch {
      this.fallback = true
      return false
    }
  }
}
