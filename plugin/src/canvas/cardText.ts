/**
 * Writing the words of one text card: the field standing on it, the draft its words go into as
 * they are typed, and the pauses that make them undo steps and write them.
 */
import { CANVAS_TEXT_SCHEDULE, type CanvasWriteSchedule } from './core/writeScheduler'
import type { CanvasOperation } from './core/edit'
import type { CanvasEditorDocument } from './Editor'

export interface CanvasCardTextPorts {
  document(): CanvasEditorDocument | null
  /** When typed card text becomes a step and is written; tests lengthen or shorten it. */
  textSchedule?: CanvasWriteSchedule
  update(document: CanvasEditorDocument, ops: CanvasOperation[]): void
  changed(document: CanvasEditorDocument): void
  flush(): Promise<boolean>
  /** The last write failed and its work waits for the person. */
  writeFailing(): boolean
  /** The editor waits for a picker or a question, or for a stroke's own save. */
  waiting(): boolean
  destroyed(): boolean
  /** Gives the keys back to the canvas. */
  focusCanvas(): void
  fail(error: unknown): void
  refresh(): void
  listen(el: HTMLElement, type: string, fn: EventListener): void
}

export class CanvasCardText {
  private card: string | null = null
  private midWord = false
  private ownedDraft: CanvasEditorDocument | null = null
  private textTimer: number | null = null
  private textFirst: number | null = null

  constructor(
    private readonly text: HTMLTextAreaElement,
    private readonly ports: CanvasCardTextPorts
  ) {
    ports.listen(text, 'compositionstart', () => {
      this.midWord = true
      this.ports.refresh()
    })
    ports.listen(text, 'compositionend', () => {
      this.midWord = false
      this.input()
      this.ports.refresh()
    })
    ports.listen(text, 'input', () => this.input())
    // The field stands on its card, so a press anywhere else leaves it: the card's words are
    // written and editing ends. A field left mid-composition, as a phone's keyboard can be
    // dismissed, has finished it: the words written so far are kept. After a failed write the
    // card stays open with its words and waits for the person's Retry or Discard.
    ports.listen(text, 'blur', () => {
      if (this.composing) {
        this.midWord = false
        this.input()
        this.ports.refresh()
      }
      if (!this.ports.writeFailing()) void this.finish()
    })
    // Esc, or Cmd+Enter, finishes writing on a card, as a tap beside it does.
    ports.listen(text, 'keydown', (event) => {
      const e = event as KeyboardEvent
      if (e.isComposing || this.composing) return
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        e.stopPropagation()
        void this.finish()
          .catch((error) => this.ports.fail(error))
          .finally(() => this.ports.focusCanvas())
      }
    })
  }
  /** The card whose words are being written. */
  get editing(): string | null {
    return this.card
  }
  /** A word is being composed, so its text is not finished yet. */
  get composing(): boolean {
    return this.midWord
  }
  /** The open draft of this document is the card's words. */
  owns(document: CanvasEditorDocument | null): boolean {
    return this.ownedDraft === document
  }
  /** The draft just begun in this document takes the words of the card shown next. */
  own(document: CanvasEditorDocument): void {
    this.ownedDraft = document
  }
  show(id: string, words: string): void {
    this.card = id
    this.text.value = words
    this.ports.refresh()
    this.text.focus()
  }
  /** The field's text goes into the open draft at once; it is written after a pause. */
  private input(): void {
    if (!this.apply()) return
    if (this.composing) return
    const now = Date.now(),
      schedule = this.ports.textSchedule ?? CANVAS_TEXT_SCHEDULE,
      view = this.text.ownerDocument.defaultView
    this.textFirst ??= now
    if (this.textTimer !== null) view.clearTimeout(this.textTimer)
    const delay = Math.max(0, Math.min(schedule.idle, this.textFirst + schedule.max - now))
    this.textTimer = view.setTimeout(() => {
      this.textTimer = null
      void this.save()
    }, delay)
  }
  private apply(): boolean {
    if (!this.editing || !this.ownedDraft || this.ports.document() !== this.ownedDraft) return false
    try {
      this.ports.update(this.ownedDraft, [
        { op: 'update', id: this.editing, patch: { text: this.text.value } },
      ])
      return true
    } catch (error) {
      this.ports.fail(error)
      return false
    }
  }
  /** Forgets the pause being waited out. */
  clearTimer(): void {
    if (this.textTimer !== null) this.text.ownerDocument.defaultView.clearTimeout(this.textTimer)
    this.textTimer = null
    this.textFirst = null
  }
  /**
   * The text typed so far becomes one undo step, and editing goes on in a new draft of the same
   * card. An unchanged text adds no step, so it neither writes nor clears redo. A word still being
   * composed waits for its end, unless there will be no later (`midWord`).
   */
  settle(midWord = false): CanvasEditorDocument | null {
    const document = this.ownedDraft
    if (
      !this.editing ||
      (this.composing && !midWord) ||
      !document ||
      this.ports.document() !== document ||
      !document.session.draft?.active
    )
      return null
    this.clearTimer()
    this.apply()
    try {
      document.finishDraft()
    } catch (error) {
      this.ports.fail(error)
      return null
    }
    try {
      document.beginDraft()
    } catch (error) {
      // The card cannot stay open (another writer is landing); what was typed is kept.
      this.card = null
      this.ownedDraft = null
      this.text.blur()
      this.ports.fail(error)
    }
    this.ports.changed(document)
    return document
  }
  /** Typing paused or the field was left: write the text now, keep the card open. */
  private async save(): Promise<void> {
    if (this.ports.waiting() || this.ports.destroyed()) return
    if (this.settle()) await this.ports.flush()
  }
  /** Ends text editing: the text is one last step, if it changed since the previous one. */
  end(): CanvasEditorDocument | null {
    if (!this.editing) return null
    this.clearTimer()
    this.apply()
    const document = this.ownedDraft
    this.card = null
    this.ownedDraft = null
    this.midWord = false
    try {
      if (document?.session.draft?.active) document.finishDraft()
    } catch (error) {
      this.ports.fail(error)
    }
    const doc = this.text.ownerDocument,
      had = doc.activeElement === this.text
    this.text.blur()
    // The keys go back to the canvas, so the next letter takes a tool rather than going nowhere.
    if (had || doc.activeElement === doc.body) this.ports.focusCanvas()
    if (document) this.ports.changed(document)
    else this.ports.refresh()
    return document
  }
  async finish(): Promise<void> {
    if (this.ports.waiting() || this.composing) return
    const document = this.end()
    if (document && this.ports.document() === document && !this.ports.destroyed())
      await this.ports.flush()
  }
  /** The draft was discarded: the field closes and its words go nowhere. */
  drop(): void {
    this.clearTimer()
    this.card = null
    this.ownedDraft = null
    this.text.blur()
  }
}
