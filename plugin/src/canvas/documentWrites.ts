/**
 * When the editor's unwritten work goes to the file, and what a failed write leaves behind: the
 * batching scheduler, the document whose last write failed, and the hook through which anyone
 * else reading or writing the file waits for the local changes first.
 */
import { CanvasSessionError } from './core/session'
import { CanvasWriteScheduler, type CanvasWriteSchedule } from './core/writeScheduler'
import type { CanvasEditorDocument } from './Editor'

export interface CanvasDocumentWritesPorts {
  document(): CanvasEditorDocument | null
  /** Writes the document's unwritten human work to its file. */
  publish(document: CanvasEditorDocument): Promise<unknown>
  /** Makes the text typed so far in this document a step of its own, so a flush takes it too. */
  settleText(document: CanvasEditorDocument): void
  fail(error: unknown): void
  refresh(): void
}

export class CanvasDocumentWrites {
  private readonly scheduler: CanvasWriteScheduler<CanvasEditorDocument>
  /** The last batched write failed with the work still in memory; Retry and Discard show. */
  private writeFailed: CanvasEditorDocument | null = null
  private flushHook: { document: CanvasEditorDocument; flush(): Promise<boolean> } | null = null

  constructor(
    el: HTMLElement,
    private readonly ports: CanvasDocumentWritesPorts,
    schedule?: CanvasWriteSchedule
  ) {
    this.scheduler = new CanvasWriteScheduler<CanvasEditorDocument>(
      {
        pending: (document) => this.writable(document),
        write: (document) => {
          console.debug('[abele] canvas: writing batched changes', {
            steps: document.session.pendingSteps,
          })
          return this.ports.publish(document)
        },
        failed: (document, error) => {
          // A local edit begun while the write was being prepared only postpones it.
          if (
            error instanceof CanvasSessionError &&
            (error.code === 'busy' || error.code === 'stale') &&
            !document.session.conflict &&
            !document.session.publicationOutcome
          ) {
            this.scheduler.changed(document)
            return
          }
          // One failure is told once; later attempts that fail the same way stay quiet.
          const repeated = this.writeFailed === document
          this.writeFailed = document
          if (!repeated) this.ports.fail(error)
          // The views were redrawn before the failure reached here; their status says it now.
          if (document.notify) document.notify()
          else this.ports.refresh()
        },
      },
      {
        set: (run, ms) => el.ownerDocument.defaultView.setTimeout(run, ms),
        clear: (id) => el.ownerDocument.defaultView.clearTimeout(id),
      },
      schedule
    )
  }
  /** Unwritten human work the scheduler may write now. */
  writable(document: CanvasEditorDocument): boolean {
    const session = document.session
    // A gesture still in progress is left out of the write and goes with the next one.
    return (
      session.dirty &&
      (session.pendingSteps > 0 || !session.draft?.active) &&
      !session.writing &&
      !session.conflict &&
      !session.publicationOutcome &&
      !document.recovery &&
      !document.error &&
      !document.state.native &&
      !document.state.conflict &&
      document.draftPath === document.file.path
    )
  }
  /** Unwritten work is normal; it is only shown as retained when it cannot simply be written. */
  retained(document: CanvasEditorDocument | null): boolean {
    const session = document?.session
    return (
      !!session?.dirty &&
      (this.writeFailed === document ||
        !!session.conflict ||
        !!document.recovery ||
        !!session.publicationOutcome ||
        document.draftPath !== document.file.path)
    )
  }
  /** A local change was made: show it now, write it later. */
  changed(document: CanvasEditorDocument): void {
    if (this.writeFailed === document && !document.session.dirty) this.writeFailed = null
    this.scheduler.changed(document)
    this.ports.refresh()
  }
  /** The last write of this document failed and its work waits for Retry or Discard. */
  get failing(): boolean {
    return !!this.writeFailed && this.writeFailed === this.ports.document()
  }
  /** Writes all unwritten work now; false when some is still only in memory. */
  async flush(): Promise<boolean> {
    const document = this.ports.document()
    if (!document) return true
    const ok = await this.scheduler.flush(document)
    if (ok) this.settled(document)
    this.ports.refresh()
    return ok
  }
  /** Writes this document's work on the way out of the editor, with nothing redrawn after it. */
  leave(document: CanvasEditorDocument): Promise<boolean> {
    return this.scheduler.flush(document)
  }
  /** The work whose write failed is written or gone. */
  settled(document: CanvasEditorDocument): void {
    if (this.writeFailed === document) this.writeFailed = null
  }
  /** Stands between this document and anyone else who reads or writes its file. */
  adopt(document: CanvasEditorDocument | null): void {
    if (!document || this.flushHook?.document === document) return
    // The store writes this document's unwritten work before anyone else reads or writes it.
    if (this.flushHook && this.flushHook.document.writes === this.flushHook)
      this.flushHook.document.writes = null
    this.flushHook = {
      document,
      flush: () => {
        // A reader or a closing tab gets the text typed so far, too.
        this.ports.settleText(document)
        return this.scheduler.flush(document)
      },
    }
    document.writes = this.flushHook
    // Work left unwritten by an earlier tab is written like a new change.
    if (this.writable(document)) this.scheduler.changed(document)
  }
  /** Stop timers; a write already started still finishes. */
  dispose(): void {
    this.scheduler.dispose()
  }
}
